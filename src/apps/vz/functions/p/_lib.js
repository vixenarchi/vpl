/* vz's published service — what its two pages share.
 *
 *   GET /p/<code>        one object, key → value (JSON)
 *   GET /p/<code>/<key>  one value, as text
 *
 * The anon key is public by design (it already ships to every browser in
 * config.local.js); the lock is the RPC, which only returns a project when the
 * owner has switched publishing on. Read-only.
 *
 * A file starting with `_` is not a route in Pages Functions, so this one is
 * never served on its own.
 */

/* Which project this answers for is a deployment's business, not the
 * repository's: a stranger cloning the suite must not read our shares, and we
 * must not have to edit code to move to another project. Both values are Pages
 * secrets (VPL_SUPABASE_URL, VPL_SUPABASE_ANON); the anon key is public by
 * design, the address is not a secret either — they are simply not ours. */
export const config = (env) => ({
  url: env?.VPL_SUPABASE_URL || '',
  anon: env?.VPL_SUPABASE_ANON || '',
});

export const NOT_CONFIGURED = () => new Response(
  JSON.stringify({ error: 'this deployment has no project: set VPL_SUPABASE_URL and VPL_SUPABASE_ANON' }),
  { status: 500, headers: { 'content-type': 'application/json', 'access-control-allow-origin': '*' } },
);

export const CORS = {
  'access-control-allow-origin': '*',
  'access-control-allow-methods': 'GET, OPTIONS',
  'access-control-allow-headers': 'content-type',
};

export async function rpc(name, args, cfg) {
  const res = await fetch(`${cfg.url}/rest/v1/rpc/${name}`, {
    method: 'POST',
    headers: {
      apikey: cfg.anon,
      authorization: `Bearer ${cfg.anon}`,
      'content-type': 'application/json',
    },
    body: JSON.stringify(args),
  });
  if (!res.ok) throw new Error(`rpc ${name}: ${res.status}`);
  return res.json();
}
