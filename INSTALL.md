# Install vpl yourself

**vpl is nine small web apps** — notes, ideas, requirements, a dictionary, documents,
compliance, keys, architecture, files — that share one look and one signed-in person.
No framework, no bundler, no build step, no server of ours. The browser talks to a
Postgres; that is the whole machinery.

This page is how you **run it yourself, from zero, in about twenty minutes**, or try
it in one command. It is written for a person and, at the bottom, for an agent.

| where | what it is | how long | you need |
| --- | --- | --- | --- |
| **online** | the hosted nine | 0 | a browser |
| **Docker** | one container: Postgres + auth + REST + the nine apps | 1 min | `docker` |
| **Desktop (no install)** | PGlite + a local door, in Node | 1 min | `node` |
| **from zero** | your own Supabase (free) + Cloudflare Pages (free) | ~20 min | two free accounts |
| **your own server** | Google's always-free `e2-micro` (or any small VM) | ~15 min | a Google account |

---

## 1 · Try it online

Nothing to install: <https://vn.terg.hr>, <https://vi.terg.hr>, <https://vr.terg.hr>,
<https://vz.terg.hr>, <https://vd.terg.hr>, <https://vc.terg.hr>, <https://vp.terg.hr>,
<https://va.terg.hr>, <https://vf.terg.hr>.

One account works in all of them.

---

## 2 · Docker — one container, one command

The image is published for every release on GitHub's registry:

```
ghcr.io/vixenarchi/vpl-allinone:latest          # or a pinned version, e.g. :0.23.0
```

**It ships with an account you can use at once: login `vpl`, password `vpl01!`.**
(A bare name is an account at `@vpl.local`, and that mapping is the same in every app.)

### Linux / macOS (bash)

```bash
export JWT_SECRET=$(openssl rand -hex 32)
export ANON_KEY=$(curl -s https://raw.githubusercontent.com/vixenarchi/vpl/master/deploy/make-keys.sh \
  | bash -s "$JWT_SECRET" | grep ^ANON_KEY= | cut -d= -f2)

docker run -d --name vpl -p 8080:8080 \
  -e SITE_URL=http://localhost:8080 \
  -e POSTGRES_PASSWORD=change-me -e AUTHENTICATOR_PASSWORD=change-me-too \
  -e JWT_SECRET="$JWT_SECRET" -e ANON_KEY="$ANON_KEY" \
  -v vpl-data:/var/lib/postgresql/data \
  ghcr.io/vixenarchi/vpl-allinone:latest
```

(No network to GitHub? Clone the repo and run `./deploy/make-keys.sh "$JWT_SECRET"`.)

### Windows (PowerShell + Docker Desktop)

`make-keys.sh` is bash — run it in **Git Bash** or **WSL** once:

```bash
./deploy/make-keys.sh "$JWT_SECRET"        # prints ANON_KEY=… (and the service key)
```

then in PowerShell:

```powershell
$JWT  = "…64 hex characters…"
$ANON = "…the ANON_KEY that make-keys.sh printed…"

docker run -d --name vpl -p 8080:8080 `
  -e SITE_URL=http://localhost:8080 `
  -e POSTGRES_PASSWORD=change-me -e AUTHENTICATOR_PASSWORD=change-me-too `
  -e JWT_SECRET=$JWT -e ANON_KEY=$ANON `
  -v vpl-data:/var/lib/postgresql/data `
  ghcr.io/vixenarchi/vpl-allinone:latest
```

### Open it

`http://localhost:8080` → **vn** (notes). The other eight sit on their own names:
`vi.localhost`, `vr.localhost`, `vz.localhost`, `vd.localhost`, `vc.localhost`,
`vp.localhost`, `va.localhost`, `vf.localhost`. Chrome and Edge resolve
`*.localhost` to 127.0.0.1 by themselves; other browsers need one `hosts` line per
name (`C:\Windows\System32\drivers\etc\hosts`, or `/etc/hosts`), e.g.
`127.0.0.1 vi.localhost`.

First start takes ~30 s (Postgres init, gotrue migrations, the schema). The image carries
**no data of ours**: that first start creates an empty database from
`deploy/db/vpl_schema.sql`, and the only account in it is the demo one.

### Persistent storage — do not lose the data

