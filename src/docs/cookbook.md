# Cookbook — how to do the thing

Recipes, not essays. Each one is the whole job: the files, the commands, and the
proof. `AGENTS.md` has the rules; `src/docs/rules.md` has the reasons.

Everything assumes you are in the repository root:

```bash
cd /home/vergovic/vpl
```

---

## Run one app locally

```bash
PORT=8104 ./src/serve vd              # no-store headers; stage.sh runs for you
```

Ports are `vn 8102`, `vi 8100`, `vr 8101`, `vz 8103`, `vd 8104`, `vc 8105`,
`vp 8106`, `va 8107`, `vf 8109`. The app needs `src/apps/vd/config.local.js` (copy
`config.example.js`) with the Supabase URL and anon key. Without it the page
loads and the gate says so.

## Change the shared look and get it into all nine apps

```bash
$EDITOR src/packages/shell/tokens.css
for a in vn vi vr vz vd vc vp va vf; do ./src/tools/stage.sh "$a"; done
./src/tools/stage.sh --check                       # must print "carries the current shell"
```

`stage.sh --check` is the whole point: without it, nine apps keep a copy of the
old look and every suite judges the old look and passes.

## Share a function between the apps instead of copying it

The suite's data layer is `src/packages/shell/db.js` — `client`, `pages`, the
whole auth block, `setAccount`, `sharesKit({ table, readRpc, roleRpc, empty })`,
`projectsKit({ prefix, select, title })` (the list, bin, restore, create,
update and delete of a `*_projects` table) and
`deskKit({ prefix, select, title, template, targets })` (the job, its inputs,
runs, outputs, bucket and `copyToMe`). The screen side is
`src/packages/shell/ui.js` — `$`, `esc`, `toast`, `msg`, `applyTheme`,
`debounce`, `lowerField`, `toAuthEmail`, `displayName`, `wireGate`, `wireAuth`,
`wireAi`, `mountShareDialog` (which writes the share dialog's own markup).
`src/packages/shell/gate.js` is the sign-in form's markup: every page keeps an
empty `<section id="gate">` and a `<script type="module" src="vendor/gate.js">`
before `app.js`; the name and the word come from the page's title. The job-desk
screen is
`src/packages/shell/desk.js` — `deskScreen({ S, db, app, screen, shell, hooks })`
and `renderDesk()`: the shell writes the desk's body markup (bar, rail, two
sides, welcome, input dialog) into `#app` from the app's `screen` options
before the app wires anything, so a desk page keeps only its head and three
script tags; `vc` keeps its static check markup (`renderDesk` leaves a
non-empty `#app` alone). `src/packages/shell/jobdesk.js` —
`jobDesk({ S, db, engine: () => engine, hooks })`
returns the inputs pile, the bin, the guest page and the dock's context. It is staged into `vendor/db.js`
like the rest of the shell; an app's `lib/db.js` imports from `../vendor/db.js`
and keeps only what is its own (column lists, prefix, its own sections).

```bash
$EDITOR src/packages/shell/db.js
for a in vn vi vr vz vd vc vp va vf; do ./src/tools/stage.sh "$a"; done
./src/tools/stage.sh --check
```

A new shared file has to be listed in `stage.sh`'s `--check` case too, or the
copy can go stale without a red line (`gate.js` is there now). Checked today:
all nine apps take client, pages and the auth block from `vendor/db.js`; `vd`,
`vc` and `va` also use `deskKit`/`desk.js`; `vi`, `vz` and `vr` use
`projectsKit`; `vi`, `vr` and `vz` still carry their own sharing wiring and
their share dialog's markup.

## Add a table to an app

```bash
# 1. the migration — numbered, re-runnable, prefixed with the app
$EDITOR src/supabase/migrations/20261223000000_vd_sections.sql

# 2. the CLI root is a separate tree; it wants the file symlinked in
cd /home/vergovic/vixen/supabase
ln -sf /home/vergovic/vpl/src/supabase/migrations/20261223000000_vd_sections.sql \
       migrations/20261223000000_vd_sections.sql
npx supabase db push --remote --yes

# 3. the app reads it through its own lib/db.js — never through another app's
```

The symlink name must be exactly `<timestamp>_<name>.sql`. A policy written
`create policy … for insert … as restrictive` is a syntax error (`as restrictive`
comes *before* `for`) and only the push will tell you.

A migration for an existing app always:

- `create table if not exists public.vd_sections ( … )`
- `alter table public.vd_sections enable row level security;`
- four policies: owner all, share-view select, share-edit write — the same shape
  as the app's neighbours in `src/supabase/migrations/`
- `deleted_at timestamptz` if a person can lose a row (see *Add a bin*)

## Add a field to a table that already has rows

One migration, four statements, in this order: `add column … default … not null`
(a default rewrites nothing), backfill if needed, add the index, then let the app
read it. Never make a column `not null` without a default while rows exist.

