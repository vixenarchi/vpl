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

export async function onRequest(context) {
  const { request } = context;
  const url = new URL(request.url);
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

  return new Response(upstream.body, {
    status: upstream.status,
    statusText: upstream.statusText,
    headers: out,
  });
}
