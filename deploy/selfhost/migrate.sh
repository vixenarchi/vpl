#!/bin/sh
# Apply the suite's schema (deploy/db/vpl_schema.sql — a schema-only dump of the
# live database) once gotrue has created auth.users, which the tables reference.
set -e
export PGPASSWORD="$POSTGRES_PASSWORD"
for i in $(seq 1 150); do
  if psql -h db -U postgres -d postgres -tAc "select to_regclass('auth.users')" 2>/dev/null | grep -q 'auth.users'; then
    break
  fi
  sleep 2
done
psql -h db -U postgres -d postgres -v ON_ERROR_STOP=1 -q -f /schema.sql
echo "vpl: schema applied ($(wc -l < /schema.sql) lines)"
