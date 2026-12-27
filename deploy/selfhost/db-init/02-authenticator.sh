#!/bin/sh
# The one role that logs in (PostgREST connects as it, then switches to anon or
# authenticated). Its password comes from the stack's env.
set -e
psql -v ON_ERROR_STOP=1 -U postgres -v pw="$AUTHENTICATOR_PASSWORD" <<'SQL'
alter role authenticator with login noinherit password :'pw';
grant anon, authenticated, service_role to authenticator;
SQL
echo "vpl: authenticator ready"
