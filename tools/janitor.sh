#!/usr/bin/env bash
# The janitor — the test system keeps nothing for ever.
#
#   ./tools/janitor.sh            # one sweep (rows older than 7 days)
#   ./tools/janitor.sh --initial  # the first sweep: every account that is not
#                                 # ours and not a Google one loses its rows
#   ./tools/janitor.sh --loop 3600  # run it every hour, for ever
#
# What is kept: our own accounts and the ones that came in through Google
# (vpl_janitor in src/supabase/migrations/20270102000300_janitor.sql).
# The connection string comes from ~/.config/vpl/stage2.env (STAGE2_DB_URL).
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
[ -f "$HOME/.config/vpl/stage2.env" ] && set -a && . "$HOME/.config/vpl/stage2.env" && set +a
[ -n "${STAGE2_DB_URL:-}" ] || { echo "STAGE2_DB_URL not set" >&2; exit 2; }

DAYS=7
INITIAL=false
LOOP=0
while [ $# -gt 0 ]; do
  case "$1" in
    --initial) INITIAL=true ;;
    --days) DAYS="$2"; shift ;;
    --loop) LOOP="$2"; shift ;;
    *) echo "unknown flag: $1" >&2; exit 2 ;;
  esac
  shift
done

sweep() {
  psql "$STAGE2_DB_URL" -Atc "set session_replication_role='replica'; select vpl_janitor($DAYS, $INITIAL);"
}

if [ "$LOOP" -gt 0 ]; then
  while true; do
    echo "$(date '+%Y-%m-%d %H:%M:%S') janitor: $(sweep)"
    sleep "$LOOP"
  done
else
  sweep
fi
