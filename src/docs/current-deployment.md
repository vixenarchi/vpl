# Current deployment — the nine applications

What exists, where it runs, and who provides each piece. Written 30 November 2026,
last checked against the live system on 29 December 2026 (the move to the
always-free mini, below). The suite is at **0.23.0**.

## 29 December 2026 — back to the hosted Supabase (the mini is parked)

- **The database is the hosted project again**: `xwfeuygejwtciffywnvh` ("vpl", eu-west-1) of
  the **terg-tester** account (terg.tester@gmail.com) — `https://xwfeuygejwtciffywnvh.supabase.co`.
  The Management API token is `~/vixen/token-vpl.txt`; the direct DB URL is `STAGE2_DB_URL`
  in `~/.config/vpl/stage2.env`.
- **The data came from the mini and was filtered to the accounts we use**: only emails like
  `%vpl%` or `%gmail%` — 44 of 561 accounts. What arrived: 482 notes, 59 vr projects,
  682,203 chat messages, 3,597 storage objects (metadata; the files themselves were not
  re-uploaded yet), and the same 44 `auth.users` (passwords kept).
- **The apps point at it**: `./src/tools/config.sh` with `VPL_SUPABASE_URL` /
  `VPL_SUPABASE_ANON` writes the nine `config.local.js`; the GitHub secrets of the same
  names are what `deploy-static` uses. There is no `supa.terg.hr` in a browser's path any more.
- **`vpl-supa-mini` is parked** (still up, still behind the `supa.terg.hr` tunnel, nothing
  points at it). The always-free recipe stays in `deploy/README.md` §E.
- **The gate runs locally** — `./src/tools/test-all.sh` against the hosted project: the
  same machine, no 100 ms round trip, no 0.25 vCPU ceiling.

## 29 December 2026 — production is an always-free e2-micro

- **Backend**: `https://supa.terg.hr` is served from **`vpl-supa-mini`** (GCP
  us-central1-a, `e2-micro`, static **35.255.170.186**): the `deploy/selfhost` stack
  plus `storage.compose.yml` — postgres 17 + gotrue + postgrest + storage-api +
  nginx on `:8080`, reached through the same cloudflared tunnel.
- **The data came over in one dump**: 555 accounts, 18,268 notes, 4,013 storage
  objects. What a plain dump does not carry is in `deploy/README.md` (roles before
  the dump, `search_path = storage`, `GRANT … TO supabase_storage_admin`, ownership).
- **`vpl-supabase` is stopped** (the rollback: `gcloud compute instances start
  vpl-supabase --zone=europe-west3-a`). **`vpl-agents` was deleted** — its memory is
  in `~/vixen/gcp-learned/`. **vrouter v3 and the ERP (`eva`) run on the laptop**, and
  so does everything else that is not production.
- **Google sign-in is enabled** (the note below, "not enabled", was true on 24
  December and is not any more): `GOOGLE_ENABLED/CLIENT_ID/SECRET` in the mini's
  `deploy/.env`, callback `https://supa.terg.hr/auth/v1/callback`.
- **Two selfhost lessons**: the gotrue/storage doors have no envoy in front of them
  any more — `nginx.conf` carries the CORS headers (the preflight echoes the headers
  the browser asks for); and the e2-micro is 0.25 vCPU baseline, so it holds a
  **2 GB swap** and the gate is not run against it while anything else uses it.
- **When supa answers 504**: `top` on the mini, restart `vpl-rest-1`. (29 December:
  postgrest was spinning at 96 % CPU for 45 minutes.)

## 24 December 2026 — the cutover to the self-hosted Supabase

Production now answers from **our own VM**, not from a Supabase cloud project:

- **Backend**: `https://supa.terg.hr` — the self-hosted Supabase on the GCP VM
  `vpl-supabase` (direct `http://136.92.29.210:8000`, envoy on 8000), reached
  through the house cloudflared tunnel. The whole Postgres was restored there
  earlier: 442 auth users (passwords work), all schemas, 3,563 storage objects.
