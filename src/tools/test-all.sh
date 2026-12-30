#!/usr/bin/env bash
# Everything, in the order a launch should be checked.
#
#   ./src/tools/test-all.sh
#   VPL_PROD=1 ./src/tools/test-all.sh      # the same suites against the deployments
#
# Local mode expects the eight local servers to be up (they are started for you if
# they are not: `./src/serve <app>` on its own port, then killed on the way out).
# Nothing here spends a model key except where a suite says so in its own header,
# and `vp-check` uses its own ledger account rather than a real credit.
set -uo pipefail
root="$(cd "$(dirname "$0")/../.." && pwd)"
cd "$root"

PROD=${VPL_PROD:-0}
PORTS=(vn=8102 vi=8100 vr=8101 vz=8103 vd=8104 vc=8105 vp=8106 va=8107 vf=8109 vpl=8110 vm=8111)
declare -A PORT
for p in "${PORTS[@]}"; do PORT[${p%%=*}]=${p#*=}; done

started=()
cleanup() { for pid in "${started[@]:-}"; do kill "$pid" 2>/dev/null || true; done; }
trap cleanup EXIT

# the suites sign in as the agent account; the password lives outside the repo
# and so does anything else a test needs, in ~/.config/vpl/test.env
[ -f "$HOME/.config/vpl/test.env" ] && set -a && . "$HOME/.config/vpl/test.env" && set +a

# A slower machine is not a broken app: VPL_ACTION_TIMEOUT raises Playwright's
# 30 s action ceiling for every walk (see src/apps/vn/test/_timeout.mjs).
if [ -n "${VPL_ACTION_TIMEOUT:-}" ]; then
  export NODE_OPTIONS="${NODE_OPTIONS:-} --import file://$root/src/apps/vn/test/_timeout.mjs"
fi

if [ "$PROD" != "1" ]; then
  for app in vn vi vr vz vd vc vp va vf vpl vm; do
    if ! curl -sf -o /dev/null "http://127.0.0.1:${PORT[$app]}/"; then
      PORT="${PORT[$app]}" OAUTH_PORT=0 ./src/serve "$app" >"/tmp/test-all-$app.log" 2>&1 &
      started+=($!)
      echo "started $app on ${PORT[$app]}"
    fi
    # a server that answers "connection refused" is not a server yet; a suite that
    # starts too early reports a TimeoutError, which reads like a broken app
    for _ in $(seq 1 60); do
      curl -sf -o /dev/null "http://127.0.0.1:${PORT[$app]}/" && break
      sleep 0.5
    done
  done
fi

pass=0; fail=0; skip=0; skipped=(); failed=()
# ── running a group ──────────────────────────────────────────────────
# Each group is a process: a browser walk, a suite, a shell check. Most of them
# are independent — a different app, a different set of rows — and one small
# machine spends most of the twenty-five minutes waiting for a repaint. So they
# run in parallel.
#
# Not all of them are independent. Every suite signs in as the same person, and
# the shell suites write that person's settings; two of them at once is a race,
# not a test. So groups belong to a **lane**, and one lane runs one group at a
# time while lanes run beside each other. Everything touching a given app is one
# lane, so a bin test cannot delete the note a markdown test is reading.
PARALLEL=${VPL_JOBS:-4}
JOBDIR=$(mktemp -d)
LANE=main
SEQ=0
cleanup_jobs() {
  # VPL_KEEP=1 leaves the logs in place: when a group fails in a lane, the reason
  # is in its log, and the temp dir is otherwise gone by the time you look
  if [ "${VPL_KEEP:-0}" = 1 ]; then echo "logs: $JOBDIR"; return; fi
  rm -rf "$JOBDIR"
}
trap 'cleanup; cleanup_jobs' EXIT

slug() { printf '%s' "$1" | tr -cs 'a-zA-Z0-9' '-' | cut -c1-60; }
lane() { LANE="$1"; }

# one group, run for real: its own log, its own exit code, no shared file
run_now() {                  # run_now "<label>" <command…>
  local label="$1"; shift
  local log="$JOBDIR/$(slug "$label").log"
  ( "$@" ) >"$log" 2>&1
  local code=$?
  # 78 is EX_CONFIG: the suite did not run because no account was set. It is
  # neither a pass nor a failure, and it must never be counted as a pass.
  printf '%s' "$code" > "$JOBDIR/$(slug "$label").code"
  return $code
}

run() {                       # queue a group in the current lane
  local label="$1"; shift
  if [ "$PARALLEL" = 1 ] || [ "${FORCE:-0}" = 1 ]; then
    printf '\n\033[1m%s\033[0m\n' "$label"
    local one="$JOBDIR/$(slug "$label").log"
    run_now "$label" "$@" || true
    local code; code=$(cat "$JOBDIR/$(slug "$label").code" 2>/dev/null || echo 1)
    # one lane gets the same second chance the lanes do: a single flaky walk
    # should not fail a gate of ninety-six (only the force=1 shell checks skip it)
    if [ "$code" != 0 ] && [ "$code" != 78 ] && [ "${FORCE:-0}" != 1 ]; then
      cp "$one" "$one.first" 2>/dev/null || true
      echo "   — failed once; retrying (a slow neighbour looks exactly like a break)"
      run_now "$label" "$@" || true
      code=$(cat "$JOBDIR/$(slug "$label").code" 2>/dev/null || echo 1)
      if [ "$code" = 0 ]; then
        echo "   — passed on the retry"
        tail -n 12 "$one" 2>/dev/null || true
      else
        echo "   — the retry failed too; its own tail:"
        tail -n 12 "$one" 2>/dev/null || true
        echo "   — every FAIL line of the retry:"
        grep -E '^ *FAIL' "$one" 2>/dev/null | head -n 20 || true
        echo "   — first attempt:"
        tail -n 12 "$one.first" 2>/dev/null || true
        grep -E '^ *FAIL' "$one.first" 2>/dev/null | head -n 20 || true
      fi
    else
      tail -n 12 "$one" 2>/dev/null || true
      [ "$code" = 0 ] || { echo "   — every FAIL line:"; grep -E '^ *FAIL' "$one" 2>/dev/null | head -n 20 || true; }
    fi
    tally "$label" "$code"
    return
  fi
  SEQ=$((SEQ + 1))
  mkdir -p "$JOBDIR/$LANE"
  local n; n=$(printf '%03d' "$SEQ")
  printf '%s' "$label" > "$JOBDIR/$LANE/$n.label"
  printf '%s' "$PWD" > "$JOBDIR/$LANE/$n.dir"
  printf '%q ' "$@" > "$JOBDIR/$LANE/$n.cmd"     # quoted: a space in an argument replays exactly
  echo "$LANE" >> "$JOBDIR/lanes"
}

tally() {                     # tally "<label>" <exit code>
  local label="$1" code="$2"
  if [ "$code" = 0 ]; then pass=$((pass + 1)); return; fi
  if [ "$code" = 78 ]; then
    skip=$((skip + 1)); skipped+=("$label")
    printf '   — skipped: not configured (exit 78)\n'
    return
  fi
  fail=$((fail + 1)); failed+=("$label")
}

# one lane: its groups, in the order they were asked, one at a time
run_lane() {
  local l="$1" file
  for file in "$JOBDIR/$l"/*.cmd; do
    [ -e "$file" ] || continue
    (
      cd "$(cat "${file%.cmd}.dir")" || exit 1
      eval "$(cat "$file")" >"${file%.cmd}.log" 2>&1
      printf '%s' "$?" > "${file%.cmd}.code"
    )
  done
}

flush_jobs() {
  [ "$PARALLEL" = 1 ] && return
  [ ! -f "$JOBDIR/lanes" ] && return
  local lanes; lanes=$(sort -u "$JOBDIR/lanes")
  local count; count=$(echo "$lanes" | wc -l)
  printf '\n\033[1m%s\033[0m\n' "running $SEQ groups in $count lanes, $PARALLEL lanes at a time"

  local l
  for l in $lanes; do
    run_lane "$l" &
    while [ "$(jobs -rp | wc -l)" -ge "$PARALLEL" ]; do wait -n 2>/dev/null || break; done
  done
  wait

  # reported in the order they were queued, so the reading is the same as before
  local file label code
  for file in $(ls "$JOBDIR"/*/*.label | sort -t/ -k4,4n 2>/dev/null); do
    [ -e "$file" ] || continue
    label=$(cat "$file"); code=$(cat "${file%.label}.code" 2>/dev/null || echo 1)
    [ "$code" = 0 ] || echo "$(basename "$(dirname "$file")")|$label|$code" >> "$JOBDIR/failed"
  done

  # print every group's tail as before, in the order queued
  for file in "$JOBDIR"/*/*.label; do
    [ -e "$file" ] || continue
    printf '%s' "$(cat "$file")" >> "$JOBDIR/order"
    printf '\n' >> "$JOBDIR/order"
    printf '%s' "$(basename "$(dirname "$file")")" >> "$JOBDIR/order_lane"
    printf '\n' >> "$JOBDIR/order_lane"
  done

  local i=0 orderfile
  while read -r orderfile; do :; done < /dev/null
  # simple and ordered: walk the numeric order across lanes
  for i in $(seq 1 "$SEQ"); do
    n=$(printf '%03d' "$i")
    for file in "$JOBDIR"/*/"$n".label; do
      [ -e "$file" ] || continue
      label=$(cat "$file"); code=$(cat "${file%.label}.code" 2>/dev/null || echo 1)
      printf '\n\033[1m%s\033[0m\n' "$label"
      if [ "$code" = 0 ]; then
        tail -n 3 "${file%.label}.log" 2>/dev/null || true
      else
        echo "   — failed once; retrying (a slow neighbour looks exactly like a break)"
        if ( cd "$(cat "${file%.label}.dir")" && eval "$(cat "${file%.label}.cmd")" ) >"${file%.label}.retry.log" 2>&1; then
          code=0; echo "   — passed on the retry"
          tail -n 12 "${file%.label}.log" 2>/dev/null || true
        else
          code=$?
          echo "   — the retry failed too; its own tail:"
          tail -n 12 "${file%.label}.retry.log" 2>/dev/null || true
          echo "   — every FAIL line of the retry:"
          grep -E '^ *FAIL' "${file%.label}.retry.log" 2>/dev/null | head -n 20 || true
          echo "   — first attempt:"
          tail -n 12 "${file%.label}.log" 2>/dev/null || true
          grep -E '^ *FAIL' "${file%.label}.log" 2>/dev/null | head -n 20 || true
        fi
      fi
      tally "$label" "$code"
    done
  done
}