## Add a tab to the settings dialog

`src/packages/shell/settings.js` renders the tabs. A tab is one entry in the
`set-tabs` row and one `case` in the panel painter — and the dialog must not
change height when the tab changes (`settings-check` measures this).

```js
// src/packages/shell/settings.js, in the tab row:
<button type="button" role="tab" data-tab="you">you</button>
// and in the painter: the `you` case writes the account line, then calls
// void paintAccount() on open — not on mount
```

Then `./src/tools/stage.sh <app>` for every app that carries the shell (nine now) and `./src/tools/test-settings.sh`.

## Add a bin to a new app

The bin is a shape, not a feature. Copy the shape from `src/apps/vc`:

1. A migration: `deleted_at timestamptz` on the rows that can be lost.
2. `src/apps/<app>/lib/db.js`: `binRow(id)`, `restoreRow(id)`, `purgeRow(id)`,
   `listBin(' <app>_artifacts?deleted_at=not.is.null')`.
3. `index.html`: a chip in the rail's head —
   `<button id="btn-bin" class="job-bin" hidden><span class="bin-mark" aria-hidden="true">🗑️</span><span class="bin-word">inputs</span><span id="bin-count"></span></button>`
   and `<div id="bin-banner" class="bin-banner" hidden>` with a title, a
   `#bin-banner-note`, and `#btn-bin-empty` inside it. The mark is a **pictograph**
   in `.bin-mark` (🗑️ for a bin, 📥 for import) and the word is never optional:
   two bins with no words are a puzzle. `bin-check` asserts both.
4. `app.js`: `paintBin()` sets `hidden`/`.on`/`aria-pressed`/title, the count,
   the banner sentence with the app's noun, and hides *empty all* unless open.
5. The row's ✕ calls `binRow`, never `delete`.
6. `src/apps/vn/test/bin-check.mjs`: add the app to `SPECS` — the five shape
   assertions are already generic.

Proof: `APP=<app> PORT=<port> node src/apps/vn/test/bin-check.mjs` → 26/26
(the chip assertions — never narrower than its own word, carries a pictograph —
run for every app, not per-app).

### Make a shared row wait in the bin too

A shared row is somebody else's thing, so its remove cannot be an update to that
row. Give the grant table `binned_at timestamptz` and one security-definer
function `<prefix>_share_bin(p_target uuid, p_binned boolean default true)` that
updates only the grant addressed to `auth.jwt()->>'email'` (see
`20261231000500_a_shared_thing_can_wait_in_your_bin.sql`). The app calls it through
`binShare` (`projectsKit` / `deskKit`) or an app-local wrapper; the bin lists both
my deleted rows and my binned grants, restore clears `binned_at`, and ✕ in the bin
calls `leaveShare` to delete only my grant. Never add a general UPDATE policy for
addressees. Proof: `leave-check` (vn), `rail-share-bin` (vi, vz), `desk-share-bin`
(vd), and `vf-check`.

## Do something as a person, without the browser

The API is the apps' own API: Supabase REST with the person's token, so
row-level security decides exactly as it does in the page. `src/docs/api.md` is the
reference; this is the shortest path through it.

```bash
node src/tools/vpl-api.mjs login you@example.com        # token cached for an hour
node src/tools/vpl-api.mjs me                           # who, and what each app holds

node src/tools/vpl-api.mjs get vr_reqs 'select=id,title&limit=5'
node src/tools/vpl-api.mjs post vn_notes '{"title":"a note","body":"text\n"}'
node src/tools/vpl-api.mjs patch vn_notes 'id=eq.<uuid>' '{"deleted_at":null}'   # out of the bin
node src/tools/vpl-api.mjs delete vn_notes 'id=eq.<uuid>'                        # for good
```

Three things that catch a first attempt:

- **`user_id` is in the body**, not a default — the tool fills it, raw HTTP must send it.
- **A patch or a delete without a filter is refused by the tool**, because it
  would write or take every row the person owns.
- **`403 permission denied … GRANT UPDATE`** on a `user_id` patch is the
  owner-field guard, not a missing grant. Copy the row instead.

Proof: `node src/apps/vn/test/api-check.mjs` → 18/18, no browser.

## Add a door to the proxy

```bash
$EDITOR src/apps/api/functions/<door>.js     # export default { async fetch(req) { … } }
$EDITOR src/apps/api/functions/_origins.js   # nothing else changes: one origin list
./src/deploy api
```

Every door has a local twin in `src/serve.py` (that is how a suite runs offline). A
door that fetches somebody else's page is allowed only inside the allow-list in
`fetch.js`, https only, host re-checked after redirects, 3 MB, 15 s.

## Add a tenth app from an existing one

The house way: **one engine, many skins**, and the engine is a *copy*.

