#!/usr/bin/env bash
# Every app's config.local.js, from the example plus the values this deployment uses.
#
# The file is git-ignored on purpose: the repository carries the shape
# (config.example.js) and nothing that belongs to one deployment. A gate that
# builds it by hand and forgets a field tests a page nobody has: the door, the
# proxy and the search belong in every screen, and a suite that runs without
# them reports "no door configured" and blames the app.
#
# Values, from the environment or from ~/.config/vpl/test.env:
#   VPL_SUPABASE_URL, VPL_SUPABASE_ANON
# The doors are this suite's own public addresses, the same the Pages
# deployments carry:
#   proxy  https://api.terg.hr/chat     model calls (api · the suite's door)
#   search https://api.terg.hr/search   evidence, for vi
#   door   https://api.terg.hr/vp       credit codes, for vp
#
#   ./src/tools/config.sh                # write all nine
#   ./src/tools/config.sh vn vi          # only these
set -euo pipefail
ROOT=$(cd "$(dirname "$0")/../.." && pwd)
cd "$ROOT"

if [ -z "${VPL_SUPABASE_URL:-}" ] && [ -f "$HOME/.config/vpl/test.env" ]; then
  set -a; . "$HOME/.config/vpl/test.env"; set +a
fi
: "${VPL_SUPABASE_URL:?VPL_SUPABASE_URL is not set (env or ~/.config/vpl/test.env)}"
: "${VPL_SUPABASE_ANON:?VPL_SUPABASE_ANON is not set (env or ~/.config/vpl/test.env)}"

PROXY="https://api.terg.hr/chat"
SEARCH="https://api.terg.hr/search"
DOOR="https://api.terg.hr/vp"

apps=("$@")
if [ "${#apps[@]}" -eq 0 ]; then
  for d in src/apps/*/; do apps+=("$(basename "$d")"); done
fi

n=0
for a in "${apps[@]}"; do
  src="src/apps/$a/config.example.js"
  [ -f "$src" ] || continue
  out="src/apps/$a/config.local.js"
  sed -e "s|https://YOUR-PROJECT.supabase.co|$VPL_SUPABASE_URL|" \
      -e "s|YOUR-ANON-KEY|$VPL_SUPABASE_ANON|" "$src" > "$out"
  # the doors sit right after the anon key, the way the deployments carry them
  extra="  proxy: '$PROXY',"
  [ "$a" = "vi" ] && extra="$extra
  search: '$SEARCH',"
  [ "$a" = "vp" ] && extra="$extra
  door: '$DOOR',"
  awk -v extra="$extra" '{ print } /anon:/ && !done { print extra; done=1 }' "$out" > "$out.tmp" && mv "$out.tmp" "$out"
  n=$((n + 1))
done
echo "config.local.js written for $n apps"
