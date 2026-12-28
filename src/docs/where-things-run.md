# Where things run, and who provides what — 18 December 2026

A one-page inventory: every address, every account, every piece of code that
answers a request, and which provider it runs on. Written because the answer
stops being obvious once more than one provider is involved.

First written 30 November 2026; counts and addresses re-checked against the
live system on 18 December 2026.

> **28 December 2026 — the map moved.** The Supabase production stack now runs on the
> always-free GCP e2-micro `vpl-supa-mini` (us-central1, static 35.255.170.186) with the
> `deploy/selfhost` stack + storage; `supa.terg.hr` goes there through the tunnel. `vrouter`
> and the ERP (`eva`) run on the laptop. `vpl-agents` was deleted, `vpl-supabase` is stopped
> as the rollback. See `src/docs/platforms.md` and `deploy/README.md`.

## 1. The three accounts

- **Cloudflare** — the domain `terg.hr` (zone `aa1ccc…`), DNS, certificates and
  ten Pages projects. This is the one thing the project owns outright: the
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
| `vn.terg.hr` | `vpl` | static files + `/s/<code>` share documents (Pages Function) |
| `vi.terg.hr` | `vpl-vi` | static files |
| `vr.terg.hr` | `vpl-vr` | static files |
| `vz.terg.hr` | `vpl-vz` | static files + `/p/<code>` public dictionaries (Pages Function) |
| `vd.terg.hr` | `vpl-vd` | static files |
| `vc.terg.hr` | `vpl-vc` | static files |
| `vp.terg.hr` | `vpl-vp` | static files |
| `va.terg.hr` | `vpl-va` | static files |
| `vf.terg.hr` | `vpl-vf` | static files |
| `api.terg.hr` | `vpl-api` | the model relay: door, limit, fetch, key redemption |

Ten Pages projects, one per address. `GET
api.terg.hr/chat` answers 405 by design — the relay is POST only.

## 3. Our own code that runs on somebody else's edge

Cloudflare **Pages Functions** (Workers runtime). There are no standalone Workers
(`/workers/scripts` is empty) and no Supabase Edge Functions (`functions list` is
empty) — so this list is the whole of it:

- `src/apps/api/functions/` — on `vpl-api`: `chat.js` and `search.js` (the relay
  itself), `fetch.js` (the search proxy), `vp.js` and `vp/[[path]].js` (redeeming a
  key or a code), `bundle.js` (markdown folder in/out of notes), and the helpers
  that are not routes — `_door.js` (who may call), `_limit.js` (how often),
  `_middleware.js`, `_origins.js`, `_reply.js`, `_tree.js`.
- `src/apps/vn/functions/s/[[path]].js` (with `_lib.js`, `_md.js`) — on `vpl`:
  `/s/<code>[/<note id>]` serves a shared note as real HTML or `text/markdown`
  without the app, and a real 404 for a dead link or a note outside the share.
  The assistant inside `vn` uses the same `vpl-api` door (`api.terg.hr/chat`);
  vn used to ship a second copy at `vn.terg.hr/api/chat` and no longer does —
  one allowlist, one refusal limit, one relay.
- `src/apps/vz/functions/p/[code].js` and `p/[code]/[key].js` — on `vpl-vz`: a
  published dictionary answers on its own address, and a code that opens nothing
  says so as JSON.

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

- **Postgres** — 42 tables, one set per app (`vn_notes`, `vi_projects`,
  `vr_projects`, `vz_pairs`, `vd_projects`, `vc_projects`, `vp_keys`,
  `va_projects`, `vf_nodes`, …), **147 row level security policies**, **99
  migrations** applied in order.
- **SQL functions** — 93 of them, and they are where the rules live:
  share codes (`vn_read_share`, `vz_read_share`, …), shared-bin grants
  (`*_share_bin` for each shares table), ownership checks
  (`*_decisions_are_the_owners`, `vpl_owner_is_not_a_field`), guard triggers
  (`vp_keys_guard`, `vp_codes_guard`, `va_jobs_guard`), and account operations
  (`vpl_delete_my_account`).
- **Auth** — email and password, plus **Google**, which the project had configured
  already. Confirmation mail is off. Roles are `user_roles` + `has_role()`; a
  verified `@terg.hr` address is granted admin by a trigger, and one address
  outside the domain is written down by name in a migration.
- **Storage** — six buckets: `vr-files`, `vd-files`, `vc-files`, `va-files`,
  `vf-files` and `article-figures`.
- **PostgREST** is the only API surface the apps use. No realtime subscriptions, no
  edge functions, no server-side code of ours runs inside Supabase at all.

## 5. What we use of Cloudflare

- **DNS** for `terg.hr` and every subdomain; **Universal SSL** for all of them.
- **Pages** — ten projects, each deployed by `./src/deploy <app>` (which is
  `wrangler pages deploy`).
- **AI Crawl Control** — Cloudflare now serves its own managed `robots.txt` for the
  zone: Googlebot, Bingbot, Twitterbot and facebookexternalhit are allowed, a long
  list of AI crawlers is not. That used to be the editor's decision; it is ours now
  and it is a toggle, not code.
- **AI Search** — the zone injects `agent:instructions` meta tags and publishes
  `/.well-known/search`. We did not write those; they can be turned off.

## 6. The front door is a separate project

`www.terg.hr` is built and deployed from `vixenarchi/w3`, outside this
repository and outside these applications. Nothing in this suite depends on it.

## 7. How it is checked

- `./src/tools/test-all.sh` — 89 groups in 38 lanes: every app's own suite,
  the shared shell, shared-bin grants, secrets over the whole history, and a
  browser pass over what changed. Nothing it needs is a secret: the suites answer their own model and
  search doors.
- `./src/tools/stage.sh --check` — every app carries the current shell.
- `./src/tools/secrets-check.sh` — gitleaks over every commit, every file.
