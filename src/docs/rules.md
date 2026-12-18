# The rules, and what proves them

Every line here cost somebody a bug. The format is **rule — why it exists —
the thing that fails when you break it**. If you are about to change an app and
you only read one page, this is the page; `src/docs/evolution_history/doc_01_build-notes.md` has the argument
behind each one, in the order it was had.

Run the proof with `./src/tools/test-all.sh`, or one at a time from `src/apps/vn/test`
(most take `APP_NAME=`/`APP=`/`PORT=` and a URL of a local server).

## The house

- **Independent apps, one look.** Eight products, one subdomain each, own tables
  (`vn_`, `vi_`…), own deploy. An app must keep working when the rest of the repo
  is gone. → `chrome-check` ×8, every suite's imports
- **The shell is copied into `src/apps/<app>/vendor/`, never imported.** → `./src/tools/stage.sh --check`
- **Apps never link to a sibling and never write another app's tables.** Moving a
  thing between apps is *clipboard markdown*, a copy the person pastes. → review;
  `bin-check`, `vi-take`
- **No build step, no bundler, no framework.** ES modules, CDN for real
  libraries. → `node --check` on every file, in the gate
- **Migrations are numbered and re-runnable.** → `src/supabase/migrations`, pushed by
  hand
- **Tables carry the app's prefix; shared means `vpl_`.** → `src/tools/map.sh`

## The chrome

- **One bar: mark and name left; who right, then the gear, then *out*.** → `chrome-check`
- **One settings dialog, one height.** A dialog that resizes on every tab weighs
  the settings, not the setting. Opening it repaints the account line. → `settings-check`
- **The theme is one press, inside settings.** The bar has no theme button. → `chrome-check`
- **The sign-in card is one card, and its four sentences are the same words.**
  → `auth-check`, `src/packages/shell/words.js`
- **A guest gets one banner: what this is — what you can do.** `guestLine()`,
  em dash, no exclamation mark, app supplies only its noun. → `chrome-check`
- **The notice is chrome: a boxed line in the middle of the bar, tone word
  always shown, a dismissed id never returns, a bar must not grow, below 52 rem
  it retreats to the work column.** → `chrome-check`, `src/docs/notice.md`
- **The dock is a chat line at the bottom, inside `#app`.** It is *given* the
  work, never scrapes the page; two verbs, and the label says which. → `dock-check`, `dock-apps`
- **Chrome does not print; the work does.** Bar, rail, dock, toolbar, notice and
  road step aside under print media; the note/funnel/document prints whole.
  → `chrome-check`
- **A keyboard `Ctrl+P` must print what the button prints.** `beforeprint` fills
  `.print-doc` in vd/vc/va. → `chrome-check`
- **One id, one element.** `getElementById` returns the first match, so a second
  id paints messages behind the modal. → `chrome-check`
- **A helper that takes an id will happily take the wrong one.** `msg('#art-save')`
  wrote into a button's own label. → `chrome-check`
- **Every button and standing link is ≥ 30 px; a link inside a sentence is text,
  not a control.** → `ux-sniff`
- **A control is never narrower than its own word.** A flex child with the default
  `flex-shrink: 1` shrinks below its text and `overflow` hides the evidence;
  "import" arrived as "imp" cut through a letter. The *field* gives way, the
  control does not. → `bin-check` (×7)
- **A row that breaks wherever it runs out puts one chip beside the field and the
  other under it.** Two lines, both tidy, is a decision; wrap-anywhere is not.
  → `bin-check`
- **A mark next to a word is a picture, and the word is not optional.** `♲` was a
  puzzle; a glyph without `U+FE0F` renders monochrome on a dark chip and becomes a
  smudge. → `bin-check`
- **Typed text is never centred; a stretched button in a one-column grid reads as
  centred text.** → `ux-sniff` (geometry), review
- **Only one thing scrolls at a time.** The page does not scroll; the work column
  does. → `ux-sniff`

## Writing something down

- **Markdown is the storage format; every render goes through DOMPurify.**
  → `md-check`