The whole installation is one directory inside the container:
**`/var/lib/postgresql/data`** (Postgres's `PGDATA`). Whatever is mounted there is
your database.

| what you want | Linux / macOS | Windows (PowerShell) |
| --- | --- | --- |
| **named volume** — simplest, survives `docker rm`, reboot, an image update | `-v vpl-data:/var/lib/postgresql/data` | `-v vpl-data:/var/lib/postgresql/data` |
| **a folder you can see** (bind mount) | `-v /srv/vpl-data:/var/lib/postgresql/data` | `-v ${PWD}\vpl-data:/var/lib/postgresql/data` |

- The directory must be **empty** the first time Postgres starts on it.
- Keep the **same `JWT_SECRET` and `ANON_KEY`** across restarts: they are what the
  browser's session is signed with. Lose the secret and everybody is signed out —
  the data is intact.
- **Backup:** `docker exec vpl pg_dump -U postgres postgres > vpl-$(date +%F).sql`
  (PowerShell: `docker exec vpl pg_dump -U postgres postgres > vpl.sql`).
  Restore: `docker exec -i vpl psql -U postgres postgres < vpl.sql`.
- **Upgrade:** `docker pull ghcr.io/vixenarchi/vpl-allinone:latest`, then
  `docker rm -f vpl` and the same `docker run …` with the same `-v` and keys.
- **Start over:** `docker rm -f vpl && docker volume rm vpl-data` (deletes the data).
- On Windows a bind mount lives on the Windows filesystem and is slower; the named
  volume lives inside Docker's WSL2 disk. Prefer the volume unless you want the
  files in Explorer.

### After the first login (the admin part)

- **Change the demo password**: settings (⚙) → **you** tab. (Or simply delete the
  account and make your own — the demo login is for trying the thing.)
- **The team**: roles are rows in `team_members` (`owner`, `agent`, `member`). The
  **owner** page is at `<vn-host>/admin` — promote people, change their role,
  remove them. Every app's settings has a read-only **team** tab.
- **Sharing** lives inside the apps: share a note, project or folder with an
  address, or by code; the addressee sees a *shared with me* banner, and a grant he
  removes is gone for good.
- **No admin server**: the whole administration is that one page and the settings
  dialog. There is nothing else to install, patch or watch.

---

## 3 · Desktop, nothing to install (PGlite)

`deploy/desktop/` runs the nine apps on **PGlite** (Postgres compiled to WASM) and
`@supabase/lite` — no Docker, no database, just Node:

```bash
cd deploy/desktop && ./start.sh      # npm install → load.mjs → server; opens the browser
```

Ports 54322–54330 (one per app), the data lives in `./data`, the login is the
local one you type first (`local@vpl.local`). A proof that the strip is portable;
see `deploy/desktop/README.md`.

---

## 4 · From zero: Supabase (hosted, free) + Cloudflare Pages (free)

This is how the hosted nine run. Both parts are free; nothing else is needed.

1. **Create a Supabase project** (free plan, any region). Note the project **URL**
   and the **anon key** (Settings → API). The service key is for the database side
   only — never put it in a page.
2. **Create the schema.** Either run the suite's own migrations in order:
   ```bash
   git clone https://github.com/vixenarchi/vpl && cd vpl
   psql "$DATABASE_URL" -f deploy/db/vpl_schema.sql          # the whole schema, one file
   # or, file by file: for f in src/supabase/migrations/*.sql; do psql "$DATABASE_URL" -f "$f"; done
   ```
   `DATABASE_URL` is the project's direct connection string (Supabase → Settings →
   Database). `deploy/db/vpl_schema.sql` is a schema-only dump of the live
   database — the fastest way to a working install.
3. **Point the apps at your project** (each app reads one tiny file):
   ```bash
   export VPL_SUPABASE_URL=https://YOUR-PROJECT.supabase.co
   export VPL_SUPABASE_ANON=YOUR-ANON-KEY
   ./src/tools/config.sh            # writes src/apps/*/config.local.js
   ```
4. **Publish the apps** on Cloudflare Pages (one project per app, free):
   ```bash
   npx wrangler login               # once; or set CLOUDFLARE_API_TOKEN
   for a in vn vi vr vz vd vc vp va vf; do ./src/deploy "$a"; done
   ```
   Each app becomes `vpl-<app>.pages.dev`; add your own domain on any of them.
   `src/apps/www/_headers` and the per-app `_headers` carry the CSP — its
   `connect-src` must list your Supabase host.
5. **Accounts**: sign up at any app. `@terg.hr` addresses become admins by trigger;
   for your own domain, edit the team in `<vn-host>/admin` after signing in.

(`./src/docs/current-deployment.md` is the same picture, with our own addresses.)

---

## 5 · Your own server — Google's always-free e2-micro (or any small VM)

