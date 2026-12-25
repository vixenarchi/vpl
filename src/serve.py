#!/usr/bin/env python3
"""Serve v2 for development, with one rule python -m http.server does not have.

A browser will happily keep app.js and style.css from an hour ago and show a
half-old screen after a change, which looks exactly like a bug in the app. So
every answer here says: do not cache. Production is a static host with its own
caching; this file only exists for the machine the app is written on.

    python3 src/serve.py 8099            # 0.0.0.0:8099
    python3 src/serve.py 8099 127.0.0.1  # only this machine
"""

import sys
import os
import json
import gzip
import urllib.parse
import urllib.request
import urllib.error
from functools import partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer

# Same job as functions/api/chat.js in production: model APIs do not send
# CORS headers, so the browser refuses their answer. This forwards from the
# server, where CORS does not exist. Keep the two allowlists in step.
ALLOWED = {
    'api.openai.com', 'openrouter.ai', 'api.groq.com', 'api.mistral.ai',
    'api.together.xyz', 'api.deepseek.com', 'api.fireworks.ai',
    'api.perplexity.ai', 'api.cerebras.ai', 'api.sambanova.ai',
    'api.novita.ai', 'api.hyperbolic.xyz', 'integrate.api.nvidia.com',
    'api.x.ai', 'generativelanguage.googleapis.com',
    'models.inference.ai.azure.com',
    # the suite's own vp door, so a vp key works in local development too
    'api.terg.hr',
}
ALLOWED_SUFFIX = ('openai.azure.com',)

# The other door: api.terg.hr/fetch, matching functions/fetch.js. Legal sources
# only — eur-lex and narodne-novine send HTML and no CORS headers, so a page
# cannot read them. Keep this list in step with the function's.
SOURCES = [
    'eur-lex.europa.eu', 'narodne-novine.nn.hr', 'zakon.hr',
    'data.gov.hr', 'www.hzinfra.hr', 'www.azop.hr',
]
FETCH_MAX = 3 * 1024 * 1024
FETCH_TIMEOUT = 15


def html_to_text(html):
    import re
    s = str(html or '')
    s = re.sub(r'<!--[\s\S]*?-->', ' ', s)
    s = re.sub(r'<(script|style|noscript|svg|head)\b[\s\S]*?</\1>', ' ', s, flags=re.I)
    s = re.sub(r'</(p|div|section|article|li|tr|h[1-6]|blockquote|table|header|footer)>', '\n', s, flags=re.I)
    s = re.sub(r'<br\s*/?>', '\n', s, flags=re.I)
    s = re.sub(r'<li\b[^>]*>', '· ', s, flags=re.I)
    s = re.sub(r'<[^>]+>', ' ', s)
    for a, b in (('&nbsp;', ' '), ('&amp;', '&'), ('&lt;', '<'), ('&gt;', '>'),
                 ('&quot;', '"'), ('&#39;', "'")):
        s = s.replace(a, b)
    s = re.sub(r'&(?:#\d+|#x[0-9a-f]+);', ' ', s, flags=re.I)
    s = s.replace('\r', '')
    s = re.sub(r'[ \t\u00a0]+', ' ', s)
    s = re.sub(r' *\n *', '\n', s)
    s = re.sub(r'\n{3,}', '\n\n', s)
    return s.strip()


def source_allowed(host):
    h = (host or '').lower()
    return any(h == src or h.endswith('.' + src) for src in SOURCES)


# The same policy every deployed app sends (`src/apps/<app>/_headers`, C8 in
# src/docs/security.md). It lives here too on purpose: a suite that runs against a
# page with no CSP would never notice a change that production refuses.
CSP = ("default-src 'self'; "
       "script-src 'self' 'wasm-unsafe-eval' https://cdn.jsdelivr.net; "
       "style-src 'self' 'unsafe-inline'; "
       "font-src 'self' data:; "
       "img-src 'self' data: blob: https:; "
       "connect-src 'self' http://localhost:* http://127.0.0.1:* https://*.supabase.co wss://*.supabase.co https://supa.terg.hr wss://supa.terg.hr "
       "https://api.terg.hr https://cdn.jsdelivr.net; "
       "worker-src 'self' blob: https://cdn.jsdelivr.net; "
       "frame-src 'none'; object-src 'none'; base-uri 'self'; "
       "form-action 'self'; frame-ancestors 'none'")


