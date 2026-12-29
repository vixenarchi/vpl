#!/bin/bash
# vpl · all-in-one — starts Postgres, gotrue, postgrest and nginx in one container.
set -e

: "${SITE_URL:=http://localhost:8080}"
: "${POSTGRES_PASSWORD:?set POSTGRES_PASSWORD}"
: "${AUTHENTICATOR_PASSWORD:?set AUTHENTICATOR_PASSWORD}"
: "${JWT_SECRET:?set JWT_SECRET}"
: "${ANON_KEY:?set ANON_KEY}"
: "${PGDATA:=/var/lib/postgresql/data}"

PSQL="psql -h 127.0.0.1 -U postgres -d postgres -v ON_ERROR_STOP=1 -q"

# 1 · the database
if [ ! -s "$PGDATA/PG_VERSION" ]; then
  install -d -o postgres -g postgres "$PGDATA"
  su postgres -c "/usr/lib/postgresql/17/bin/initdb -D $PGDATA -U postgres --auth=trust" >/dev/null
fi
mkdir -p /var/run/postgresql && chown postgres:postgres /var/run/postgresql
su postgres -c "/usr/lib/postgresql/17/bin/pg_ctl -D $PGDATA -l /tmp/pg.log -o '-c listen_addresses=127.0.0.1 -c unix_socket_directories=/var/run/postgresql' start" >/dev/null

for i in $(seq 1 60); do
  $PSQL -c 'select 1' >/dev/null 2>&1 && break
  sleep 1
done

# 2 · roles and the two auth helpers (idempotent)
$PSQL -f /srv/vpl/01-roles.sql

$PSQL -v pw="$AUTHENTICATOR_PASSWORD" <<'SQL'
alter role authenticator with login noinherit password :'pw';
grant anon, authenticated, service_role to authenticator;
SQL

# 3 · gotrue (auth) — it creates auth.users on its first start
GOTRUE_API_HOST=127.0.0.1 PORT=9999 \
API_EXTERNAL_URL="$SITE_URL/auth/v1" GOTRUE_SITE_URL="$SITE_URL" \
GOTRUE_URI_ALLOW_LIST="$SITE_URL/*" GOTRUE_DB_DRIVER=postgres \
DATABASE_URL="postgres://postgres@127.0.0.1:5432/postgres?sslmode=disable&search_path=auth" \
GOTRUE_JWT_SECRET="$JWT_SECRET" GOTRUE_JWT_EXP=3600 GOTRUE_JWT_AUD=authenticated \
GOTRUE_JWT_ADMIN_ROLES=service_role GOTRUE_JWT_DEFAULT_GROUP_NAME=authenticated GOTRUE_DISABLE_SIGNUP=false \
GOTRUE_EXTERNAL_EMAIL_ENABLED=true GOTRUE_MAILER_AUTOCONFIRM=true GOTRUE_LOG_LEVEL=warn \
  gotrue >>/tmp/gotrue.log 2>&1 &

# 4 · wait for auth.users, then the suite's schema
for i in $(seq 1 120); do
  if $PSQL -tAc "select to_regclass('auth.users')" | grep -q auth.users; then break; fi
  sleep 1
done
$PSQL -f /srv/vpl/vpl_schema.sql

# 5 · postgrest (the REST door)
PGRST_DB_URI="postgres://authenticator:$AUTHENTICATOR_PASSWORD@127.0.0.1:5432/postgres" \
PGRST_DB_SCHEMA=public PGRST_DB_ANON_ROLE=anon PGRST_JWT_SECRET="$JWT_SECRET" PGRST_LOG_LEVEL=warn \
  postgrest >>/tmp/postgrest.log 2>&1 &

# 5b · the account this image ships with, so a fresh container can be used at
# once: login vpl, password vpl01!  (a bare name is an account at @vpl.local)
for i in $(seq 1 60); do
  code=$(curl -s -o /tmp/vpl-seed.json -w '%{http_code}' -X POST "http://127.0.0.1:9999/signup" \
    -H 'content-type: application/json' \
    -d '{"email":"vpl@vpl.local","password":"vpl01!"}' || true)
  [ "$code" = "200" ] || [ "$code" = "422" ] && break
  sleep 1
done

# 6 · each app's config.local.js
for d in /srv/vpl/apps/*/; do
  [ -f "$d/config.example.js" ] || continue
  sed -e "s|https://YOUR-PROJECT.supabase.co|$SITE_URL|" -e "s|YOUR-ANON-KEY|$ANON_KEY|" \
    "$d/config.example.js" > "$d/config.local.js"
done

# 7 · nginx in the foreground
exec nginx -g 'daemon off;'
