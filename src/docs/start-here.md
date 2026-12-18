# Start here

For a person — or a model — who arrives with no context. Read this, then
`README.md`, then the one app you were asked to touch. Everything below was true
on 27 Nov 2026 and is checked by the tests named at the end.

**Three documents to read in order, if you have five minutes:** `src/docs/current-deployment.md`
(what exists and the numbers that prove it), `src/docs/reminders.md` (where the
hidden things live and what bites), `src/docs/rules.md` (the rules, each with the
test that holds it).

**Three more, about the work rather than the code:** `src/docs/limitations.md`
(what the suite genuinely cannot do, and why each limit was accepted),
`src/docs/best-practices.md` (how to use it well — including when one account is
the wrong shape and a second account is the right answer), and
`src/docs/lessons_learned.md` (what one reported freeze cost to find, and the
measuring habits that found it).

## What this is

**vpl** (vixen productivity lite) is a suite of very small, independent web
apps that share one login, one database and one look. The success metric is
*lightness*: one repo, one database, one deploy target, zero servers, zero euro
per month. A new app is a folder of plain files, one table with a prefix, one
Cloudflare Pages project.

- **vn** — notes, at <https://vn.<your-domain>> (tree, bins, sharing, agent chat)
- **vi** — an idea funnel, at <https://vi.<your-domain>>: context → ideate → explore →
  select one → simulate. See `src/docs/vi.md`.
- **vr** — requirements, at <https://vr.<your-domain>>: one document is one sheet of
  rows, each a testable sentence, marked must / optional / wish, with proof and
  a glossary. See `src/docs/vr.md`.
- **vz** — zed, a dictionary, at <https://vz.<your-domain>>: a project is a box of
  keys, a value is any text, and a project can be published as a read-only
  service at `/p/<code>`. See `src/docs/vz.md`.
- **vd** — documents, at <https://vd.<your-domain>>: a job is a pile of inputs and one
  document you have to write from them, with the model behind one `generate`
  button. See `src/docs/vd.md`.
- **vc** — compliance, at <https://vc.<your-domain>>: standards and evidence in, a
  verdict per control out, counted above the report. See `src/docs/vc.md`.
- **vp** — keys and codes, at <https://vp.<your-domain>>: one model key saved on the
  account and adopted by every browser; a code is a slip with calls and an
  expiry, redeemed into a key that spends the issuer's model through
  `/vp`. See `src/docs/vp.md`.
- **va** — architecture, at <https://va.<your-domain>>: the pile in, one picture out
  (context, overview, terraform, or a reading of an environment that already
  exists), every answer ending in a **box list** that is only text. Its other
  half is the **agent**: a job is a row and a folder, an agent with its own
  account works the queue, and the desk keeps or drops what comes back. See
  `src/docs/va.md`.
- **settings** — one dialog in every app, built by `src/packages/shell/settings.js`
  (copied, like the rest of the shell): five tabs (`model`, `search`, `key`,
  `theme`), one row of buttons (`test`, `forget`, `save`), and the themes —
  `paper`, `ink`, and vi's `comic`, now available everywhere. See
  `src/docs/settings.md`.
- **api** — the shared proxy at <https://api.<your-domain>>: `/chat` (model calls),
  `/search` (Tavily/Serper evidence) and `/vp` (the door that spends a code's
  issuer key). Model APIs send no CORS headers, so the call leaves from our own
  origin.

There is no bundler, no framework, no build step. `index.html`, `app.js`,
`style.css`, `lib/*.js`, two CDN libraries (supabase-js, DOMPurify), Google Fonts
in `vi`.

## Where things are written down

- `README.md` — the suite, the database, the commands, the rules
- `src/docs/vi.md` — why a funnel, the five stages, the look and why it is not a dashboard
- `src/docs/vr.md` — why a requirements sheet, the three axes, the stable names, the
  proof column, what is deliberately not there
- `src/docs/vz.md` — why a dictionary, the key that ignores case, hidden values as a
  curtain, and the one project switch that makes a service
