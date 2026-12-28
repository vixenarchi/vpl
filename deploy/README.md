# deploy — run vpl yourself

vpl is nine small web apps (vn notes, vi ideas, vr projects, vf files, va desk,
vd documents, vc compliance, vp codes, vz dictionary) that share one look and one
account. There is no server of ours in the middle: the browser talks to a
**Postgres behind two doors** — an auth door (gotrue, `/auth/v1`) and a REST door
(postgrest, `/rest/v1`) — and every app reads its own `config.local.js` for the
two values that point at them:

```js
window.__VPL_CONFIG__ = { url: 'https://YOUR-PROJECT.supabase.co', anon: 'YOUR-ANON-KEY' };
```

This folder is how you put those pieces somewhere. Four ways, pick one:

| where | what runs there | for whom |
| --- | --- | --- |
| **A · all-in-one** (`deploy/allinone`) | one container: Postgres + auth + REST + nginx | try it on your laptop in one command |
| **B · compose** (`deploy/selfhost`) | the same four as separate services | a small server of your own |
| **C · Cloud Run** | only the static apps, pointing at a database you already have | "I just want to look at it" |
| **D · Cloudflare Pages** | static files on Cloudflare's edge | how our own suite runs (see `src/docs/current-deployment.md`) |

The free Google VM (`e2-micro`, always free in `us-central1`) is just a host for
**B** or **A** — see the note at the end.

---

## A · all-in-one — one docker, try it now

```bash
# 1. two secrets and the keys (deploy/make-keys.sh prints ANON_KEY for your secret)
export JWT_SECRET=$(openssl rand -hex 32)
export ANON_KEY=$(./deploy/make-keys.sh "$JWT_SECRET" | grep ^ANON_KEY= | cut -d= -f2)

# 2. build and run
docker build -f deploy/allinone/Dockerfile -t vpl-allinone .
docker run -d --name vpl -p 8080:8080 \
  -e SITE_URL=http://localhost:8080 \
  -e POSTGRES_PASSWORD=change-me -e AUTHENTICATOR_PASSWORD=change-me-too \
  -e JWT_SECRET="$JWT_SECRET" -e ANON_KEY="$ANON_KEY" \
  -v vpl-data:/var/lib/postgresql/data vpl-allinone

# 3. open http://localhost:8080  → vn;  vi.localhost, vr.localhost, … for the rest
```

First start takes ~30 s (Postgres init, gotrue migrations, our schema). Data
lives in the `vpl-data` volume.

## B · self-host compose — the small stack

The same four parts as four services, all same-origin behind one port:

| service | image | what it is |
| --- | --- | --- |
| `db` | `pgvector/pgvector:pg17` | Postgres 17 + pgvector; `db-init/*` makes the four roles (`anon`, `authenticated`, `service_role`, `authenticator`) and `auth.uid()` / `auth.jwt()` |
| `auth` | `supabase/gotrue:v2.200.0` | the auth door — `/auth/v1` |
| `migrate` | `pgvector/pgvector:pg17` | applies `deploy/db/vpl_schema.sql` once `auth.users` exists |
| `rest` | `postgrest/postgrest:v18.0` | the REST door — `/rest/v1` |
| `web` | built (`deploy/selfhost/web.Dockerfile`) | nginx with the nine apps, proxies `/auth/v1` and `/rest/v1` to the two doors |

```bash
cp deploy/.env.example deploy/.env           # fill it in (below)
./deploy/make-keys.sh "$(grep ^JWT_SECRET= deploy/.env | cut -d= -f2)"   # → paste ANON_KEY into .env

docker compose -f deploy/selfhost/docker-compose.yml --env-file deploy/.env up -d --build
# http://localhost:8080
```

Stop / erase:

```bash
docker compose -f deploy/selfhost/docker-compose.yml --env-file deploy/.env down       # keep data
docker compose -f deploy/selfhost/docker-compose.yml --env-file deploy/.env down -v    # wipe the database
```

### The one file you fill in (`deploy/.env`)

| variable | what it is | maps to |
| --- | --- | --- |
| `SITE_URL` | the address people open (`http://localhost:8080` here; your domain on a server) | goes into `config.local.js` `url` on a self-host stack (same origin) |
| `POSTGRES_PASSWORD` | Postgres password | — |
| `AUTHENTICATOR_PASSWORD` | the one role that logs in (PostgREST); internal | — |
| `JWT_SECRET` | signs sessions and the anon key (`openssl rand -hex 32`) | — |
| `ANON_KEY` | JWT with `role: anon` signed with `JWT_SECRET` (`make-keys.sh`) | `config.local.js` `anon` |
| `VPL_PROXY_URL` / `VPL_SEARCH_URL` / `VPL_DOOR_URL` | optional "doors" (model calls, search, credit codes) | optional `proxy` / `search` / `door` in `config.local.js` |

**Mapping to the apps, in one line:** every app's `config.local.js` is generated
from your `.env` at container start (`deploy/selfhost/web-entrypoint.sh` writes
`url` and `anon` into all nine). Nothing else in the apps has to be edited.

## C · Cloud Run — static apps, our database

Cloud Run has no disk to keep a database in, so here it serves **only the apps**
and they point at an existing API

```bash
docker build -f deploy/selfhost/web.Dockerfile -t vpl-web .
# push the image to Artifact Registry (or `gcloud run deploy --source`), then:
gcloud run deploy vpl-site --allow-unauthenticated --port 80 \
  --set-env-vars SITE_URL=https://<your-cloudrun-url>,VPL_SUPABASE_URL=https://supa.terg.hr,VPL_SUPABASE_ANON=<anon key>
```

