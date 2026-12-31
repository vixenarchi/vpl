# Lessons learned

What this suite cost to learn, written down so the next person does not pay the
same price. Everything here was measured before it was believed; the numbers are
from this repo, not from a blog post.

This file is about **how to work**. `src/docs/limitations.md` is about what the
suite cannot do, and `src/docs/best-practices.md` is about how to use it
(including the odd parts, like "a second account for a different purpose").
`src/docs/rules.md` is the short list of rules that tests hold.

---

## 1. A symptom is not a cause

The report was *"clicking quickly down the note tree freezes the browser, then it
works again after three minutes."* Everything the first hour suggested was wrong.

| Guess | How it was tested | Result |
| --- | --- | --- |
| Too much data | *first measured on the wrong account — see the correction below* | not the cause of the freeze (but a real cost: § 12) |
| The tree render | `paintList()` with 100 → 5000 rows | 2 ms → 37 ms, linear |
| The markdown parser | pathological inputs: 2000-deep quotes, 50 KB of `<` | 0–2 ms |
| DOMPurify | the same inputs through the sanitiser | 0–2 ms |
| Chrome-specific | Firefox reproduces it | not the browser |
| Twelve open tabs | 12 signed-in tabs, 90 clicks | 5 ms/click, no blocking |
| A JS memory leak | 244 rows, 80 clicks, heap 7 → 9 MB | growth is the rows, not a leak |

The cause was two lines of ordering:

1. `openNote()` began with `if (S.dirty) await flush()` — **a read waited for a
   write**. With the `PATCH` held open by a test route, a click on another note
   did nothing *for ever*, not for three minutes.
2. Every click fetched the note again, though `listNotes()` already selected
   `body`. The browser holds about six connections per host, so clicks queued
   behind each other: 40 parallel reads, median **1671 ms**.

> **Correction, made the morning after.** The row above first read "521 notes,
> 20 KB total, largest 8 KB", and that number was wrong twice over. It was
> measured on the **test account** (`vpl-agent@terg.hr`), not on the account the
> report came from, and it was measured at a moment when that account held mostly
> 100-byte stress rows. The real shape, after the actual `docs.zip` was imported
> (1.02 MB in 143 files), is **935 rows and 1.36 MB of JSON**. The conclusion —
> that data volume did not cause the *freeze* — still holds, and is now proved
> differently: a frozen page never painted a single row, which is true at 20 KB
> and at 1.4 MB alike. But the number that was written down was not a measurement
> of the thing being described, and a document that says "measured" must not
> contain one. See § 12 for what the real size does cost.

**The lesson:** when a symptom says "slow", measure *which* resource is short.
Here it was neither CPU nor memory — it was ordering and connections. A profile
of the first guess showed 9 % in a click handler and 7 % in a layout read, which
looks like a renderer problem and is actually the sound of requests queueing.

## 2. "It works locally" hides the queue

Locally, 20 clicks took 3830 ms and looked fine. The same 20 clicks against a
300 ms link produced the freeze. The difference was not the code: it was that
Supabase is one host and the browser will only open six connections to it.

Reproduce a network-shaped bug by **throttling**, not by adding data:

```js
const cdp = await ctx.newCDPSession(page);
await cdp.send('Network.emulateNetworkConditions', {
  offline: false, latency: 300, downloadThroughput: 50 * 1024, uploadThroughput: 50 * 1024,
});
```

And hold a request open deliberately when the bug is about ordering:

```js
await page.route('**/rest/v1/vn_notes*', async (route) => {
  if (route.request().method() === 'PATCH') { await gate; }   // nobody answers
  return route.continue();
});
```

The second trick is what proved the freeze. Without it the write always finished
too fast to see.

## 3. A write behind a read is invisible until the write is slow

`await flush()` before opening something reads as careful. It means *the time to
open anything is the time to save the last thing*. On a good connection that is
20 ms and nobody notices; on a bad one it is minutes, and the app looks broken
rather than busy.

