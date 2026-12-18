# Configure

Every value you can set, where it lives, what it defaults to, and what happens if
you leave it alone. If a setting is not here, it is not a setting — it is code.

## 1. The project each app talks to

`src/apps/<app>/config.local.js` — copied from `config.example.js`, git-ignored. Two
values are required:

- **`url`** — your Supabase project URL, `https://<ref>.supabase.co`.
- **`anon`** — the **anon / public** key from *Settings → API*. It is public by
  design: row level security is the lock, not the key. A `service_role` key here
  would hand every visitor the database, and `./src/deploy` refuses to publish one.

Optional values, all with the same meaning in every app:

- **`lib`** — where `supabase-js` comes from. Defaults to jsDelivr. If you would
  rather not use a CDN, point it at a copy you host.
- **`proxy`** — your own `/chat` proxy, e.g. `https://api.example.com/chat`.
  That is the suite's `api.terg.hr/chat` in the deployed configs. With no value
  the app tries its own `/api/chat` (directly under `./src/serve` locally) and
  gives up if the host has none. Nothing points at anybody else's server by
  default.
- **`search`** — your `/search` proxy, used by `vi`. Same rule.
- **`door`** — your `/vp` door, used by `vp`.

The same two required values must be in every app you intend to run: they share
one project, not one file. That is deliberate — an app is a folder you can lift
out and deploy alone.

## 2. Supabase authentication

Dashboard → *Authentication*:

- **A key on the account follows the person.** Save the model key once in
  *settings → key → save to my account* and every app, every browser and every
  address of the suite adopts it at sign-in (`account-key-check.mjs` proves it in
  all nine). Confirm email is off, so a real mailbox is not needed to try it —
  and `terg.tester@gmail.com` in `~/.config/vpl/accounts.md` is a real address
  the suites may use when they need one.
- **Confirm email: off** to start. Without a mailbox a new account cannot get in,
  and the suite's accounts are made with a bare name (`miki@vpl.local`).
- **Site URL** — exactly one address: the `vn` host. Supabase holds one, and
  Google returns there.
- **Redirect URLs** — one line per app: `https://<app-host>/**`, plus
  `http://127.0.0.1:<port>/**` for the ports you use locally. The list lives in
  `src/supabase/config.toml` (`additional_redirect_urls`) and goes to the project
  with `npx supabase config push`; pull it first (`config pull`) or the file
  holds stale local defaults and a push would delete the app addresses.

