/* vz's published service — GET /p/<code>/<key>
 *
 * The value as text, exactly as it was written: a setting, a JSON blob, a
 * password, a joke. 404 when the key is not there, so a client can tell an
 * empty value from a missing one.
 */
import { config, NOT_CONFIGURED, CORS, rpc } from '../_lib.js';

export async function onRequestOptions() {
  return new Response(null, { status: 204, headers: CORS });
}

export async function onRequestGet({ params, env }) {
  const cfg = config(env);
  if (!cfg.url || !cfg.anon) return NOT_CONFIGURED();
  const code = String(params.code || '');
  const key = decodeURIComponent(String(params.key || ''));
  let data;
  try {
    data = await rpc('vz_read_public', { p_code: code, p_key: key }, cfg);
  } catch (err) {
    return new Response(String(err.message || err), {
      status: 502, headers: { ...CORS, 'content-type': 'text/plain; charset=utf-8' },
    });
  }
  if (!data || data.found !== true) {
    return new Response('no such key', {
      status: 404, headers: { ...CORS, 'content-type': 'text/plain; charset=utf-8', 'cache-control': 'no-store' },
    });
  }
  return new Response(String(data.value ?? ''), {
    headers: {
      ...CORS,
      'content-type': 'text/plain; charset=utf-8',
      'cache-control': 'public, max-age=60',
    },
  });
}