- `src/docs/vd.md` — the generator's engine, the desk of inputs, and what is
  deliberately not modelled
- `src/docs/vc.md` — two piles, the verdict strip, and why the same engine is worth
  a second screen
- `src/docs/vc-next.md` — what comes next in vc, agreed and not built: the library of
  standards, a link/PDF door, and bulk checks as a queue
- `src/docs/vp.md` — the key of record, codes with calls and an expiry, the door,
  and the service-role key that comes with it
- `src/docs/va.md` — solutioning and infrastructure: the box list that is the truth,
  the small canvas, and the job folder an agent pulls (never a command endpoint)
- `src/docs/bin.md` — the recycle bin: one `deleted_at` column, one block of CSS and
  seven apps; why a delete is undoable and emptying is a second act.
- `src/docs/settings.md` — the one settings dialog: five tabs, test/forget/save, the
  themes, and the three auth bugs it uncovered (a JWT fragment, two tabs sharing
  a session, a logout that left a token behind)
- `src/docs/evolution_history/doc_04_unification-list.md` — the bar, gate texts and share dialog, written down as one
  unification job for later (settings moved out of it and is done)
- `src/docs/evolution_history/doc_01_build-notes.md` — why v2 exists, the gotchas, where Google's redirect URL lives
- `src/docs/evolution_history/doc_03_specification-day-one.md` — the 0-architecture this is built against
- `src/docs/configure.md` — every value you can set, what it defaults to, and the two
  things everybody forgets (the proxy's origin list, Supabase's redirect urls)

**Secrets live outside the repository**, in a 600 file of your own — a project
ref, provider keys, test accounts. `src/tools/test-all.sh` reads the two account
variables from `~/.config/vpl/test.env` if it exists. Nothing in this repository
is a credential, and a suite with none prints what it wanted and exits 0.

## The rules that are not style choices

1. **One table per app, prefixed.** `vn_notes`, `vn_shares`, `vi_projects`,
   `vi_ideas`, `vi_shares`, `vr_projects`, `vr_reqs`, `vr_terms`, `vr_shares`,
   `vr_themes`, `vr_vocab`, `vr_log`, `vz_projects`, `vz_pairs`, `vz_shares`,
   `vd_projects`, `vd_artifacts`, `vd_runs`, `vd_outputs`, `vd_shares`,
   `vc_projects`, `vc_artifacts`, `vc_runs`, `vc_outputs`, `vc_shares`,
   `vp_codes`, `vp_keys`, `vp_charges`, and the one row that is deliberately not
   per app: **`vpl_ai`**, the key of record, a person's own model key that every
   app may read and nobody else can. An app never writes into another app's
   table. `vpl_prefix_check()` guards the convention.
2. **Migrations are numbered and re-runnable.** A schema change is a new file in
   `src/supabase/migrations/`, pushed with
   `cd src/supabase && npx supabase db push --remote`. The file name must start with
   its timestamp or `db push` skips it silently. Never edit an applied migration.
3. **Row level security is the lock**, not the anon key: every table is owner-only
   unless a share row says otherwise.
4. **No cross-app writes.** A parked idea becomes a note only by copy-paste.
5. **Never delete by content — only by id.** Same for notes and ideas.
6. **Plain text out of models.** Prompts ask for it, `plain()` strips markdown
   anyway, and nothing a model says lands in a field until a person presses *use
   it* — the balloon rule.
7. **Colour is never the only signal** (every stop has number + word + icon) and
   **typed text is never centred**.
8. **Independence beats sharing.** Each app ships its own copy of the shared shell
   (`src/packages/shell` → `src/apps/<app>/vendor/`), never a link back into the repo.

## Commands

```bash
./src/serve vn                 # http://127.0.0.1:8099
PORT=8100 ./src/serve vi       # vi needs its own port; 8099 is vn
./src/deploy vn | vi | vr | vz | api   # stage → upload to Cloudflare Pages
./src/tools/stage.sh vi        # copy src/packages/shell into src/apps/vi/vendor
```

