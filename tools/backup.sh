#!/usr/bin/env bash
# A backup of everything this project actually is, in one dated folder.
#
# What it takes:
#   · both repositories, as git bundles (the whole history in one file each)
#   · both working trees as a tarball, minus what can be rebuilt (node_modules, dist)
#   · the private config directory — keys and test accounts — in its own tarball,
#     mode 600, because a backup that holds the keys is not for a shared disk
#   · the published articles, as JSON (the only data that is public)
#
# What it does NOT take: the database. A dump needs the database password, which
# this machine deliberately does not hold; the schema rebuilds from
# src/supabase/migrations, and Supabase keeps its own daily backups of the data.
#
# Usage:  ./tools/backup.sh [destination]         (default ~/backups)
#         ./tools/backup.sh --verify <stamp>      (re-check an existing backup)

set -uo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
REPOS=("$ROOT" "$HOME/terg")
CONFIG="$HOME/.config/vpl"
DEST="${HOME}/backups"

if [ "${1:-}" = "--verify" ]; then
  STAMP="${2:?usage: backup.sh --verify <stamp>}"
  DIR="$DEST/$STAMP"
  [ -d "$DIR" ] || { echo "no such backup: $DIR"; exit 2; }
  echo "verifying $DIR"
  fail=0
  if [ -f "$DIR/checksums.sha256" ]; then
    ( cd "$DIR" && sha256sum -c checksums.sha256 ) || fail=1
  else
    echo "no checksums.sha256"; fail=1
  fi
  for b in "$DIR"/*.bundle; do
    git bundle verify "$b" >/dev/null 2>&1 || { echo "bad bundle: $b"; fail=1; }
  done
  if [ "$fail" = 0 ]; then echo "every file matches its checksum and every bundle is whole"
  else echo "SOMETHING IS WRONG"; fi
  exit "$fail"
fi

[ -n "${1:-}" ] && DEST="$1"
STAMP="$(date +%Y-%m-%d-%H%M)"
DIR="$DEST/$STAMP"
mkdir -p "$DIR" || exit 1

say() { printf '  %s\n' "$*"; }

echo "backup → $DIR"
echo

# ── the histories ────────────────────────────────────────────────────────────
for repo in "${REPOS[@]}"; do
  name="$(basename "$repo")"
  [ -d "$repo/.git" ] || { say "skip $name (no git)"; continue; }
  out="$DIR/$name.bundle"
  if git -C "$repo" bundle create "$out" --all >/dev/null 2>&1; then
    say "$name.bundle  $(du -h "$out" | cut -f1)  at $(git -C "$repo" rev-parse --short HEAD)"
  else
    say "BUNDLE FAILED for $name"
  fi
done

# ── the working trees ────────────────────────────────────────────────────────
EXCLUDES=(--exclude=node_modules --exclude=.git --exclude=dist --exclude=.wrangler
          --exclude=.shots --exclude='*.log' --exclude=.cache --exclude=.vite
          --exclude=.venv --exclude=__pycache__)
for repo in "${REPOS[@]}"; do
  [ -d "$repo" ] || continue
  name="$(basename "$repo")"
  out="$DIR/$name-tree.tar.gz"
  tar czf "$out" -C "$(dirname "$repo")" "${EXCLUDES[@]}" "$name" 2>/dev/null
  say "$name-tree.tar.gz  $(du -h "$out" | cut -f1)  $(tar tzf "$out" 2>/dev/null | wc -l) entries"
done

# ── the keys and the test accounts ───────────────────────────────────────────
if [ -d "$CONFIG" ]; then
  out="$DIR/private-config.tar.gz"
  tar czf "$out" -C "$HOME/.config" vpl 2>/dev/null
  chmod 600 "$out"
  say "private-config.tar.gz  $(du -h "$out" | cut -f1)  holds keys — mode 600, do not share"
fi

# ── the only data that is public ─────────────────────────────────────────────
ANON="$(grep -oE 'eyJ[A-Za-z0-9_.-]{40,}' "$ROOT/src/apps/www/config.local.js" 2>/dev/null | head -1)"
if [ -n "$ANON" ]; then
  if curl -sf -H "apikey: $ANON" -H "Authorization: Bearer $ANON" \
      "https://ebhrjstllsazywbxnbqt.supabase.co/rest/v1/posts?select=*" \
      -o "$DIR/published-posts.json"; then
    say "published-posts.json  $(du -h "$DIR/published-posts.json" | cut -f1)  $(grep -o '"slug"' "$DIR/published-posts.json" | wc -l) articles"
  else
    say "published-posts.json  could not be fetched"
    rm -f "$DIR/published-posts.json"
  fi
fi

# ── what somebody opening this folder has to know ────────────────────────────
cat > "$DIR/MANIFEST.txt" <<MANIFEST
backup of terg / vpl — $STAMP

FILES
  vpl.bundle, terg.bundle     the full history of both repositories; restore with
                              git clone vpl.bundle vpl
  vpl-tree.tar.gz             the files as they were, minus node_modules and dist
  terg-tree.tar.gz            (the front door, www.terg.hr)
  private-config.tar.gz       ~/.config/vpl — keys, test accounts. MODE 600.
                              restore by untarring into ~/.config
  published-posts.json        the articles that are live, from the posts table
  checksums.sha256            sha256 of the above

NOT IN HERE
  the database. A dump needs the database password, and this machine does not
  hold one on purpose. The schema rebuilds from src/supabase/migrations in the
  repository; Supabase itself keeps daily backups of the data.

CHECK IT LATER
  ./tools/backup.sh --verify $STAMP

RESTORE
  git clone $DIR/vpl.bundle vpl && cd vpl && ./src/tools/stage.sh --check
  tar xzf $DIR/private-config.tar.gz -C ~/.config
MANIFEST

( cd "$DIR" && sha256sum *.bundle *.tar.gz *.json 2>/dev/null > checksums.sha256 )
say "checksums.sha256"

echo
echo "total $(du -sh "$DIR" | cut -f1) — disk now $(df -h "$HOME" | awk 'NR==2{print $5" used, "$4" free"}')"