# ── sweep the gate's own leftovers first ─────────────────────────────
# Every run used to leave a document behind when a walk failed halfway, and the
# suite's account has been used by every run since the gate existed: 788 vr
# documents, almost all named after a test. A list that big draws slowly on a
# runner, and a slow list is a click that lands before its row does. Only rows
# whose title begins with a walk's own name are removed (src/tools/test-data-clean.mjs).
node src/tools/test-data-clean.mjs 2>&1 | tail -1 || true

# ── 0. the shell each app carries is the shell in this repo ─────────
# Eight apps hold a *copy* of src/packages/shell. Edit the shell, forget to stage,
# and every suite below judges the old look and passes. That silence is what this
# line exists to break.
FORCE=1
run "stage (the shell every app carries)" ./src/tools/stage.sh --check

# ── 0b. one version: file, changelog entry, tag ─────────────────────
# A version that lives only in a file is a wish; a tag without a changelog line
# is a mystery. All three, or the gate is not green.
ver=$(cat VERSION 2>/dev/null)
if [[ "${ver:-}" =~ ^(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)$ ]] \
   && grep -q "^## \[$ver\]" CHANGELOG.md \
   && grep -q "badge/version-$ver-" README.md \
   && git tag -l "v$ver" | grep -qx "v$ver"; then
  echo "version: $ver — in VERSION, CHANGELOG.md, README badge, tagged v$ver"
  pass=$((pass+1))
