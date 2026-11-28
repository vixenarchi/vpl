/* www.terg.hr — one address, two owners.
 *
 * The front door is built somewhere else and served from there; the reader
 * (`/read`) and its files live here. This function is the seam between the two:
 * a visitor asking for `/` gets the page from the other host, a visitor asking
 * for `/read/?s=…` gets this deployment's own file, and the address bar never
 * changes its name.
 *
 * Why a proxy and not a redirect: a redirect changes the address, and the
 * address is the only thing this project actually owns. Why not a mirror: the
 * other site is a single-page app whose chunks are fetched lazily, so a copy
 * ages badly and breaks on the route nobody exercised.
 *
 * Cost: it runs on the Pages project that is already here, inside the free
 * request allowance, and it is forty lines and no server.
 */

const ORIGIN = 'https://terg.lovable.app';

/* what this deployment serves itself: the reader and everything it loads */
const OWN = [
  '/read',
  '/lib/',
  '/vendor/',
  '/fonts/',
  '/style.css',
  '/config.local.js',
  '/articles.json',
  '/mark.svg',
  '/og.png',
  '/robots.txt',
  '/sitemap.xml',
];

const mine = (path) => OWN.some((p) => path === p || path.startsWith(p.endsWith('/') ? p : p + '/') || path + '/' === p);

/* Headers that describe the connection rather than the document, or that would
 * tell the browser it is talking to somebody else. */
const REQUEST_DROP = ['host', 'cf-connecting-ip', 'cf-ipcountry', 'cf-ray', 'cf-visitor', 'cf-worker', 'x-forwarded-proto', 'x-real-ip'];
const RESPONSE_DROP = ['content-security-policy', 'content-security-policy-report-only', 'strict-transport-security', 'alt-svc', 'nel', 'report-to', 'set-cookie'];

export async function onRequest(context) {
  const { request, next } = context;
  const url = new URL(request.url);

  /* the reader, its files, and anything the deployment has of its own */
  if (mine(url.pathname)) return next();

  const target = new URL(url.pathname + url.search, ORIGIN);

  const headers = new Headers();
  for (const [k, v] of request.headers) {
    if (!REQUEST_DROP.includes(k.toLowerCase())) headers.set(k, v);
  }

  let upstream;
  try {
    upstream = await fetch(new Request(target, {
      method: request.method,
      headers,
      body: ['GET', 'HEAD'].includes(request.method) ? undefined : request.body,
      redirect: 'manual',
    }));
  } catch (e) {
    return new Response('the front door is not answering just now — try again in a minute', {
      status: 502,
      headers: { 'content-type': 'text/plain; charset=utf-8', 'cache-control': 'no-store' },
    });
  }

  const out = new Headers();
  for (const [k, v] of upstream.headers) {
    if (RESPONSE_DROP.includes(k.toLowerCase())) continue;
    out.set(k, v);
  }

  /* A redirect that leaves this host would put somebody else's name in the
   * address bar, which is the one thing the proxy exists to prevent. */
  const location = out.get('location');
  if (location) {
    try {
      const to = new URL(location, target);
      if (to.host === new URL(ORIGIN).host) out.set('location', url.origin + to.pathname + to.search);
    } catch { /* a location we cannot read is passed through as it came */ }
  }

  return new Response(upstream.body, { status: upstream.status, statusText: upstream.statusText, headers: out });
}
