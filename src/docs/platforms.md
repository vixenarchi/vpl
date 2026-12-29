# Platforms — where vpl runs, and what each one costs you to run

The suite has one shape, and every platform is a way to fill in that shape:

```
browser (static apps: vn vi vr vz vd vc vp va vf)
   │  window.__VPL_CONFIG__ = { url, anon }   ← two values per app
   ▼
a Supabase-shaped API:  /rest/v1 (PostgREST)  /auth/v1 (GoTrue)  /storage/v1
   ▼
Postgres — where the rules live (RLS policies, SECURITY DEFINER functions)
```

If a platform can serve the static files and point them at one of those APIs, vpl runs there.
Nothing in an app knows whether the database is on a VM, in a container, on someone else's
cloud, or in a browser's WASM heap.

## The map (what we have actually run)

| part | where it runs now | notes |
| --- | --- | --- |
| the nine apps (static) | **Cloudflare Pages** — one project per app | free; a push after a green gate deploys them |
| the same apps, second copy | **Cloud Run** `vpl-site` (europe-west3) | static only, points at supa.terg.hr; built by Cloud Build |
| database + auth + storage | **hosted Supabase `xwfeuygejwtciffywnvh`** (eu-west-1, account terg-tester) — https://xwfeuygejwtciffywnvh.supabase.co | production since 29.12.2026; the data is filtered to the 44 accounts (%vpl% / %gmail%) |
| the always-free mini (parked) | `vpl-supa-mini` (e2-micro, us-central1-a, 35.255.170.186) — `deploy/selfhost` + storage | answers `supa.terg.hr` through the tunnel; nothing points at it now (the recipe stays in `deploy/README.md` §E) |
| router (`vrouter` v3) | **the laptop**, docker, `~/stack-vrouter-v3`, port 3017 | `vrouter.terg.hr` through the tunnel; classifier → ollama on the tailnet |
| ERP (`eva-g`) | **the laptop**, docker `eva`, 127.0.0.1:7317, data in `~/eva` | `b.terg.hr` still needs a DNS record to the tunnel (the old A points at the stopped VM) |
| the tunnel | **cloudflared in the laptop's LXD container** | supa.terg.hr → 35.255.170.186:8080, vrouter.terg.hr → 10.143.96.1:3017; if the laptop sleeps the names go dark |
| agents | **the laptop** | the `vpl-agents` VM was deleted (28.12.2026); its memory is in `gcp-learned/` |
| desktop PoC (WASM) | laptop: `deploy/desktop` | PGlite + supabase-lite: nine apps on 54322–54330 |
| one-container variant | `deploy/allinone` | postgres + auth + rest + nginx in one image |
| compose variant | `deploy/selfhost` | the same four services, for a small server of your own |

The detailed deploy recipes are in [`deploy/README.md`](../../deploy/README.md).

## GCP — what you touch

- **VM `vpl-supa-mini` (the database)** — e2-micro in us-central1 (always free), docker: the
  selfhost stack + storage in `~/vpl/deploy/selfhost` (`docker compose -f docker-compose.yml
  -f storage.compose.yml --env-file .env up -d`), nginx on :8080; IP 35.255.170.186 is static.
  The bigger full Supabase stack sits stopped on `vpl-supabase` as the rollback (`gcloud compute
  instances start vpl-supabase --zone=europe-west3-a`). Disk is the data.
  An ephemeral IP changes on stop/start and every name behind the tunnel goes dark — reserve one.
- **Where new work happens** — on the laptop (12 cores): code, tests, the gate. The e2-micro is
  production only: finished work is pushed and deployed to it, not developed or test-run on it
  (0.25 vCPU baseline — a test run beside the gate starves both).
- **Cloud Run (the static site)** — stateless. Build the image from `deploy/cloudrun`
  (nginx with an `envsubst` template: `PORT` and `VPL_APP`), then
  `gcloud run deploy vpl-site --image=… --region=europe-west3 --allow-unauthenticated`.
  A Cloud Run service holds one app per service; the default is `vn`.
- **Cloud Build** — `cloudbuild.yaml` at the root: build → push to Artifact Registry
  (`europe-west3-docker.pkg.dev/<project>/vpl/web`) → deploy. Triggered from the CI job
  (`cloudrun` in `.github/workflows/ci.yml`), not from a Cloud Build GitHub trigger —
  that one needs the console's GitHub OAuth click.
- **Service account for CI** — `vpl-deployer` with: artifactregistry.writer,
  cloudbuild.builds.editor, iam.serviceAccountUser, logging.logWriter, run.admin, storage.admin.
  Its JSON key lives in the GitHub secret `VPL_GCP_SA_KEY`. **Do not keep keys in the repo.**
- **Cost rule of thumb** — a running e2-small is ~12 $/mo, e2-medium ~24, e2-standard-2 ~49,
  e2-standard-4 ~135. A stopped VM costs its disk only. Cloud Run is ~0 at min-instances 0 and
  expensive if you leave a minimum instance running (we paid ~78 $ in a month for that once).
