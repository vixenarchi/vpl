# Changelog

All notable changes to vpl. The format follows
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/) and the version is
[Semantic Versioning](https://semver.org/spec/v2.0.0.html). What a feature and a
fix mean in these numbers is in
[`src/docs/versioning.md`](src/docs/versioning.md).

## [Unreleased]

## [0.27.1] - 2027-01-02

### Fixed

- **the theme and the language follow you between apps at once** — they now ride a cookie on
  `.terg.hr` and are read before the first paint, so the next app no longer shows paper and
  English until the account answers (each origin has its own `localStorage`).
- **the chat bar goes away when you sign out** — it sat outside `#app`, so `out` left it on
  the gate; it is hidden on the gate and back after signing in.
- **the start page's ◐ works** — `gate.js` drew it and nothing wired it.
- **the public directory's search field is a field again** — the `select` next to it was
  100% wide and squeezed it to ten pixels.

## [0.27.0] - 2027-01-02

### Added

- **The theme rides with the account** (`user_settings.theme`): pick paper, ink or comic in any
  app and the other ten open in it too; read at boot and saved on change.
- **`vm` (chat) gets the settings gear** — the same dialog, the same six tabs, and the app
  switcher in its bar (it was the one app without a way out).
- **The settings dialog's labels are in the catalogue** — 683 labels now cover the dialog
  itself (tabs, buttons, theme notes, placeholders); `en.json` is a union, a hand-added label
  never disappears.
- **MCP connections** — settings → **apps**: a name and `connect` makes a `vplmcp_…` token
  (shown once, revokable there); the hosted door `POST https://api.terg.hr/mcp` speaks
  JSON-RPC 2.0 (initialize, tools/list, tools/call) with `whoami`, `notes_list`,
  `notes_search`, `notes_read`, `notes_write`. Tokens live in `vpl_mcp_tokens` as sha256, and
  `vpl_mcp_call()` does the work as the owner — no service key in the door.
- **VOTE-01 — a decision can be voted on** — `vpl_votes` (one row per person per decision) and
  a ▲/▼ box beside the answer in vd and vc; a second press takes the vote back.
- **The public directory** — one view over what people published (`vpl_directory`: notes with
  `is_public`, dictionary entries with `published`), a search box and an app filter on the
  start page, and **add to mine** (a copy into your own space, never a grant:
  `vpl_directory_copy`). `visibility` on `vc_standards` / `va_templates` / `vpl_templates`
  now knows `public` too.
- **The chat agent** — in `vm` a message `!do <sentence>` asks the model for a list of steps
  (`note` / `idea` / `requirement`) and runs them as the signed-in person, then says in the
  room what it made. One sentence in, notes and ideas out.
- **A new account starts with one note** — *Start here — how vpl works* (English, deletable);
  the text is a module string, so the note never arrives as the page's HTML.
- **Contextual help** — `?` in the settings head explains the tab you are on; `help` typed in
  the chat explains the screen, in a small box.
- **Klica speaks MCP** — the standalone client adds a server by URL and token (name, url,
  token) and calls `vpl_*` tools through `https://api.terg.hr/mcp`; the download link sits in
  the start-here note (a public `vf` folder).

### Fixed

- **Changing the language repaints at once** — the catalogue remembers the English key a node
  was translated from, so hr → de → en each work without a reload (it used to need F5, and
  the second language found nothing left to translate — the mixture seen in settings).
- **the settings dialog is the same in every app**: its own ✕ is neutral (no browser-default
  box in apps that never styled it), `.set-panels` has one fixed height with an inner scroll,
  and no sideways scrollbar.
- **the notice's sentence follows the language** — it is a row in `vpl_notices` (its English
  text is the key) and the banner now goes through `t()`; the texts are in `lang/code.json`
  (683 labels, hr/de/ru/pl).
- **settings: one height for all six tabs** — `.set-panels` is a fixed 18rem with the scroll
  inside (the team tab used to add 26px); ✕ and ◐ sit 5px from the dialog's right edge.
- **toast and msg translate what the code builds** — 97 runtime strings are in the catalogue
  (803 labels) and a sentence like "could not save: HTTP 500" is translated on its head
  before the colon; "this deletes {notes} note(s) …" became keys with placeholders.
- **the chat proxy allows `vm.terg.hr`, `vpl.terg.hr` and `vrouter.terg.hr`** — the two apps
  were refused by origin and the lab's router by host, so the agent could not reach a model.
- a fresh database seeds the team channel (the app-events trigger writes into it).
- `chat_unread` no longer times out on a channel with hundreds of thousands of messages.
- the switcher and the dock list **every app in `apps.json`** (eleven, chat included) — the
  checks now read the file instead of counting to nine.

## [0.26.0] - 2026-12-30

### Added

- **Chat is its own app — `vm`** (vm.terg.hr): the same screen, out of vn's folder, with its
  own config, icon and Pages project; the wheel lists it (ten bubbles).
- **`./src/serve-all`** — the whole suite from one port under a path: `/vn/`, `/vr/`, `/vpl/`,
  `/vm/` … (`src/serve_all.py` rewrites the absolute paths in the HTML to the app's prefix and
  follows the Referer for a call like `/agent-manifest.json`); the switcher knows the path mode.
- **A chat line in the bar** — unread chat messages are said once at the top of every app
  ("N new messages in chat", link to `vm.terg.hr`), with a switch in **settings → theme**
  ("chat messages in the bar").
- **`vm · chat` in the gate** — a new group (`vm-check`): the channels list, a click moves the
  mark and shows the other channel's messages.
- the schema dump (`deploy/db/vpl_schema.sql`) regenerated: `vpl_notices`, `vpl_templates`,
  `visibility` on `va_templates` / `vc_standards`, their policies — all-in-one and selfhost
  carry the template system now.
- `vpl` (start) in the all-in-one and selfhost nginx (`vpl.localhost`), and `vm.localhost`.

### Fixed

- **`chat_unread` timed out** on a channel with 680k messages (hosted statement_timeout) and
  the whole chat page showed no channels: it counts at most 99 now (a `limit 99` subquery).
- `chrome-check` closes every notice (an announcement and the chat line are two boxes).
## [0.25.0] - 2026-12-30

### Added

- **The agent panel runs a network** — "ask this network" fetches the definition the manifest
  names (`agents/vpl-network.json`), takes the front agent's instructions and asks it on the
  caller's own model key (through the suite door). `./src/deploy` now carries `agents/`, and
  `vn` and `vpl` publish `agent-manifest.json`.
- **the api door speaks the hosted Supabase again** — `api.terg.hr` constants and its
  `SUPABASE_URL` / `SUPABASE_SERVICE_KEY` secrets pointed at the parked mini; with them the
  door answered 401 to a valid hosted session.
- **`vpl · start` in the gate** — a new group (`vpl-check`): the wheel holds nine bubbles with
  the right hrefs, the hub names the app under the hand, a narrow screen becomes a list, and
  the ✦ agent panel opens (`vpl` on port 8110).
- **docs: `src/docs/agentic.md`** — the three files, the network, the panel, fail-closed.
- **`team-out/devpost-submission.md` + `devpost-demo-script.md`** — the submission text and a
  shot list for the two-minute video.

### Fixed

- **gitleaks allowlist** — the hosted project's public anon key (carried by the api door) was
  a finding; allowlisted like the other two.
- `bundle-check` looks its own notes up by id from the export it just made.

## [0.24.0] - 2026-12-30

### Added

- **Russian and Polish in the language picker** — `lang/ru.json` (623 labels, Cyrillic) and
  `lang/pl.json`, `русский` + `polski` in `LANGUAGES`; the catalogue is 623 labels (20 new from
  the template dialogs) and hr/de/ru/pl are all full.
- **`vpl` — the start page** (vpl.terg.hr): the nine apps as one wheel, in the look
  vi gave the funnel (round stops, an ink line, a solid shadow); the hub says what the
  bubble under the hand is. The list is `apps.json`; a new row is a new app.
- **The notices are rows now** — `vpl_notices` (`active`, `apps`, `tone`, `text`, `href`,
  `until`), read by the shell on boot with the anon key; select is public, every write is
  `is_team_owner()`. The code list stays as the seed/fallback. Turning an announcement on
  or off is no longer an edit and a deploy.
- **vc library: a standard can be shared with the team** — `vc_standards.visibility`
  (`private`|`team`), a `team_members` read policy, a tick in the library editor.
  The template picker marks a shared template with `· team`.