```bash
cp -r src/apps/vd src/apps/vx                     # the closest neighbour, not the newest
rm -rf src/apps/vx/vendor                     # a copy of the shell, not a link
# rename in the copy: index.html <title>, app.js imports, style.css accents,
# lib/db.js table prefix vd_ → vx_, config.local.js
./src/tools/stage.sh vx
```

Then: a migration set for `vx_*` (start from the neighbour's and change the
prefix — never write it by hand twice), a Pages project, DNS, a `SPECS` entry in
`bin-check` if it can lose rows, and a document `src/docs/vx.md` that says what it is
and what it deliberately is not. The engine must not learn the app's name: if you
find yourself adding `if (app === 'vx')`, the shape is wrong.

## Add a suite to the gate

```bash
$EDITOR src/apps/vn/test/vx-check.mjs         # suite lives with the others, on purpose
$EDITOR src/tools/test-all.sh                 # one line, inside the account block
```

The suite takes `VX_URL` (or `PORT`), prints `N passed, M failed`, and exits
non-zero on failure. **A group that is not in the list is green by absence** — the
gate is only as honest as its list.

## Deploy

```bash
./src/deploy vd                    # one app: Cloudflare Pages, nothing to build
./src/deploy api                   # the proxy and its doors
for a in vn vi vr vz vd vc vp va vf; do ./src/deploy "$a"; done   # after a shell change
curl -s -o /dev/null -w '%{http_code}\n' https://vd.terg.hr/
```

The shared shell is a staged copy in each app's `vendor/`. A change to `ai.js`,
`api.js`, `db.js`, `desk.js`, `dock.js`, `engine.js`, `gate.js`, `jobdesk.js`,
`notices.js`, `rail.js`, `settings.js`, `theme.js`, `tokens.css`, `ui.js`,
`who.js` or `words.js` needs `stage.sh` for all nine apps and a deploy to all
nine; a change to one app's own code deploys only that app.

A CNAME alone gives 522 until the hostname is attached in the dashboard; per-app
sign-in addresses go in Supabase → Authentication → Redirect URLs, while Site URL
holds exactly one value.

## Back up

```bash
./src/tools/backup.sh              # ~/backups/vpl-YYYY-MM-DD-HHMM.{bundle,tar.gz}
```

Backups contain the repository, never `config.local.js`, `agent.env`,
`test.env`, or a model key.

## When you are stuck

1. `./src/tools/map.sh` — the generated map of tables, ports and suites.
2. `./src/tools/stage.sh --check` — the most common silent break.
3. `src/docs/rules.md` — find the rule you are breaking, then run its proof.
4. `src/docs/evolution_history/doc_01_build-notes.md` — grep for the symptom; the argument is in there.

## "Did the e-mail arrive?"

```
node src/tools/mail.mjs list 5            # the newest five, subject + sender
node src/tools/mail.mjs find confirm      # anything whose subject or sender mentions it
node src/tools/mail.mjs body 383          # one message, plain text (a link is in there)
node src/tools/mail.mjs send a@b.hr "subject" "body…"
```

It needs `MAIL_ACCOUNT` and `MAIL_APP_PASS` (an **app password**, not the account
password — Google refuses the account password for IMAP once 2FA is on, and says
`Application-specific password required`). Without them it looks for the pairs
`mail.account` / `mail.app` in the vz dictionary.

### The whole confirmation loop, in two minutes

Only worth doing with **"Confirm email" on** in the project's auth settings; with
it off, signup signs you in and no letter exists. Use a `+tag` address so the
letter lands in the one inbox and the account is throwaway:

```
# 1. sign up — a confirmed-at-empty user and no session means a letter went out
curl -s -X POST "$SUPABASE_URL/auth/v1/signup" -H "apikey: $ANON" \
  -H 'content-type: application/json' \
  -d '{"email":"terg.tester+vpl1@gmail.com","password":"Confirm-test-2026!"}'

# 2. read it (Supabase sends from noreply@mail.app.supabase.io, HTML only)
node src/tools/mail.mjs find supabase 3

# 3. the letter is HTML, so its text part is empty — pull the href out of it
node src/tools/mail.mjs body <n> | grep -o 'https://[^"]*verify[^"]*'

# 4. open that link in a browser: it 303s to redirect_to (https://vn.terg.hr)
#    with #access_token=… and the app comes up signed in. The token works once;
#    a second click says "that link was already used or has expired".

# 5. tidy up: the account deletes itself, and its auth row with it
node src/tools/vpl-api.mjs login <that address> <password>
node src/tools/vpl-api.mjs rpc vn_delete_my_account '{}'
```

**The two settings this depends on:** *Site URL* = `https://vn.terg.hr` (that is
what `redirect_to` becomes), and *Redirect URLs* must list every app that will
ever send a letter. Built-in SMTP allows only a couple of letters an hour, which
is why the suite runs with confirmation **off** and this is a manual check.