**The shape of the fix**, now in `vn` and in every rail in the suite:

- take the text off the surface first (it is already in memory), then
- hand the write to a queue and open what was clicked, then
- if the write fails, put the words back and say so.

A failed background save that loses text is worse than a blocking one. Both
halves matter.

## 4. The same bug is in seven places, and each one looks different

After `vn`, the same two questions were asked of every rail:

- Does opening something **await** a save? → no, only `vn` did.
- Does a click **fetch** what the list already carries, and does a **slow answer
  paint over a fast one**?

The second question found real bugs. `vi` and `vr` had no sequence guard at all:
click funnel A (slow), click B, and A's ideas landed on top of B's title. `vz`,
`vd`, `vc`, `va`, `vf` had guards, so they were checked rather than assumed —
and the check found that **every one of them re-fetched the row you were already
in**: 3 to 12 requests for a click that means "I am here".

**The lesson:** fix one, then go looking for the shape elsewhere. It will be
there, differently spelled, in about half the other places.

## 5. A test that did not fail on the old code is not a test

Three tests were written for this work and two were thrown away before they were
trusted:

- The first `click-check` passed on the broken code, because the two notes it
  compared happened to share a title — a click that did nothing looked exactly
  like a click that worked. Fixed by choosing a target whose title *differs from
  what is on screen*.
- The first race test for `vf` read `document.body.innerText`, which contains the
  tree — and the tree lists every folder, so A's marker was "visible" while B was
  open. Fixed by reading the pane, minus the rail.

**Always run the new test against the old code and watch it fail.** The exact
command, with the fix stashed:

```bash
git stash push src/apps/vi/app.js -q
node src/apps/vn/test/race-check.mjs     # must fail
git stash pop -q
```

Observed, for the record: old code → 12 passed, **9 failed**; new code → 21/21.

## 6. A guard that returns early must still move the sequence

The first version of "don't re-fetch the row you are in" was:

```js
if (S.project?.id === id) { close(); return; }   // before ++_loadSeq
const seq = ++_loadSeq;
```

That reintroduced the very bug it was meant to prevent: the early return did not
bump the sequence, so a slow open still in the air arrived afterwards, matched
its own stale `seq`, and took the screen back. The test caught it in the same
minute. **The sequence moves before every early return.**

## 7. `listNotes()` returning every body is a decision, not an accident

The list carries `body` so the tree can show a hint and so opening is instant.
That makes a per-click fetch not merely wasteful but *wrong*: it fetches the same
bytes twice and calls the network "fresh". When a list is designed to carry the
content, opening is memory, and the fetch is only for what genuinely is not in
hand — a deep link, a document someone shared by code.

## 8. Things that looked like causes and were not

Recorded so they are not re-investigated:

- **`devicePixelRatio`, CSS `:has()`, `backdrop-filter`.** All present; none
  measurable in the profile.
- **The `selectionchange` handler cloning a Range on every selection.** Runs
  often, costs almost nothing; the retained Range is one, not one per event.
- **Supabase's auth lock.** Tested directly: 8 parallel `session()` calls with an
  expired token completed in 167 ms. The suspected `onAuthStateChange` deadlock
  does not occur here because `enterApp()`'s `db.session()` resolves against the
  local session.
- **Twelve tabs.** A red herring offered in conversation and ruled out by
  measurement; it also happens in Firefox with one tab.

## 9. The browser is a hostile measurement environment

- `page.evaluate` with a rejection inside a `chrome` context surfaces as a stack
  through `node_modules`, not as the message. Print `e.message`.
- Synthetic `MouseEvent`s do not reproduce focus and selection behaviour; real
  `page.click()` does. Use synthetic events only to count requests.
- A list that repaints replaces its elements: an element captured before the
  click is **detached** afterwards, and clicking it does nothing. Re-query the
  selector every time. This produced one false "the second click was ignored".