- **The cloud project** `xwfeuygejwtciffywnvh.supabase.co` is **rollback only** —
  frozen, no apps point at it any more. The older `ebhrj…` project stays dead.
- **The storage RLS lesson**: the data migration copied rows but not policies;
  the first upload after cutover failed with `new row violates row-level
  security policy`. The 27 `storage.objects` policies were replicated from the
  cloud project and uploads pass again. Lesson recorded: **a migration that
  copies data but not the rules is half a migration.**
- **The anon key** the apps carry is the self-host one (in `stage2.env` as
  `SELFHOST_ANON`); the API door (`api.terg.hr`) was cut over in code and holds
  the self-host service key as a Pages secret.
- **Cloudflare quirk**: the zone blocks POSTs whose User-Agent is not a browser
  (error 1010 — hit `python-urllib` and `curl`; browsers and node fetch pass).
  Our Playwright suite is unaffected. If a tool ever fails with 1010, that is
  why.
- **Google sign-in was not enabled** on the self-host auth at the cutover (parity
  with the cloud project). It was turned on 26 December.

This page is about the **applications and the relay they talk to**. The inventory
is [`where-things-run.md`](where-things-run.md).

## The shape

Nine small applications, one signed-in person, one database, one look. Each app
is a folder of plain files — no framework, no bundler, no build step — deployed as
its own Cloudflare Pages project and answered on its own subdomain. There is no
server of ours anywhere: Cloudflare serves the files, Supabase holds the rows, and
the only code of ours that runs at request time is one relay.

Nothing is installed for a user, and nothing is installed for a developer beyond
`git`, `node` and `wrangler`.

## The accounts

- **Cloudflare** (free) — the zone `terg.hr`: DNS, certificates, one Pages
  project per app (nine) and one more for the relay. The addresses are the one
  thing the project owns outright.
- **Supabase** (free) — project **vixen**, `ebhrjstllsazywbxnbqt`, West Europe
  (London). Postgres, row level security, auth, storage.
- **GitHub** (free) — `vixenarchi/vpl`, public: these applications, their tests and
  their migrations.

No other service is registered. No VM, no container, no cron, no queue.

## Every address, and what answers it

- **`vn.terg.hr`** — notes: pages, chapters, a bin, sharing, the assistant.
- **`vi.terg.hr`** — ideas: context → ideate → explore → select → simulate.
- **`vr.terg.hr`** — requirements: one sheet, rows that are testable sentences.
- **`vz.terg.hr`** — dictionary: keys and values, publishable at `/p/<code>`.
- **`vd.terg.hr`** — documents: an editor that writes words, an owner who decides.
- **`vc.terg.hr`** — compliance: standards, targets, runs, verdicts.
- **`vp.terg.hr`** — keys and codes: what you spend, who you spend it on.
- **`vf.terg.hr`** — files: folders of documents, sketches and zips, shared by
  link. The one app whose public link reaches the bytes, with no account.
- **`va.terg.hr`** — architecture: boxes, arrows, a canvas that becomes a job.
- **`api.terg.hr`** — the relay the AI features call: a door, a limit, a fetch, and
  key redemption. `GET /chat` answers 405 by design; it is POST only.

Each app is one Pages project (`vpl`, `vpl-vi`, `vpl-vr`, `vpl-vz`, `vpl-vd`,
`vpl-vc`, `vpl-vp`, `vpl-va`, `vpl-vf`) plus one for the relay (`vpl-api`). `terg.hr` itself
serves no page: a Cloudflare redirect rule sends it to the front door, path and
query preserved.

## The only code of ours that runs at request time

Cloudflare **Pages Functions** — files under a `functions/` folder in the app that
owns them, shipped with that app's deployment. Three projects carry them:

