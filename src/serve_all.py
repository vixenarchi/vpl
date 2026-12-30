#!/usr/bin/env python3
"""Serve every app of the suite from ONE port under a path:

    http://127.0.0.1:8080/vpl/     the start page (the wheel)
    http://127.0.0.1:8080/vn/      notes
    http://127.0.0.1:8080/vr/      requirements   …
    http://127.0.0.1:8080/vm/      chat & team

Why: an app per port means ten ports and ten URLs to remember. On the host
(Cloudflare Pages) each app is its own name; locally the same thing on one
origin is a path. The pages carry absolute paths (`/vendor/tokens.css`), so the
answer for an HTML page is rewritten to the app's prefix on the way out; every
other file is served as it is.

    python3 src/serve_all.py 8080
"""

import os
import re
import sys
from functools import partial
from http.server import ThreadingHTTPServer

HERE = os.path.dirname(os.path.abspath(__file__))
APPS = os.path.join(HERE, 'apps')
sys.path.insert(0, HERE)

from serve import NoCache  # noqa: E402  (same no-cache + CSP + gzip rules)


class Paths(NoCache):
    def _index(self):
        names = sorted(d for d in os.listdir(APPS) if os.path.isdir(os.path.join(APPS, d)))
        rows = ''.join(
            f'<li><a href="/{n}/">{n}</a></li>' for n in names)
        body = ('<!doctype html><meta charset="utf-8"><title>vpl · local</title>'
                '<style>body{font:15px system-ui;margin:2rem;background:#faf8f4;color:#1f1d1a}'
                'li{margin:.35rem 0}a{color:inherit}</style>'
                '<h1>vpl — every app on one port</h1>'
                f'<p>under a path: <code>/vn/</code>, <code>/vr/</code>, … </p><ul>{rows}</ul>').encode()
        self.send_response(200)
        self.send_header('Content-Type', 'text/html; charset=utf-8')
        self.send_header('Content-Length', str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def do_GET(self):
        p = (self.path or '').split('?')[0]
        if p in ('', '/'):
            return self._index()
        m = re.match(r'^/([a-z0-9]+)(/.*)?$', p)
        if not m or not os.path.isdir(os.path.join(APPS, m.group(1))):
            # an absolute URL fired from inside an app page (/agent-manifest.json,
            # /api/chat): the Referer says which app asked, so it goes there —
            # under a path the page itself cannot know its own prefix
            ref = re.match(r'^https?://[^/]+/([a-z0-9]+)/', self.headers.get('Referer') or '')
            if ref and os.path.isdir(os.path.join(APPS, ref.group(1))):
                self.path = f'/{ref.group(1)}{p}' + (('?' + self.path.split('?', 1)[1]) if '?' in self.path else '')
                p = f'/{ref.group(1)}{p}'
                m = re.match(r'^/([a-z0-9]+)(/.*)?$', p)
        if not m:
            return self.send_error(404)
        app, rest = m.group(1), (m.group(2) or '/')
        root = os.path.join(APPS, app)
        if not os.path.isdir(root):
            return self.send_error(404)
        fp = os.path.join(root, rest.lstrip('/'))
        if os.path.isdir(fp):
            fp = os.path.join(fp, 'index.html')
        if not os.path.exists(fp) and os.path.exists(fp + '.html'):
            fp = fp + '.html'
        if fp.endswith('.html') and os.path.isfile(fp):
            with open(fp, 'rb') as f:
                html = f.read().decode('utf-8', 'replace')
            html = html.replace('="/', f'="/{app}/').replace("='/", f"='/{app}/")
            body = html.encode('utf-8')
            self.send_response(200)
            self.send_header('Content-Type', 'text/html; charset=utf-8')
            self.send_header('Content-Length', str(len(body)))
            self.end_headers()
            self.wfile.write(body)
            return None
        return super().do_GET()

    def do_HEAD(self):
        return self.do_GET()


def main():
    port = int(sys.argv[1]) if len(sys.argv) > 1 else 8080
    host = sys.argv[2] if len(sys.argv) > 2 else '127.0.0.1'
    handler = partial(Paths, directory=APPS)
    srv = ThreadingHTTPServer((host, port), handler)
    print('serving every app on %s:%d/ (/vn/ /vr/ … /vpl/ /vm/)' % (host, port), flush=True)
    try:
        srv.serve_forever()
    except KeyboardInterrupt:
        pass


if __name__ == '__main__':
    main()