- `pkill -f "src/serve.py"` kills the shell that runs it, because the pattern is
  in its own command line. Use `pgrep -f "serve\.py" | xargs kill`.

## 10. Documentation is a cost, and it compounds

The suite carries 26 documents and 5400 lines of docs for 11 small apps. That is
already a lot for one person to keep true. Two rules came out of it:

- **A document that repeats another one is a second place to be wrong.** When a
  fact changes, the copy that is not found becomes a lie. Prefer one document
  with a name that says what it is, and links.
- **Too much documentation is a reason to give it its own account.** If your own
  notes have grown into a second job — see `best-practices.md` § "When the
  documentation outgrows the account" — that is a signal about the *account*,
  not about the tools.

## 11. What this cost

Roughly, for one bug that was reported as "the browser freezes":

- 14 measurement scripts, 7 of them thrown away;
- 3 wrong hypotheses ruled out with numbers;
- 2 real defects, 1 in seven apps and 1 in two;
- 2 tests written that did not fail on the old code, and rewritten;
- 1 regression introduced by the first fix and caught by the test in the same
  minute.

The measurement scripts are gone. The two tests that remain —
`src/apps/vn/test/click-check.mjs` and `src/apps/vn/test/race-check.mjs` — are
what is left of the afternoon, and they are worth more than the notes.

## 12. The real size, and why the freeze fix does not make loading cheap

After the correction in § 1, the actual numbers on a real account — `docs.zip`,
1.02 MB of markdown in 143 files:

| What is fetched when `vn` opens | Size | Time |
| --- | --- | --- |
| every note, whole body (today) | **1363 KB** | 681 ms |
| without the bin, whole body | 1183 KB | 684 ms |
| without the bin, **no body** — just the tree | **114 KB** | 527 ms |
| one note's body, on demand | 0.3 KB | 68 ms |

**The fix that made clicks instant is the reason this number is large.** Opening
a note now reads it from memory, and it is in memory because `listNotes()`
fetched every body at boot. Before the fix, a click paid for its own fetch and
boot paid less. That trade is right for a small account and wrong for a big one,
and it was never written down as a trade — which is how a document came to claim
"20 KB" and mean it.

**The lesson:** "make the click fast" and "make the load fast" are opposite
directions unless the list and the body are separated on purpose. The next step
is to let the tree carry titles and structure only, and let the pane ask for the
one body it is about to show — 114 KB at boot instead of 1363 KB, and 0.3 KB per
click instead of 0. It is a design change, not a fix, and it should be made
looking at these four numbers rather than at an opinion.

## 13. PostgREST stops at 1000 rows and does not say so

Importing the real `docs.zip` into an account that already held 1051 rows broke
`bundle-check`, which looked like a regression in the import. It was not: it was
a **silent truncation that had been there all along**.

```
GET /rest/v1/vn_notes?select=id&order=title.asc   →  1000 rows
Content-Range: 0-999/1194                          →  1194 exist
```

PostgREST answers at most 1000 rows unless the request asks for a range, and the
response gives no hint that it stopped. Every query in the suite assumed it got
everything. So on any account past a thousand notes, the rest of the tree was
invisible — the notes were in the database and the app simply never asked.

**This is the least visible class of bug there is**: nothing failed, nothing
logged, the page looked right. It was found because a real folder was imported
and a test that counts its own rows came up short.

The fix is a range loop in `listNotes()` and in the bundle tool's `allNotes()`.
Two details matter:

- **A stable tie-break inside the range.** Paging by `updated_at` alone repeats
  or skips rows when several share a timestamp — an import creates exactly that
  situation. So `order('updated_at').order('id')`.
- **A test's own cleanup must page too.** `bundle-check` read the whole table to
  bin its leftover rows; past a thousand it binned half of them and grew a
  permanent pile. A test that cannot see all of its own mess is a test that
  slowly poisons the account it runs against.

