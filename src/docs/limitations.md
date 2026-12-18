# Limitations

What this suite genuinely cannot do, or does badly, written plainly. A limit
that is written down is a design decision; the same limit undocumented is a bug
report waiting to happen.

Nothing here is a promise to fix. Several are the price of the thing being small,
and the price is worth it. Where a limit has a workaround, it says so.

---

## Size and scale

- **One shared 1 GB storage quota for all eleven apps.** Everything uploaded —
  files in `vf`, attachments in `vr`, exports — lives in the same bucket. There
  is no per-app or per-person accounting. One person uploading a gigabyte of film
  stops everybody. Turn off anonymous sign-ins (already off) or this is an open
  door.
- **No pagination on any rail.** `listNotes()` returns every note *with its whole
  body*; `listProjects()` returns every project. That is a deliberate trade for
  instant opening, and it is why 721 notes of 55 KB is comfortable and a few
  hundred megabytes would not be. Measured: 5000 drawn rows cost 37 ms, but the
  fetch is one request and the browser has to hold it all.
- **The tree is drawn, not virtualised.** 244 rows is nothing; 20 000 rows is one
  synchronous paint. Nothing warns you before that.
- **No export of "everything".** Each app exports its own thing (`vn` bundles,
  `vf` downloads, `vr`/`vz` CSV). There is no single button that produces your
  whole account, and no scheduled backup of the database.

## The model

- **The client calls the model, not the server.** The key travels in the request
  body from the browser through `/api/chat`, which uses it once and never stores
  it. This is honest about what it is — a BYOK tool — and it means **anyone with
  the key can spend it**, and a key stored "on the account" is readable by the
  client that fetches it.
- **`/vp` caps `max_tokens` at 4096.** The suite's own door. Long-document reading
  in `vf` (map-reduce over up to 1000 pages) is much weaker through a `vp_` key
  than through a provider key: the parts are capped, so each part is summarised
  from less.
- **Reasoning models are charged for thinking out of the same budget.** A 12 KB
  part returns `content: null` and `finish_reason: 'length'` at 3400 tokens. The
  suite budgets for this (`THINKING = 8000`) but a *user-supplied* model that
  thinks more than expected will still produce a null answer, and the message
  says "the model answered with nothing".
- **No streaming anywhere.** The relay does not support it. A long summary is a
  long silence, and there is no cancel that actually cancels the upstream call.
- **`eval-granite` (the GCP Ollama) is not a permanent key.** It needs a Google
  identity token valid for one hour and is not in the relay's `ALLOWED` list.
  Making it work is engineering (a proxy holding a fresh token), not a setting.
  Its context is **8192**, not the model's 131072, and it has no vision and no PDF
  parsing.
- **A local Ollama cannot be used from the browser** without adding
  `http://localhost` to the relay's allowlist *and* setting `OLLAMA_ORIGINS`. Not
  done, on purpose: it would let any page in the world reach a local port.

## Data and its shape

- **Markdown only, and a fixed alphabet.** The `vn` editor holds headings,
  emphasis, code, lists, quotes, links, horizontal rules and `::: box`. **No
  tables, no images, no footnotes.** A pasted table is flattened to pipe-
  separated lines on purpose; a pasted image is dropped.
- **No attachments on notes.** Files live in `vf`. A note cannot carry a file,
  and `vf` cannot carry a note's prose beyond its name.
- **One level of "shared with".** `vn` shares a note and everything under it with
  an address, at view or edit. There are no groups, no roles beyond those two, no
  per-child exception.
- **A public link is a key, not a badge.** `vf` requires the code to be
  *presented* on every request; a folder shared by code is not visible in anyone
  else's list. This is a strength and a limitation: a link you lose is a link you
  cannot find again from the app.
- **Deletes are two-step and the bin is per app.** `deleted_at` first, purge
  second, and the database refuses a purge of something not already binned. There
  is no account-wide "empty everything".
- **No realtime.** Two tabs of `vn` do not see each other's edits until a reload
  or a re-open. There is no conflict resolution and no "someone else is typing".
  Reopening the same note in two tabs and typing in both loses one of them.

## The browser and the network

- **Fast clicking is fine now, but a slow save is still invisible on screen.** A
  background write that takes ten seconds shows nothing until it fails; the note
  looks saved. The status line says "●" while dirty, and that is all.
- **Six connections per host is the real ceiling.** Any design here that issues a
  request per interaction will queue. This was the cause of one reported freeze
  and is the reason clicking is answered from memory.
