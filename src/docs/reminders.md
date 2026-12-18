# Reminders — what a future me needs, that nothing else records

Not rules (those are `src/docs/rules.md`, each with a test). Not the layout (that is
`src/docs/current-deployment.md`). This is the practical memory: where the hidden things live, what
bites on this machine, and what to run when there are only ten minutes.

## Where things live

| what | where |
| --- | --- |
| test accounts | `~/.config/vpl/test.env` — `VPL_EMAIL`, `VPL_PASS`, `VPL_GUEST_EMAIL`, `VPL_GUEST_PASS` |
| agent's own account, model key, mail | `~/.config/vpl/agent.env` (the `vp_` slip in it **runs out** — see `src/docs/vp.md`) |
| spare `vp_` slips, 200 calls each | `~/.config/vpl/agent-slips.env` (0600; move one line into `agent.env` when a slip empties) |
| tokens and model keys collected over time | `~/.config/vpl/accounts.md` |
| API token cache (0600) | `~/.config/vpl/api-token.json` |
| the mail app password | `~/.config/vpl/agent.env` (`MAIL_ACCOUNT`, `MAIL_APP_PASS`) |
| Supabase url + anon | `src/apps/vn/config.local.js` (and every app's), `/tmp/sb.txt` |
| Supabase link for pushes | `src/supabase/.temp/` (`project-ref`, `pooler-url`) |
| MCP registration | `~/.free-pi/src/agent/mcp.json` |
| skills an agent runs | `src/skills/vpl-notes`, `src/skills/vpl-apps` → `~/.agents/src/skills/` |

**Never commit** those; `credentials/`, `*.env`, `config.local.js`, `vendor/`
are ignored.

## If you have ten minutes

```bash
./src/tools/stage.sh --check          # the vendor copies are current
./src/tools/map.sh | head -40          # tables, ports, suites
node src/tools/vpl-api.mjs me          # who you are, counts per app
./src/tools/test-all.sh                # the gate (89 groups, 38 lanes; VPL_JOBS=8)
```

If `me` says "not signed in": `node src/tools/vpl-api.mjs login "$VPL_EMAIL"`
(password from `$VPL_PASS`).

## Traps that cost time here

- **`UID` is read-only in bash** — use `MYID`.
- **`local a="$1" b="…$a…"` fails under `set -u`** — assign in two statements.
- **An inline `style` or `--var` beats a media query.** Rail width, themes:
  use a class or a `<style>` rule, never an inline style.
- **A repaint eats a `.click()` fired from `pg.evaluate`** — aim at the list again
  after the repaint, or click through a locator.
- **`Number('')` is 0.** Missing env reads as a real value; guard with `||`.
- **Playwright `fill` on a hidden panel times out** — ask `isVisible()` first.
- **A worker script in `/tmp` cannot `import 'playwright'`** — put test scripts in
  `src/apps/vn/test/`.
- **A `<dialog>` asked about through a locator lies** — read it with
  `pg.evaluate`.
- **`curl` does not see the edge-injected script** the browser receives; to prove
  "no beacon" use a real browser (`request` event + `documentElement.outerHTML`).
- **`npx supabase db push` refuses if the remote history has a version that has
  no local file.** Two real cases: 38 files lived in `vixen/src/supabase/migrations`
  (restored), and `20261120000000` was a full schema dump (moved to
  `src/supabase/bootstrap/`, history repaired with
  `migration repair --status reverted 20261120000000 --remote --yes`). Never push
  the dump as a migration.
- **Cloudflare's beacon cannot be switched off through wrangler** — its token has
  no RUM scope (`403` on `/accounts/…/rum/site_info`). The dashboard path is
  account → *Analytics & Logs → Web Analytics → Manage site → Advanced options →
  JS snippet injection → Disable*, then *Caching → Purge Everything*.
- **The Google account needs an app password** for IMAP/SMTP; the account
  password gets `[ALERT] Application-specific password required`. The working one
  is in `agent.env`.
- **A finished `va` job is frozen for colleagues** (VA-2). If a test wants to
  change one, it has to be the owner or it has to reopen it (`status=queued`).
- **`key-check` wipes `vpl_ai`** while it runs. After the gate, the agent's model
  key has to be put back (it is read from the vz dictionary "Test account").
- **A `vp_` key is a slip of N calls, not a password.** It is minted by
  `src/tools/agent-vp-setup.mjs`, spent one credit per model call, and it *runs
  out*. When an app answers `that key is out of calls`, the app is fine — the
  slip is empty. Check and re-mint with the snippet in `src/docs/vp.md`
  (§"Making a slip, and what it costs"). The plaintext is shown once; nothing
  can recover it later, so re-minting is the only way forward.
- **A reasoning model is charged for thinking out of `max_tokens`.** The suite's
  own model (`vpl/nemotron-3.5-lightning-30b-a3b`) will spend 3400 tokens
  thinking about a 12 KB document and return `content: null` with
  `finish_reason: 'length'` — a 200 that looks like an empty answer. At 16000 it
  answers the same part in 16 seconds. Budget for the thinking, and never read
  `content: null` as "the model had nothing to say".
- **A click is a read: never make it wait for a write.** `vn` opened a note
  with `if (S.dirty) await flush()` and then fetched the note again. One save
  that stalled for minutes froze the entire tree — the address changed, nothing
  was painted, and the browser offered to kill the tab. The rule: take the text
  off the surface, hand the write to a queue, and open what was clicked now.
  `src/apps/vn/test/click-check.mjs` holds a save open and asserts a click still
  works (old code: never opened; new: 26 ms).
- **The list already carries every body, so a click needs no request.**
  `listNotes()` selects `body`; `getNote()` per click added nothing but a round
  trip. The browser holds about six connections per host, so forty clicks queued
  behind each other with a median wait of 1.7 s — measured, not guessed. Fetch
  only what is genuinely not in hand (a deep link, a note shared by code).
- **`chat.js` must forward the caller's `Origin` to upstream.** The suite's own
  `/vp` door asks who is calling; without the header a `vp_` key works from
  `src/serve.py` (which adds it) and fails deployed with a message that names a
  network problem. It also needs `api.terg.hr` on `ALLOWED`, or the proxy
  refuses to forward to the one model the suite issues keys for.
- **`api.terg.hr/chat` and `src/serve.py` keep two allowlists.** They drifted
  once (`api.terg.hr` was on one and not the other), which is how a feature
  works locally and dies in production. Change one, change both.
- **`eva-granite` is ours, is warm-able, and has a 8192 context, not 1 M.**
  Details in `where-things-run.md` §3b. In short: `gcloud auth print-identity-token`,
  then `POST .../v1/chat/completions`; cold start 32 s + ~106 s for the first
  completion, then 0.6 s; `message.reasoning` not `reasoning_content`; no vision
  (`image input is not supported`); no PDF. The 1 M figure is the model's
  `granite.context_length`, but the container sets `OLLAMA_CONTEXT_LENGTH=8192`,
  which is what a request is measured against. Wake it with a cheap call before
  real work rather than wondering why the first answer took two minutes.
- **Cloud Run `eva-granite` is a separate thing and nothing in this repo uses
  it.** `gcloud run services list` shows it in `europe-west1` (image
  `granite4.2-3b:v1`), answering 403 to the public because it wants an identity
  token. No file under `src/` mentions `granite`: the suite's models arrive as
  a provider key in `vpl_ai`, and the agent gets a `vp_` slip in front of that.
  Before blaming this repository for spending GCP credit, check there first.

## Habits that keep the suite honest

- **Change the shell → `src/tools/stage.sh <app>`** for every app you will deploy, or
  the gate stops at the first line.
- **A new suite is not in the gate until you add its `run` line**, and a suite
  that never runs is green by absence.
- **A new app is one folder, one table prefix, one Pages project, one lane.** The
  recipe is `src/prompts/add-an-app.md`.
- **A migration is re-runnable** (`if not exists`, `create or replace`, drop the
  trigger before creating it).
- **Push with a commit** — the release notes are the commit messages; they say
  what the person saw and what the fix was.
- **Check the deployment, not the build**: `./src/deploy <app>`, then
  `curl -s -o /dev/null -w '%{http_code}' https://<app>.terg.hr/`.

## What the person prefers

- Croatian in conversation, English in code and docs.
- Bullet lists with a **bold label**; no markdown tables in chat.
- Colour is never the only signal: a word or a mark beside it.
- Typed text is never centred.
- "A skip is not a pass", "never delete by content", "a token is a person",
  "the service key is never held by a tool".
- Before saying something is done: run it, open it, or check the specific test —
  and say what was checked and what was not.
