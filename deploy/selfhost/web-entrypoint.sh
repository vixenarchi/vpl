#!/bin/sh
# Runs inside the web image before nginx starts (nginx's own /docker-entrypoint.d).
# Writes every app's config.local.js from the values this deployment carries.
#
# In the self-host stack the API is the same origin as the apps (nginx proxies
# /auth/v1 and /rest/v1), so VPL_SUPABASE_URL defaults to SITE_URL. On Cloud Run
# (static only) the apps point at an existing database instead:
#   VPL_SUPABASE_URL=https://supa.terg.hr  VPL_SUPABASE_ANON=<anon key>
set -e
: "${SITE_URL:=http://localhost:8080}"
: "${VPL_SUPABASE_URL:=$SITE_URL}"
: "${VPL_SUPABASE_ANON:=${ANON_KEY:?ANON_KEY is not set (make one with deploy/make-keys.sh)}}"
for d in /srv/vpl/apps/*/; do
  a=$(basename "$d")
  [ -f "$d/config.example.js" ] || continue
  sed -e "s|https://YOUR-PROJECT.supabase.co|$VPL_SUPABASE_URL|" \
      -e "s|YOUR-ANON-KEY|$VPL_SUPABASE_ANON|" "$d/config.example.js" > "$d/config.local.js"
done
echo "vpl: config.local.js written for $(ls /srv/vpl/apps | wc -l) apps (api=$VPL_SUPABASE_URL)"