`VPL_SUPABASE_URL` / `VPL_SUPABASE_ANON` are what lands in `config.local.js`.
Our own API does not send permissive CORS from the Cloud Run hostname — the
apps `POST` from the browser, so add that hostname to `GOTRUE_URI_ALLOW_LIST`
and to the PostgREST allowed origins if you use it seriously.

## D · Cloudflare Pages (how our suite runs)

Static deploy, one Pages project per app (nine), `wrangler pages deploy`; the
suite is served at `vn.terg.hr …` from Cloudflare's edge and reads
`https://supa.terg.hr` as its API. The deployment of each app is one line in
`.github/workflows/ci.yml` (`deploy-static`). See `src/docs/current-deployment.md`
for the live shape.

## GCP e2-micro (always free)

The always-free instance is **e2-micro** (2 shared vCPU, 1 GB RAM, 30 GB disk,
only in `us-central1` / `us-west1` / `us-east1`). Our small stack fits: Postgres
~160 MB, gotrue ~40, postgrest ~30, nginx ~10.

```bash
gcloud compute instances create vpl --machine-type=e2-micro --zone=us-central1-a \
  --image-family=ubuntu-2404-lts-amd64 --image-project=ubuntu-os-cloud
# on the VM: install docker, clone the repository, then B (or A) as above
```

1 GB is enough for the stack but not for a browser — do not expect Studio or a
`supabase start` local development box there (those want 4 GB+).

## What the small stack does not include

- **storage** — `/storage/v1` (file attachments in vf, va, vc) is not part of the
  small stack; those features will say they cannot reach it.
- **realtime**, **studio**, **edge functions** — the apps do not need them.
- **email** — sign-up is auto-confirmed (`GOTRUE_MAILER_AUTOCONFIRM=true`); invite
  and password-reset mails need SMTP env (`GOTRUE_SMTP_*`) added to `auth`.

## Files

```
deploy/
  .env.example              the one file to fill in (copy to .env; .env is git-ignored)
  make-keys.sh              ANON_KEY from JWT_SECRET
  db/vpl_schema.sql         schema-only dump of the public schema (tables, functions, policies)
  allinone/
    Dockerfile              one container: pgvector + gotrue + postgrest + nginx + apps
    start.sh                postgres init → roles → gotrue → schema → postgrest → nginx
    nginx.conf              the nine apps, proxying 127.0.0.1:9999 (auth) and :3000 (rest)
  selfhost/
    docker-compose.yml      db, auth, migrate, rest, web
    web.Dockerfile          nginx + the nine apps
    web-entrypoint.sh       writes config.local.js from env
    nginx.conf              one server per app (vn.localhost, vi.localhost, …), proxies to auth/rest
    migrate.sh              applies db/vpl_schema.sql once auth.users exists
    db-init/01-roles.sql        roles + auth.uid()/auth.jwt() + extensions
    db-init/02-authenticator.sh the authenticator password + grants
```

## E · the always-free US e2-micro (pilots)

Google's always-free VM (`e2-micro`, 1 GB, 30 GB disk) exists only in
`us-central1`, `us-west1`, `us-east1`. We ran the selfhost stack on one
(28.12.2026) to see how it behaves:

```bash
# 1. the VM (zone us-central1-a is the always-free one)
gcloud compute instances create vpl-supa-mini --zone=us-central1-a \
  --machine-type=e2-micro --image-family=ubuntu-2404-lts-amd64 \
  --image-project=ubuntu-os-cloud --boot-disk-size=30GB --boot-disk-type=pd-standard \
  --tags=http-server
gcloud compute firewall-rules create allow-8080-mini --allow tcp:8080 \
  --source-ranges 0.0.0.0/0 --target-tags http-server

# 2. docker + repo + env (the same .env as B; SITE_URL is the public IP:8080)
gcloud compute ssh vpl-supa-mini --zone=us-central1-a
sudo apt-get install -y docker.io docker-compose-v2 git
git clone https://github.com/vixenarchi/vpl.git ~/vpl
cd ~/vpl && cp deploy/.env.example deploy/.env     # edit SITE_URL, keys (make-keys.sh)

# 3. up
sudo docker compose -f deploy/selfhost/docker-compose.yml --env-file deploy/.env up -d --build

# 4. PostgREST reads the schema once at start; after the first migrate it has to be restarted
sudo docker restart vpl-rest-1
curl -s http://<ip>:8080/auth/v1/settings          # gotrue
curl -s -X POST http://<ip>:8080/auth/v1/signup -H 'content-type: application/json' -d '{"email":"a@b.hr","password":"..."}'
```

What we measured: the four services fit in ~510 MB of the 953 MB RAM; the first
pull+build is slow on a 2-core burstable CPU (several minutes); once up, the
login + REST round trip works exactly like the production Supabase. Not
included in this stack: storage (`/storage/v1`), realtime, studio.
SonarQube is a separate machine (1.9 GB by itself).

## Moving data between a Supabase and a selfhost stack

Both sides are Postgres, so a move is a dump and a restore:
`pg_dump -U postgres -d postgres --no-owner | gzip` on the source, then
`gunzip | psql -U postgres -d postgres` on the target (the schema dump is not
idempotent — restore it to an empty database, or use `deploy/db/vpl_schema.sql`
for a fresh one). The storage objects are the folder behind the storage
container (`volumes/storage`), copied as a tar. After a restore, restart the
PostgREST container so it reads the new schema.