**`api.terg.hr` (project `vpl-api`)** — the relay the AI features call:

- `chat.js` — the model call itself; a refusal is quoted in the provider's words.
- `fetch.js` — the search and fetch proxy behind "find facts". `GET` answers 405 on purpose.
- `search.js` — the search route of the same relay, also POST only.
- `vp.js` and `vp/[[path]].js` — redeeming a key or a code, so a key is spent where it is counted.
- `bundle.js` — a folder of markdown in and out of the notes (`POST /bundle`, `GET /bundle?from=`).
  The zip never reaches the edge: the caller unpacks it and sends paths and bodies, because a
  hundred files is more CPU than a Worker is given. The route runs as the caller, carries no key of
  its own, and never resurrects a binned note.
- `_door.js`, `_limit.js`, `_middleware.js`, `_origins.js`, `_reply.js`, `_tree.js` — not routes:
  the door (who may call at all), the limit (how often, per person and per window), the boundary
  around both, the list of origins allowed to call, the shared reply shape, and the tree walkers.

**`vn.terg.hr` (project `vpl`)** — `functions/s/[[path]].js` (with `_lib.js` and `_md.js`):
`/s/<code>[/<note id>]` is a shared note served as a real document without the app —
server-rendered HTML for a browser, `text/markdown` when the request asks for it, and a
real 404 for a dead link or a note outside the shared subtree. The assistant inside
notes still goes through the shared `api.terg.hr/chat` like every other app. Pages
secrets `VPL_SUPABASE_URL` and `VPL_SUPABASE_ANON` are set on this project.

**`vz.terg.hr` (project `vpl-vz`)** — `functions/p/[code].js` and
`functions/p/[code]/[key].js`: a published dictionary answers on its own address
without the app, and a code that opens nothing says so as JSON rather than a stack
trace. It carries the same `VPL_SUPABASE_URL` / `VPL_SUPABASE_ANON` secrets.

Everything else the apps do happens in the browser and in the database. There are
no standalone Cloudflare Workers (`/workers/scripts` is empty) and no Supabase Edge
Functions (`functions list` is empty), so those files are the whole of our
server-side code — and the model key never lives in a tool.

## The data

**42 tables in one Postgres database**, one set per app, all reached through
PostgREST:

- notes — `vn_notes`, `vn_shares`
- ideas — `vi_projects`, `vi_ideas`, `vi_shares`
- requirements — `vr_projects`, `vr_reqs`, `vr_terms`, `vr_themes`, `vr_vocab`, `vr_log`, `vr_shares`
- dictionary — `vz_projects`, `vz_pairs`, `vz_shares`
- documents — `vd_projects`, `vd_artifacts`, `vd_outputs`, `vd_runs`, `vd_shares`
- compliance — `vc_projects`, `vc_standards`, `vc_targets`, `vc_artifacts`, `vc_outputs`, `vc_runs`, `vc_shares`
- keys and codes — `vp_keys`, `vp_codes`, `vp_charges`
- architecture — `va_projects`, `va_artifacts`, `va_jobs`, `va_outputs`, `va_runs`, `va_shares`, `va_templates`
- files — `vf_nodes`, `vf_shares`
- shared by the shell — `user_roles`, `vpl_ai`
- front door (outside this repository) — `posts`

**147 row level security policies** and **99 numbered migrations**: a policy is a
row permission, never a column, and a policy that changes is dropped before the new
one is written, because policies are OR'd and an old one left in place silently
widens the new one. A shared thing's grant carries `binned_at`, set only by a
security-definer `<prefix>_share_bin` (one per shares table, eight in all), so its
addressee can put it in their bin without touching the owner's row.

**93 public SQL functions**, and they are where the rules live rather than in
the browser: share codes (`vn_read_share`, `vz_read_share`), shared-bin grants
(`*_share_bin`), ownership (`*_decisions_are_the_owners`,
`vpl_owner_is_not_a_field`), guard triggers (`vp_keys_guard`, `vp_codes_guard`,
`va_jobs_guard`, `va_a_finished_job_is_a_record`), and account operations
(`vpl_delete_my_account`).