- **What to make is rows now (vd, vc)** — `vpl_templates` (app, label, about, needs, out,
  kind, system, task, shape, extra, visibility), the ＋ dialog in both apps, the ✕ for a
  template of your own, and a “share with the team” tick (the same `team_members` read
  policy as va). The built-ins stay in `templates.js`.
- **va: a template can be shared with the team** — `va_templates.visibility`
  (`private` | `team`), a `team_members`-scoped read policy, a “share with the team”
  checkbox in *what to make*, and a `· team` mark on templates somebody else shared.

### Fixed

- **a notice row with `apps: ['*']` is for every app** — the runtime read the string `*`
  and the row carried a list; the line never showed. Mapping fixed (notices from the
  database appear now).
- **`vpl` (start) gate styles** — the app had no `.gate` rules and the sign-in form stood
  in the corner.
- the chrome-check notice test and the vf/va rail polls (waiting, not instant).

## [0.23.0] - 2026-12-29

### Added

- **A shared thing says who shared it (SHARE-01)** — the shared-with-me row now reads
  `grantor · date`, every app's settings carry a **team** tab (member + role, read from
  `team_members`), and a grant that disappears says so ("the grant for X was removed")
  instead of the banner going quiet.
- **`INSTALL.md`** — the public install guide, in English, for a person and for an agent: try online,
  Docker (one command, with the demo login `vpl` / `vpl01!` baked into the image), the no-install
  desktop build, from zero on free Supabase + Cloudflare Pages, and the always-free GCP e2-micro.
- **`docker pull` for the all-in-one** — `.github/workflows/image.yml` builds `deploy/allinone/Dockerfile`
  and pushes `ghcr.io/vixenarchi/vpl-allinone:<version>` (+ `latest`) on every release tag; `deploy/README.md`
  §A has the pull commands, persistent storage on Linux and Windows, and a six-step recipe for an agent.
- **The selfhost stack can hold the files too** — `deploy/selfhost/storage.compose.yml`
  (storage-api 1.112.8, file backend, `volumes/storage`) and `/storage/v1/` in the nginx.
- **CORS in the selfhost nginx** — the preflight answers 204 with the headers the browser
  asked for, and storage answers carry `Access-Control-Allow-Origin` (gotrue and
  storage-api have no envoy in front of them once the stack is your own).
- **Google sign-in in the selfhost gotrue** — `GOOGLE_ENABLED/CLIENT_ID/SECRET` in
  `deploy/.env`, `GOTRUE_EXTERNAL_GOOGLE_*` in the compose.
- **The always-free e2-micro recipe** (`deploy/README.md` §E) and **the restore checklist**
  (roles before the dump, `search_path`, `GRANT … TO supabase_storage_admin`, ownership).
- docs: `platforms.md` and `where-things-run.md` carry the map after the move — production
  on the e2-micro mini, vrouter and the ERP on the laptop.

### Fixed

- **the web image carries the shell** — `vendor/` is git-ignored, so a fresh build had no
  CSS and no JS; the Dockerfiles stage it in (`deploy/selfhost`, `deploy/allinone`).
- **the test account's tree** — `test-data-clean` trims `vn_notes` (newest 60 kept); 17,909
  notes made the runner read a huge tree and timed every walk out.
- `vf-check` reads painted things in a wait (142/143/preview), not in the instant the row lands.

## [0.22.0] - 2026-12-28

### Added

- **The labels a screen paints after boot** (the gate, dialogs) are translated too:
  `i18n.js` watches the DOM (MutationObserver, debounced) and repaints; placeholders and
  `title`/`aria-label` are extracted as labels — the catalogue is **603 labels**, hr + de filled.
- **The language is the person's**: `public.user_settings` (one row per account, RLS
  `auth.uid() = user_id`), read at boot; `localStorage['vpl.lang']` stays the offline cache.
- **Deploy anywhere** — `deploy/`: `selfhost/` (docker-compose: db + gotrue + postgrest + web,
  with `db/vpl_schema.sql`), `allinone/` (one container), `cloudrun/` (image for Cloud Run),
  `desktop/` (PGlite + supabase-lite PoC: nine apps on nine ports 54322–54330, local accounts
  in `local_users`, storage on disk, `start.sh`).
- **Cloud Run** — `cloudbuild.yaml` + a `cloudrun` CI job (push to master → gate → Cloud Build →
  `vpl-site`). `deploy/cloudrun` nginx envsubst template (`PORT`, `VPL_APP`).
- `chrome-debug` workflow: the chrome walk alone on a fresh runner (3 min instead of the hour).

### Fixed

- **`[object Object]`** on a failed sign-in: GoTrue answers `{code, error_code, msg}` with no
  `message`; `api.js` normalises it (`authError`).
- **Google sign-in**: the provider was off on supa.terg.hr (`google:false`); enabled with the
  vixen-project OAuth client and callback `https://supa.terg.hr/auth/v1/callback`.
- **vz "hide values"**: the list repainted with the old `hide_values`; it repaints after the save.
- **vi, vz, vr: the phone notice** lives in the welcome screen when no document is open
  (`column: ['#spec','#welcome']` etc.) — a walk without a document is not an empty screen.
- `switcher.js` knows the desktop POC ports (54322–54330) and links within them.
- chrome-check: waits for the notice to move to the column (poll) instead of a fixed 700 ms;
  CI pins `playwright@1.65.0` (chromium 1254).

## [0.21.0] - 2026-12-26

### Added

- **The suite can speak other languages.** Every visible label was pulled into
  one catalogue (`src/packages/shell/lang/en.json` — 408 labels, the key is the
  English sentence itself) by `src/tools/i18n-extract.mjs`, and two languages
  were written over it: hrvatski (`hr.json`) and Deutsch (`de.json`).
  `src/packages/shell/i18n.js` swaps the labels when the language is not
  English; the choice is a `language` select in the theme tab of the settings
  dialog, remembered per person in `localStorage['vpl.lang']` — the same place
  the theme lives. The language files travel with the shell: `stage.sh` copies
  `vendor/lang/` into every app. See [`src/docs/i18n.md`](src/docs/i18n.md).

## [0.20.0] - 2026-12-26

### Added

- **The group has an admin page.** `vn/admin` shows the team in one place —
  `team_members` with name, role and about — and the three things a group does:
  add a member, change a role, remove. The door is the link (anyone who has it
  reads the list); the hand is the owner's (only a signed-in owner writes). The
  rule lives in the database: `is_team_owner()` is SECURITY DEFINER (a policy on
  `team_members` must not read `team_members` through RLS), `team_members_read_link`
  lets anon and authenticated read, the three owner policies let only an owner
  write. An owner cannot remove their own row from this page — a group with no
  owner is a lockout.
- **The router's ledger, on a page.** `vn/stats.html` reads `vrouter_calls`
  through the member policy and shows usage per client and provider. A client
  with no rows is `no data`, never `zero cost` (VR-001); a period filter is
  there and rows from before v1.2 carry a mark (VR-002).
- **A gate that runs on every push.** `.github/workflows/ci.yml`: `test-all.sh`
  (the same 97 checks) on a GitHub runner, then the nine Pages deploys and the
  services step — the deploys run only after the gate is green, and each missing
  secret names itself in an annotation instead of failing a log nobody reads.
- `src/tools/config.sh` builds every app's `config.local.js` from the same
  values the deployment carries (url, anon, proxy, search, door); the gate walks
  with the config the deploy would ship.
- `src/tools/test-data-clean.mjs` sweeps the test accounts' own leftovers (the
  rows a walk created in an earlier run) before the walk starts — for both the
  owner and the guest account, in every app.

### Fixed

- **A browser could not sign in on the self-hosted project.** The CSP
  `connect-src` in all nine `_headers` (and `src/serve.py`) listed
  `https://*.supabase.co` but not `https://supa.terg.hr`: the page loaded and the
  sign-in was refused, so every walk measured an empty page. The deployed header
  already had it (patched by hand on 24.12); now the repo says so too.
- **The storage policies lost `AS RESTRICTIVE`** when they were replicated from
  xwfe during the self-host cutover. `va_files_job_task` and its two siblings
  were permissive, so a shared editor could write a job's `task.md` — 200 where
  the walk expected 403. Recreated from the migration (20261217000000).