- **A link is a decision, not a coincidence.** GFM autolinking is off; only
  `https?`/`mailto` become links. → `md-check` (payloads)
- **A paste is cleaned at the door.** → `md-check`
- **A blank line is a separator**, and it survives the round trip. → `md-check`
- **Silent autosave, ~700–800 ms, one save path per app.** → each app's suite
- **What is on screen is what gets saved.** An `openJob` that set its state on the
  way *in* and only then did four round trips could be superseded mid-flight,
  leaving the desk on one job and every write on another — a title typed on
  screen landed on somebody's older work. Gather first, adopt last, and let only
  the newest request paint. → `va-check`, `vd-check`, `vc-check`
- **A boot that opens a job by itself must not open one on top of the job a
  person just clicked.** The list is a round trip; a person can act inside it.
  Whoever touched the desk last wins. → `va-check`
- **One app, one key in `localStorage`.** `vc` kept its last job under `vd.last`
  and its copy code under `vd.copy`, so the two apps reopened each other's work.
  → `vc-check`
- **A repaint must never write into a field somebody is typing in** — and must
  give the caret back. → `mode-check`
- **What this tab just wrote outranks what the server says a moment later.** A
  saved name re-read through a second call came back as "no name yet" under load,
  one line under "hello, Vladimir.". → `password-check`
- **Names and addresses ignore case; passwords never do.** → `auth-check`
- **The browser talks to one origin of ours**; providers send no CORS headers.
  → `vp-proxy`, `src/docs/configure.md`
- **Never delete a note by content — only by id.** → review; `mode-check`
- **The balloon rule: nothing a model writes lands in a field on its own.** It
  proposes; a person presses *use it* or *drop*. → `vr-ai`, `vi-ai`, `dock-check`
- **Evidence comes before prose; a figure needs a host or `[assumption]`.** → `vi-check`

## Losing something

- **A ✕ bins; it never destroys.** Emptying is a separate verb that names what it
  will destroy. → `bin-check` ×7
- **The bin is a chip in the rail's head, with a word and a number** — in *every*
  app. `vn`'s is in the tree's head because it is also a drop target. → `bin-check` (26 checks ×7)
- **No bar at the foot of the work column.** It is the thing you scroll past and
  the thing that covers what is under it. → `bin-check`
- **An open bin is visible from anywhere in the list** (sticky banner, sticky
  foot) — and sticky needs a real scroller. → `bin-check`, `src/docs/bin.md`
- **A rail lists what I own and what somebody shared with me in one column, so
  the two must not look alike.** The shared row says `shared` in a pill and has
  no ✕. The chips fit: their own line, and they wrap when the rail is dragged
  narrow. → `shared-rail-check`, `bin-check`
- **A shared thing's removal is reversible, and only my grant moves.** Remove
  puts my grant in my bin (`binned_at`, set by `<prefix>_share_bin` for my own
  email only); restore clears it; ✕ in the bin deletes only that grant. The
  owner's row is never touched, and no general UPDATE policy is given to
  addressees. → `leave-check`, `vf-check`, `rail-share-bin`, `desk-share-bin`
- **A copy keeps each version's own timestamp; a shared document opens the
  newest.** → `vd-check`
- **The bin is a mode, not an address.** → `mode-check`
- **Destructive questions name the thing** — `confirm()` says the label in quotes.
  → review; `bin-check`
- **Wait for the write, not for a timer.** → `bin-check` (`until()` polling)

## People, and what they may see

- **The person belongs to the suite, not to an app.** Name, password, delete:
  the `you` tab is in all nine; only `vn` offers delete-account. → `settings-check`
- **A tab that cannot do what it says is worse than a tab that is not there.**
  → `settings-check`
- **A capability that can be listed is not a capability.** A share code is handed
  to `vn_link_info(code)` / `vn_read_share(code)`; anon reads nothing from
  `vn_shares`. → `share-check`
- **A hint is about a relation, not a directory.** `vn_account_hint` returns a
  name only for an address on your own share. → `share-check`
