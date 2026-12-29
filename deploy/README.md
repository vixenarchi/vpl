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

One container holds everything: Postgres 17 + gotrue (auth) + postgrest (REST) +
nginx with the nine apps. Two ways in — **pull** the published image, or **build**
it from this repository.

### A1 · pull the published image (nothing to build)

The image is published on GitHub's registry for every release tag:
`ghcr.io/vixenarchi/vpl-allinone:<version>` (and `:latest`).

**Linux / macOS (bash)**

```bash
export JWT_SECRET=$(openssl rand -hex 32)
export ANON_KEY=$(./deploy/make-keys.sh "$JWT_SECRET" | grep ^ANON_KEY= | cut -d= -f2)

docker pull ghcr.io/vixenarchi/vpl-allinone:0.23.0
docker run -d --name vpl -p 8080:8080 \
  -e SITE_URL=http://localhost:8080 \
  -e POSTGRES_PASSWORD=change-me -e AUTHENTICATOR_PASSWORD=change-me-too \
  -e JWT_SECRET="$JWT_SECRET" -e ANON_KEY="$ANON_KEY" \
  -v vpl-data:/var/lib/postgresql/data \
  ghcr.io/vixenarchi/vpl-allinone:0.23.0
```

**Windows (PowerShell, Docker Desktop)**

`make-keys.sh` is bash (needs Git Bash or WSL). In Git Bash the four lines above
work as they are. In PowerShell, with `JWT_SECRET` already in hand:

```powershell
# the anon key is a JWT signed by your JWT_SECRET — printed by, in Git Bash / WSL:
#   ./deploy/make-keys.sh $JWT_SECRET
$JWT = "…64 hex characters…"
$ANON = "…the ANON_KEY that make-keys.sh printed…"

docker pull ghcr.io/vixenarchi/vpl-allinone:0.23.0
docker run -d --name vpl -p 8080:8080 `
  -e SITE_URL=http://localhost:8080 `
  -e POSTGRES_PASSWORD=change-me -e AUTHENTICATOR_PASSWORD=change-me-too `
  -e JWT_SECRET=$JWT -e ANON_KEY=$ANON `
  -v vpl-data:/var/lib/postgresql/data `
  ghcr.io/vixenarchi/vpl-allinone:0.23.0
```

### A2 · build it yourself (same image, from this repository)

```bash
docker build -f deploy/allinone/Dockerfile -t vpl-allinone .
# …then the same `docker run …` with vpl-allinone instead of the ghcr name
```

### The demo login the image ships with

A fresh all-in-one container creates one account so it can be used the second it is
up: **login `vpl`, password `vpl01!`** (a bare name is an account at `@vpl.local`;
the same mapping in every app). Change the password in settings → **you**, or
delete the account and make your own.

### A3 · open it

`http://localhost:8080` → vn (notes). The other apps sit on their own names —
`vi.localhost`, `vr.localhost`, `vz.localhost`, `vd.localhost`, `vc.localhost`,
`vp.localhost`, `va.localhost`, `vf.localhost`. Chrome and Edge resolve
`*.localhost` to 127.0.0.1 by themselves; a browser that does not needs one
`hosts` line per name (Windows: `C:\Windows\System32\drivers\etc\hosts`,
Linux/macOS: `/etc/hosts`), e.g. `127.0.0.1 vi.localhost`.

First start takes ~30 s (Postgres init, gotrue migrations, our schema).

### Persistent storage — where the data lives

The database is a directory inside the container: **/var/lib/postgresql/data**
(`PGDATA`). Whatever is mounted there is the whole installation; without a mount
it dies with the container.

| what you want | Linux / macOS | Windows (PowerShell) |
| --- | --- | --- |
| **named volume** (simplest; survives `docker rm`) | `-v vpl-data:/var/lib/postgresql/data` | the same — `-v vpl-data:/var/lib/postgresql/data` |
| **a directory you can see** (bind mount) | `-v /srv/vpl-data:/var/lib/postgresql/data` | `-v ${PWD}\vpl-data:/var/lib/postgresql/data` |

- The volume/directory must be **empty** the first time (Postgres initialises it);
  a non-empty one from another database makes the container refuse to start.
- It survives `docker stop`, `docker rm`, a reboot and an image update. The same
  volume with a newer image is an upgrade: pull the new tag, `docker rm -f vpl`,
  `docker run …` with the same `-v` and the same keys.
- **Same keys**: `JWT_SECRET` signs the sessions and `ANON_KEY` is derived from it.
  Lose `JWT_SECRET` and every signed-in browser is signed out (the data is intact).
- A backup is one command, and it is portable:
  `docker exec vpl pg_dump -U postgres postgres > vpl-$(date +%F).sql`
  (`docker exec vpl pg_dump -U postgres postgres > vpl.sql` in PowerShell).
  Restore: `docker exec -i vpl psql -U postgres postgres < vpl.sql`.