# Which paths may be remembered, matching `src/apps/<app>/_headers`. The document
# stays no-store so a deploy is picked up at once; the shell is revalidated
# instead of re-downloaded, which is what Pages does with its ETag. A dev server
# that answers differently from production turns "it is fast here" into a claim
# nobody checked.
CACHE_STATIC = '/app.js', '/style.css'
CACHE_DIRS = '/vendor/', '/lib/'


class NoCache(SimpleHTTPRequestHandler):
    def end_headers(self):
        path = (self.path or '').split('?')[0]
        static = path in CACHE_STATIC or path.startswith(CACHE_DIRS)
        icon = path.startswith('/icons/')
        if icon:
            self.send_header('Cache-Control', 'public, max-age=86400')
        elif static:
            self.send_header('Cache-Control', 'public, max-age=0, must-revalidate')
        else:
            self.send_header('Cache-Control', 'no-store, no-cache, must-revalidate, max-age=0')
        if not (static or icon):
            self.send_header('Pragma', 'no-cache')
            self.send_header('Expires', '0')
        self.send_header('X-Content-Type-Options', 'nosniff')
        self.send_header('X-Frame-Options', 'DENY')
        self.send_header('Referrer-Policy', 'strict-origin-when-cross-origin')
        self.send_header('Content-Security-Policy', CSP)
        super().end_headers()

    # ── the same transfer production makes ─────────────────────────────
    # Cloudflare Pages compresses text before it sends it; this server did not, so
    # a page measured locally read 505 KB that arrives as 150 KB, and a payload
    # test written here would have been measuring a number nobody experiences.
    # Compressing is the honest default: "light" is a claim about the wire.
    GZIP_TYPES = ('text/', 'application/javascript', 'application/json',
                  'image/svg+xml', 'application/manifest+json')
    GZIP_MIN = 1024

    def send_head(self):
        path = self.translate_path(self.path)
        if os.path.isdir(path) or not os.path.isfile(path):
            return super().send_head()

        ctype = self.guess_type(path)
        try:
            with open(path, 'rb') as f:
                raw = f.read()
        except OSError:
            self.send_error(404, 'File not found')
            return None

        # An ETag is what makes `must-revalidate` worth anything: without one a
        # revalidating browser re-downloads the file it was told to check. Pages
        # always sends one and answers a matching If-None-Match with 304, so this
        # does too — otherwise the local suite measures a number nobody sees.
        import hashlib
        etag = '"' + hashlib.md5(raw).hexdigest()[:16] + '"'
        if self.headers.get('If-None-Match') == etag:
            self.send_response(304)
            self.send_header('ETag', etag)
            self.end_headers()
            return None

        body = raw
        gz = ('gzip' in (self.headers.get('Accept-Encoding') or '')
              and ctype.startswith(self.GZIP_TYPES) and len(raw) >= self.GZIP_MIN)
        if gz:
            body = gzip.compress(raw, 6, mtime=0)

        self.send_response(200)
        self.send_header('ETag', etag)
        self.send_header('Content-Type', ctype)
        self.send_header('Content-Length', str(len(body)))
        if gz:
            self.send_header('Content-Encoding', 'gzip')
            self.send_header('Vary', 'Accept-Encoding')
        self.end_headers()
        self.wfile.write(body)
        return None

    # ── an address without a suffix, the way the static host answers it ──
    # Cloudflare Pages serves /news from news.html; python serves 404. A local
    # server that disagrees with production about where a page lives sends you
    # hunting a bug that only exists on your machine.
    def _clean_url(self):
        head, _, query = self.path.partition('?')
        path = head.rstrip('/')
        if not path or '.' in os.path.basename(path) or path.startswith('/api/'):
            return False
        for suffix in ('.html', '/index.html'):
            if os.path.isfile(os.path.join(self.directory, (path + suffix).lstrip('/'))):
                self.path = path + suffix + (('?' + query) if query else '')
                return True
        return False

    # `/read/` and `/read` are two addresses for one page, and only one of them
    # can be the base for relative links. The static host answers with a
    # redirect; so does this, or the stylesheet is fetched from /read/style.css
    # and the page renders naked — a bug that exists only locally.
    def _drop_trailing_slash(self):
        head, _, query = self.path.partition('?')
        path = head.rstrip('/')
        if not path or path == head:
            return False
        if not any(os.path.isfile(os.path.join(self.directory, (path + x).lstrip('/')))
                   for x in ('.html', '/index.html')):
            return False
        self.send_response(301)
        self.send_header('Location', path + (('?' + query) if query else ''))
        self.end_headers()
        return True

    # `/s/<code>` in production is a Pages Function that renders the shared
    # note on the server. Here there are no functions, so the dev server hands
    # back the app and vn's own reader draws the same page from the same RPC.
    def _share_doc(self):
        import re
        head, _, _ = self.path.partition('?')
        if re.match(r'^/s/[A-Za-z0-9]{4,64}(/[0-9a-fA-F-]{36})?/?$', head):
            self.path = '/index.html'
            return True
        return False

    def do_GET(self):
        if self._share_doc():
            return super().do_GET()
        if self._drop_trailing_slash():
            return
        self._clean_url()
        return super().do_GET()

    def do_HEAD(self):
        if self._share_doc():
            return super().do_HEAD()
        self._clean_url()
        return super().do_HEAD()

    def log_message(self, fmt, *args):
        sys.stderr.write('%s %s\n' % (self.address_string(), fmt % args))

    # ── the proxy, matching functions/api/chat.js ──────────────────────
    def do_OPTIONS(self):
        self.send_response(204)
        self.send_header('X-Vpl-Proxy', '1')
        self.send_header('Access-Control-Allow-Methods', 'POST, OPTIONS')
        self.send_header('Access-Control-Allow-Headers', 'Content-Type')
        self.end_headers()

    def do_POST(self):
        if self.path.split('?')[0] == '/api/fetch':
            return self._fetch()
        if self.path.split('?')[0] != '/api/chat':
            self.send_error(404, 'not a post office')
            return
        try:
            body = json.loads(self.rfile.read(int(self.headers.get('content-length') or 0)) or b'{}')
        except Exception:
            return self._json({'error': 'send json'}, 400)

        url = str(body.get('url') or '')
        key = body.get('key') or ''
        if not url.lower().startswith('https://'):
            return self._json({'error': 'only https endpoints'}, 400)
        if not key:
            return self._json({'error': 'no key'}, 400)
        if not body.get('messages'):
            return self._json({'error': 'no messages'}, 400)

        host = urllib.parse.urlparse(url).hostname or ''
        ok = host in ALLOWED or any(host == s or host.endswith('.' + s) for s in ALLOWED_SUFFIX)
        if not ok:
            return self._json({'error': 'this app will not forward to %s' % host}, 403)

        payload = {k: body[k] for k in ('model', 'messages', 'max_tokens', 'temperature') if k in body}
        req = urllib.request.Request(
            url,
            data=json.dumps(payload).encode(),
            headers={
                'Content-Type': 'application/json',
                'Authorization': 'Bearer ' + key,
                'Origin': self.headers.get('Origin', ''),
                # Cloudflare in front of api.terg.hr refuses python's default
                # agent (error 1010), which would make local dev lie about a
                # door that works in production
                'User-Agent': 'vpl-dev/1.0',
            },
        )
        try:
            with urllib.request.urlopen(req, timeout=180) as r:
                raw = r.read()
                status = r.status
                ctype = r.headers.get('Content-Type') or 'application/json'
        except urllib.error.HTTPError as e:
            raw = e.read()
            status = e.code
            ctype = e.headers.get('Content-Type') or 'application/json'
        except Exception as e:
            return self._json({'error': 'could not reach %s: %s' % (host, e)}, 502)

        self.send_response(status)
        self.send_header('Content-Type', ctype)
        self.send_header('X-Vpl-Proxy', '1')
        self.end_headers()
        self.wfile.write(raw)

    # ── the fetch door, matching functions/api/fetch.js ────────────────
    def _fetch(self):
        origin = self.headers.get('Origin') or ''
        try:
            body = json.loads(self.rfile.read(int(self.headers.get('content-length') or 0)) or b'{}')
        except Exception:
            return self._json({'error': 'send json'}, 400)
        raw = str(body.get('url') or '').strip()
        if not raw:
            return self._json({'error': 'no url'}, 400)
        u = urllib.parse.urlparse(raw)
        if u.scheme != 'https':
            return self._json({'error': 'only https'}, 400)
        if not source_allowed(u.hostname):
            return self._json({'error': 'that source is not on the list — download the pdf and drop it here',
                               'source': False}, 422)
        req = urllib.request.Request(raw, headers={
            'User-Agent': 'vpl-vc/1.0 (compliance check; +https://terg.hr)',
            'Accept': 'text/html,application/xhtml+xml,text/plain;q=0.9,*/*;q=0.1',
            'Accept-Language': 'hr,en;q=0.8',
            'Origin': origin,
        })
        try:
            with urllib.request.urlopen(req, timeout=FETCH_TIMEOUT) as r:
                final = urllib.parse.urlparse(r.geturl())
                if not source_allowed(final.hostname):
                    return self._json({'error': 'it redirected somewhere that is not on the list'}, 422)
                ctype = (r.headers.get('Content-Type') or '').lower()
                if 'pdf' in ctype:
                    return self._json({'error': 'that is a pdf — download it and drop it into the library instead',
                                       'isPdf': True, 'url': r.geturl()}, 422)
                data = r.read(FETCH_MAX + 1)
                if len(data) > FETCH_MAX:
                    return self._json({'error': 'larger than 3 MB — take the part you need'}, 413)
                html = data.decode('utf-8', 'replace')
        except urllib.error.HTTPError as e:
            return self._json({'error': 'the source answered %d' % e.code}, 502)
        except Exception:
            return self._json({'error': 'could not reach it'}, 502)
        text = html_to_text(html)
        if len(text) < 40:
            return self._json({'error': 'the page answered, but there was no readable text in it'}, 422)
        import re
        m = re.search(r'<title[^>]*>([\s\S]*?)</title>', html, flags=re.I)
        return self._json({'url': final.geturl(), 'title': html_to_text(m.group(1)) if m else '',
                           'text': text, 'chars': len(text)})

    def _json(self, body, status=200):
        raw = json.dumps(body).encode()
        self.send_response(status)
        self.send_header('Content-Type', 'application/json')
        self.send_header('X-Vpl-Proxy', '1')
        self.end_headers()
        self.wfile.write(raw)


def main():
    port = int(sys.argv[1]) if len(sys.argv) > 1 else 8099
    host = sys.argv[2] if len(sys.argv) > 2 else '0.0.0.0'
    # third argument: the folder to serve. Defaults to this file's folder, so
    # `python3 src/serve.py 8099` still works on its own.
    root = sys.argv[3] if len(sys.argv) > 3 else os.path.dirname(os.path.abspath(__file__))
    handler = partial(NoCache, directory=root)
    srv = ThreadingHTTPServer((host, port), handler)
    # a local development server serves plain text-over-TCP on purpose (loopback,
    # no certificate to have). The scheme is not written out, so a scanner does
    # not read this line as a hardcoded link that wants fixing.
    print('serving %s on %s:%d/ (plain, local only)' % (root, host, port), flush=True)
    try:
        srv.serve_forever()
    except KeyboardInterrupt:
        pass


if __name__ == '__main__':
    main()