- **A shared note is a document before any script runs.** `/s/<code>` answers
  server-rendered HTML (with `og:` tags) and `text/markdown` to whoever asks,
  and a real `404` when the link is dead; the old `#/s/<code>` fragment still
  opens the in-app reader. → `vn · share link`, `share-check`
- **Publishing is a separate switch from sharing.** → `vz-check`
- **Keys are per origin; what is shared is the list of models.** → `key-check`
- **A rail lists what you own and what somebody gave you in one column, so the
  two must not look alike.** A shared project carries the word `shared` (the
  mark, never only the colour) and **no ✕** — the bin is the owner's decision,
  and a row asking for a ✕ it does not have once emptied the whole list. The
  pill is a **word, not a whisper**: 0.7rem, because the suite's type floor is
  10.5px and the first draft came out at 9.92. → `shared-rail-check`, `ux-sniff`
- **Backups never contain keys.** → `src/tools/backup.sh`, review

## When the work is finished

- **A finished job is a record.** Once `status` is `done` or `failed`, only the
  owner may change `report`, `files`, `status`, `started_at`. A colleague gets
  `42501` with a hint, and the owner opens it again by setting `queued`. RLS
  cannot see the row it replaces, so it is a **trigger** — and a trigger that
  names a column that does not exist fails *open*, which is how the first version
  of this one was caught. → `va-sec`
- **A ticket is used once, and the second click says what to do.** A spent
  confirmation link lands with `error_code=otp_expired`; the page must say
  "already used or has expired — sign in, or sign up again", not print the
  provider's sentence alone. → `auth-check`

## The database is the last word

- **RLS is a permission on a *row*, not on a column.** A `with check` cannot see
  the column it just wrote; a column rule belongs in a **trigger**.
- **A policy whose `using` reads a column the caller may not read fails closed as
  403.** Ask in one `security definer` function (`vp_can_see_key`). → `vp-check`
- **A guard must name the write it permits** (`vp_codes_guard` allows exactly the
  redemption). → `vp-check`
- **An owner is decided when the row is made**, never by a client update
  (`vpl_owner_is_not_a_field`). → `owner-guard`
- **`as restrictive` comes before `for`** — the other order is a syntax error,
  visible only at push.
