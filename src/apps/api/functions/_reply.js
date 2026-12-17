/* vpl · api — the two replies every door gives: a JSON answer with the door's
 * headers, and the CORS preflight.
 *
 * chat, search and vp each carried their own copy of these. The origin list is
 * one decision (`_origins.js`) and so are the headers that carry it: a change
 * to what a page may read back belongs in one place.
 *
 * `tag` is the value of X-Vpl-Proxy — '1' for chat and search, 'vp' for the vp
 * door — and `extra` adds headers (the vp door's metering).
 */
import { corsFor } from './_origins.js';

export function proxyHeaders(request, { tag = '1', type = 'application/json', extra = {} } = {}) {
  const headers = {
    'Content-Type': type,
    'Cache-Control': 'no-store',
    'X-Vpl-Proxy': tag,
    ...extra,
  };
  const allow = corsFor(request);
  if (allow) {
    headers['Access-Control-Allow-Origin'] = allow;
    /* Without this the page cannot read X-Vpl-Proxy, and the app would think
     * the proxy never answered — the header is the app's only proof that the
     * call left from our own origin. */
    headers['Access-Control-Expose-Headers'] = 'X-Vpl-Proxy';
    headers['Vary'] = 'Origin';
  }
  return headers;
}

export const json = (body, status, request, opts) =>
  new Response(JSON.stringify(body), { status, headers: proxyHeaders(request, opts) });

export const sse = (text, status, request, opts) =>
  new Response(text, {
    status,
    headers: proxyHeaders(request, { ...(opts || {}), type: 'text/event-stream' }),
  });

export function optionsResponse(request, { tag = '1', allowHeaders = 'Content-Type' } = {}) {
  const headers = {
    'X-Vpl-Proxy': tag,
    'Access-Control-Allow-Methods': 'POST, OPTIONS',
    'Access-Control-Allow-Headers': allowHeaders,
    'Access-Control-Max-Age': '86400',
  };
  const allow = corsFor(request);
  if (allow) {
    headers['Access-Control-Allow-Origin'] = allow;
    headers['Access-Control-Expose-Headers'] = 'X-Vpl-Proxy';
  }
  return new Response(null, { status: 204, headers });
}