A new app that is missing from that list does not fail loudly: Google sign-in
sends the person to the Site URL instead, so they land on `vn. `vf` was added on
2026-12-14 for exactly this reason.

Names and addresses ignore case; passwords never do. That is enforced in the
database, not in the form.

## 3. The proxy's allowlist

`src/apps/api/functions/_origins.js` — the **one** file to edit for your domain. A
full entry matches one origin exactly; an entry starting with a dot matches any
subdomain (`.example.pages.dev`). Local development (`127.0.0.1`, `localhost`,
`0.0.0.0`) is always allowed.

The provider hosts a request may be forwarded to are the `ALLOWED` list in
`src/apps/api/functions/chat.js` and `vp.js`. Adding a provider is one line there,
then `./src/deploy api`. The destination is never taken from the request.

## 4. Secrets the server side needs

Pages → project → *Settings → Variables and Secrets*. These never go in the repo:

- **`vpl-api`** — `SUPABASE_URL`, `SUPABASE_SERVICE_KEY`. The `vp` door needs the
  service key because `vp_spend` hands back the provider key of whoever issued
  the code. That function does nothing else, and logs nothing.
- **`vpl-vz`** — `VPL_SUPABASE_URL`, `VPL_SUPABASE_ANON`, for the published
  dictionary service at `/p/<code>`. The anon key is the same public key as in
  `config.local.js`; it lives in a secret so a fork does not answer for your
  project.
- **`vpl`** (vn) — `VPL_SUPABASE_URL`, `VPL_SUPABASE_ANON`, for the shared note
  documents at `/s/<code>` (`src/apps/vn/functions/s/`). The same two public
  values as `vpl-vz`; they live in secrets so a fork does not answer for your
  project.
- **`vpl-api`** — `GRANITE_SA`, the JSON key of the service account
  `vpl-granite@…` that may invoke our own `eva-granite` Cloud Run service. The
  shared `/chat` door is the only one that needs it now (`vpl`, vn's project,
  carried a copy when vn had its own `/api/chat`; that function is gone). With it
  the door mints a Google identity token and caches it for 50 minutes; without
  it the model answers `502 our model: no service account on this door`. The key
  is put in with
  `cat key.json | npx wrangler pages secret put GRANITE_SA --project-name vpl-api`.
  Nothing on the page holds it — that is the point of the provider being
  keyless.

They are read at request time. A deployment without them answers `500` with a
sentence saying which two values are missing, rather than pretending.

## 5. Accounts for the tests

The suites sign in as two people of your own project — an owner and a guest:

```bash
export VPL_EMAIL=you@example.com  VPL_PASS=…
export VPL_GUEST_EMAIL=other@example.com  VPL_GUEST_PASS=…
```

Keep them in a 600 file outside the repository (we use
`~/.config/vpl/test.env` and `src/tools/test-all.sh` sources it if it exists). No
credential is in this repository, and a suite with no account prints which two
variables it wanted and exits 0.

Some suites take more, each documented in its header: `VPL_MODEL_URL` /
`VPL_MODEL_KEY` / `VPL_MODEL` for a real pass through the funnel, `VPL_SEARCH_KEY`
(and `VPL_SEARCH_PROVIDER`) to make `vi-ai` search the live provider instead of
its canned results, and `VR_URL`, `VI_URL`, `VD_URL`, `VC_URL`, `VP_URL` to point
a suite at another address.

**Nothing the gate needs is a secret.** Every suite in `src/tools/test-all.sh`
answers its own model and search doors with a route, so `./src/tools/test-all.sh`
runs whole with only the two test accounts. A key makes a suite stricter, never
possible.

## 6. Deploying

`./src/deploy <app>` uses a Pages project named `vpl` for `vn` and `vpl-<app>` for
the rest; `PROJECT=…` overrides it. `./src/deploy <app> --dry-run` prints the file
list and uploads nothing.

A custom domain is a **CNAME to `<project>.pages.dev`** (proxied) plus the domain
added to that Pages project. A CNAME alone gives you `522` until the hostname is
attached — that is Cloudflare's way of saying the project does not know the name.

`./src/deploy` now says so itself, after the upload: it reads that project's own
domain list from Cloudflare and HEADs the first address that is not
`*.pages.dev`.

```
  reachable at https://vn.terg.hr/                      # 200, as it should be

  ⚠  https://vn.terg.hr/ answers 522: the DNS record exists but the domain is
     not attached to the vpl project. The deployment itself is fine.
         Cloudflare → Workers & Pages → vpl → Custom domains → Set up a domain
```

and for a project with no custom domain at all it says that instead of printing
a happy deployment that nobody can reach. The list comes from the API rather
than from a table in this repo, so it cannot go stale.

Two things are easy to forget and both look like a bug:

- a new address must be added to `_origins.js` (or the proxy refuses the call);
- a new address must be added to Supabase's Redirect URLs (or Google sign-in
  returns to the Site URL).

## 7. The agent (`va`)

`src/agent/agent.env.example` lists every value, with comments. In short: where jobs
land (`VPL_JOBS`), which model to use, and — for the queue mode that reads
`va_jobs` — the agent's own account (`VPL_SUPABASE_URL`, `VPL_SUPABASE_ANON`,
`VPL_AGENT_EMAIL`, `VPL_AGENT_PASS`).

The agent is a worker with a shell in a job directory. It is deliberately not
reachable from a browser: a page that could command it would be remote code
execution with a login screen. It *pulls*: the desk writes a row and a folder,
the agent claims the job by writing to it, and the desk polls only while a job is
in flight.

## 8. What has no setting

There is no theme to configure beyond the three in the bar (paper, ink, comic),
no layout switch, no feature flags, no analytics id, no consent banner. The
palette is `src/packages/shell/tokens.css`: change it there, run
`./src/tools/stage.sh <app>`, and every app follows — which is also the answer to
"can I rebrand it".