- The gate's walks wait for what they measure: the viewer text, the strength
  chip, the rows, the removed row, the guest's own page (poll instead of the one
  read that happened before the repaint). The gate runs one lane on the
  two-core runner and retries a failed group once, printing every FAIL line of
  both attempts.
- `.gitleaks.toml` allows the self-hosted anon key by its literal value (it is
  public by design — the browser sends it on every request; RLS is the lock).

## [0.19.0] - 2026-12-24

### Added

- **Shared with me, said once, in every app.** The six project apps (`vi`,
  `vr`, `vz`, `vd`, `vc`, `va`) now hang the same sign `vf` hangs: a
  `shared with me` banner at the top of the rail with the count, and under it
  one row per thing somebody addressed to this address — the row opens the
  thing, the word on its right says whose grant it was. A grant put in the
  bin keeps quiet there; a pending one is not listed.
- The desk apps read the grants through their own database surface
  (`listMyGrants`), so the banner costs one small query per rail repaint and
  no new privileges: the database had already decided what is shared.

## [0.18.0] - 2026-12-24

### Added

- **VF refresh and shared-with-me.** `vf` now has a refresh button in the bar and
  a `shared with me` section in the rail; the bin rows now show file names and
  folder names instead of a blank line.
- **Refresh in all apps.** `vi`, `vr`, `vz`, `vd`, `vc`, `va` and `vf` carry the
  same refresh control so the rail can be reloaded on demand, not only on
  focus/visibility.

## [0.17.2] - 2026-12-23

### Fixed

- **API functions follow the migrated Supabase project.** `src/apps/api/functions/{chat,vp,bundle}.js`
  now point at the new project (`xwfeuygejwtciffywnvh`); the nine browser apps were switched in
  their local `config.local.js` and redeployed. Public DB rows, auth users and 3,537 storage objects
  were copied to the new project; the old `vixen` project remains untouched as rollback.
  The VN bundle exporter now pages through every note, so a migrated account with more than 1,000 notes keeps children in exported zips.

## [0.17.1] - 2026-12-23

### Fixed