**The lesson:** "the list has everything" is an assumption, and an assumption
about pagination is wrong at a specific, silent number. If a query has no
`range`/`limit`, ask what the server's ceiling is.

## 14. An outside tester found what the suites could not see

An agent drove all nine apps through the screens only — headless Chromium, real
accounts created at the gate — and wrote down six defects the gate was green
next to. None was exotic; each was a place where a **round trip was never
asserted**.

- **vn, bold at a word boundary.** The DOM was right (`<b>&nbsp;Bold at
  start.</b>`), the markdown was not: `** Bold at start.**` is literal asterisks
  in every CommonMark renderer. `htmlToMd` now moves the whitespace outside the
  markers. The rule: emphasis wraps a word, never the space beside it.
- **vn, a list inside a paragraph.** The toolbar's bullet button left a `<ul>`
  inside a `<p>` in the contenteditable, and the converter walked the paragraph
  as one run of inline text — `alpha` + `beta` became `alphabeta`, bullets gone.
  A block container can hold blocks; `htmlToMd` splits inline runs from block
  children. Storing markdown is only worth it if the writer is tested against
  what the viewer and the export actually read.
- **vn, the zip started below the note.** `exportBundle` returns the note's
  *contents* on purpose (a folder imported under itself must not grow a second
  copy of itself), and the exporter walked only those: a leaf said "nothing to
  export", a parent lost its own text. The note is now the folder of the
  bundle: `<name>.md` for a leaf, `<name>/<name>.md` plus children otherwise.
- **vf, the suite username.** One app passed the bare name to the server while
  the other eight mapped it to `<name>@vpl.local`, and the refusal body
  (`{error_code, msg}`) printed as `[object Object]` because it has no
  `message`. `toAuthEmail` lives in `words.js` now and `plainAuthError` reads
  both shapes.
- **vz, false "saved".** A public reader was shown the owner's row tools and the
  editor opened with a static "saved" span. A read-only view must not draw a
  pencil at all, and no message may say "saved" before a save came back.
- **vp, the promised key.** "use it in every app" wrote `localStorage` of one
  origin; the account row (`vpl_ai`) is the only thing every origin adopts, and
  the button now writes both. A slip whose maker has no key is now refused at
  the button, not made and then refused at the door.

**The lesson:** a screen can look right while the stored text is not the text
anyone reads. Test the round trip — converter in, markdown out, and back — and
test the export path with one leaf and one parent.

## The model route (31.12.2026) — what bit us

- **Cloudflare cuts the connection at ~100 s.** The router had `timeout: 120`
  per provider and a chain of three: one slow call could run 360 s, so the
  worker saw `502 origin_bad_gateway` while the router was still working. The
  per-provider timeout is **45 s** now: the router answers (or fails over)
  before Cloudflare gives up.
- **A stuck queue looks like an outage.** vrouter's freepi bucket queue is a
  table in `/srv/vrouter/queue.db`; rows stay `pending` forever if nobody takes
  them, and `/health` shows `queue_depth: 25`. Flush with
  `delete from queue where state='pending'` — a restart does not.
- **deepseek on freepi leaks tool-call markup** (`<|DSML|> invoke…`). A `strong`
  route falls back gemini → freepi → openrouter, so when gemini answers 429 the
  output comes from deepseek and the harness cannot parse it. `lab/x` is a
  route without freepi (gemini → openrouter).
- **The pi harness sends `content` as a list of parts**, not a string. vrouter's
  `is_large()` did `"".join(m["content"])` → `TypeError: sequence item 1:
  expected str instance, list found` → the request thread died → 502. Accept
  both shapes.
- **The free Gemini quota is shared.** `gemini-3.5-flash-lite`: 15 rpm,
  250k tpm, 500 rpd — and Klica sits on the same key, so the swarm's tasks hit
  429 while small pings pass. Give workers their own route or their own key.