- **Budget alert** — set one on the billing account; ours is 5 EUR/mo.

## Cloudflare — what you touch

- **Pages** — the nine apps. `./src/deploy <app>` (wrangler with a login or `CLOUDFLARE_API_TOKEN`
  in the environment) builds an `npx wrangler pages deploy` out of `src/apps/<app>` plus the
  staged shell. The `_headers` file carries the CSP; `connect-src` must list the database host
  (`https://supa.terg.hr wss://supa.terg.hr`).
- **Workers / Pages Functions** — the small server bits (`api.terg.hr`, the `/s/` share pages).
- **Tunnel (`cloudflared`)** — a named tunnel whose config has one ingress rule per name:
  `supa.terg.hr → 35.255.170.186:8080`, `vrouter.terg.hr → 10.143.96.1:3017` (+ a `^/v3(/|$)` path rule).
  It runs in the laptop's LXD container — the laptop is the internet edge for the names now.
- **DNS** — `A` records to the static IP, or `CNAME` to the tunnel. Changing a record takes the
  cache with it: `purge` the zone after an IP change.
- **Gotcha (cost us an hour once)** — a `POST` to a `terg.hr` name without a browser
  `User-Agent` is answered with **error 1010**. Every script that calls the API sets
  `User-Agent: Mozilla/5.0 (X11; Linux x86_64) Chrome/131.0`. GET is fine.

## Postgres in every combination

| where Postgres is | auth door | REST door | notes |
| --- | --- | --- | --- |
| **Supabase cloud** (xwfe — frozen) | gotrue (hosted) | postgrest (hosted) | the previous home; kept as a rollback |
| **self-host Supabase on a VM** (supa.terg.hr) | gotrue container | postgrest container | production; storage buses are docker volumes |
| **plain postgres + our `deploy/selfhost`** | gotrue + postgrest in the same compose | same | the "your own server" path |
| **all-in-one** (`deploy/allinone`) | same, one process tree | same | the "try it now" path |
| **PGlite (Postgres compiled to WASM) + supabase-lite** | `local_users` table + a small stub | supabase-lite | the desktop / no-install path |
| **SQLite (not done)** | — | — | would need sqlite-rls + a PostgREST-like layer; the RPCs are the hard part |

**The invariant is the rules, not the server**: `auth.uid()`, `auth.jwt()`, `auth.role()`,
`SECURITY DEFINER` functions, and 275 RLS policies. Any backend that provides those (and the
two HTTP doors) runs the same apps — that is why PGlite works at all: it is real Postgres.

### WASM (PGlite) — the desktop path in detail

- `deploy/desktop/default`: `@electric-sql/pglite` 0.6.4 + `@electric-sql/pglite-pgvector`
  + `@supabase/lite` 0.11.0. `node load.mjs` builds the database from `deploy/db/vpl_schema.sql`
  (68 tables, 209 policies), `node server.mjs` serves the nine apps and the two API doors on
  54322–54330. `./start.sh` does all of it the first time.
- **Needs a shim:** the dump references `auth.users`, `auth.uid()`, `auth.jwt()`, `auth.role()`
  and the `anon`/`authenticated`/`service_role` roles — the boot SQL creates them; `vector`
  comes from the pgvector extension; `extensions.gen_random_uuid()` is replaced by
  `gen_random_uuid()`.
- **What is local, not Supabase:**
  - auth: `/auth/v1/*` is a small stub (`local_users` with a sha256 hash, JWT signed with
    supabase-lite's `jwt_secret`) — `continue with Google` is a redirect that hands back a
    session, because there is no Google round trip on a stick.
  - storage: `/storage/v1/object/*` is our own file handler on `./storage/<bucket>/<path>`
    (supabase-lite 0.11 has no storage module).
  - `rpc()` works (it is real Postgres), RLS works natively.
- **The data is a directory** (`./data`, a Postgres data dir). No encryption at rest (same as
  Postgres everywhere) — for a laptop or a stick, use OS disk encryption; for a shared disk,
  that is not enough.
- **The desktop is a real single-user/small-office product:** accounts are per person, RLS
  splits the rows, and everything runs without a server.

## A checklist for a new platform

1. Can it serve static files over HTTPS? (`/config.local.js` must be served too.)
2. Can it reach a Postgres through PostgREST + GoTrue (or provide those two doors)?
3. Does it provide `auth.uid()/auth.jwt()/auth.role()` and run the RLS policies?
4. Where do the files of storage live, and where do backups go?
5. Does the IP stay the same across restarts? (If not — a tunnel name or a static IP.)
6. What does it cost when idle? (A stopped VM: the disk. Cloud Run: nothing at min 0.)
7. Is anything secret in the repo? (No — secrets are 600 files or GitHub secrets.)