`deploy` ships only what a browser asks for: `index.html`, `app.js`, `style.css`,
`prompts.js`, `config.local.js`, `_headers`, and the `lib/ icons/ vendor/
functions/` folders. **Anything else at the app root does not ship** and prints
`note: not shipped from the app root: …`. A missing module then looks like a bug
in the app, not like a deploy mistake.

### The bucket

`vr` keeps one attachment per row in a private Supabase Storage bucket called
**`vr-files`**. It is created by the migration, not by the dashboard
(`insert into storage.buckets … file_size_limit = 2097152`), because a bucket
nobody can recreate is a bucket that exists on one machine.

The rules that make it safe are in `20261127000000_vr_files.sql`:
`vr_can_read(project)` / `vr_can_edit(project)` are the same questions the
tables ask, and `vr_path_project(name)` reads the document id out of
`<project>/<row>/<stamp>-<name>` without ever raising on a stray object. A file
is reached through a signed url asked for at the moment somebody opens it.

If you delete an account, its rows go but its files stay in the bucket: the
storage API is the only way to remove the bytes, and `vpl_delete_my_account()`
is SQL. A bucket sweep is a dashboard job; it is the one promise the suite does
not keep on its own.

### The published service

`vz` is the only app with a second promise beside sharing: a published project
answers anyone at `GET /p/<code>` (JSON map) and `GET /p/<code>/<key>`
(`text/plain`, `404` for a key that is not there). Two Pages Functions in
`src/apps/vz/functions/p/` call the RPC `vz_read_public` with the anon key — no
server, and `*` on CORS on purpose. Publishing sends every value, hidden ones
included; the checkbox says that once, in the dialog, because the alternative
would be a service that quietly serves half a configuration.

## Tests

Playwright lives in `src/apps/vn/test/node_modules`; run everything from
`src/apps/vn/test`. The suites sign in as two accounts of your own project, from
`VPL_EMAIL` / `VPL_PASS` and `VPL_GUEST_EMAIL` / `VPL_GUEST_PASS` (see
`src/docs/configure.md`).

```bash
VI_URL=http://127.0.0.1:8100 node vi-check.mjs       # funnel, 20 checks
VI_URL=http://127.0.0.1:8100 node vi-ai.mjs         # balloons, both doors mocked, 14 checks
VI_URL=http://127.0.0.1:8100 node vi-share.mjs       # sharing, 12 checks
node take-check.mjs                                 # copy markdown into my notes, 12
node vi-take.mjs                                    # copy a funnel home, 16
VR_URL=http://127.0.0.1:8101 node vr-check.mjs      # sheet, 60 checks
VR_URL=http://127.0.0.1:8101 node vr-paste.mjs      # spreadsheet, 11 checks
VR_URL=http://127.0.0.1:8101 node vr-ai.mjs         # model proposals, 21 checks
VR_URL=http://127.0.0.1:8101 node vr-share.mjs      # sharing, the refusal, the copy, the shared bin, 42 checks
VZ_URL=http://127.0.0.1:8103 node vz-check.mjs      # dictionary, bin, guest, the service, phone, 56 checks
APP=vi VI_URL=http://127.0.0.1:8100 node rail-share-bin.mjs  # shared funnel waits in your bin, 16
APP=vz VZ_URL=http://127.0.0.1:8103 node rail-share-bin.mjs  # shared dictionary waits in your bin, 16
VD_URL=http://127.0.0.1:8104 node desk-share-bin.mjs         # shared job waits in your bin, 17
node leave-check.mjs                                 # shared note -> bin -> restore -> link gone, 23
node va-check.mjs                                   # architecture desk, 50 checks
node va-canvas.mjs                                  # the box list drawn, 21 checks
node va-handoff.mjs                                 # a job to an agent and back, 21 checks
node settings-check.mjs                             # one dialog: tabs, save, test, theme, 30
node auth-check.mjs                                 # two tabs, one storage, a real logout, 11
./src/tools/test-settings.sh                            # both, in every app that has them
./src/tools/test-settings.sh VPL_PROD=1                 # the same against the deployments
node chrome-check.mjs                               # bar, name, gear, dock, 49
./src/tools/test-chrome.sh                              # all nine apps
VPL_PROD=1 ./src/tools/test-chrome.sh                   # the same against the deployments
node ux-sniff.mjs                                   # tap targets, tiny type, sideways scroll, 0

../../src/tools/test-all.sh                            # all of it, one command
VPL_PROD=1 ../../src/tools/test-all.sh                 # all of it, against the deployments
VPL_PROD=1 node ux-sniff.mjs                        # the same against the deployments
VPL_MODEL_URL=… VPL_MODEL_KEY=… VPL_MODEL=… node vi-real.mjs "project title"
```