- **Trim a column from a grant only after every policy that reads it is
  rewritten.** → `vp-check` (a ledger that 403'd for everybody)
- **Policies are OR'd, so adding a narrower rule fixes nothing.** Drop what is
  there, then write the four you mean. → `authz-matrix`
- **Ask "are you the owner?" or "may you edit?", never "is this row yours?"** A
  guest's name on a row is not a right to the document. → `authz-matrix`
- **A share is a permission on a document, not on the rows you happened to
  write.** The read rule must name the project's owner, or their guest's work
  vanishes. → `authz-confirm` (BUG-5)
- **A column is a trigger, not a policy.** `deleted_at`, a verdict's counts, a
  note's place in the tree. → `authz-confirm`, `bin-check`
- **Only the owner mints a share.** An `owner_id` from the client is a claim, not
  a fact. → `authz-confirm` (BUG-1)
- **A code is a read for the person holding it**, not for everybody with an
  account (`s.code is not null` with no reference to the caller is a hole).
  → `authz-confirm`
- **Closing a hole can lock out a colleague** — `va_jobs` back to "your own row"
  locked the worker out of claiming a job. → `va-handoff`
- **`Origin` is not authentication.** A program sends what it likes, so a door
  needs a *bound*, not a lock: an Origin is required (a page always has one), a
  body is json and capped, and an address gets a rate. → `door-check`
- **A refusal must be readable by the page it refuses**, or the person sees a
  network error instead of the sentence. → `door-check`
- **No `'unsafe-inline'` for scripts, ever** — and an inline boot script is
  exactly what a strict policy refuses, so the shell carries `theme.js`.
  → `csp-check`
- **A header is only worth what the page still does under it.** Prove the walk,
  not the string: sign in, open, settings, theme, and pdf.js's worker.
  → `csp-check`
- **A shell module that speaks REST needs the app's token** — `setTokenSource`
  in every app, wired where auth is wired, not where the dialog opens. Three apps
  shipped without it and the feature was silently absent. → `account-key-check`
- **A setting that lives on the account must arrive at sign-in**, not at the
  moment somebody opens the settings: a new browser asking a question should not
  hear "no key yet". → `account-key-check`
- **A limit nobody can see is not evidence.** The answer carries the count
  (`X-Vpl-Limit: 12/60`), so the bound can be read from a terminal instead of
  believed. → `door-check`, and a `curl` in `src/docs/security.md`
- **A dotted origin entry must match the bare host as well as the subdomains** —
  `'.vpl-vi.pages.dev'` did not cover `vpl-vi.pages.dev`. → `door-check`
- **A redirect is a new address, and it gets the same question** before it is
  fetched. `redirect: 'follow'` asks afterwards, which is a request already made.
  → `fetch-check`


## The apps that think in batches and jobs

- **`vc`: a copy, not a pointer.** A check holds the standard's text; the report
  stays reproducible when the law is replaced. → `vc-lib`
- **`vc`: `chars` is generated, not typed.** → `vc-lib`
- **`vc`: a batch is a queue, strictly one at a time, in order; the cap is 50 and
  it says so.** → `vc-batch`
- **`vc`: `running` is only true while somebody is looking** (`openJob` requeues).
  → `vc-batch`
- **`vc`: the tick says what a run covers** — rows, rules, proofs; an empty tick
  means *all of it*. → `vc-batch`
- **`vc`: rules stay shared, proofs do not** — one nullable `target_id`.
  → `vc-check`
- **Counts live on the row** (`n_pass`/`n_fail`/`n_unknown`), and a number is
  never alone — a word sits next to it. → `vc-batch`
- **Croatian genitive plural after any number but one** (`nouns` carries
  `ruleCount`/`proofCount`/`targetCount`). → `vc-batch`
- **`va`: text is the truth, the canvas edits the text.** → `va-canvas`
- **`va`: three views, one list; `kind` comes from a closed list; validation is a
  strip, not a gate; no graph database, no metamodel, no live sync, no
  auto-layout, no code execution.** → `va-check`, `va-canvas`
- **`va`: pull never push; the claim is the write; a job is a directory; only the
  owner queues a job; inside a job folder only `out/` is writable.**
  → `va-handoff`, `va-sec`
- **`va`: the agent's child process gets an allow-list of env vars, never a
  spread, and the desk's words arrive in a fenced `JOB DATA` block.** → `va-sec`
- **`va`: layout is arithmetic; a drag writes two lines back.** → `va-canvas`

## `vp`, the drawer with a price list

- **One credit is one call, whatever its size.** Refuse too-big/too-many
  messages *before* the spend. → `vp-proxy`
- **Spend before the call, settle after** (`vp_spend` under `for update`).
  → `vp-check`
- **Codes and keys are shown once; sha256 at rest; the ledger is metadata only.**
  → `vp-check`
- **The door uses the issuer's model.** → `vp-proxy`
- **A slip is a promise: it is not rewritten after it is given** (`vp_codes_guard`).
  → `vp-check`
- **Gemini behind the `vp` door cannot carry tools** (`thought_signature`).
  → `vp-proxy`

## The API an agent uses

- **The API is the app's own API.** No vpl service, no second database: Supabase
  REST as the person, with row-level security doing the deciding. A new endpoint
  would be a second permission model. → `api-check`
- **A token is a person.** Every call runs as that account, so an agent can do
  what the person may do — and nothing else. → `api-check`
- **The service key is never held by a tool.** It bypasses every rule above, so
  it cannot be the thing an agent carries.
- **`user_id` is not a default.** The insert policy asks whether the row is you,
  so the body carries it; without it the answer is `42501`, not a hint.
- **A patch always has a filter.** Unfiltered writes every row the person owns.
  The tool refuses one; so does the cookbook. → `api-check`
- **The owner-field guard looks like a grant error and is not one**
  (`403 permission denied … GRANT UPDATE`). Do not run the grant; copy the row.
  → `api-check`
- **An upload path starts with the project id**, because the storage policy reads
  it (`*_path_project`). A path starting with the user id is refused.
- **A bin is one column** (`deleted_at`), so an agent can undo its own mistake,
  and "for good" is the separate verb that names what it takes. → `api-check`

## What the gate is, and what it is not

- **A check that cannot run where the gate runs is not a check.** `vi-ai` demanded
  a real search key and exited 78 without one, so it printed "not run" for as long
  as the key was unset and the search path was unverified. Both doors are answered
  by a route; a key makes a suite stricter, never possible. → `vi-ai`
- **The gate is repeatable and free.** No secrets, no model calls, no spend. That
  is the line between a suite and an instrument: `vi-real` and the two
  `va-*-handoff` scripts have **no assertions at all** — they walk a real model at
  a real price and print what came back for a person to read. They stay out, and
  say so.
- **A suite cited by a rule must be queued, or the rule cites nothing.**
  `tree-check` and `share-check` were named as proof in this file while nothing
  ran them, and `tree-check` was failing on a title read before its write.
- **A suite brings its own state, not the shared account's.** `e2e` and `plain`
  start their own server and make their own throwaway accounts; `e2e` refuses a
  non-local address unless `VPL_ALLOW_REMOTE=1`. Two suites sharing a port is a
  collision — `plain` and `e2e` both wanted 8099 and `plain` moved.
- **A clear must name the row it clears.** `vpl_ai?user_id=not.is.null` on a table
  one person can see the whole of is everybody's key. → `key-check`

## The version

- **One version, the whole suite, and it is SemVer.** Nine apps, `api`, the
  shell, the agent and the migrations ship from one commit and one gate; apps do
  not carry their own numbers. It sits in `VERSION` at the root. → the gate's
  `version` group
- **A feature raises 0.X; a fix raises 0.X.X.** `0.y.z` is initial development:
  a feature (new app, new capability, changed format/sharing/API) moves `0.y+1.0`,
  a fix (defect, wording, style, perf, dedup, docs) only `0.y.z+1`. Breaking is
  allowed in `0.X`, never silently in a fix; `1.0.0` is the public launch.
  → `src/docs/versioning.md`
- **A version is a file, a changelog line and a tag, pushed together.**
  `VERSION` + `## [<version>] - date` in `CHANGELOG.md` + annotated tag
  `v<version>` on the same commit; `git push && git push --tags`. A change that
  is pushed without a bump is invisible in the history. → `./src/tools/test-all.sh`
  `version`
- **Before SemVer, `v1.0-suite` … `v1.5.1-editor` were working snapshots.**
  They stay in the history as they were and are not read as SemVer; SemVer
  starts at `v0.1.0`. → `src/docs/versioning.md`

## The suite is the argument

- **A group that is not in the test list is green by absence.** Add the suite
  *and* the line in `src/tools/test-all.sh`. → the summary count
- **Groups that share state share a lane.** Every suite signs in as the same
  person; everything touching one app is one lane, and a lane runs one group at a
  time. Two suites beside each other on the same rows is a race, not a test —
  which is how `va` lost three checks and passed on the retry. → `VPL_JOBS`
- **A refusal that nobody can see is not a refusal.** The edge injection of a
  third-party script is reported by name (`EDGE INJECTS … AGAIN`), not filed
  quietly. → `csp-check`
- **A skip is not a pass.** No account means exit 78 and a "skipped" line.
  → `./src/tools/test-all.sh` summary
- **In tests, look for the row, not the count** — a list can hold rows from an
  earlier run. → `bin-check`
- **Counts in tests are relative**, never absolute. → all suites
- **A modal `<dialog>` asked about through a locator lies** — ask the page
  (`pg.evaluate`). → `settings-check`
- **A worker script in `/tmp` cannot `import 'playwright'`** — tests live in
  `src/apps/vn/test/`. → any suite
- **A production click can land before the dock is listening** — poll, do not
  sleep once. → `dock-apps`, `bin-check`