- **`vf` reads documents in the browser.** A PDF is parsed with pdf.js in the tab;
  a large one takes memory and time, and a scanned PDF with no text layer returns
  nothing at all (there is no OCR).
- **A 1000-page PDF takes about 20 minutes.** Measured: 20 parts, two folding
  rounds, 1205 s total. There is no resume: closing the tab loses the work.
- **Nothing works offline.** Every app is a thin client over Supabase.

## The platform

- **Cloudflare Pages free tier and its limits** are the deployment. Functions are
  short-lived; there is no background job runner, which is why `va`'s work is
  polled rather than pushed.
- **A custom domain needs two things, not one**: a CNAME *and* the domain attached
  to the Pages project. A CNAME alone answers 522.
- **A new app needs three addresses:** the CNAME, the domain on the project, and a
  line in Supabase's `additional_redirect_urls`. The third fails silently by
  sending people to another app's address — which is exactly what happened with
  `vf` and looked like "Google login is broken".
- **`config.toml` must be pulled before it is pushed.** It held local defaults for
  months; a push from those deletes every app address.
- **The database is one Supabase project.** All apps share it, one RLS policy set
  per app, all prefixed (`vn_`, `vf_`, …). There is no staging database: tests run
  against the real one and clean up after themselves by stamp.

## Working on it

- **No build step, no bundler, no framework, no TypeScript.** ES modules and CDN
  libraries. The shell is *copied* into each app's `vendor/` by `stage.sh`, so a
  change to the shell is a change to eleven folders.
- **The gate is 89 groups in 38 lanes** (`VPL_JOBS=8` runs eight lanes at a
  time). It is the only honest answer to "is it green".
- **Some suites are deliberately outside the gate** (`vi-real`, `va-real-handoff`,
  `va-workshop-handoff`, `*-shots`): they need a real model or produce artefacts.
- **A skip for missing configuration exits 78**, never 0. A missing test account
  must not look like a pass.
- **Tests must clean up after themselves.** There is no test database; rows are
  found again by a random stamp in the title.

## Things that are simply not built

- No search across apps; each app searches itself, and `vf` searches titles and
  file names only, never inside a file's text after it is read once.
- No notifications, no email, no calendar, no reminders that fire.
- No mobile app, no offline mode, no keyboard-only path everywhere.
- No audit log of who changed what.
- No undo beyond the recycle bin and the browser's own text undo.
- No themes beyond the three the shell ships.

## Pagination

- **`vn` reads its tree page by page.** PostgREST answers at most `api.max_rows`
  rows and does not announce the cut, so `listNotes()` loops until a short page.
  That is the honest fix; the number itself is a setting.
- **That setting is now 10000**, raised from the default 1000 in
  `src/supabase/config.toml` and pushed with `config push`. It is a ceiling moved,
  not removed: past ten thousand notes the same silent truncation returns. The
  loop in `listNotes()` does not care (it asks for 1000 at a time), so `vn` is safe
  either way.
- **Every app now reads its lists page by page.** `vi`, `vr`, `vz`, `vd`, `vc`,
  `va` and `vf` each carry the same `pages()` helper in their `lib/db.js`: one
  fresh query per thousand rows, with `id` as the last tie-break so a sort with
  ties cannot repeat or skip a row. `vf` pages its tree too, which is the one
  that matters most — a flat tree of files is the list most likely to grow.
- **Two kinds of list are deliberately not paged**: the `listRuns` / `listJobs`
  outputs that carry an explicit `.limit(12)` or `.limit(6)`. Those are a window
  onto the newest runs, not an inventory of everything, and turning them into a
  full walk would undo the reason they have a limit.
- **One screen still holds the whole tree in memory.** Paging fixes how the rows
  arrive, not how many a browser is happy to draw. Somewhere in the tens of
  thousands the paint, not the request, becomes the problem, and nothing warns you
  first.

## Weight

The suite is meant to be light and now has numbers rather than an intention.
`node src/apps/vn/test/weigh.mjs` prints, per app, the bytes a new person
downloads and the bytes a returning one does.

- **The database client is ours.** It was `@supabase/supabase-js` from a CDN:
  48 KB, per app, per origin — eight separate caches for anyone who uses eight
  apps. `packages/shell/api.js` (7 KB) does sign-in, refresh, select, insert,
  update, delete, one RPC and storage, which is the whole of what the suite asks
  for. Sessions are stored under the same `sb-<ref>-auth-token` key in the same
  shape, because `vendor/ai.js` and `vendor/settings.js` read it.
