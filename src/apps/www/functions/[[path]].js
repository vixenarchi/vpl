/* www.terg.hr — a window onto another host.
 *
 * Everything a visitor asks for is fetched from the site's real home and
 * returned under our own name, so the address bar says www.terg.hr while the
 * page, its scripts, its fonts and all of its routes come from there. The
 * content is edited elsewhere; this file only carries it.
 *
 * A transparent proxy, on purpose:
 *   - every path goes through, including ones nobody has built yet, because a
 *     list of routes is a list somebody has to maintain;
 *   - nothing of ours is served here any more — the eight applications are on
 *     their own subdomains (vn., vi., vr., …), which is where they belong;
 *   - the headers that describe somebody else's connection are dropped, and a
 *     redirect that would leave our host is rewritten, because an address is the
 *     one thing this project owns outright.
 *
 * It runs inside the Pages project that already exists: no server, no bill, and
 * nothing to keep alive.
 */

const ORIGIN = 'https://terg.lovable.app';

/* The one hostname this proxy answers for. Everything else on this project —
 * `read.terg.hr` — is served from the files here, untouched. */
const PROXIED_HOST = 'www.terg.hr';

/* The reader's own address. It gets the files of this deployment and nothing
 * else: a reader is not a site, so every other path on this host goes to it —
 * the note list is on the front door, not here. */
const READER_HOST = 'read.terg.hr';

/* headers about the connection rather than the document */
const DROP_REQUEST = [
  'host', 'cf-connecting-ip', 'cf-ipcountry', 'cf-ray', 'cf-visitor',
  'cf-worker', 'cf-ew-via', 'x-forwarded-proto', 'x-real-ip', 'cdn-loop',
];

/* headers that are untrue under our name, or that would pin a cookie to a host
 * the visitor never sees */
const DROP_RESPONSE = [
  'set-cookie', 'cf-ray', 'nel', 'report-to', 'alt-svc', 'x-deployment-id',
  'content-security-policy-report-only',
];

/* Two documents name their own host, and at our address those names are wrong.
 * `robots.txt` sends a crawler to a sitemap on somebody else's domain, and every
 * `<loc>` in that sitemap is somebody else's domain — a search engine reading
 * them is told, in the one place it trusts, to index the other host. So the same
 * words are served with our name in them. */
function hostIt(text, url) {
  return text
    .replace(/https:\/\/terg\.lovable\.app/gi, url.origin)
    .replace(/https:\/\/www\.terg\.hr\/sitemap\.xml/gi, url.origin + '/sitemap.xml');
}

/* The site being proxied does not name itself: its HTML has a title and a
 * description but no canonical, so the same words live at two addresses and a
 * search engine has to guess which one is the page. This makes the answer
 * unambiguous — the address in the browser is the address in the canonical. */
function nameIt(html, url) {
  const clean = html
    .replace(/<link[^>]+rel=["']canonical["'][^>]*>/gi, '')
    .replace(/<meta[^>]+property=["']og:url["'][^>]*>/gi, '');
  const here = url.origin + url.pathname + url.search;
  const tags = `<link rel="canonical" href="${here}"><meta property="og:url" content="${here}">`;
  return /<head[^>]*>/i.test(clean) ? clean.replace(/<head[^>]*>/i, (m) => m + tags) : tags + clean;
}

export async function onRequest(context) {
  const { request, env } = context;
  const url = new URL(request.url);

  /* our own files, on the hostname that keeps them */
  if (url.hostname !== PROXIED_HOST) {
    if (url.hostname === READER_HOST) {
      /* the reader and its files are whatever this deployment actually has; a
       * list of them was a list that forgot /read.js on its first try */
      /* the reader, and the files a page needs: stylesheet, scripts, fonts,
       * data. A page is not a file, so every other path on this host is sent to
       * the reader — the marketing pages live on the front door, not here. */
      const isFile = /\.(css|js|mjs|json|svg|png|woff2?|ico|txt)$/i.test(url.pathname);
      if (url.pathname.startsWith('/read') || isFile) {
        const own = await env.ASSETS.fetch(request);
        if (own.status !== 404) return own;
      }
      return Response.redirect(url.origin + '/read', 302);
    }
    return env.ASSETS.fetch(request);
  }
  const target = new URL(url.pathname + url.search, ORIGIN);

  const headers = new Headers();
  for (const [k, v] of request.headers) {
    if (!DROP_REQUEST.includes(k.toLowerCase())) headers.set(k, v);
  }
  /* the origin decides for itself what it is; a Host of www.terg.hr would only
   * confuse it */
  headers.set('host', new URL(ORIGIN).host);

  let upstream;
  try {
    upstream = await fetch(target.toString(), {
      method: request.method,
      headers,
      body: ['GET', 'HEAD'].includes(request.method) ? undefined : request.body,
      redirect: 'manual',
    });
  } catch {
    return new Response('the site is not answering just now — try again in a minute', {
      status: 502,
      headers: { 'content-type': 'text/plain; charset=utf-8', 'cache-control': 'no-store' },
    });
  }

  const out = new Headers();
  for (const [k, v] of upstream.headers) {
    if (!DROP_RESPONSE.includes(k.toLowerCase())) out.set(k, v);
  }

  /* A redirect to the origin host would put somebody else's name in the address
   * bar on the next click. Ours must stay ours. */
  const location = out.get('location');
  if (location) {
    try {
      const to = new URL(location, target);
      if (to.host === new URL(ORIGIN).host) {
        out.set('location', url.origin + to.pathname + to.search + to.hash);
      }
    } catch { /* a location we cannot read is passed on as it came */ }
  }

  /* robots and the sitemap: same content, our host in it */
  if (upstream.status === 200 && (url.pathname === '/robots.txt' || url.pathname === '/sitemap.xml')) {
    const text = await upstream.text();
    out.delete('content-length');
    return new Response(hostIt(text, url), { status: 200, headers: out });
  }

  const html = (out.get('content-type') || '').includes('text/html');
  if (html && upstream.status === 200) {
    const text = await upstream.text();
    out.delete('content-length');
    return new Response(nameIt(text, url), { status: upstream.status, statusText: upstream.statusText, headers: out });
  }

  return new Response(upstream.body, {
    status: upstream.status,
    statusText: upstream.statusText,
    headers: out,
  });
}