`vi-check` and `vi-ai` clean up after themselves (the project they create is
deleted at the end). `vi-real.mjs` is a real model pass through an existing
project and keeps every answer in `/tmp/model-*.txt`. `vz-check` does the same:
it deletes the project it made and the copy a guest took of it.

## Backup and the tag

`./src/tools/backup.sh` writes two files into `~/backups` (or `VPL_BACKUP_DIR`): a
**git bundle** — a full clone in one file — and a tarball of the tree. Keys stay
out on purpose; `config.local.js`, `agent.env` and anything matching `*.env` are
excluded, because a backup of the code is not a backup of the secrets.

The first-day snapshots were tagged **`v1.0-suite`** … `v1.5.1-editor` (eight
apps, the engine, the agent, the vp door) and kept in the history as they were.
Since **0.1.0** the suite follows SemVer in `VERSION`; the current version is
**0.3.1** (the nine apps, the relay, the shell, the agent and the migrations) and
every version is a commit, a changelog entry and an annotated tag pushed to
`github.com/vixenarchi/vpl` — see `src/docs/versioning.md`.

## What is not built yet

Two things, both on the same pattern and neither a new architecture:

- **more apps.** Each one is a folder, one prefixed table set, one Pages
  project, one subdomain, one `src/docs/<app>.md`, one `<app>-check.mjs`. The rule
  for accepting a new app is not "is it useful" but **"does it have one
  sentence the interface can hold"** — vn holds a tree, vi holds a funnel, vr
  holds a sheet, vz holds a dictionary, vd holds a desk, vc holds a verdict
  strip, vp holds a drawer of slips. An app whose sentence is a paragraph will
  be a paragraph of interface.

`vn` has its own checks, and the gate runs every one of them: `mode`,
`markdown`, `dock`, `drag` (`dnd-check`), `touch`, `tree`, `sharing`
(`share-check`), `taking it with you` (`take-check`), `end to end` (`e2e`) and
`plain`. Four of those — `tree-check`, `share-check`, `take-check` and `e2e` —
were written before the gate existed and were cited by `src/docs/rules.md` while
nothing ran them; `tree-check` was failing on a title read before its write the
whole time. A check nobody runs is not a check, so they are queued now.

`e2e` and `plain` are the two that bring their own server (ports 8099 and 8098)
and their own throwaway accounts: they never touch the shared test account, and
`e2e` refuses a non-local address unless `VPL_ALLOW_REMOTE=1`.

**One suite stays out of the gate on purpose.** `vi-real.mjs` is not a test: it
has no assertions, it walks a named project through a *real* model at a real
price and prints the answers to `/tmp/model-*.txt` so two models can be compared
by reading. It is a measuring instrument, not a gate — the gate must be
repeatable and free.

## What is verified, and how

- Production: `vn.<your-domain>`, `vi.<your-domain>`, `api.<your-domain>` all answer 200; the
  deployed `app.js` is checked for the code that was just written.
- Google sign-in: the button reaches Google with
  `redirect_uri=…supabase.co/auth/v1/callback` and the authorize call carries
  `redirect_to` = the app's own origin (see `src/docs/evolution_history/doc_01_build-notes.md`).
