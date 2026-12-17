/* vz's published service — GET /p/<code>
 *
 * A project that is published answers here as JSON: one object, key → value.
 * The anon key is public by design (it already ships to every browser in
 * config.local.js); the lock is the RPC, which only returns a project when the
 * owner has switched publishing on.
 *
 * Read-only. There is no POST, no key listing beyond this project and no way to
 * learn that some other project exists.
 */
import { config, NOT_CONFIGURED, CORS, rpc } from './_lib.js';

export async function onRequestOptions() {
  return new Response(null, { status: 204, headers: CORS });
}

export async function onRequestGet({ params, env }) {
  const cfg = config(env);
  if (!cfg.url || !cfg.anon) return NOT_CONFIGURED();
  const code = String(params.code || '');
  let data;
  try {
    data = await rpc('vz_read_public', { p_code: code }, cfg);
  } catch (err) {
    return new Response(JSON.stringify({ error: String(err.message || err) }), {
      status: 502, headers: { ...CORS, 'content-type': 'application/json' },
    });
  }
  if (!data) {
    return new Response(JSON.stringify({ error: 'not published' }), {
      status: 404, headers: { ...CORS, 'content-type': 'application/json', 'cache-control': 'no-store' },
    });
  }
  return new Response(JSON.stringify(data.keys, null, 2), {
    headers: {
      ...CORS,
      'content-type': 'application/json; charset=utf-8',
      'cache-control': 'public, max-age=60',
    },
  });
}