- On Windows a bind mount lives on the Windows filesystem and is slower; the named
  volume lives inside Docker's WSL2 disk. Both work; postgres refuses a directory
  it cannot chown, so prefer the named volume unless you need the files in Explorer.

To start over: `docker rm -f vpl && docker volume rm vpl-data` (that deletes the data).

### For an agent — the same in six steps

A coding agent asked to "run vpl locally" should do exactly this:

1. `docker --version && docker info` — if missing: `docker.io` on Linux, Docker
   Desktop on Windows/macOS; wait until `docker info` answers.
2. `docker pull ghcr.io/vixenarchi/vpl-allinone:0.23.0`
3. `JWT_SECRET=$(openssl rand -hex 32)`; `ANON_KEY=$(./deploy/make-keys.sh "$JWT_SECRET" | grep ^ANON_KEY= | cut -d= -f2)`
   (the script needs bash + node — Git Bash or WSL on Windows).
4. `docker run -d --name vpl -p 8080:8080 -e SITE_URL=http://localhost:8080 -e POSTGRES_PASSWORD=… -e AUTHENTICATOR_PASSWORD=… -e JWT_SECRET=$JWT_SECRET -e ANON_KEY=$ANON_KEY -v vpl-data:/var/lib/postgresql/data ghcr.io/vixenarchi/vpl-allinone:0.23.0`
5. Wait for the doors (up to ~60 s on the first start):
   `curl -s http://localhost:8080/auth/v1/settings` → 200 JSON.
6. Prove an account works, not just the page:
   `curl -s -X POST 'http://localhost:8080/auth/v1/signup' -H 'content-type: application/json' -d '{"email":"a@b.c","password":"test1234"}'`
   → 200 with `access_token`; then
   `curl -s 'http://localhost:8080/rest/v1/vn_notes?select=id&limit=1' -H 'apikey: <ANON_KEY>' -H 'Authorization: Bearer <access_token>'`
   → `[]`.

Do not: expose 8080 to the internet without TLS in front; delete the volume (it is
the database); put the keys in a shared shell history or a repository.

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
login + REST round trip works exactly like the production Supabase. Storage is
one more compose file (`deploy/selfhost/storage.compose.yml`, the storage-api
container + `volumes/storage`); realtime, studio and the pooler are not part of
this stack. SonarQube is a separate machine (1.9 GB by itself).

The production `supa.terg.hr` has run on such a mini since 28.12.2026 — remember
its own three things: **2 GB swap** (`fallocate`/`mkswap`/`swapon` + fstab — the
stack sits at ~700 MB of 953), the **CORS lines in `nginx.conf`** (gotrue and
storage-api have no envoy in front of them any more), and `docker restart
vpl-web-1` after a storage restart (nginx keeps the old container IP).

## Moving data between a Supabase and a selfhost stack

Both sides are Postgres. Done for real on 28.12.2026 (vpl-supabase → the
always-free mini); this is the order that worked, and the three things a plain
`pg_dump | psql` costs you:

```bash
# 0. the roles the dump's GRANTs name. db-init makes anon/authenticated/service_role
#    /authenticator; the supabase image also had these four, and pg_dump does not
#    carry role memberships at all:
psql -c "create role dashboard_user nologin" -c "create role supabase_admin nologin" \
     -c "create role supabase_auth_admin nologin" -c "create role supabase_functions_admin nologin" \
     -c "create role supabase_storage_admin login password '$POSTGRES_PASSWORD'"
psql -c "alter role supabase_storage_admin set search_path = storage"

# 1. the dump into an empty postgres database
gzip -dc supa-full-dump.sql.gz | docker exec -i vpl-db-1 psql -U postgres -d postgres -q

# 2. the storage schema and its tables belong to supabase_storage_admin, and it has
#    to be a member of the three api roles (otherwise storage-api answers
#    "permission denied to set role service_role"):
psql -c "grant anon, authenticated, service_role to supabase_storage_admin"
#    …and the objects in schema storage have to be its (the dump's ALTER OWNER ran
#    before the role existed and silently failed): a loop of ALTER TABLE/SEQUENCE/
#    VIEW/FUNCTION … OWNER TO supabase_storage_admin, then ALTER SCHEMA storage.

# 3. the files: the folder behind the storage container
tar xzf storage.tgz -C deploy/selfhost/volumes/storage
docker compose -f deploy/selfhost/docker-compose.yml -f deploy/selfhost/storage.compose.yml \
  --env-file deploy/.env up -d --no-deps storage

# 4. PostgREST read the schema before the restore; restart it (and web, so nginx
#    re-resolves the storage container):
docker restart vpl-rest-1 vpl-web-1
```

What is still missing after this and does not matter for the suite: `pg_net`
and `supabase_vault` extensions (the dump's `vault.*` calls fail — the apps
never use them), and the realtime/studio/pooler services.
