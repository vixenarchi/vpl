#!/usr/bin/env bash
# vpl desktop (PGlite) — start: prvi put napravi bazu iz sheme, pa digni server i otvori browser.
#
#   ./start.sh          # digni (i otvori http://127.0.0.1:54322/ ako ima browser)
#   ./start.sh --no-open
#
set -euo pipefail
cd "$(dirname "$0")"

command -v node >/dev/null || { echo "treba node 20+ (node:sqlite / fetch)"; exit 1; }
echo "node $(node -v)"

if [ ! -d node_modules ]; then
  echo "instaliram zavisnosti (prvi put)…"
  npm install --no-audit --no-fund
fi

if [ ! -d data ]; then
  echo "pravim bazu iz sheme (deploy/db/vpl_schema.sql)…"
  node load.mjs
fi

echo "vpl desktop: http://127.0.0.1:54322/  (vn; ostali appovi 54323–54330)"
if [ "${1:-}" != "--no-open" ] && command -v xdg-open >/dev/null; then
  (sleep 1; xdg-open http://127.0.0.1:54322/ >/dev/null 2>&1 || true) &
fi
exec node server.mjs
