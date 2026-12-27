#!/usr/bin/env bash
# The two keys a self-hosted vpl needs, from the JWT secret.
#
#   ./deploy/make-keys.sh [JWT_SECRET]
#
# Prints ANON_KEY and SERVICE_ROLE_KEY (JWTs signed with your secret). The anon
# key is public by design — RLS is the lock; the service key is not, keep it
# for the database side only.
set -euo pipefail
secret="${1:-${JWT_SECRET:-}}"
[ -n "$secret" ] || { echo "usage: $0 <JWT_SECRET>   (or set JWT_SECRET)" >&2; exit 2; }
node - "$secret" <<'NODE'
const crypto = require('node:crypto');
const secret = process.argv[2];
const b64 = (o) => Buffer.from(JSON.stringify(o)).toString('base64url');
function jwt(role) {
  const now = Math.floor(Date.now() / 1000);
  const h = b64({ alg: 'HS256', typ: 'JWT' });
  const p = b64({ role, iss: 'supabase', iat: now, exp: now + 60 * 60 * 24 * 365 * 10 });
  const s = crypto.createHmac('sha256', secret).update(h + '.' + p).digest('base64url');
  return h + '.' + p + '.' + s;
}
console.log('ANON_KEY=' + jwt('anon'));
console.log('SERVICE_ROLE_KEY=' + jwt('service_role'));
NODE