- Models: `gemini-3.1-flash-lite` (default), NVIDIA `nemotron-3.5-bolt-e4b` (fast,
  thin), `nemotron-3.5-lightning` (good prose, careless arithmetic),
  `mistral-large-4-1t` (over a minute — unusable). Findings are in the `vn` note
  “vi · model field notes”, shared with the owner.
- Search: Tavily and Serper both answer through `api.<your-domain>/search`; a foreign
  origin gets 403 and a missing key gets `{"error":"no key"}`.

## Gotchas that cost time before

- The proxy body key is **`url`**, not `endpoint`, and it must be the **full**
  endpoint (`…/v1/chat/completions`). `aiEndpoint()` adds the path; `/openai`
  bases (Gemini) need `/chat/completions`, not `/v1/…`.
- A new provider host must be added to `ALLOWED` in **both**
  `src/apps/api/functions/chat.js` and `src/serve.py`, or local and production disagree.
- A new app's address must be added to `ORIGINS` in `chat.js` and `search.js`.
- `localStorage` is per origin: model and search keys are pasted once per
  subdomain, on purpose. No cookie carries a key.
- `vi`: `#sim-who` is a `<p>` — `inputValue()` throws, use `textContent`. The
  parked drawer auto-opens after a choice; clicking its summary closes it.
  Playwright `fill` on a hidden panel times out — click the stage stop first.
- Google's model names move: `gemini-2.5-flash` is retired for new keys,
  `gemini-3.8-flash` answers 503 while not being in the model list. Check
  `/v1beta/models` before blaming the app.
- Flaky by nature: tests that wait for a repaint (parked drawer) need polling,
  not a fixed timeout. `until()` in the test files exists for that.
- `vr`: the decision trigger branches on `tg_table_name` **before** it reads a
  column; `vr_projects` has no `project_id` and the first version broke every
  update with `42703`. A guard has to know which table it is on.
- `vr`: rows are ordered by `pos` in `visible()`. The database may be right and
  the sheet still look unchanged, if the paint reads the array order.

## Adding the next micro app

1. `src/apps/<name>/` with `index.html`, `app.js`, `style.css`, `lib/db.js`,
   `config.example.js`, `_headers`; copy `config.local.js` from a sibling (it is
   git-ignored) and `./src/tools/stage.sh <name>`.
2. One migration, `<prefix>_…`, with RLS owner-only, touch trigger, and the
   prefix added to `vpl_prefix_check()`.
3. `src/apps/<name>/vendor/tokens.css` gives the look — do not invent new colours;
   add app-local tokens only where the app has a language of its own (as `vi` does
   with its comic page).
4. `npx wrangler pages project create vpl-<name> --production-branch main`
   (wrangler does **not** create the project on deploy; it only deploys into an
   existing one — `vr` hit this), then `./src/deploy <name>`. The custom domain is one
   API call, then the CNAME is a dashboard step, because the login token may write
   Pages but not DNS.
5. Add the origin to `ORIGINS` in `src/apps/api/functions/chat.js` and `search.js`.
6. Update `README.md`: the app list, its tables, its tests. If it has a language
   of its own, give it `src/docs/<name>.md` like `src/docs/vi.md`.

## What is deliberately missing

- No scores, no kanban, no deadlines, no charts, no drag-and-drop between stages.
- No per-stage sharing in `vi`: a funnel is shared whole, `view` or `edit`, and
  only the owner decides.
- No actors table in `vr`: a non-functional row carries its metric, target and
  conditions, and the actor is a word in the text.
- No links from a `vr` row to a test case yet (`verification` is a sentence).
- No central settings app: the shared file is `src/packages/shell/ai.js`, the keys are
  per browser per address.

## The writing surface

vn stores markdown and shows it two ways. Read `src/docs/editor.md` before changing
anything about blank lines, links or paste: text stays text, both surfaces share
one set of measurements, an empty paragraph has its own mark, and a paste is
cleaned at the door.