- **No web fonts.** `vi` was the only app with them — three Google families, 62
  KB of woff2, two extra origins before first paint — on a page whose own code is
  18 KB. The comic character is in the outlines, colours and hard shadows; it
  survives on system faces, and the CSP no longer allows the font hosts at all.
  (For the record: `vi` used **Bangers** before — it was the shouting face in
  the old three-font stack; it is gone, and the look now comes from the system
  faces and the outlines. The owner was asked and has no problem with it.)
- **The bin is not part of the tree.** `vn` sends live notes on boot and fetches
  the recycle bin when it is opened; the number on the button is a `head` count,
  which is a header and not a page of rows. On the test account that was 600 of
  1814 rows, every load, for notes nobody was looking at.
- **Static files revalidate instead of re-downloading.** `Cache-Control:
  no-store` was on the assets as well as the document, so every visit paid for
  the whole shell. JS and CSS now carry `max-age=0, must-revalidate`, which with
  the ETag Pages already sends is a 304 and no body.
- **What is still sent:** ~90–137 KB on a first visit (HTML, CSS, the app's own
  code and the shell), then roughly the data alone. The assistant, settings and
  the model plumbing still load at boot in every app; that is the next thing to
  put behind a click if the number needs to fall again.
- **The CDN is still in the CSP** for `marked`, DOMPurify and pdf.js. They load
  after sign-in, not on the gate.
- **A deploy is instantly visible now, and it took one switch outside the repo.**
  `_headers` asks for `public, max-age=0, must-revalidate`, and the Pages origin
  sent exactly that, but the zone in front of `terg.hr` rewrote the answer to
  four hours — so a browser that loaded a file kept it, and a deploy could take
  that long to arrive:

  ```
  $ curl -sI https://<hash>.vpl-ae9.pages.dev/app.js     # origin
  cache-control: public, max-age=0, must-revalidate
  $ curl -sI https://vn.terg.hr/app.js                    # before, through the zone
  cache-control: public, max-age=14400, must-revalidate
  ```

  The fix was one dashboard switch: **terg.hr → Caching → Configuration →
  Browser Cache TTL → "Respect Existing Headers"** (15 December 2026). After it,
  all four measured addresses answer `public, max-age=0, must-revalidate`, and a
  reload of `vn` sends 13 answers of `304` with no body:

  ```
  first load : 218 KB
  reload     :  17 KB   (13 × 304)
  ```

  If a future deploy is ever invisible again, look here first: a zone setting can
  quietly undo a header the app sends, and nothing in the repo can see it.

## Disk IO is a policy bill, not a size bill

Supabase warned on 16 December 2026: *the project is depleting its Disk IO
Budget*. The database was 49 MB and 36 GB of disk were free, so it was not
space. The table stats said where the IO went:

- `vn_shares` (75 rows) had been **seq scanned 25,199,190 times**, `vi_shares`
  1.4 million, `vr_shares`, `vd_shares`, `vz_shares`, `vp_keys` hundreds of
  thousands each.
- The cause was the row level security policy on `vn_notes`:
  `vn_notes_shared_read` called `vn_share_role(id, email)` **for every row the
  query looked at** — a recursive walk up the tree and a join each time. Every
  list query looked at every visible note; one page with 1,500 notes did it
  ~1,300 times per load.
- The covering indexes existed already (`@vl/…_shares` unique indexes on
  `(project_id, lower(email))`); the planner was right to read an eighty-row
  table from memory. The cost was the number of asks, not the answer.

`20261231000000_the_policy_lookups_have_indexes.sql` added the missing
`*_shares` / `vp_keys` indexes. `20261231000100_the_share_check_is_asked_once.sql`
added **`vn_shared_note_ids(email)`** and rewrote the policy as
`id in (select public.vn_shared_note_ids(...))` — evaluated once per query as a
hashed subplan. Measured after the change: five 1000-row list queries added
**0** seq scans on `vn_shares` (25,199,681 before and after), and a whole
89-group gate run added 257.

Two more things multiply the bill: the test suites sign in and list notes on
every run (523k PostgREST requests in the 33-day window, ~540 throwaway auth
accounts), and `vpl-agent@terg.hr` alone holds 2,238 notes. The purge function
now removes the throwaway accounts (`@example.com`, `+digits@terg.hr`,
`n…light/dark@terg.hr`, anonymous, `miki…@vpl.local`) — 563 users → 76 and
3,573 notes → 2,970 at the time of writing. **Run the gate when you change
something, not on a timer**; the free compute add-on's baseline is small.