else
  echo "version: FAILED — VERSION='${ver:-}' needs SemVer, a '## [$ver]' entry in CHANGELOG.md, a README badge for it, and the tag v$ver"
  fail=$((fail+1)); failed+=("version")
fi

# ── 1. every file parses ────────────────────────────────────────────
syntax=0
for f in src/apps/*/app.js src/packages/shell/*.js src/apps/*/lib/*.js; do
  node --check "$f" || { echo "syntax: $f"; syntax=1; }
done
[ "$syntax" = 0 ] && { echo "syntax: every script parses"; pass=$((pass+1)); } || { echo "syntax: FAILED"; fail=$((fail+1)); failed+=("syntax"); }

# ── 1b. no key in the history ───────────────────────────────────────
# This repository is public, so a secret in any commit is published the moment
# it lands — and stays published after it is deleted. One second to read every
# blob of every commit, which is why it belongs here and not in a rule.
run "secrets (every commit, every file)" ./src/tools/secrets-check.sh

FORCE=0
lane shell

# ── 2. the shell: chrome, settings, auth ────────────────────────────
if [ "$PROD" = "1" ]; then
  run "chrome (deployments)" env VPL_PROD=1 ./src/tools/test-chrome.sh
else
  run "chrome (all nine)" ./src/tools/test-chrome.sh
fi
run "settings" ./src/tools/test-settings.sh
# the one thing in that dialog nobody had tried: a password change that has to
# actually take, in vn and in an app that does not own the account
# a folder of markdown into the notes and back: the shape has to survive the trip
run "bundle" node src/apps/vn/test/bundle-check.mjs
# a table pasted from a chat used to arrive as one run-on paragraph
run "paste" node src/apps/vn/test/paste-check.mjs
run "password" env APP_URL="http://127.0.0.1:${PORT[vn]}" APP_NAME=vn VPL_DELETE_URL="http://127.0.0.1:${PORT[vn]}" VPL_OTHER_URL="http://127.0.0.1:${PORT[vi]}" node src/apps/vn/test/password-check.mjs
# a shared note is a document, not a fragment: /s/<code> answers server-rendered
# HTML with og: tags, text/markdown to whoever asks, and a real 404 — the Pages
# Function from src/apps/vn/functions/s/, against a faked rpc and no network
run "vn · share link" node src/apps/vn/test/share-link.mjs
# the team list has an owner and a link: read by link (anon), write by an owner only
run "vn · admin" env APP_URL="http://127.0.0.1:${PORT[vn]}" node src/apps/vn/test/admin-check.mjs
# the start page: nine circles, each to its own app, the hub under the hand,
# a phone gets a list — and the agent panel lists the network and opens a box
run "vpl · start" env VPL_URL="http://127.0.0.1:${PORT[vpl]}" node src/apps/vn/test/vpl-check.mjs
# chat: the channels are there, one opens and it has messages
run "vm · chat" env VM_URL="http://127.0.0.1:${PORT[vm]}" node src/apps/vn/test/vm-check.mjs
# ── 3. each app's own suite ─────────────────────────────────────────
cd src/apps/vn/test
lane vn
if [ -n "${VPL_EMAIL:-}" ] && [ -n "${VPL_PASS:-}" ]; then
  run "vn · mode" env PORT="${PORT[vn]}" node mode-check.mjs
  run "vn · markdown" env PORT="${PORT[vn]}" node md-check.mjs
  run "vn · find anything" env APP_URL="http://127.0.0.1:${PORT[vn]}" node find-check.mjs
  run "vn · pending create" env APP_URL="http://127.0.0.1:${PORT[vn]}" node pending-check.mjs
  # what the editor writes down (bold at a word boundary, a list inside a
  # paragraph) and what the zip carries (a leaf, and a parent's own words)
  run "vn · editor round trip" env PORT="${PORT[vn]}" node editor-check.mjs
  run "vn · dock" env PORT="${PORT[vn]}" node dock-check.mjs
  # the bin is a drop target as well as a button, and only a real drag proves
  # the target still takes a note — a moved bin is silent otherwise
  run "vn · drag" env PORT="${PORT[vn]}" node dnd-check.mjs
  run "vn · touch" env PORT="${PORT[vn]}" node touch-check.mjs
  # The tree, the sharing rules and the two transfer buttons were written before
  # the gate existed and have been cited by src/docs/rules.md ever since while
  # nothing ran them: tree-check was failing on a title read before its write.
  run "vn · tree" env PORT="${PORT[vn]}" node tree-check.mjs
  # A click is a read and must wait for nothing: a save held open must not stop
  # the next note from opening, and a note already fetched must cost no request.
  run "vn · a click waits for no save" env PORT="${PORT[vn]}" node click-check.mjs
  # The tree carries a preview, not the notes: opening vn must not fetch every
  # body (1363 KB before this, 63 KB on the wire after). The kind of property
  # that quietly undoes itself when somebody adds `body` back to the list.
  run "vn · the tree carries a preview" env PORT="${PORT[vn]}" node payload-check.mjs
  # A visit to a note and back must not rebuild the list. It did: every return
  # painted all 1,250 rows again to reach the same picture, ~12,000 detached
  # nodes per click — which is how one tab reports 3.3 GB with a 3.4 MB heap.
  run "vn · going back does not rebuild the list" env PORT="${PORT[vn]}" node churn-check.mjs
  # Every app that opens something from a rail: a slow answer for A must not
  # paint over B, and clicking the row already open must cost no request. The
  # same shapes were measured across seven apps, not guessed from one.
  run "rail · a slow answer does not take the screen back" node race-check.mjs
  # A model on this computer must be called by the page itself, never through
  # the proxy (where localhost is Cloudflare's machine) and with no key.
  run "vn · a model on this computer is called directly" env PORT="${PORT[vn]}" node local-model-check.mjs
  # A door that refuses must say where it went and stay usable. Cloud Run answers
  # {"status":400,…,"detail":"…DEGRADED function cannot be invoked"} with no
  # `error` key, so the dock used to print the raw body and the person could not
  # see that they had left the model on NVIDIA.
  run "vn · a refusing model says where it went" env PORT="${PORT[vn]}" node ai-fail-check.mjs
  run "vn · sharing" env PORT="${PORT[vn]}" node share-check.mjs
  # A grant addressed to you is yours to put aside: removing a shared thing
  # moves only your grant to your bin (restore, or remove the link for good from
  # there); the owner's note is untouched. A stranger can neither bin nor delete
  # somebody else's grant.
  run "vn · a shared note waits in your bin" node leave-check.mjs
  # The tree follows other people's changes: a force button in the bar, a
  # quiet refresh on a click away, and an owner unshare that clears SHARED at
  # once; a deep-linked shared note gets its remove button once shares arrive.
  run "vn · tree refresh and unshare" env PORT="${PORT[vn]}" node refresh-check.mjs
  run "vn · taking it with you" env PORT="${PORT[vn]}" node take-check.mjs
  # end to end as a stranger: two throwaway accounts of its own, its own server on
  # 8099, RLS exercised for real, and it refuses to run against a non-local
  # address unless VPL_ALLOW_REMOTE=1. Nothing here touches the shared account.
  run "vn · end to end" node e2e.mjs
  # plain: no service worker, no caches, no manifest — nothing survives a reload
  # but the session. It serves the app itself on its own port.
  run "vn · plain" node plain.mjs
  for a in vd vc va; do
    run "${a} · dock" env APP="${a}" PORT="${PORT[$a]}" node dock-apps.mjs
  done
else
  echo "\n\033[1mvn · mode\033[0m\n  skipped: no VPL_EMAIL/VPL_PASS (see ~/.config/vpl/test.env)"
fi
lane vi
run "vi · ideas" env VI_URL="${VI_URL:-http://127.0.0.1:${PORT[vi]}}" node vi-check.mjs
# the product walked with a model in it: explore, select, simulate, and the two
# stages that used to spend a call asking an empty question
run "vi · the funnel, with a model" env VI_URL="${VI_URL:-http://127.0.0.1:${PORT[vi]}}" node vi-flow.mjs
# a funnel handed to somebody with no account, and one taken home signed in
run "vi · a link is not a grant" env VI_URL="${VI_URL:-http://127.0.0.1:${PORT[vi]}}" node vi-share.mjs
run "vi · a shared funnel waits in your bin" env APP=vi VI_URL="${VI_URL:-http://127.0.0.1:${PORT[vi]}}" node rail-share-bin.mjs
run "vi · taking it with you" env VI_URL="${VI_URL:-http://127.0.0.1:${PORT[vi]}}" node vi-take.mjs
# The balloon and the evidence. This used to need a real search key and so sat
# outside the gate, where a check that cannot run is a check that is not running.
# Both doors are answered by a route now (see the suite's header), so the path is
# the thing under test and nothing is spent. With VPL_SEARCH_KEY set the same
# suite runs against the live provider instead.
run "vi · the balloon, with evidence" env VI_URL="${VI_URL:-http://127.0.0.1:${PORT[vi]}}" node vi-ai.mjs
lane vr
run "vr · requirements" env VR_URL="${VR_URL:-http://127.0.0.1:${PORT[vr]}}" node vr-check.mjs
run "vr · a link is not a grant" env VR_URL="${VR_URL:-http://127.0.0.1:${PORT[vr]}}" node vr-share.mjs
run "vr · a pasted table" env VR_URL="${VR_URL:-http://127.0.0.1:${PORT[vr]}}" node vr-paste.mjs
# one row of its own in vpl_ai, so this shares the `keys` lane with the rest of
# the account-key work (see below). a fake proxy, no spend.
lane keys
run "vr · the model proposes" env VR_URL="${VR_URL:-http://127.0.0.1:${PORT[vr]}}" node vr-ai.mjs
lane vz
run "vz · dictionary" env VZ_URL="${VZ_URL:-http://127.0.0.1:${PORT[vz]}}" node vz-check.mjs
run "vz · a shared dictionary waits in your bin" env APP=vz VZ_URL="${VZ_URL:-http://127.0.0.1:${PORT[vz]}}" node rail-share-bin.mjs
lane vd
run "vd · documents" env VD_URL="${VD_URL:-http://127.0.0.1:${PORT[vd]}}" node vd-check.mjs
run "vd · a shared job waits in your bin" env VD_URL="${VD_URL:-http://127.0.0.1:${PORT[vd]}}" node desk-share-bin.mjs
lane vc
run "vc · compliance" env VC_URL="${VC_URL:-http://127.0.0.1:${PORT[vc]}}" node vc-check.mjs
run "vc · library" env VC_URL="${VC_URL:-http://127.0.0.1:${PORT[vc]}}" node vc-lib.mjs
run "vc · batch" env VC_URL="${VC_URL:-http://127.0.0.1:${PORT[vc]}}" node vc-batch.mjs
lane vp
run "vp · keys & codes" env VP_URL="${VP_URL:-http://127.0.0.1:${PORT[vp]}}" node vp-check.mjs
lane va
run "va · desk + drawing + hand-off" node va-check.mjs
# files. The one thing it does that vd deliberately refuses: a public link
# reaches the bytes, without an account — and reaches nothing else.
lane vf
run "vf · files" env VF_URL="${VF_URL:-http://127.0.0.1:${PORT[vf]}}" node vf-check.mjs
for a in vn vi vr vz vd vc va vf; do
  lane "$a-bin"
  run "${a} · bin" env APP="${a}" PORT="${PORT[$a]}" node bin-check.mjs
done
# the rail is where the work is chosen, and its width is the person's: one grip,
# a remembered width, the arrow keys, and no grip at all on a phone
for a in vn vi vr vz vd vc va vf; do
  lane "$a-rail"
  run "${a} · the rail's edge" env APP="${a}" PORT="${PORT[$a]}" node rail-check.mjs
done
# the surface an agent uses: a token is a person, a bin is a column, an owner
# is not a field. no browser at all.
lane api
run "api · the agent's surface" node api-check.mjs
run "mcp · the same API as tools" node mcp-check.mjs
# The account's model key is one row (vpl_ai, one per person), so every suite that
# arranges it — save, adopt, remove — belongs to one lane. They ran in two lanes
# and erased each other's setup, which read as "the key does not follow you".
lane keys
run "account · the key follows the person" node account-key-check.mjs
# the same row from the buttons' side: save to the account, adopt on another
# origin, remove, forget, and the table shut to an anon key
run "account · the buttons on the key" env VD_URL="${VD_URL:-http://127.0.0.1:${PORT[vd]}}" VR_URL="${VR_URL:-http://127.0.0.1:${PORT[vr]}}" node key-check.mjs
lane va
run "va · canvas" node va-canvas.mjs
lane va
run "va · hand-off" node va-handoff.mjs

# ── 3b. the authorization grid, from the other laptop ─────────────────
# Six apps, two roles, a third account that must see nothing. The grid walks
# every cell; the confirmations walk the seven findings one at a time, so a
# regression says which one came back. Both exit 78 without the accounts.
# C7/VP-4 (a door is a relay with a bound, not a lock) and C8 (the policy every
# page carries) — no network, one browser walk per app
lane security
run "doors · four refusals + the bound" node door-check.mjs
# the door's own logic with both sides faked: no network, no spend
run "doors · the proxy, without spending" node vp-proxy.mjs
# a vp_ key needs its caller's Origin to survive the relay; one app lost it
run "doors · the relay carries the Origin" node relay-check.mjs
run "csp · the policy, in all eight" node csp-check.mjs
# VC-3: /fetch follows a redirect only after checking where it goes
run "fetch · the redirect walk" node fetch-check.mjs
run "authz · the grid" node authz-matrix.mjs
run "authz · one proof per finding" node authz-confirm.mjs
# the rail shows what I own and what somebody gave me in one column, so the two
# must not look alike — and a shared row must not carry a ✕ it cannot use
run "shared · the word on a rail that is not mine" node shared-rail-check.mjs

# A box that is shorter than its own text, while its overflow says "hide", is a
# row nobody can read. The reader's chapter list was 143 rows of ten pixels for
# a whole release; this asks the question of every page in all eight. The list
# is stuffed with a hundred rows first, because a list that fits never squeezes.
run "clip · no box shorter than its own text" node clip-check.mjs

# ── 3c. the security regressions, one per finding that crossed a line ─
# These are not the audit: they are the four questions a person may ask again
# after any change — may an editor start a machine, may an editor take a row,
# may a stranger read the codes, may a note carry a way in.
lane va
run "va · who may queue" env VA_URL="${VA_URL:-http://127.0.0.1:${PORT[va]}}" node va-sec.mjs
lane vd
run "vd · a row is not a field" env VD_URL="${VD_URL:-http://127.0.0.1:${PORT[vd]}}" node owner-guard.mjs

# ── 4. the floor under every control, in all nine ────────────────────
for app in vn vi vr vz vd vc vp va vf; do
  if [ "$PROD" = "1" ]; then
    case "$app" in
      vn) url="${VN_PROD_URL:-https://vpl.pages.dev}" ;;
      *) url="${PROD_URL_PREFIX:-https://vpl}-$app.pages.dev" ;;
    esac
    lane "ux-$app"
    run "ux · $app" env VPL_PROD=1 APP_URL="$url" APP_NAME="$app" node ux-sniff.mjs
  else
    lane "ux-$app"
  run "ux · $app" env APP_URL="http://127.0.0.1:${PORT[$app]}" APP_NAME="$app" node ux-sniff.mjs
  fi
done

flush_jobs

printf '\n\033[1m%s\033[0m\n' "── summary ──────────────────────────────────"
echo "  $pass passed, $fail failed, $skip skipped"
for f in "${failed[@]:-}"; do [ -n "$f" ] && echo "  FAILED: $f"; done
for s in "${skipped[@]:-}"; do [ -n "$s" ] && echo "  SKIPPED: $s (no account — see ~/.config/vpl/test.env)"; done
# A skip is not a pass. The run is only green when nothing was skipped and
# nothing failed; VPL_ALLOW_ANON=1 says "I know, I only want the anon suites".
[ "$fail" = 0 ] || exit 1
if [ "$skip" != 0 ] && [ "${VPL_ALLOW_ANON:-}" != "1" ]; then
  echo "  (nothing is green here: $skip group(s) never ran)"
  exit 1
fi