The **self-host** stack: Postgres 17 + gotrue + postgrest + storage + nginx, as
four compose services — `deploy/selfhost/`. Google's `e2-micro` in `us-central1`
is free forever and runs it (~700 MB of 953 MB; add swap).

```bash
gcloud compute instances create vpl-supa-mini --zone=us-central1-a \
  --machine-type=e2-micro --image-family=ubuntu-2404-lts-amd64 \
  --image-project=ubuntu-os-cloud --boot-disk-size=30GB --boot-disk-type=pd-standard \
  --tags=http-server
gcloud compute firewall-rules create allow-8080-mini --allow tcp:8080 \
  --source-ranges 0.0.0.0/0 --target-tags http-server

gcloud compute ssh vpl-supa-mini --zone=us-central1-a
sudo apt-get install -y docker.io docker-compose-v2 git
git clone https://github.com/vixenarchi/vpl.git ~/vpl
cd ~/vpl && cp deploy/.env.example deploy/.env     # SITE_URL + keys (deploy/make-keys.sh)
sudo docker compose -f deploy/selfhost/docker-compose.yml --env-file deploy/.env up -d --build
sudo docker restart vpl-rest-1                     # PostgREST read the schema before migrate
sudo fallocate -l 2G /swapfile && sudo chmod 600 /swapfile && sudo mkswap /swapfile && sudo swapon /swapfile
```

Then in the browser: `http://<the public IP>:8080` → the nine apps; sign up.
`deploy/README.md` §B/§E has the compose variant, the storage door
(`deploy/selfhost/storage.compose.yml`), TLS, DNS and everything we learned
putting ours there. Any tiny Linux VM (1 GB RAM, 20 GB disk) behaves the same way.

---

## If you are an agent — do this

You are asked to "install vpl" or "run vpl locally". Do exactly this, in order, and
prove each step:

1. `docker --version && docker info` — if docker is missing install it (`docker.io` on
   Linux; Docker Desktop on Windows/macOS) and wait until `docker info` answers.
2. `docker pull ghcr.io/vixenarchi/vpl-allinone:latest`
3. Keys: `JWT_SECRET=$(openssl rand -hex 32)` and
   `ANON_KEY=$(./deploy/make-keys.sh "$JWT_SECRET" | grep ^ANON_KEY= | cut -d= -f2)`
   (needs bash + node: Git Bash or WSL on Windows). Keep them: they are the sessions.
4. `docker run -d --name vpl -p 8080:8080 -e SITE_URL=http://localhost:8080 -e POSTGRES_PASSWORD=… -e AUTHENTICATOR_PASSWORD=… -e JWT_SECRET=$JWT_SECRET -e ANON_KEY=$ANON_KEY -v vpl-data:/var/lib/postgresql/data ghcr.io/vixenarchi/vpl-allinone:latest`
5. Wait for the doors (up to ~60 s the first time):
   `curl -s http://localhost:8080/auth/v1/settings` → 200 with a JSON body.
6. Prove a **login** works, not just the page:
   ```bash
   curl -s -X POST 'http://localhost:8080/auth/v1/token?grant_type=password' \
     -H 'apikey: <ANON_KEY>' -H 'content-type: application/json' \
     -d '{"email":"vpl@vpl.local","password":"vpl01!"}'      # → access_token
   curl -s 'http://localhost:8080/rest/v1/vn_notes?select=id&limit=1' \
     -H 'apikey: <ANON_KEY>' -H 'Authorization: Bearer <access_token>'   # → []
   ```
   The image ships `vpl` / `vpl01!` (a bare name is `@vpl.local`).

Do not: expose :8080 to the internet without TLS in front; delete the `vpl-data`
volume (it is the database); write keys into a repository or a shared shell history.
For anything beyond the container — the repository's own rules, commands and tests —
read `AGENTS.md`.

**Install from zero instead** (Supabase + Cloudflare): §4 above; the schema is
`deploy/db/vpl_schema.sql`, the deploy loop is
`for a in vn vi vr vz vd vc vp va vf; do ./src/deploy "$a"; done`.

---

## What it costs

Nothing to start: a Docker container on your laptop, two free cloud accounts, or
Google's always-free `e2-micro`. The parts that talk to a model need a key of
yours — or credits bought in the **vp** app. `vp.terg.hr` shows exactly what a
call costs; no call is made without one.

## Licence

Apache-2.0 — read it, run it, fork it, sell what you build with it. No CLA, no
contributor form. See `LICENSE`.
