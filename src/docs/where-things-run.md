# Where things run, and who provides what — 30 November 2026

A one-page inventory: every address, every account, every piece of code that
answers a request, and which provider it runs on. Written because the answer is
no longer obvious — the front door moved to its own build, its data moved into our
database, and the last of the editor that made it is one repository we keep for
reference.

Everything here was checked by a command on the date above.

## 1. The three accounts

- **Cloudflare** — the domain `terg.hr` (zone `aa1ccc…`), DNS, certificates and
  eleven Pages projects. This is the one thing the project owns outright: the
  addresses. Free plan.
- **Supabase** — project **vixen**, `ebhrjstllsazywbxnbqt`, West Europe (London).
  Postgres, row level security, auth and storage. Free plan.
- **GitHub** — `vixenarchi/vpl` (public, the nine apps and the migrations),
  `vixenarchi/w3` (private, the front door's source), `vixenarchi/terg` (private,
  the editor's copy — see §6).

Nothing else is registered anywhere. No server, no VM, no container, no bill.

## 2. Every address, and what answers it

| address | Pages project | what answers |
| --- | --- | --- |
| `www.terg.hr` | `w3` | React build + three Pages Functions (articles, sitemap) |
| `terg.hr` | `vpl-www` | only a Cloudflare redirect rule to `www` |
| `read.terg.hr` | `vpl-www` | one Pages Function, then static files |
| `vn.terg.hr` | `vpl` | static files |
| `vi.terg.hr` | `vpl-vi` | static files |
| `vr.terg.hr` | `vpl-vr` | static files |
| `vz.terg.hr` | `vpl-vz` | static files |
| `vd.terg.hr` | `vpl-vd` | static files |
| `vc.terg.hr` | `vpl-vc` | static files |
| `vp.terg.hr` | `vpl-vp` | static files |
| `va.terg.hr` | `vpl-va` | static files |
| `api.terg.hr` | `vpl-api` | the model relay: door, limit, fetch, key redemption |

Eleven Pages projects, one per address plus the reader's host. `GET
api.terg.hr/chat` answers 405 by design — the relay is POST only.

## 3. Our own code that runs on somebody else's edge

Cloudflare **Pages Functions** (Workers runtime). There are no standalone Workers
(`/workers/scripts` is empty) and no Supabase Edge Functions (`functions list` is
empty) — so this list is the whole of it:

- `src/apps/www/functions/[[path]].js` — on `vpl-www`. One rule: the reader and
  any path ending in a file extension are served from this deployment, every
  other path on `read.terg.hr` goes to `/read`. Nothing else is rewritten; the
  proxy that carried `www.terg.hr` is gone.
- `src/apps/api/functions/` — on `vpl-api`: `chat.js` and `search.js` (the relay
  itself), `fetch.js` (the search proxy), `vp.js` and `vp/[[path]].js` (redeeming a
  key or a code), and four that are not routes — `_door.js` (who may call),
  `_limit.js` (how often), `_middleware.js`, `_origins.js`.
- The assistant inside `vn` uses the same `vpl-api` door (`api.terg.hr/chat`);
  vn used to ship a second copy at `vn.terg.hr/api/chat` and no longer does —
  one allowlist, one refusal limit, one relay.
- `src/apps/vz/functions/p/[code].js` and `p/[code]/[key].js` — on `vpl-vz`: a
  published dictionary answers on its own address, and a code that opens nothing
  says so as JSON.
- `functions/_lib.js`, `functions/news/[slug].js`, `functions/sitemap.xml.js` — on
  `w3`. An article published a minute ago is already a page with a title, a
  canonical and its text in the HTML; the sitemap merges the build's list with the
  database's. No webhook, no CI, no token in a table.

Everything else is static: plain files, uploaded, served from Cache.

## 3b. A model of our own, on GCP Cloud Run

Not part of the suite's page path, and nothing under `src/` calls it — but it is
ours and it is running, so it belongs in the inventory.

| | |
| --- | --- |
| service | **`eva-granite`**, region `europe-west1` |
| image | `europe-west1-docker.pkg.dev/project-fb679d0c-…/eva-models/granite4.2-3b:v1` |
| model | `granite4.2:3b` (3.7 B parameters) served by **Ollama** |
| address | `https://eva-granite-rntubs3xva-ew.a.run.app` |
| auth | requires a **Google identity token** — an anonymous call answers `403` |
| capability | `tools`, `thinking`, `completion` — **not** vision |

```bash
TOKEN=$(gcloud auth print-identity-token)
curl -s https://eva-granite-rntubs3xva-ew.a.run.app/v1/chat/completions \
  -H "Authorization: Bearer $TOKEN" -H 'content-type: application/json' \
  -d '{"model":"granite4.2:3b","messages":[{"role":"user","content":"Reci jednom riječju: radi"}],"max_tokens":2000}'
```

Measured on 14 December 2026, from this machine:

- **cold start 32 s** to the first `/api/tags` answer, then **~106 s** for the
  first completion while the weights load into memory. After that **0.6 s** for a
  short question and **1.8 s** for a 2000-token budget. It is one instance with no
  minimum, so it goes cold whenever it is idle (`OLLAMA_KEEP_ALIVE=10m`).
- **the context window is 8192, not 1 M.** The model file itself declares
  `granite.context_length = 131072`, and the container sets
  `OLLAMA_CONTEXT_LENGTH=8192`, so a request over that is refused outright:
  `request (8445 tokens) exceeds the available context size (8192 tokens), try
  increasing it`. Raise that env var and redeploy if the longer window is wanted;
  it is a one-line change on the service, not a different model.
- **it is a reasoning model.** It puts its work in `message.reasoning` (not
  `reasoning_content`, which is what the suite's NVIDIA model uses) and returns
  `content: ""` with `finish_reason: "length"` when the budget runs out. 50 tokens
  is not enough to say "radi"; 2000 is.
- **it does not take images.** An `image_url` part is refused with
  `image input is not supported - hint: … you may need to provide the mmproj` —
  the vision projection was not built into this model. Text attachments work:
  a document pasted into the prompt was read and answered correctly.
- **PDF is not read by the service.** It accepts text and images only; there is no
  document parser behind it. A PDF has to be turned into text before it arrives,
  which is exactly what `src/apps/vf/lib/read.js` already does in the browser.

### How the suite reaches it (since 15 December 2026)

It is a provider in the settings list: **"Granite (ours)"**, address
`https://eva-granite-rntubs3xva-ew.a.run.app/v1`, model `granite4.2:3b`, and
**no key to paste**.

A Google identity token cannot be minted by a browser and a pasted key cannot be
one — it is signed by Google and lives an hour. So the door holds the credential:

- service account **`vpl-granite@project-fb679d0c-…`**, granted
  `roles/run.invoker` on the service;
- its key is in the Cloudflare environment of the one door that can reach it —
  `GRANITE_SA` on **`vpl-api`** (the shared `/chat`, used by every app; an old
  copy of the secret on `vpl` is left over from vn's removed `/api/chat`);
- on a call to a `run.app` host the door signs an RS256 JWT
  (`iss` = the service account, `target_audience` = the service origin), swaps it
  at `https://oauth2.googleapis.com/token` for an ID token, caches it per
  audience for 50 minutes, and sends it as the bearer. The page sends no key, so
  there is none to leak;
- the caller's `Origin` is **not** forwarded to it. Ollama answers 403 to an
  origin it was not told about, and the proxy used to pass every origin on — the
  first working token produced a 403 that read like a broken GPU.

Measured through the live door (`api.terg.hr/chat`, no key):

| call | time | answer |
| --- | --- | --- |
| settings *test* button, model warm | 2 s | `it answered: "ok"` |
| dock, cold (idle over 10 min) | 58 s | `radi` |
| same, first ever cold start (14 Dec) | ~106 s | — |

The timeout on the door is 240 s for this host only (120 s for everybody else) —
but the door waiting is not enough: **Cloudflare closes a proxied request at
100 s with a 524**, and a cold GPU answers in ~106 s. Measured, cold:

```
POST https://api.terg.hr/chat        → 524 after 2 m 5 s   (Cloudflare's cut)
same call again, immediately after   → 200 after 2.7 s     (the machine is awake)
```

So the first call of the day comes back as a 524 *having already woken the
instance*. The apps retry once, silently: `coldRetry()` in `ai.js` retries only a
504 or 524 — never a 400, 401, 403 or 429, which are answers and where asking
twice would spend the person's quota twice. The person presses *ask* once.

If the model is warm, none of this is visible: a call is 2–3 s.

**Still warm-costly.** The service has no minimum instance, so it goes cold after
`OLLAMA_KEEP_ALIVE=10m`; `--min-instances=1` would keep a GPU waiting around the
clock and that is a bill, not a setting to flip in passing.

## 4. What we use of Supabase

- **Postgres** — 38 tables, one set per app (`notes`, `vi_ideas`, `vr_projects`,
  `vz_pairs`, `vd_projects`, `vc_projects`, `vp_keys`, `va_projects`, `posts`…),
  **235 row level security policies**, **75 migrations** applied in order.
- **SQL functions** — about ninety of them, and they are where the rules live:
  share codes (`vn_read_share`, `vz_read_share`, …), ownership checks
  (`*_decisions_are_the_owners`, `vpl_owner_is_not_a_field`), guard triggers
  (`vp_keys_guard`, `vp_codes_guard`, `va_jobs_guard`), and account operations
  (`vpl_delete_my_account`).
- **Auth** — email and password, plus **Google**, which the project had configured
  already. Confirmation mail is off. Roles are `user_roles` + `has_role()`; a
  verified `@terg.hr` address is granted admin by a trigger, and one address
  outside the domain is written down by name in a migration.
- **Storage** — five buckets: `vr-files`, `vd-files`, `vc-files`, `va-files`,
  `article-figures`.
- **PostgREST** is the only API surface the apps use. No realtime subscriptions, no
  edge functions, no server-side code of ours runs inside Supabase at all.

## 5. What we use of Cloudflare

- **DNS** for `terg.hr` and every subdomain; **Universal SSL** for all of them.
- **Pages** — eleven projects, each deployed by `./src/deploy <app>` (which is
  `wrangler pages deploy`); `w3` and `vpl-www` also carry Functions.
- **One redirect rule** — `terg.hr` → `www.terg.hr`, path and query preserved.
- **Caching** — HTML at the edge for a minute on the article route
  (`s-maxage=60`), everything else from Cache.
- **AI Crawl Control** — Cloudflare now serves its own managed `robots.txt` for the
  zone: Googlebot, Bingbot, Twitterbot and facebookexternalhit are allowed, a long
  list of AI crawlers is not. That used to be the editor's decision; it is ours now
  and it is a toggle, not code.
- **AI Search** — the zone injects `agent:instructions` meta tags and publishes
  `/.well-known/search`. We did not write those; they can be turned off.

## 6. What is still tied to Lovable

**At runtime: nothing.** `www.terg.hr` serves our build from our repository; it
reads our Supabase project; sign-in is Supabase OAuth; fonts are served by us; the
proxy that fetched `terg.lovable.app` was deleted (`8d80af4` in `vpl`); no page
makes a request to any host but its own and the database.

**In repositories: three leftovers, none of them used.**

- `vixenarchi/terg` — the editor's own copy, still private, still syncing if
  somebody opens the project there. Upstream's last commit is "Add project README";
  it is kept as a reference for what was built and can be archived or deleted.
- `w3/drizzle.config.ts` — asks for `LOVABLE_DB_MIGRATION_URL`; our schema lives in
  `vpl/src/supabase/migrations` now. Dead.
- `w3/supabase/functions/` — two Deno functions from the editor (`article-figure`,
  `_shared/cron-auth.ts`) that were never deployed anywhere; the figures bucket is
  public and the site reads it directly. Dead.
- `w3/README.md` — the editor's product specification, not documentation of this
  site. `docs/google-sign-in.md` and `docs/publishing.md` are ours.

**In their cloud: one abandoned database.** The editor's managed Supabase project
still holds a copy of the two articles from before the move. Nothing reads it. It
can be left to rot; deleting it is a click in their portal.

## 7. How it is checked

- `./src/tools/test-all.sh` — 77 named groups in four lanes, about fourteen
  minutes: every app's own suite, the shared shell, the front door and the
  reader, the public addresses, secrets over the whole history, and a browser pass
  over what changed. Nothing it needs is a secret: the suites answer their own
  model and search doors.
- `./src/tools/stage.sh --check` — every app carries the current shell.
- `./src/tools/secrets-check.sh` — gitleaks over every commit, every file.
- `WWW_PUBLIC=1 node src/apps/vn/test/www-read.mjs` — the addresses from outside:
  six routes, six titles, one canonical each, the article's text in the HTML, and
  the apex still pointing at `www`.