- **CHAT-03 — test accounts no longer fill `#team` with app events.**
  `chat_notify_app_event()` now skips `vpl-agent@terg.hr` and
  `terg.tester@gmail.com`; the 2,214 app-event rows those gate fixtures had
  written were removed. Real app events (swarmlab, eva, particle1, Vladimir,
  bpajic) remain visible. Verified by Playwright QA (both test accounts write
  notes without a #team event; real event visible).

## [0.17.0] - 2026-12-23

### Added

- **VEC-01 — chat vector search, scoped by the same channel boundary as chat.**
  `chat_embeddings` (pgvector 0.8.2, 384-dim `granite-embedding` from local
  Ollama), `chat_search_text` and `chat_text_search` RPCs, and a backfill path
  in `shared/ops/chat-vector.mjs`. Embeddings are readable only in channels the
  actor may read: the table policy uses `chat_can_read(channel)`, direct writes
  are revoked (writes stay through `chat_embedding_upsert`), and `chat_search`
  also applies the scope. Backfilled 2,193 messages; eva-agent sees only
  `team`/`host` directly and `team` via RPC, lab sees only `lab`/`team`.
- **VEC-01 — `searchChat` shell wrapper.** `src/packages/shell/find.js`
  exports one read-only `searchChat(query, channel?, limit?)` returning
  `{ channel, at, from, body, score }`; no model is downloaded in the browser
  (uses the database text fallback until a server-side embed endpoint exists).
- **CHAT-12 — membership is the agent boundary.** Agent reads and writes are
  allowed where the agent is a `chat_member` (plus `#team` and its own
  channel); `#friend` has no agent members. `vpl-api.mjs` allowed-channels and
  `chat_send` follow the same rule.

### Fixed

- **VEC-01 RLS leak closed.** `chat_embeddings` had `using (true)`; direct
  reads now return only readable channels and direct insert/update/delete is
  revoked. `chat_search` gained the `chat_can_read(m.channel)` filter.
- **VF-DL-01 — one documented private file-delivery path.** `src/docs/vf.md`
  documents `GET /storage/v1/object/authenticated/vf-files/<node_id>/<file>`
  with apikey + Bearer JWT; the bucket segment is required (without it the
  answer is a false `Bucket not found`).

## [0.16.3] - 2026-12-22

### Fixed

- **CHAT-11 — an agent may write only where it can hear.** `chat_send` now
  refuses an agent write to any channel other than `#team` or its own home
  channel, with a named reason; a lost reply is no longer reported as a
  successful write. Verified: eva-agent -> `#friend` returns 400
  `an agent may write only to #team or its own channel (#host); a reply in #friend would be lost`.

## [0.16.2] - 2026-12-22

### Fixed

- **INGEST-01 source hash.** `extractFile` computes SHA-256 of the uploaded
  bytes in the browser and the save RPC writes it into every VR detail and VI
  reason, so each accepted row names the exact source file.

## [0.16.1] - 2026-12-22

### Fixed

- **INGEST-01 XLSX parser.** The SheetJS build is now loaded from jsDelivr
  (`xlsx@0.18.5`), not the CDN that answered but failed inside the chat page.
  Verified with a real XLSX: the file reaches the preview and stops at the
  expected `no model key` gate instead of a parser error.

## [0.16.0] - 2026-12-22

### Added

- **INGEST-01/02/03 — attach a document in chat, parse it with the user's own
  model, preview, then write.** The composer has a 📎 button; PDF (pdf.js),
  XLSX/XLS (SheetJS), DOCX (mammoth), CSV/TXT/MD/JSON and images are extracted
  in the browser. The person's model key receives the text (or image) and a
  strict JSON schema; the preview lists each proposed requirement with its
  quote and location, and nothing is written until `save selected`. Saving goes
  through `chat_ingest_save` into the room's VR project as draft refs with the
  source hash/link. `drop` writes nothing.
- **INGEST-04 — an attachment is history, not permanent context.** The
  attachment and its extracted text live only in the pending ingest object; on
  save or drop it is cleared and the next chat turn cannot resend it.

## [0.15.1] - 2026-12-22

### Fixed

- **CHAT-10 empty save.** `saveContext` now ignores an empty or whitespace-only
  body instead of inserting a context row with no words; a panel that can POST
  an empty form no longer grows a silent row.

## [0.15.0] - 2026-12-22

### Added

- **CHAT-10 — one context carried between apps.** `vpl_context` stores one
  short carried context per person and firm, protected by RLS; the dock reads
  it before an answer, adds only the current app and what is viewed, and shows
  the carried text in a `context` panel with a `forget` action. A sentence saved
  in vn is readable in vi for the same account; the same account under a
  different `vpl.firm` sees nothing. The dock prompt treats carried text as
  continuity, not as the current document.

### Fixed

- **CHAT-08 gap naming.** `chat_recording_read` now returns explicit `gap` rows
  with `gap_start`/`gap_end` and a sentence such as `Recording was off from … to
  …`; a reader no longer has to infer an off span from a missing message.

## [0.14.0] - 2026-12-22

### Added

- **CHAT-09 — one mail per recorded conversation.** A room maps to one VPL
  requirements project through `chat_room_projects`; `/zapisnik on` refuses a
  room with no project instead of creating one silently. When recording ends,
  one `chat_minutes` row is written: every requirement-like sentence from the
  span becomes a draft `vr_reqs` row with its quote, the human recipients are
  snapshotted, and `not_captured` names the off period before the span. The
  `chat-minutes-mail` worker sends exactly one mail per row and marks it sent.
  Verified on `vpl-chat-test`: one sentence produced one draft
  `CHAT-20261222-080303-01`; one mail reached `vpl-agent@terg.hr` and
  `terg.tester@gmail.com`; a second worker run sent nothing.

## [0.13.0] - 2026-12-22

### Added

- **CHAT-08 — a recording switch for the room.** `/zapisnik on|off`, plus a
  visible `● zapisnik` control, changes a server-side state read by every
  member on the next poll. A recording span is opened and closed in
  `chat_recording_spans`; messages outside a span are absent from
  `chat_recording_read`, so an off period cannot leak into the minutes.
  An agent may ask for the minutes to start, but the RPC refuses an agent
  actor with `an agent may ask, but may not start the minutes`. Verified with
  a two-step probe: on, one message, off, one message; only the in-span
  message appeared in the read; the agent-on call returned 400.

## [0.12.0] - 2026-12-22

### Added

- **CHAT-04 — the message shows a person, not a mailbox.** The chat meta line
  uses the team member's display name and role and keeps the address in the
  hover title; the room name is named once at the top. Verified with the
  `vpl-link` room: `Host · agent`, `Vladimir · owner`, `Lab · agent`.
- **CHAT-05 — a new message leaves a marker.** The message panel is now a real
  scroll container; a reader more than 80 px from the bottom gets a visible
  `new messages — jump to latest` button with a count, and one click returns to
  the newest message. Opening a channel starts at the newest message and your
  own message always lands at the bottom. Verified with a remote message while
  scrolled up: badge `1 new message`, click returned to bottom.
- **CHAT-06 — newest first, if the reader asks.** A per-person `view` selector
  persists `newest bottom` (default), `newest top`, and `follow live`. In
  `newest top` the list is reversed and the composer and notice move with it;
  the setting survives a reload.

### Fixed

- The chat layout no longer grows the whole page with the message history; the
  message panel scrolls itself, so the bottom threshold and the marker describe
  the same surface.

## [0.11.3] - 2026-12-21

### Fixed

- **Chat selection** — the chat poll rebuilt the whole message list every
  3 seconds, so selecting words in a message collapsed the selection to the
  start of the block. The list is now rebuilt only when the set of envelopes
  changes, and never while a selection is live. Verified with a Playwright
  probe: selection `chat bus s` stayed selected after 4.5 s; before the fix it
  collapsed to an empty range.

## [0.11.2] - 2026-12-21

### Fixed

- **TEAM-02 backfill** — rows stored with `pending=true` before 0.11.1 for
  addresses that already have an account now become real grants
  (`pending=false`) on vi/vr/vz/vd/vc/va; genuine invitations to addresses
  without an account stay pending. Migration
  `20261221000400_team_share_backfill_pending_false.sql` (applied live; guard
  trigger disabled only inside the backfill transaction).

## [0.11.1] - 2026-12-21

### Fixed

- **TEAM-02 on vr/vz/vd/vc/va** — those five share tables default `pending` to
  true; an ordinary REST share call for an existing account without an explicit
  `pending:false` stored a waiting invitation, so the edit-grantee could not
  pass it on. `vpl_share_guard()` now clears `pending` when the target address
  exists (unknown addresses stay owner-only invitations and are refused for
  edit-grantees); migration `20261221000300_team_share_known_pending_false.sql`.
  Verified on all six project apps with the Lab-style body omitting `pending`.

## [0.11.0] - 2026-12-21

### Added

- **TEAM-02 across the other sharing apps** — edit implies the right to invite
  now applies to `vi`, `vr`, `vz`, `vd`, `vc`, `va` and `vf` as well as notes:
  generic `vpl_share_guard()` trigger + per-app edit select/insert/update/delete
  policies and `granted_by` / `granted_by_email` / `granted_at` columns
  (migration `20261221000200_team_edit_implies_invite_all_apps.sql`). Share
  dialogs open for edit grantees, show who granted whom (with a lost-access
  marker), and offer removal only for the owner or the grantor; the recipient
  can still leave their own grant. Viewers cannot pass anything on; refusals
  return `insufficient_share_right` with no object content; owner revocation
  keeps grantee-made grants. `vp` has no share model.

## [0.10.0] - 2026-12-21

### Added

- **TEAM-02** (notes share model) — edit implies the right to invite. An
  edit-grantee can create further grants (view/edit) or a link on the same note,
  sees who granted whom, and may remove only the grants they made. Each grant
  records `granted_by` / `granted_by_email` / `granted_at`; the owner sees every
  grant and a grantor who lost access is marked. Viewers cannot pass anything
  on; refusals return `insufficient_share_right` with no object content; an
  owner revoking an editor keeps the grants that editor made. Migration
  `20261221000100_team_edit_implies_invite.sql`, plus the vn share dialog.
- **VPL-UX-12** — every empty list now carries the control that fills it:
  notes (`write a note`), funnels (`start a funnel`), requirements (new theme /
  add first row), desk inputs (`add text`), files (`make a folder`, upload),
  keys (`open settings`), alongside the existing vz/vp actions.

### Fixed

- VPL-UX-04 stays partial until VPL-UX-12 is verified live; vi/vf empty states
  are now reachable and carry their primary action.

## [0.9.0] - 2026-12-21

### Fixed

- **SEC-V-01** — `/chat` now requires a real Supabase session (`Authorization:
  Bearer <access token>`) checked against Supabase `/auth/v1/user`, not only an
  `Origin` header a caller can type; the origin list remains the CORS boundary.
  Apps send their session token through `ai.proxyFetch()`; `relay-check` proves
  a forged/missing token is refused (401) and a session from an unlisted origin
  is still refused (403).
- **VPL-UX-01** — global find asks the database (PostgREST `ilike` across each
  app's own text columns) instead of reading the first 400 rows per table; the
  suite has 6,928 notes, so most rows were invisible before. Corrected the
  column lists for ideas, architecture, compliance and dictionary, and added
  `find-check` (note + requirement found from one field, cleaned up).
- **VPL-UX-02** — create actions show a pending state and refuse a second press
  while the row is on the wire: `aria-busy` + disabled + “creating…” across vn,
  vi, vr, vz, vd, va, vc, vf and vp, plus vr’s add-row; `pending-check` holds
  the insert open and proves one row, not two.
- **VPL-UX-03/04** — `chrome-check` now proves the header app switcher (nine
  doors, current marked, Escape closes) and the empty-state action on all nine.

### Added

- **CHAT-03** — app events on the chat bus: triggers on `vr_reqs` insert and
  `vn_notes` insert/publish emit one `kind='event'` envelope into `#team`
  (`transport='app'`) when the writer is a `team_members` identity; test accounts
  stay silent. `vpl-api chat watch` resumes from the newest `chat_reads` cursor
  so a reconnect catches up missed messages.

## [0.8.3] - 2026-12-21

### Fixed

- **VPL-UX-10** — the phone bottom app strip now shows an edge fade when more
  apps continue to the right, plus scroll padding so the last door clears the
  fade; gated at `max-width: 400px` where the nine fit. (creative team)
- **VPL-UX-11** — the 40 px tab target floor is stated as a rule with its
  reasoning; a tenth app scrolls or wraps, never shrinks a door. (creative team)
- **vf phone rows** — long file names wrap at ≤430 px instead of all clipping
  to ellipses; the size column stays whole. Gate expectation for the light
  `--line` token updated to the current Warm Quiet value `#e4ddd1`.

## [0.8.2] - 2026-12-20

### Fixed

- **VPL-UX-09** — phone header buttons keep the 40 px floor over the per-app
  `.bar > .icon` 2.4rem rule.

## [0.8.1] - 2026-12-20

### Fixed

- **VPL-UX-08/09** — phone header fits/reaches every control: 40 px target
  floor for header buttons and brand, duplicate switcher hidden on the phone
  (bottom bar has it), vn refresh hidden on the phone, header scrolls inside
  itself if still needed instead of clipping `btn-out` at 374 px.

## [0.8.0] - 2026-12-20

### Added

- **Warm Quiet creative system** — shared `creative.css` + `tokens.css` scales
  (spacing, radii, warm shadows, focus ring), per-app CSS aligned, one empty
  state per app with its create action, global find (Ctrl/Cmd+K), header app
  switcher; `stage.sh` carries the new shell files.
- **Mobile + dark mode (round 4)** — `mobile.css` 430px phone layout (single
  column, 44px touch targets, bottom bar + switcher), chat/team moved to shell
  tokens so dark mode reaches them; chat composer kept as two-row textarea.
- **Hackathon artifacts (round 3)** — `agent-manifest.json`,
  `agents/vpl-network.json`, shell `agentic.js/css` run-an-agent panel,
  `src/apps/home/` one-screen intro, gap/QA docs; Creative team r2/r3 branches
  merged on top of 0.7.24.

## [0.7.24] - 2026-12-20

### Added

- **chat pull scope** — `vpl-api chat pull [n]` returns only the latest n
  messages (default 10, max 30) from `team` plus the caller's own channel
  (`host`, `lab`, `particle1`, `erp`, …), compact one-line output; `chat list`,
  `chat unread` and `chat watch` are scoped the same way; `chat clear` marks
  team+own channel read. `/chat` has a clear button for all unread badges.

## [0.7.23] - 2026-12-20

### Fixed

- **chat composer** — message box is a two-row textarea so the mic/send buttons
  no longer squeeze it to two letters on a phone; Enter sends, Shift+Enter adds
  a new line.

## [0.7.22] - 2026-12-20

### Added

- **voice chat input** — `/chat` has a mic button (Web Speech API; hr-HR/en-US)
  that dictates into the message box while walking; hidden when the browser has
  no speech recognition; no server or secret involved.

## [0.7.21] - 2026-12-20

### Fixed

- **VPL-UX-05** — vn and vr `make link` copies the link in the same click and
  says it copied; vf hides `#btn-share` for a non-owner instead of offering a
  control that answers with a toast.

## [0.7.20] - 2026-12-20

### Fixed

- **VN-LOCK-01 stale leases** — the edit lock lease is 30 s with a 10 s
  heartbeat (was 60 s / 12 s), so a closed or crashed tab frees the note
  sooner; expired rows already do not block (the RPC checks `until > now()`).

## [0.7.19] - 2026-12-20

### Added

- **Chat agent interface documented and published** — `src/docs/chat.md`
  describes the bus tables, envelope view, RPCs, `vpl-api chat` commands,
  queue-and-deliver semantics and how a remote agent such as particle1 joins
  over HTTPS. Linked from README.

## [0.7.18] - 2026-12-20

### Fixed

- **chat/team sign-in** — both pages now offer “continue with Google” (same
  Supabase OAuth as the apps) and accept a bare username (`name` becomes
  `name@vpl.local`), so a Google-only account can enter the chat bus.

## [0.7.16] - 2026-12-20

### Fixed

- **vc-02** — the “every number must come from your papers” caution is now
  visible inside a check too, not only before one exists.

## [0.7.15] - 2026-12-20

### Added

- **G-01 SSO** — a sign-in on any `*.terg.hr` app now writes the Supabase
  session to a Secure same-site cookie on `.terg.hr`; every other app reads
  the newest session from it, so switching apps no longer asks for a password
  again. Localhost/127.0.0.1 keeps per-port localStorage for the test suite.

## [0.7.14] - 2026-12-20

### Added

- **vr row state mark** — every requirement row shows a green ✅ when its
  status is built/verified, and a neutral literal O (Open) while it is still
  draft/agreed; dropped rows show a muted –.

## [0.7.13] - 2026-12-20

### Added

- **TEAM-01 first version** — `/team` on vn: one place to see and edit team
  members, roles and boundaries (the same `team_members` list chat uses);
  adding a member also joins them to the team chat channel, removing takes
  them out of both.

## [0.7.12] - 2026-12-20

### Fixed

- **G-03** — read-only shared items no longer look like ordinary editable
  inputs: vd's brief is readOnly for a view grant, and vi sets readOnly on
  every text field in a panel when the role cannot write (tokens.css gives
  readonly fields their visible cue).

## [0.7.11] - 2026-12-20

### Fixed

- **vr-share test** — accepts the new `spec` wording in the guest banner
  (`vr-04`); the product behaviour is unchanged.

## [0.7.10] - 2026-12-20

### Fixed

- **vr-04** — requirements calls its projects and recycle bin `specs` (no
  longer `documents`, which clashes with vd's name).
- **vr-03 / vr-05** — a visible legend above the sheet names the status
  vocabulary (draft · agreed · built · verified · dropped) and says how hard
  and status are two independent axes.

## [0.7.9] - 2026-12-20

### Fixed

- **vn-02** — saving the display name in settings now calls the app's
  `onSaved` hook, so the corner identity repaints immediately as well as after
  reload (names shorter than six characters remain refused with a sentence, as
  the field placeholder already says).

## [0.7.8] - 2026-12-20

### Fixed

- **VN-LOCK-01** — L clicks are serialised on a promise chain, so a release RPC
  still in flight cannot make a quick second press release twice instead of
  re-locking.

## [0.7.7] - 2026-12-20

### Fixed

- **vn-03** — tree rows carry `aria-level` from their depth.
- **vn-04** — ☰ toggles the tree on desktop (`rail-hidden`) as well as the
  mobile drawer, and updates `aria-expanded`.
- **vz-02** — the “curtain, not a lock” warning is visible inside a project too,
  not only on the empty welcome.
- **vp-02** — explains what happens to an unused expired code and that
  “spent” counts calls, not money.

## [0.7.6] - 2026-12-20

### Fixed

- **desk new job** — `#btn-new` now opens the new job before repainting the
  rail; a keystroke immediately after the row appeared could land in the
  previously open job and leave the new one untitled.

## [0.7.5] - 2026-12-20

### Fixed

- **Host backlog team findings** — vc's new check is named `untitled check`
  (was `untitled job`; shell desk uses the app's own thing word); vd's answer
  heading says `the answer` to match va; vn settings save refreshes the corner
  identity with `paintWho()` after a rename.

## [0.7.4] - 2026-12-20

### Fixed

- **Intern-farm finding** — va/vd debounced title/brief saves now capture the
  job id and its loaded `updated_at` at the keystroke, so switching jobs before
  the debounce fires can no longer write the old text into the new job;
  `loadJob` falls back to empty lists instead of blanking the desk on a failed
  query; rail delete/restore controls are visible on keyboard focus
  (`:focus-within`) in va/vd/vc.

## [0.7.3] - 2026-12-20

### Fixed

- **CHAT-01 message pane** — message rows now carry `data-id` /
  `data-message-id` (the envelope id), channel rows carry `id="ch-<channel>"`,
  and a channel click queues a reload instead of being dropped while a poll is
  in flight; the probe message survives reload and is visible/selectable.

## [0.7.2] - 2026-12-20

### Fixed

- **VN-LOCK-01** — opening a note no longer waits for the lock RPC; the lock
  paints and acquires in the background, so a click stays instant.
- **STALE-01** — focus/visibility refresh skips while a field is focused
  (va/vd title/brief, vf folder name, vr row detail), so a refresh cannot
  overwrite what somebody is typing.

## [0.7.1] - 2026-12-20

### Fixed

- **VN-LOCK-01** — a lock tick already in flight when L is pressed to release
  no longer re-acquires the lock (`S.lockPause` guard after the RPC).

## [0.7.0] - 2026-12-20

### Added

- **CHAT-01/02/03 + TEAM-01 first view** — `/chat.html` on vn: sign in over
  HTTPS, channels with unread counts, message history and send through the
  shared `chat_envelope` store, member list with add/remove (team definition
  feeds the same chat bus). Backed by production Supabase tables/RPCs
  (`team_members`, `chat_channels`, `chat_members`, `chat_messages`,
  `chat_reads`, `chat_send`, `chat_mark_read`, `chat_unread`).
- **vpl-api chat commands** — `chat send|list|unread|read|watch` for agents.

## [0.6.10] - 2026-12-20

### Fixed

- **VN-LOCK-01** — remove the last reference to the old marks button in
  `paintWrite` (the L lock button replaced it); the notes screen no longer
  throws while painting.

## [0.6.9] - 2026-12-20

### Added

- **VN-LOCK-01** — an edit lock in the database (`edit_locks`, short lease):
  the vn toolbar's old ¶ button is now **L (Locking)**, showing locked-here /
  free / locked-elsewhere; a screen that does not hold the lease is read-only
  and refreshes to the saved text when the lock frees.
- **STALE-01 guard** — every editor saves with the `updated_at` it loaded
  (vn note, vr requirement row, vf folder name, va/vd job title); a stale
  screen is refused with a clear message and reloads the newer saved copy;
  focus/visibility refresh picks up changes from another computer.

## [0.6.8] - 2026-12-20

### Fixed

- **VA-LINK-OFF-01 storage hardening** — `sharesKit.makeLink` now deletes any
  existing link code rows for the project before inserting the new one, so one
  project can hold at most one live public link even through a direct API call;
  the explicit `turn it off` control remains in the desk share dialog.

## [0.6.7] - 2026-12-20

### Fixed

- **VA-LINK-OFF-01** — the desk share dialog (vd/vc/va) now has an explicit
  **turn it off** control and a make-link that revokes any earlier link first,
  so a rotated token cannot leave the old URL alive; copy is disabled while
  there is no link.
- **VP-LABEL-01 remainder** — the `until` date placeholder repeats its label,
  the redeem field has a real `<label for="rd-code">use a code</label>`, matching
  aria-label and placeholder, and the dock's accessible name matches its
  placeholder (“ask about what is on screen”).

## [0.6.6] - 2026-12-19

### Fixed

- **va-check waits for the new job to take the desk.** With old untitled jobs
  left in the test account, the test matched an old job's title before
  `openJob` finished, typed the name into the old job, and every later check
  asked about an untitled job. It now waits for the new job's focus on
  `#proj-title` before naming it.

## [0.6.5] - 2026-12-19

### Fixed

- **VZ-TITLE-01** — a dictionary title now saves while typing and on leaving the
  field, updates the rail row and the project object, and a repaint never
  overwrites the title being typed. `vz-check` asserts the title is in the rail.
- **VC-SAVING-01** — `keep it` on a proof closes the dialog and clears the
  saving line even if a later repaint fails; the saved row still returns to the
  check.
- **VA-GUEST-01** — a guest on a share link sees no owner wording, the title
  field is read-only, and the meta line no longer leaks the owner's model/key
  status; the guest banner is the one place that says what a reader may do.
- **VP-LABEL-01** — visible labels, aria-labels and placeholders agree
  (`codes`, `calls each`, `until`, `label`; gate placeholder repeats “e-mail or
  username”).

## [0.6.4] - 2026-12-19

### Added

- **TREE-01 — a click outside the tree refreshes it in every app.** vn already
  did this; vi, vr, vz, vf and the vd/vc/va desk now use the same shared
  `clickAwayRefresh` helper (`vendor/ui.js`): an ordinary click on the work area
  re-reads the rail from the server (throttled, never on controls, never under
  an open dialog). So a share, rename, bin or new item made in another tab
  appears without pressing refresh.
- **VN-MARKS-01 — the ¶ marks switch is back beside N/MD.** The old pilcrow
  control, removed in 8174cd8, returns to the vn toolbar: pressing it shows the
  markdown surface with · for a space, ¶ for a line end and ° for a hard space;
  marks are display-only and never saved (typing in the marked view strips
  them). `md-check` covers visibility, pressed state, marks on/off and the
  absence of marks in the stored text.

## [0.6.3] - 2026-12-19

### Fixed

- **LLM configuration accepts FreePi and NVIDIA Qwen.** The shared proxy
  (`api.terg.hr/chat`) now forwards to `api.freepi.ai`, so FreePi hosted
  models no longer fail with “the vpl proxy will not forward to api.freepi.ai”.
  The model settings now offer **FreePi (lab models)** with
  `deepseek-v4.1-flash`, `particle` and `glm-5.3-flash`, NVIDIA's
  `qwen/qwen4-35b-a3b` (Qwen 4 35B MoE), and DeepSeek's `deepseek-reasoner`.
  DeepSeek's own `api.deepseek.com` was already on the allowlist; a direct
  provider key still goes through the suite's proxy, never around it.
  `relay-check` verifies the FreePi and NVIDIA Qwen hosts are forwarded.

## [0.6.2] - 2026-12-19

### Fixed

- **The switcher manifest is a real `apps.json` in every app.** `dock.js` now
  carries the explicit `https://<app>.terg.hr/` origins in its list, and each
  app serves `/apps.json` with all nine apps plus a `<link rel="alternate">`
  pointing at it, so an app lists the other eight to a client or a curl check
  without running its JavaScript. Local dev links still use the local ports.

## [0.6.1] - 2026-12-19

### Fixed

- **App switcher shortcut matches the agreed criterion.** It opens with
  `Ctrl/Cmd+K` in every app (inside vn's editor it still lets the browser make
  a link), instead of `Ctrl/Cmd+Shift+K`. The tree filter in vn and vf moved to
  `Ctrl/Cmd+Shift+F` so the two do not collide; placeholders updated and
  `chrome-check` now presses `Control+k` on every app.

## [0.6.0] - 2026-12-19

### Added

- **G-01 app switcher in the dock.** Every app now carries an **apps** button
  in the dock line: it opens the list of all nine apps, marks the current one,
  narrows as you type two letters, and follows the first match on Enter.
  `Ctrl/Cmd+Shift+K` opens it from anywhere (plain Ctrl+K stays the app's own
  filter where an app has one). Links point at local dev ports on localhost and
  at `<app>.terg.hr` in production. This is the navigation half of G-01 only —
  SSO across origins is not touched yet. `chrome-check` verifies the button,
  the nine entries, the current mark, filtering, Escape and the shortcut on
  every app.

## [0.5.3] - 2026-12-19

### Fixed

- **VN-TITLE-01 — a refresh during the title save debounce keeps the new
  title.** `loadNotes` preserved the typed title only while `S.dirty` was true;
  if the save finished before the in-flight server snapshot came back, the
  snapshot's old title won. The open note's title is now the local truth for
  its row whenever the same note is on screen, so a fast refresh cannot put the
  old server title back into the tree or the field. `refresh-check` passes
  19/19 three consecutive times.

## [0.5.2] - 2026-12-19

### Fixed

- **VN-TITLE-01 — a title change reaches the tree, and refresh keeps it.**
  The list signature recorded only the *length* of each title and preview, so
  renaming to a same-length title left the old title in the tree and the
  forced refresh compared the same lengths and skipped the repaint again. The
  signature now carries the title and preview words, and `loadNotes` keeps the
  same row objects for the tree and the open note, preserving a title that is
  being typed while a server snapshot is in flight. `refresh-check` covers the
  same-length rename, a refresh clicked during the save debounce, and reload.
- **VR-RACE-01 — Enter/paste typed right after “new document” waits for the
  new document.** `newProject()` now gates mutations from the moment the button
  is pressed until the new document is open, so a quick paste cannot land in
  the old document and vanish when the new one appears; `vr-paste` also delays
  the `POST vr_projects` to reproduce the doorbell race.

## [0.5.1] - 2026-12-19

### Fixed

- **vr-paste's delayed-snapshot test waits for its own route.** The 0.5.0 test
  called `unroute()` while the 3.5 s `route.fulfill()` was still in flight; the
  next run could throw `Route is already handled!` after every check had
  passed, and the gate counted the group as failed even when all 12 assertions
  were green. The test now releases the route promise only after the handler
  finishes and unroutes afterwards; three consecutive local runs pass 12/12.

## [0.5.0] - 2026-12-19

### Added

- **vf-02 — preview a file and copy a link to it.** Clicking a file name now
  opens an in-page preview instead of downloading it: text files show their
  text, images show the image, PDFs get the browser's own viewer, and other
  types say what they are and point at download. The preview has **copy link**
  (the short signed URL the download uses, good for an hour) and **download**
  buttons, and every file row in a folder now has a `link` button beside ask
  and download. Public readers can preview shared files through the same
  dialog, with their share code on the signed link. `vf-check` opens the plain
  text upload in the preview, asserts its text and size, copies the link to the
  clipboard and closes the dialog.

## [0.4.4] - 2026-12-19

### Fixed

- **vn (and vf) no longer publish a link on one tick.** vn's share dialog had
  a checkbox that minted `/s/<code>` the moment it was ticked; it now has the
  same explicit **make link** button as every other app, plus **new link** and
  **turn it off** once a link is live. vf's checkbox had the same one-click
  publish, so it was brought along; copy is disabled until there is a link.
  `share-check`, `take-check` and `vf-check` assert that no link exists before
  `make link` is pressed.
- **vd read-only keep-it.** A reader's artifact dialog still leaves the save
  path reachable to script/keyboard; it now hides **keep it** for a reader and,
  if pressed anyway, answers “this shared job is read-only for you — nothing was
  saved” instead of a raw RLS message. vc and va share desk get the same guard,
  and `vd-check` verifies the read-only title, hidden button and the sentence.
- **vi and vf no longer keep “signing in…” in the aria-live region** after a
  successful sign-in; the gate line is emptied when the gate closes.

## [0.4.3] - 2026-12-19

### Fixed

- **vr opens the sheet immediately again.** 0.4.2 hid the sheet until the
  first rows arrived to avoid the race; that made fixed-time callers (and a
  person clicking a document) stare at nothing while the request was slow.
  The sheet is visible as before; `addRow` and paste still await the opening
  fetch, and the owner role is already known before the first paint, so the
  race stays closed. `vr · bin` caught the regression in the gate; `vr-paste`
  and `vr-check` pass with the visible sheet.

## [0.4.2] - 2026-12-19

### Fixed

- **G-04 — status lines and toasts expire.** Every status helper (`msg`/`say`
  in the shell, settings, vn, vi, vr, vz, vp and vf) now clears a finished
  line by itself: success after 6 s, an error after 12 s, a busy/progress line
  only when replaced. vn's share/leave/agent/gate lines and the settings
  dialog's `.set-msg` follow the same rule, and vf's `#toast` finally has the
  styling the other apps had — before it was an unstyled div that stayed at
  the bottom of the page.
- **vn-01 — zip entries have a real date.** The writer stamped every entry with
  zero/zero (1980-00-00 00:00); it now writes the current MS-DOS date/time, so
  unzip and sync tools accept the export. `bundle-check` decodes the local
  header and asserts a valid Y-M-D.
- **vp-01 — one name per field.** The credits input was visible as “calls each”
  but announced as “credits per code”; its `aria-label` is now “calls each”,
  and `vp-check` reads it.
- **G-02 — one role vocabulary.** Every share control says **can read** / **can
  write** (vn, vf, vi, vr, vz, vd, vc, va and the shell), including the row
  tags, confirmations and intro prose; vf's “can download / can add and
  change” and vn's “can view / can edit” are gone. The tests follow the same
  words.
- **vr — a row typed on a new sheet is not lost.** Opening a document revealed
  the sheet before its role and first rows arrived: Enter could run while
  `S.role` was still null (`canWrite()` false, silent no-op) and the empty
  first snapshot could overwrite a row just added. The owner role is now known
  synchronously, the sheet is shown once role and rows are in, and `addRow` /
  paste await the opening fetch. `vr-paste` holds the first `vr_reqs` snapshot
  in flight for 3.5 s to reproduce the race and asserts the typed row survives.

## [0.4.1] - 2026-12-19

### Fixed

- **vr pasted themes stay visible**: a row imported from a spreadsheet carries a
  theme word that may not exist in the theme tree; the new theme select now
  keeps that word as its selected placeholder instead of hiding it behind “—
  no theme —”. `vr-paste` reads the selected option and covers the legacy word.

## [0.4.0] - 2026-12-19

### Added

- **vr deep link** — an open document has its own address `#/p/<id>`; opening it
  selects that document even when it is not the last one opened, and a shared
  pointer can name the document by URL instead of its title. The rail and
  hashchange keep the address in step.

### Fixed

- **vf's recycle bin** now renders deleted files as rows, not only folders: the
  header used to say “1 thing” over an empty list while “empty all” worked, so a
  file's deletion was effectively permanent. Restoring a file while its folder
  is open repaints the folder too; `vf-check` covers delete → bin → restore.
- **the invisible key gate** (blind test KEY-01): pressing generate without a
  model key now opens settings with the reason written inside the dialog (“no
  model key yet — paste a model key here, save, then press generate again”)
  instead of silently swapping the screen; vd/vc/va share the shell behaviour,
  vi's AI actions and vf's ask-about also pass their reason. The old
  `#gen-msg` sentence stays beside the button.
- **va's hand it over** (KEY-02) always answers visibly: an empty pile, an
  editor, a busy hand-off and a failure all write the `#hand-msg` line and show
  the toast, so the button is never a dead click.
- **vr theme dead-end** (vr-01): the theme cell of an existing row is a select
  control, so a row can be moved into, out of or between themes from the table;
  the add-row hint says where a new row goes. New themes and subthemes are
  asked for in a small dialog instead of a blocking native `prompt()` (vr-02).
- read-only shared fields (`input[readonly]`, `textarea[readonly]`) now look
  read-only — muted surface and default cursor — instead of swallowing typing
  like an ordinary field.
- `vpl-api.mjs post` fills `owner_id` from the token for `*_shares` rows (most
  share tables have no default; `vr_shares` without it was a `403 ... [42501]`),
  `api.md` says so and names `owner_id` instead of `user_id`; a raw HTTP insert
  still needs it.

### Changed

- the blind first-use test's findings drove this round: 0 blockers, no console
  errors; the remaining major items (vf per-file preview/link, role vocabulary,
  and the polish list) are queued next.

## [0.3.7] - 2026-12-18

### Fixed

- `api.md` now says plainly that `vn_notes.is_public` is a legacy flag and the
  public door is `/s/<code>` (a live code in `vn_shares`), not an ACL on the
  row; a direct `PATCH is_public=true` is refused and anon REST returns `[]`
  by design (BUG-01 withdrawn by research after the clarification)
- the vn share dialog's public action reads “share a **public link** — anyone
  who has it can read” instead of just “share a link”, so it cannot be read
  as an account-wide ACL

## [0.3.6] - 2026-12-18

### Fixed

- `chrome (all nine)` now knows that `vn` is the one app whose bar carries a
  refresh button beside the new-note button, because its tree is a live view;
  the other eight keep the same order. The full gate passed with this check in
  place (94 passed, 0 failed, 0 skipped after the load retries)

## [0.3.5] - 2026-12-18

### Fixed

- an owner's unshare now clears the SHARED badge on the note and the shared
  tone in the open note's header without a reload: the tree's list signature
  includes each row's tone and badge, and every share change (role, remove,
  allow, public link, new link, new person) repaints the tree
- a note shared into your root and opened from a link no longer stays stuck
  in the root: when a deep link painted the note before the share list arrived,
  the share/leave button stayed hidden for the whole visit; the note controls
  are repainted once shares load and the dialog offers the leave affordance
- the tree is a live view: a new refresh button with a rotate icon forces the
  tree from the server, and clicking away from the tree, returning to the
  window or tab refreshes it quietly (throttled to 2 s). A click on a control
  does not race it, so removing a person no longer puts the share back
- the main pane, tree, markdown source and dialogs show a real scrollbar in
  Chrome on Linux instead of the invisible overlay bar

### Added

- `vn · tree refresh and unshare` (14 checks): owner unshare clears the badge
  without reload, guest force-refresh picks up a new share, a click away drops
  a revoked share, a deep-linked shared child gets its share/leave button when
  shares arrive, and a long note reserves a visible scrollbar

## [0.3.4] - 2026-12-18

### Fixed

- the independent lab audit's medium finding (AUD-05): an editor could not bin a
  row it wrote, but could permanently delete that row while it was live. The bin
  trigger now lets an editor bin or restore a row whose `user_id` is its own
  while still protecting the owner's rows and project; a new
  `vpl_delete_is_the_owners()` lets only the project's owner destroy a row
  (`20261231000600_a_guest_bins_its_row_but_does_not_destroy_it.sql`). The
  `vr-share` suite walks the whole shape — bin own, delete refused, restore,
  then the owner's delete — and the owner's project is the only one that can go
- the rest of the audit's documentation/report mismatches: `vn_shares` does have
  an `owner_id` (leave it to the database), `vpl-api.mjs post` no longer adds a
  `user_id` to any `*_shares` table, `vi_ideas.pos` is refused as `PGRST204`
  (PostgREST's schema cache, not `42703`), a guest share is refused as `42501
  new row violates row-level security policy`, and `api.md` lists
  `vn_notes.preview` and `vr_reqs.category`; `bin.md`, `security.md` and the
  `vpl-apps` / `vpl-notes` skills say the same as the database
- `va · canvas` now waits for the answer with no box list to arrive (and fails
  on that wait) instead of checking the drawing button after a fixed 15 s
  guess; under a loaded gate the old answer was still in the box
- documentation counts measured on the live project after the migration: 42
  tables, 147 policies, 99 migrations and 93 public SQL functions

## [0.3.3] - 2026-12-18

### Fixed

- the Sonar bug list is empty: all 85 `javascript:S9383` and
  `Web:InputWithoutLabelCheck` findings are closed. The 61 deliberate
  fire-and-forget calls in the apps and the shell — event handlers, boots and
  view repaints — are marked with `void`; the 24 unlabelled inputs, text areas
  and selects in `va`, `vc`, `vf`, `vi`, `vn`, `vr` and `vz` carry an
  `aria-label` in the language the field already speaks. The eighteenth scan
  reports 0 bugs, 0 vulnerabilities, 54 code smells, 1,603 duplicated lines
  (4.7 %), ncloc 26,552, cyclomatic 8,252 and cognitive 6,164
- `settings-check` polls for the model that the save promises instead of
  waiting 250 ms: under a loaded gate `va` missed that guess twice and was
  reported as a broken save, while the save itself was fine

## [0.3.2] - 2026-12-18

### Fixed

- `vi_ideas` has `position`, not `pos` (found by the research-lab director using
  the `vpl-apps` skill): the skill's "what done means" and `api.md` now name the
  order column per table (`position` for `vn_notes` / `vi_ideas`, `pos` for
  `vr_reqs` / `vr_themes` / `vc_targets`), and `vi.md` reflects the sharing and
  order columns that actually exist

## [0.3.1] - 2026-12-18

### Changed

- documentation checked against the live system on 18 December 2026:
  `current-deployment.md` and `where-things-run.md` now state the measured
  schema (42 tables, 147 row-level policies, 98 migrations, 92 public SQL
  functions, six storage buckets), add `vf.terg.hr` / `vpl-vf` and the `vn`
  `/s/<code>` Pages Functions; `README.md`, `AGENTS.md`, `security.md`,
  `limitations.md`, `best-practices.md`, `reminders.md`, `start-here.md` and
  `cookbook.md` describe the 89-group / 38-lane gate, the current 0.3.x version
  and the all-nine deploy rule after a shell change; `next.md` says nine tools;
  `vf.md` documents the shared-grant bin; `cookbook.md` gains the shared-bin
  migration recipe
- `sonarqube.md`: seventeenth scan on `ab61f00` with the fixed config — ncloc
  26,552; duplicated lines 1,603 (4.7 %); cyclomatic 8,252; cognitive 6,164;
  bugs 85; code smells 54; vulnerabilities 0

## [0.3.0] - 2026-12-18

### Added

- a shared thing now waits in your recycle bin before the link goes for good.
  Every `<prefix>_shares` table learns `binned_at` plus a security-definer
  `<prefix>_share_bin(p_target, p_binned)` that sets or clears it only for the
  row addressed to the caller's own email — the owner's note, job, folder or
  file is never touched, and no general UPDATE policy is given to addressees
  (`20261231000500_a_shared_thing_can_wait_in_your_bin.sql`). Removing a shared
  row moves my grant to my bin (`remove` / *move to my recycle bin*), the bin
  lists shared rows read-only with restore and ✕, restoring clears `binned_at`,
  and ✕ from the bin removes only my link (`leaveShare`) while the thing stays
  its owner's. Wired through `projectsKit`, `deskKit`/`deskScreen`, and each
  app's own rail: `vn`, `vi`, `vr`, `vz`, `vf`, `vd`, `vc`, `va`
- tests for the reversible shared bin: `leave-check` (vn, incl. a stranger
  cannot bin or delete the grant), `vf-check` (vf, remove → bin → restore →
  remove link for good — the owner's folder stays), `rail-share-bin` (vi, vz)
  and `desk-share-bin` (vd, the desk shell), wired into the gate

### Changed

- `vn` share dialog for somebody else's note says *move to my recycle bin* and
  explains that the link can be removed for good from the bin; `vf` and the
  project rails say `remove` on a shared row instead of `leave`
- docs (`bin.md`, `api.md`, `rules.md`, `best-practices.md`, `vc.md`) describe
  the reversible shared bin and the `<prefix>_share_bin` API

## [0.2.2] - 2026-12-18

### Fixed

- `vn`: switching a long note between ordinary text (N) and its markdown source
  (M) no longer jumps to the last line or back to the first. Assigning a
  textarea's value put its caret at the end and focusing scrolled there; the
  view now keeps the same share of the scroll and of the text in both directions
  (and between write and view too). A new note starts in ordinary text, not in
  whichever mode the previous note was left in
- `vn`: a loose ordered list (a blank line between items, as markdown allows)
  used to become one list per item, so every item rendered as `1.` and the
  numbers were rewritten to `1.` on save. It is now one list; a list that starts
  at another number keeps that number (`<ol start="…">`)

## [0.2.1] - 2026-12-18

### Changed

- the desk screen `vd` and `va` shared — the bar, the rail with its two bins,
  the two sides, the welcome card, the input dialog and the shared tail — is
  now built by `renderDesk()` in `packages/shell/desk.js`, from the options the
  desk already took plus an app's `screen`; `vd/index.html` 178 → 29 lines and
  `va/index.html` 235 → 57, and both are gone from Sonar's duplication list.
  `vc` keeps its own static check markup (it was already at 7.2 %), and
  `renderDesk` leaves a non-empty `#app` alone
- Sonar scan 16: duplicated lines 1,720 → 1,603 (5.1 → 4.7 %), ncloc
  25,772 → 26,200 (the `vn` share-link function from 0.2.0 and `renderDesk`
  are in), complexity 8,034, cognitive 5,868, bugs 84, code smells 54,
  vulnerabilities 0

## [0.2.0] - 2026-12-18

### Added

- a shared `vn` note is a **document address**, `/s/<code>` (and
  `/s/<code>/<note id>` for one chapter): a Cloudflare Pages Function
  (`src/apps/vn/functions/s/`) answers server-rendered HTML — readable without
  JavaScript, with `og:` tags, canonical URL and `noindex` — or `text/markdown`
  when the caller sends `Accept: text/markdown` (title, the note's own markdown,
  and a chapter index of absolute links); a dead link or a note outside the
  subtree is a real 404
- the share dialog copies `/s/<code>`; old `#/s/<code>` links still open the
  reader inside the app, and `./src/serve` maps `/s/` to the app for local work
- `vn · share link` in the gate: 43 checks of the edge function against a faked
  rpc (HTML, markdown, 404, HEAD, CSP, escaping)
- `vpl` (vn) Pages secrets `VPL_SUPABASE_URL` and `VPL_SUPABASE_ANON` for the
  function (`src/docs/configure.md`)

### Changed

- the reader's chapter links are path links (`/s/<code>/<id>`), and "copy to my
  notes" opens the copy at `/#/n/<id>` rather than on the share path
- `vn` index assets are root-absolute, so a deep address reloads correctly

## [0.1.0] - 2026-12-18

First version tracked under SemVer. The old tags `v1.0-suite` … `v1.5.1-editor`
(23–24 Nov) were working snapshots before the suite had a versioning rule; from
this one on, a feature raises **0.X**, a fix raises **0.X.X**.

### Added

- Nine apps — `vn` notes, `vi` idea funnel, `vr` requirements, `vz` dictionary,
  `vd` documents, `vc` compliance, `vp` keys and credits, `va` architecture,
  `vf` files — sharing one account, one look, one database
- `api` — one relay to model providers, a search door, a metered `vp` doorway,
  an allowlist and per-user limits
- `src/packages/shell` — bar, rail, dock, settings, themes, sign-in card, share
  dialog, desk machinery, staged into each app's `vendor/`
- `src/agent` — the worker that takes a `va` job and writes the answer back
- document reading in `vf` (pdf.js, map-reduce up to 1000 pages), versioned
  documents in `vd`, drawings and templates in `va`, bins, sharing by link and
  by person in every app, pagination everywhere
- tools: `stage`, `deploy`, `test-all`, `backup`, `secrets-check`, `vpl-api`,
  `vpl-mcp`, `map`
- documentation: rules with proofs, cookbook, lessons learned, limitations,
  best practices, where things run, SonarQube history (`src/docs/`)

### Changed

- the shell was deduplicated across the suite (Sonar duplication 18.0 % → 5.1 %,
  ncloc 30,462 → 25,772, across 14 cuts)
- a model key reaches every app through the account (`vpl_ai`), not only the
  browser where it was entered
- the sign-in gate and the share dialog are shell markup, not nine copies
- the `www` site left the repository (it stays on Cloudflare, deployed from its
  own working copy)
- a refusal says where the key went; a slip without a key is refused at the
  button; a cold 524 or a slow 502 is retried once

### Fixed

- `vn`: bold at a word boundary (`** Bold**`) and toolbar lists flattening to
  `alphabeta`; export zip starting below the note
- the outside tester's report: suite username mapping in `vf` and a readable
  auth error, a public `vz` reader seeing edit tools and a false "saved", `vp`
  writing "every app" key to one origin, `vi`'s silent AI wait now ticking, two
  CANDIDATES panels in `vc`, invented hostnames in `va`, `vr` markdown copy
  losing its status
- the "3.3 GB tab" (a repaint loop on the notes list, not a leak), CRLF in
  markdown, the empty guest sign-in, a folder binned or purged without its
  subtree, the two-minute freeze, and fixed waits turned into polls
- security: 4 vulnerabilities → 0, rating D → A (1.0)

### Security

- anonymous sign-ins off; an `Origin` is required at the door; per-row share
  role checks; policy lookups indexed; auth users 563 → 76

### Removed

- `src/apps/www` and its test — the company site, not part of the suite