**Six storage buckets**: `vr-files`, `vd-files`, `vc-files`, `va-files`,
`vf-files` (the files app's bytes, 10 MB per object) and — for the front door's
article figures — `article-figures`.

## The account

One person, one account, nine apps. Email and password, plus Google, which the
project has configured; confirmation mail is off. Roles are a row in `user_roles`
read through `has_role()`: a verified `@terg.hr` address is granted admin by a
trigger on `auth.users`, and every other editor is written down by name in a
migration rather than granted quietly.

A password can be changed from the `you` tab of any app (`updateUser`, proved in
`password-check.mjs`: the old password stops working, the new one signs in
everywhere). Deleting the account lives in `vn` only, because only `vn` owns it.

## Deploying

```bash
PORT=8102 ./src/serve vn      # one app, locally, no cache
./src/deploy vn               # one Pages project, one custom domain
for a in vn vi vr vz vd vc vp va vf; do ./src/deploy "$a"; done   # all nine
```

Each app carries `config.local.js` with the project URL and the publishable key —
public by design, because the lock is row level security. The migrations are
pushed from `src/supabase` (`supabase db push`), and the filename is the date, so
the order is the history.

### The same thing on a GitHub runner

`.github/workflows/ci.yml` does what the three lines above do, on every push to
`master`: the gate (`src/tools/test-all.sh`), and only after it is green the
nine Pages deploys (`deploy-static`) and the services step (`deploy-services`,
skipped-by-config until the VM secrets are set). The gate needs six secrets —
`VPL_EMAIL`, `VPL_PASS`, `VPL_GUEST_EMAIL`, `VPL_GUEST_PASS`,
`VPL_SUPABASE_URL`, `VPL_SUPABASE_ANON`; the deploys need
`CLOUDFLARE_API_TOKEN` and `CLOUDFLARE_ACCOUNT_ID`. A missing secret is named in
an annotation before the gate starts, not discovered in a log nobody reads.

The runner is two cores, so the gate runs **one lane** (`VPL_JOBS: 1`, 120 min):
a lane that finishes faster than the machine can keep up is not a faster gate.
`./src/deploy` accepts either a `wrangler login` or a `CLOUDFLARE_API_TOKEN` in
the environment as the sign-in.

## What is checked

`./src/tools/test-all.sh` — **97 groups** across the nine apps: every app
walked like a person, the shared shell in all nine, sharing and authorisation
with two roles and a stranger, the reversible shared bin in every app shape, the
relay's door and limits, the password change, the admin page's three chairs
(link, guest, owner), the router stats page (`no data`, never `zero cost`),
secrets over every commit, and the public addresses. `VPL_JOBS` sets how many
lanes run at a time (`8` on a laptop, `1` on the two-core runner); the last runs
were **97 passed, 0 failed, 0 skipped**. A group that exits `78` counts as
skipped, and a skip is not a pass. `src/tools/test-data-clean.mjs` sweeps the
test accounts' own leftover rows before the first group — both accounts, every
app.

Also `./src/tools/stage.sh --check` (is every app carrying the current shell?) and
`./src/tools/secrets-check.sh` (gitleaks over every commit, every file).

## What is deliberately absent

No analytics, no beacon, no cookie banner, no third-party script, no font CDN.
No realtime subscriptions. No server of ours to patch, no queue to drain, no
cache to warm. Nothing in the nine applications talks to a host other than its
own and the database, and the gate fails if one starts to.

Read next: [`rules.md`](rules.md) for why the code is shaped this way,
[`cookbook.md`](cookbook.md) for the recipes, [`api.md`](api.md) for working
without a browser, and [`next.md`](next.md) for what is not done.
