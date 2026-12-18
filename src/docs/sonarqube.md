# SonarQube: the first pass

Run on 17 December 2026 against SonarQube Server 26.12.0.136340 on the other
laptop (`http://192.168.178.23:9000`), project key **`vpl`** (private; the
existing `eva-g` project was not touched). Scanner:
`sonar-scanner-cli 7.1.0.4889` in `~/tools/`; the analysis token lives in
`~/.config/vpl/sonar-token`, outside the repo.

```
~/tools/sonar-scanner-7.1.0.4889-linux-x64/bin/sonar-scanner \
  -Dsonar.projectKey=vpl -Dsonar.projectName=vpl \
  -Dsonar.host.url=http://192.168.178.23:9000 \
  -Dsonar.token="$(cat ~/.config/vpl/sonar-token)" \
  -Dsonar.sources=src -Dsonar.tests=src/apps/vn/test,src/agent/test \
  -Dsonar.exclusions="**/node_modules/**,**/vendor/**,**/.temp/**,**/var/**,**/test/**" \
  -Dsonar.test.exclusions="**/node_modules/**" \
  -Dsonar.sourceEncoding=UTF-8
```

Analysis took 34 s and indexed 386 files; **113** were measured as source
(the rest are test suites, SQL, markdown, shell and staged copies). The
default profiles on that server are "Sonar way core" (js, css, web, py,
docker, xml) and "Sonar way comprehensive" (json).

## What it measured

| metric | value |
| --- | --- |
| ncloc | 30,462 |
| files | 113 |
| functions | 2,983 |
| cyclomatic complexity | 9,009 |
| cognitive complexity | 6,404 |
| bugs | 120 (1 blocker, 5 critical, 114 major) |
| vulnerabilities | 4 (1 critical, 3 minor) |
| code smells | 56 (53 major, 3 minor) |
| security hotspots | 0 |
| duplicated lines | 18.0 % |
| technical debt | 991 min (16 h 31 min) |
| maintainability | A (1.0) |
| reliability | E (5.0) |
| security | D (4.0) |
| coverage | none — no lcov is produced; the tests are Playwright end-to-end |

**The quality gate says OK and that is not a verdict.** The project uses
"Sonar way", whose conditions are all on *new code* (`new_violations > 0`,
`new_coverage < 80`, `new_duplication > 3`, …). On a first analysis there is no
new-code baseline, so `project_status` returns no conditions at all. Starting
with the second scan the gate will compare against this one.

## The four vulnerabilities

| severity | rule | where | what it says | reading |
| --- | --- | --- | --- | --- |
| CRITICAL | docker:S6470 | `src/agent/Dockerfile:27` | `COPY --chown=node:node . /agent` — a recursive copy can carry secrets into the image | `.dockerignore` already excludes `jobs`, `var`, `*.env`, `node_modules`, `test`, `.git`; either accept this in SonarQube with that reason or replace the copy with an explicit file list |
| MINOR | javascript:S4036 | `src/tools/mail.mjs:115` | `spawnSync('python3', …)` inherits the caller's `PATH` | give the child a fixed `env`; more important, the same call puts `ACCOUNT` and `PASS` into the `python3 -c` argument string, which is visible in `ps` — send them on stdin |
| MINOR | javascript:S4036 | `src/agent/worker.mjs:234` | `spawn('pi', …)` — `PATH` comes from `process.env` | `childEnv()` already allow-lists with `ENV_KEEP`; set `PATH` to fixed directories there |
| MINOR | python:S5332 | `src/serve.py:345` | prints `http://…` | it is the development server on localhost, plain HTTP by design; ignore or accept |

## Bugs worth reading

| severity | rule | where | what |
| --- | --- | --- | --- |
| CRITICAL | javascript:S2871 ×4 | `src/packages/shell/api.js:42`, `src/apps/vn/app.js:2301`, `src/agent/worker.mjs:496`, `src/packages/shell/ai.js:247` | `sort()` without a comparator sorts by code unit, not for people; use `localeCompare` |
| CRITICAL | javascript:S930 | `src/apps/vf/app.js:305` | `openNode(id, { fromRoute: true })` while `openNode(id)` takes one parameter — and `fromRoute` is read nowhere. A dead option, not a crash: use it or drop it |
| BLOCKER | javascript:S2189 | `src/agent/worker.mjs:531` | `while (!stopping)`; `stopping` is only set from SIGINT/SIGTERM handlers. The callbacks are invisible to the rule — a false positive; say so in a comment |
| MAJOR | javascript:S3923 | `src/apps/vr/app.js:1774` | `field === 'pos' \|\| field === 'ref' ? 1 : 1` — both branches are 1; the condition does nothing |
| MAJOR | javascript:S7727 | `src/apps/vc/app.js:601` | `S.targets.map(targetRow)` passes index and array as extra arguments to the callback; wrap it |
| MAJOR | css:S4656 ×2 | `src/apps/vf/style.css:363`, `src/apps/vn/style.css:340` | `overflow-x: auto` written twice in one rule |

## The bulk: three rules are most of the list

**73 × javascript:S9383 — a promise neither awaited nor caught.** `vn/app.js`
25, `vr/app.js` 9, `vc/app.js` 8, `vi/app.js` 8, `vf/app.js` 6, `va/app.js` 4,
`vd/app.js` 4, `vz/app.js` 2, `settings.js` 2, and singles. They are
fire-and-forget calls such as `loadTrash()`, `paintList()`'s async siblings and
event handlers. Nothing crashes today, but a rejection becomes an unhandled
promise instead of the message the person should see. A decision per call site:
`await`, `.catch`, or `void`.

**47 × javascript:S8786 — a regular expression with super-linear
backtracking.** `va/lib/boxes.js` 7, `www/lib/md.js` 6, `vn/lib/editor.js` 4,
`skills/*` 5, `agent/lib/boxes.mjs` 3, `tools/bundle.mjs` 2, `vpl-app.mjs` 2,
`api/functions/fetch.js` 2, `vr/app.js` 2, `ai.js` 2, `vn/app.js` 2,
`markdown.js` 2, and singles. These parse text people paste. A backtracking
expression is a hang, and this suite has already hung once in the markdown
parser (CRLF). The ones that touch notes, shared notes, articles or fetched
pages are worth rewriting; the rest can be marked.

**37 × Web:InputWithoutLabelCheck — an input with no label.** `va/index.html`
8, `vc/index.html` 7, `vi/index.html` 6, `vd/index.html` 5, `vr/index.html` 5,
`vz/index.html` 4, `vf/index.html` 1, `vn/index.html` 1. Accessibility; some
carry a placeholder or an `aria-label`, which is not a label for this rule.

The rest: 3 × empty headings that JavaScript fills later (`vf`, `vn`,
`www/read.html`), 3 × `isNaN`/`parseFloat` instead of `Number.isNaN` /
`Number.parseFloat`, 2 × assignment to a loop counter in the markdown parsers
(`www/lib/md.js:81`, `vn/lib/markdown.js:46`), 1 × python S8786
(`src/serve.py:64`, the HTML-to-text regexes).

## Duplication: the family is a copy

18 % of the measured lines are duplicates, and it is the same five libraries
and apps almost line for line:

| file | duplicated |
| --- | --- |
| `src/apps/vd/lib/db.js` | 98.3 % |
| `src/apps/vd/app.js` | 95.9 % |
| `src/apps/va/lib/db.js` | 82.4 % |
| `src/apps/vc/lib/db.js` | 70.5 % |
| `src/apps/vz/lib/db.js` | 66.7 % |
| `src/apps/vi/lib/db.js` | 66.7 % |
| `src/apps/va/app.js` | 65.9 % |
| `src/apps/vd/index.html` | 62.0 % |
| `src/apps/vc/templates.js` | 59.2 % |
| `src/apps/vz/functions/p/[code].js` | 47–53 % |

That is the shape of the suite: each app is one folder that ships alone, and
only the shell is shared (`src/packages/shell`, staged into `vendor/` by
`./stage`). The price is that a fix in `vd/lib/db.js` has to be made in five
files.

## What SonarQube did not see

- **The 98 SQL migrations** and the 28 shell scripts: there is no SQL
  language plugin for PostgreSQL here, so the RLS policies — the part that
  actually guards the data — are not in this report. The 89-group gate is what
  holds those.
- The staged `vendor/` copies, `node_modules`, `src/supabase/.temp` and
  `src/agent/var` (exclusions above).
- Test suites were indexed as tests (`src/apps/vn/test`, `src/agent/test`)
  and reported no issues.

One thing in passing: `src/packages/shell/tokens.css` line 614 has two U+FFFD
replacement characters where a box-drawing run should be, and the scanner
warned about that file. A one-line fix.

Top files by issue count: `vn/app.js` 29, `vr/app.js` 12, `vc/app.js` 9,
`vi/app.js` 9, `va/index.html` 8, `vf/app.js` 7, `www/lib/md.js` 7,
`vc/index.html` 7, `va/lib/boxes.js` 7.

## After the first deduplication cut

`src/packages/shell/db.js` now holds the client, `pages()`, the auth block,
`setAccount` and `sharesKit`; `vd`, `vc`, `va`, `vz` and `vi` import it from
`vendor/` (commit `46b1b1a`). Second scan, same configuration:

| | first pass | after |
| --- | --- | --- |
| ncloc | 30,462 | 29,892 |
| files | 113 | 114 (`packages/shell/db.js`) |
| duplicated lines | 7,017 (18.0 %) | 5,876 (15.4 %) |
| cyclomatic complexity | 9,009 | 8,747 |
| cognitive complexity | 6,404 | 6,265 |
| bugs / vulnerabilities / smells | 120 / 4 / 56 | the same |

Per file: `vi/lib/db.js` 66.7 → 25.3 %, `vz/lib/db.js` 66.7 → 24.9 %,
`vc/lib/db.js` 70.5 → 53.5 %, `va/lib/db.js` 82.4 → 69.1 %,
`vd/lib/db.js` 98.3 → 94.1 %, `vr/lib/db.js` 46.8 → 20.7 % (its matches were
the blocks that moved).

What is left is the next cut: `vd`, `va` and `vc` still duplicate each other
line for line in the projects, artifacts, runs and outputs functions — the same
code with a different table prefix, which the duplication detector scores as
identical. Sharing those takes a factory per shape — a project kit, an
artifacts kit — the way `sharesKit` already is one. And `vn`, `vr`, `vf` and
`vp` still carry their own copy of the auth block; that is why
`packages/shell/db.js` itself reads as 29.4 % duplicated (against their copies).

### Second cut: the desk, and vr

`deskKit({ prefix, select, title, template, targets })` in the same file is
the whole desk — job, inputs, runs, outputs, bucket, `copyToMe` — with `vc`'s
`targets: true` on top; `vd`, `va` and `vc` are now a prefix and their column
lists, and `vr` imports client, auth and shares from `vendor/db.js` like the
five before it (commit `ebb767b`). Third scan:

| | first pass | cut 1 | cut 2 |
| --- | --- | --- | --- |
| ncloc | 30,462 | 29,892 | 29,408 |
| duplicated lines | 7,017 (18.0 %) | 5,876 (15.4 %) | 5,035 (13.4 %) |
| cyclomatic complexity | 9,009 | 8,747 | 8,530 |
| cognitive complexity | 6,404 | 6,265 | 6,184 |
| bugs / vulnerabilities / smells | 120 / 4 / 56 | same | same |

`vd/lib/db.js` 94.1 → 0 %, `vc/lib/db.js` 53.5 → 0 %, `va/lib/db.js`
69.1 → 0 %, `vr/lib/db.js` 20.7 → 10.5 %, `packages/shell/db.js`
29.4 → 9.2 % (its remaining matches are `vn`, `vf` and `vp`, which still
carry their own auth block).

The top of the list is now the screens, not the data: `vd/app.js` 95.9 %,
`va/app.js` 65.9 %, `vd/index.html` 62.0 %, `vc/templates.js` 59.2 %,
`va/index.html` 44.9 %, `vc/app.js` 44.5 %, the two `chat.js` copies (47.4 % and
37.3 %). Those are the next cuts — `wireAuth`, `wireAi`, the share sheet and
`renderArtifacts` in the shell's UI, the door's chat function in one place.

### Third cut: the screen helpers

`packages/shell/ui.js` now holds `$`, `esc`, `toast`, `msg`, `applyTheme`,
`debounce`, `lowerField`, `toAuthEmail`, `displayName`, `wireGate`, `wireAuth`,
`wireAi` and `mountShareDialog` — the parts `vd`, `vc` and `va` each copied
(commit `18c472d`). Fourth scan:

| | first pass | cut 1 | cut 2 | cut 3 |
| --- | --- | --- | --- | --- |
| ncloc | 30,462 | 29,892 | 29,408 | 29,079 |
| duplicated lines | 7,017 (18.0 %) | 5,876 (15.4 %) | 5,035 (13.4 %) | 4,419 (11.9 %) |
| cyclomatic complexity | 9,009 | 8,747 | 8,530 | 8,395 |
| cognitive complexity | 6,404 | 6,265 | 6,184 | 6,092 |
| bugs / vulnerabilities / smells | 120 / 4 / 56 | same | same | same |

`vd/app.js` 95.9 → 92.7 %, `va/app.js` 65.9 → 62.1 %, `vc/app.js` 44.5 → 37.1 %.
The largest remaining copies are the desk screen itself in `vd` and `va`:
`renderArtifacts` (281 lines in the report), `openGuest`, `paintBin`,
`openArtifact`, `dockContext`, `paintJobBin`, `binRowHTML` (vd/vc/va),
`loadProjects`, `useFromDock`, `copyFromCode`; then the two `chat.js` copies and
the HTML shells (`vd/index.html` 62.0 %, `va/index.html` 44.9 %).

### Fourth cut: one chat door

`src/apps/vn/functions/api/chat.js` is gone — it was a second copy of the
shared door with its own allowlist, its own CORS and no `_door.js` refusal
limit (commit `c686f70`). `api.terg.hr/chat` is the one relay;
`relay-check` now asserts vn ships no door of its own. Fifth scan: ncloc
28,921, duplicated lines 4,255 (11.5 %), complexity 8,361, cognitive 6,067,
code smells 55; `api/functions/chat.js` 47.4 → 13.0 %, `vn/functions/api/chat.js`
0 % (deleted). Apps stay independent: each is a folder and a deploy that
reaches the shared door over HTTP with `proxy` in `config.local.js`.

### Fifth cut: the job desk

`packages/shell/jobdesk.js` now holds what `vd` and `va` copied from each
other: `fmtSize`, `growBrief`, `binRowHTML`, `paintBin`, `paintJobBin`,
`renderArtifacts`, `openArtifact`, `paintBusy`, `toggleBin`, `restoreInput`,
`purgeInput`, `emptyBin`, `scrollBinIntoView`, `loadProjects`, `copyFromCode`,
`openGuest`, `useFromDock`, `dockContext`, `currentOutput`, `fillPrintDoc`,
`renderWelcome`, `showGate`, `wireApp` (commit `46c2375`). It keeps no state:
`S`, `db`, the engine as a getter and the app's own hooks (`paintSpec`,
`renderRail`, `openJob`, `mountShell`, `lastField`, `putInto`). Sixth scan:

| | first pass | cut 3 | cut 4 | cut 5 |
| --- | --- | --- | --- | --- |
| ncloc | 30,462 | 29,079 | 28,921 | 28,699 |
| duplicated lines | 7,017 (18.0 %) | 4,419 (11.9 %) | 4,255 (11.5 %) | 3,609 (9.8 %) |
| cyclomatic complexity | 9,009 | 8,395 | 8,361 | 8,255 |
| cognitive complexity | 6,404 | 6,092 | 6,067 | 5,993 |
| code smells | 56 | 56 | 55 | 55 |

`vd/app.js` 765 → 521 ncloc (92.7 → 87.0 % duplicated), `va/app.js` 1,069 →
825 (62.1 → 52.0 %), `vc/app.js` 37.1 → 27.8 %. `jobdesk.js` itself reads
22.4 % duplicated — against `vc`, which still has its own copy of the same
functions with "check" wording and targets. Next: `vc` onto the desk (with the
wording and `targets` as options), the HTML shells (`vd/index.html` 62.0 %,
`va/index.html` 44.9 %), `vc/templates.js` 59.2 %, the two `vz` public-page
functions (52.8 % / 50.7 %), and `vn`, `vf`, `vp` still carrying their own auth
block.

### Sixth cut: vp's auth block and vz's two pages

`vp/lib/db.js` keeps only the slips, keys and charges; client, session,
`signIn`/`signUp`/`signInWithGoogle`/`signOut`, `currentToken`, `onAuthChange`
and `setAccount` come from `vendor/db.js` (22.4 → 0 % duplicated, 111 → 56
ncloc). `vz/functions/p/_lib.js` carries `config`, `NOT_CONFIGURED`, `CORS` and
`rpc` for `/p/<code>` and `/p/<code>/<key>`; both pages went 50.7 / 52.8 →
0 %. Seventh scan (commit `3ecf0f4`):

| | cut 5 | cut 6 |
| --- | --- | --- |
| ncloc | 28,699 | 28,620 |
| duplicated lines | 3,609 (9.8 %) | 3,460 (9.4 %) |
| cyclomatic complexity | 8,255 | 8,226 |
| cognitive complexity | 5,993 | 5,983 |
| code smells | 55 | 55 |

`packages/shell/db.js` itself is down to 1.9 % duplicated. `vn` and `vf` still
carry their own auth block, and they are not the same block: `vf.signIn`
returns the session, `vf.onAuthChange` passes `(event, session)`, `vn.signUp`
returns `{ needsConfirm }` and `vn.onAuthChange` hands back an unsubscribe —
each is a real difference, to be folded in one at a time. Left on the board:
`vd/app.js` 87.0 %, `vd/index.html` 62.0 %, `vc/templates.js` 59.2 %,
`va/app.js` 52.0 %, `va/index.html` 44.9 %, `vc/app.js` 27.8 %,
`api/functions/search.js` 26.4 %, `vi/lib/db.js` 25.3 %.

### Seventh cut: vc onto the desk

`jobdesk.js` took the three things that were vc's own: `thing` and
`inputWord` (vc says "check" and "thing" where vd and va say "job" and
"input"), `targets` (vc's batch beside its inputs — the bin counts, restores,
empties and disables the run-all switch with it), `intro`/`noJob` for the dock's
context, and `hooks.renderArtifacts`/`hooks.openArtifact` so vc keeps drawing
its two piles (standards and evidence) itself. The desk's own `dockContext`
stopped printing a literal `({o.kind})` — a missing `$` that vd and va had
carried since the context was written. Eighth scan (commit `67456db`):

| | cut 6 | cut 7 |
| --- | --- | --- |
| ncloc | 28,620 | 28,436 |
| duplicated lines | 3,460 (9.4 %) | 3,396 (9.3 %) |
| cyclomatic complexity | 8,226 | 8,148 |
| cognitive complexity | 5,983 | 5,943 |
| code smells | 55 | 55 |

`vc/app.js` 1,510 → 1,310 ncloc, `jobdesk.js` 22.4 → 3.6 %. What is left there
is the desk's own screen: `renderRail`, `paintSpec`, `generate`, `paintOutput`,
`enterApp`, `boot`, `openJob`, `mountShell` — the same in vd and va to within
an app name and a sentence, and vc's with two piles.

### A note on the gate

The eleventh gate run was 89/89 (three suites passed on retry; chrome, vi and
account-keys). The runs after it — with the same vn, va and vi code — failed
scattered single checks ("delete removes the note from the list at once — 2 →
2", "the rail starts at a readable width — 0px", "a document with no box list
has no drawing button") while the laptop's swap sat full (4,095 MB of 4,095)
under other work. Two of them were fixed waits in the suites and are now polls
(`vi-flow` waits for the dialog that opens after the account round trip;
`dnd-check` repeats a dropped drag until the row it is about has arrived).
The apps this cut touched were then run one suite at a time, all green: vd 49,
va 58, vc 41, vc batch 53, vc library 47, va hand-off 21, va drawing 21.

### Eighth cut: the desk screen

`packages/shell/desk.js` took what vd, va and vc still each carried: `boot`,
`enterApp`, `renderRail`, the rail's click handlers and the new-job buttons,
`openJob`, `mountShell`, `openAi`, the guest's copy-to-mine handler, the
keyboard shortcuts and the `boot()` call (commit `430e4e6`). The app's own
arrives in options — `thing` ("job" / "check"), the empty-list sentence, the
purge question's extra clause, `tplLabel` (va's own template rows), and
`hooks.loadJob`, `hooks.aiHooks`, `hooks.beforeProjects`, `hooks.afterWireAi`,
`hooks.afterOpen`. The shell modules that arrive after sign-in stay the app's
variables; the desk reads and sets them through an accessor object, so app code
keeps saying `engine.countWords(...)`. `_loadSeq` is the desk's own.

Two bugs fell out of writing it once: va's gate theme button called
`settings.cycleTheme()` while `settings` was still null on the sign-in screen
(now the suite's `applyTheme`, the same toggle vd and vc use), and vc stored its
guest copy-handoff under `vd.copy`, so the copy only happened if vd had been
visited — it is `vc.copy` now, from the shared `key()`.

Line counts: vd 675 → 454, va 1,059 → 826, vc 1,571 → 1,357 (the commit message
says 455 / 827 / 1112; these are the right ones). Ninth scan:

| | cut 7 | cut 8 |
| --- | --- | --- |
| ncloc | 28,436 | 28,138 |
| duplicated lines | 3,396 (9.3 %) | 2,728 (7.6 %) |
| cyclomatic complexity | 8,148 | 8,039 |
| cognitive complexity | 5,943 | 5,855 |
| code smells | 55 | 55 |
| bugs | 121 | 113 |

`vd/app.js` 87.6 → 81.3 %, `va/app.js` 52.0 → 39.3 %, `vc/app.js` 31.1 → 19.8 %;
`desk.js` itself is 233 ncloc with no duplicated block. What was left there was the
paper: `paintSpec`, `generate`, `paintOutput`.

### Ninth cut: the paper

Those three moved into `desk.js` as well (commit `0f324e5`). What is the app's
own arrives as hooks: how the template picker is built (va's own rows, and a
deleted row kept listed while a job still uses it), the meta line and the pile
the model reads (vc counts rules and the proofs of the row on the desk), what a
finished answer also writes (vc's verdict tally), who may press the button (va
refuses anybody but the owner with a sentence), and what repaints beside the
paper (va's drawing, vc's findings strip). Tenth scan:

| | cut 8 | cut 9 |
| --- | --- | --- |
| ncloc | 28,138 | 27,970 |
| duplicated lines | 2,728 (7.6 %) | 2,418 (6.7 %) |
| cyclomatic complexity | 8,039 | 8,007 |
| cognitive complexity | 5,855 | 5,835 |
| bugs | 113 | 109 |
| code smells | 55 | 55 |

vd/app.js 454 → 336 lines (81.3 → 70.2 %), va 826 → 726 (39.3 → 32.0 %),
vc 1,357 → 1,255 (19.8 → 14.8 %). On the board: `vd/index.html` 62.0 %,
`vc/templates.js` 59.2 %, `va/index.html` 44.9 %, `api/functions/search.js`
26.4 %, `vi/lib/db.js` 25.3 %; `vn` and `vf` still carry their own auth block;
the Sonar security round (4 vulnerabilities, the bugs list, `tokens.css` line
614's two U+FFFD) has not started.

### Tenth cut: the security round (and the bugs beside it)

Commits `67e7580`, `d370de1`, and the serve.py one after them. What Sonar called
security was four findings, all real and all fixed:

- **`docker:S6470`** `src/agent/Dockerfile` — `COPY . /agent` became named copies
  (`worker.mjs`, `lib`, `prompts`): what is not the worker does not enter the
  image.
- **`javascript:S4036`** `src/tools/mail.mjs` — `python3` is resolved to an
  absolute path, and the Gmail app password goes in on **stdin** with the
  program instead of in `argv` (argv is readable by every process on the box).
- **`javascript:S4036`** `src/agent/worker.mjs` — `pi` is resolved to an absolute
  path once (`piBin()`), not looked up in whatever PATH the job carries.
- **`python:S5332`** `src/serve.py` — the local development server printed
  `http://host:port/`; it now prints `host:port/ (plain, local only)`. The last
  issue record stayed open on the line of `serve_forever()` after the literal
  was gone, so it was accepted in Sonar with that note (vulnerabilities 0,
  security rating 1.0 = A).

The named bugs: `S2871` sort ×4 — the two session-chunk sorts in `api.js` and
`ai.js` are numeric now (`.10` would have come before `.2` as text), the
shared-with address list in `vn` and the job folders in `worker.mjs` use
`localeCompare`. `S930` `vf` route() passed an option `openNode` never took;
`S3923` the heading sort's ternary had `1` in both branches; `S7727` two
`.map(fn)` calls in `vc` wrap the two-argument function; `css:S4656` one
`overflow-x` on `.rendered pre` in `vf` and `vn`; `S2189` the worker's poll loop
takes its `stopping` flag from the signal handlers (marked NOSONAR).
`tokens.css:614` had two U+FFFD characters in a comment — replaced.
`vc/templates.js` carried the same nouns object twice (59.2 %); the two
templates that talk the same way share `AUDIT_NOUNS` (0 %).

| | cut 9 | after security |
| --- | --- | --- |
| ncloc | 27,970 | 27,991 |
| duplicated lines | 2,418 (6.7 %) | 2,347 (6.5 %) |
| cyclomatic | 8,007 | 8,023 |
| cognitive | 5,835 | 5,843 |
| bugs | 109 | 98 |
| vulnerabilities | 4 | 0 |
| security rating | D (2.0) | A (1.0) |
| reliability rating | C (3.0) | C (3.0) |
| code smells | 55 | 55 |

What Sonar still counts as bugs is not security: 61 × `javascript:S9383`
(promises that are not awaited — most are fire-and-forget event handlers) and
37 × `Web:InputWithoutLabelCheck` (a `<label for>` missing on some inputs). The
duplication board is unchanged: `vd/index.html` 62.0 %, `va/index.html` 44.9 %,
`api/functions/search.js` 26.4 %, `vi/lib/db.js` 25.3 %, plus `vn` and `vf`
still carrying their own auth block.

### Eleventh cut: vn and vf onto the shared auth block

`vf/lib/db.js` loses its copy of client, pages and the auth calls; what stayed
is `currentUser` and the tree with its files. `vn/lib/supabase.js` keeps what is
vn's — `currentUser`, `signUp` (which says whether the account still wants its
mail confirmed and returns `needsConfirm` instead of trying to sign in) and the
notes — and imports `session`, `currentToken`, `onAuthChange`, `signIn`,
`signInWithGoogle` and `signOut` from `vendor/db.js`. Twelfth scan:

| | after security | cut 11 |
| --- | --- | --- |
| ncloc | 27,991 | 27,888 |
| duplicated lines | 2,347 (6.5 %) | 2,327 (6.5 %) |
| cyclomatic | 8,023 | 7,978 |
| cognitive | 5,843 | 5,820 |
| bugs | 98 | 98 |
| vulnerabilities | 0 | 0 |

`vf/lib/db.js` 2.3 → 0 % duplicated; `packages/shell/db.js` 1.9 → 0 % (nothing
else carries that block now). The top of the board is HTML: `vd/index.html`
62.0 %, `va/index.html` 44.9 % — the sign-in gate is the same 28 lines in all
nine apps, the share dialog's tail and the app bar are shared by the three
desk apps — then `api/functions/search.js` 26.4 % and `vi/lib/db.js` 25.3 %.

### Twelfth cut: the door's replies and the project rail

Two cuts in one commit each.

`api/functions/_reply.js` holds `proxyHeaders`, `json`, `sse` and
`optionsResponse`. `chat`, `search` and `vp` had each carried their own copy of
the JSON shape and the CORS preflight — 29 lines in `search` alone. `vp` keeps
what is its own as options: the tag `vp` and the key's meter (`X-Vpl-Credits`,
`X-Vpl-Calls`). `fetch.js` keeps its own JSON helper on purpose (it answers
without the `X-Vpl-Proxy` header). Live check after deploy: the three preflights
answer 204 with the right tag and allow-headers, and a real call through the vp
door answers 200 with the meter.

`packages/shell/db.js` gains `projectsKit({ prefix, select, title })` — the
list, bin, restore, create, update and delete that `vi`, `vz` and `vr` each
carried for their own projects table. What stays app-side is the table, the
columns and the word for an untitled row.

| | cut 11 | cut 12 | cut 13 |
| --- | --- | --- | --- |
| ncloc | 27,888 | 27,784 | 27,758 |
| duplicated lines | 2,327 (6.5 %) | 2,168 (6.1 %) | 2,142 (6.0 %) |
| cyclomatic | 7,978 | 7,954 | 7,945 |
| cognitive | 5,820 | 5,809 | 5,805 |
| bugs | 98 | 98 | 98 |
| vulnerabilities | 0 | 0 | 0 |

Cut 13 is `deskKit` calling `projectsKit` for the five rail verbs it had
repeated inside the same file — `db.js` 4.4 → 0 % — and keeping only what is
the desk's: the template a job starts with, and emptying the bin.

Now the top of the board has no JavaScript data layer left in it: `vd/app.js`
70.2 %, `va/app.js` 32.0 %, and then HTML — `vd/index.html` 62.0 %,
`va/index.html` 44.9 %, and the three `www` pages at ~25 %.

### Fourteenth cut: the gate and the share dialog are the shell's markup

Nine `index.html` files carried the same thirty lines of sign-in form, byte for
byte apart from the name in the heading and the two words under it — and those
are already in the page's `<title>`. `packages/shell/gate.js` writes the form
from the title, loaded as a module before `app.js` (module scripts run in
order), so the elements exist before any app code looks them up. Each page now
keeps `<section id="gate" class="gate" hidden></section>` and one script tag.
`stage.sh` learned `gate.js` in both the `--check` case and the `rm -f` list.

The share dialog's markup moved into `mountShareDialog`
(`packages/shell/ui.js`): what is the app's is the noun in the heading (`job`,
or vc's `check`) and, where the rules differ, the sentence about what a guest
may do — vc passes its own. `vd`, `va` and `vc` lost the dialog from their
`index.html`; a probe confirmed all ten ids appear and the heading is right.

| | cut 13 | cut 14 |
| --- | --- | --- |
| ncloc | 27,758 | 27,494 |
| duplicated lines | 2,142 (6.0 %) | 1,779 (5.0 %) |
| cyclomatic | 7,945 | 7,951 |
| cognitive | 5,805 | 5,818 |
| bugs | 98 | 89 |
| vulnerabilities | 0 | 0 |

HTML duplication fell everywhere: `vp/index.html` 17.4 → 0 %, `vc/index.html`
24.0 → 7.2 %, `vd/index.html` 62.0 → 42.5 %, `va/index.html` 44.9 → 30.9 %,
`vi/index.html` 14.8 → 6.8 %, `vz/index.html` 20.4 → 9.2 %. The ten fewer
bugs are the unlabelled/label-less input findings that went with the copied
markup.

Left at the top: `vd/app.js` 70.2 % (its artifact/bin/versions wiring, which
differs from va's and vc's), `vd/index.html` 42.5 % and `va/index.html` 30.9 %
(the desk's body markup), then the three `www` pages at ~25 % (their shared
header and footer).

### www is not part of this repository

`src/apps/www` (the front door and its reader, `vpl-www` / `read.terg.hr`) was
the company's site, not an application of the suite. It was removed from the
repository together with its test (`src/apps/vn/test/www-read.mjs`), its page in
the docs, the two gate groups, the port in `test-all.sh`, the `www` branch in
`src/deploy`, and the mentions in the deployment docs. `tools/backup.sh` reads
the public anon key from `vn`'s config now. Everything else — nine apps and the
relay — is unchanged. Fifteenth scan:

| | cut 14 | without www |
| --- | --- | --- |
| ncloc | 27,494 | 25,772 |
| duplicated lines | 1,779 (5.0 %) | 1,720 (5.1 %) |
| cyclomatic | 7,951 | 7,789 |
| cognitive | 5,818 | 5,706 |
| bugs | 89 | 88 |
| code smells | 55 | 47 |
| vulnerabilities | 0 | 0 |

(The duplication percentage rose a tenth because the removed www code was
mostly unique; the line count fell by 1,722.)

### Sixteenth scan: the desk screen is the shell's

`vd/index.html` and `va/index.html` carried the desk's body markup nearly word
for word: the bar, the rail with its two bins, the title and brief fields, the
template picker, the inputs and output sides, the welcome card, the input
dialog, the settings/print/toast tail. The words that differed were the app's
(`documents` / `architecture`, the welcome sentences, va's drawing and
hand-off), so `renderDesk()` in `packages/shell/desk.js` builds the screen from
the desk's existing options plus a `screen` object, before the app wires a
single listener. `vd/index.html` went 178 → 29 lines and `va/index.html`
235 → 57 (its own template dialog stays static). `vc` keeps its static check
markup — it was already at 7.2 % — and `renderDesk` returns without touching
an `#app` that already has children.

This scan also carries the `vn` share-link function from 0.2.0, which is why
ncloc rose while duplication fell:

| | cut 14 | without www | scan 16 |
| --- | --- | --- | --- |
| ncloc | 27,494 | 25,772 | 26,200 |
| duplicated lines | 1,779 (5.0 %) | 1,720 (5.1 %) | 1,603 (4.7 %) |
| cyclomatic | 7,951 | 7,789 | 8,034 |
| cognitive | 5,818 | 5,706 | 5,868 |
| bugs | 89 | 88 | 84 |
| code smells | 55 | 47 | 54 |
| vulnerabilities | 0 | 0 | 0 |

Neither `vd/index.html` nor `va/index.html` is in the duplication list any
more. Left at the top, all JavaScript now: `vd/app.js` 69.2 %,
`va/app.js` 31.2 %, `vr/app.js` 12.4 %, `vi/app.js` 13.9 %, `vc/app.js` 14.8 %
— the desk's artifact/bin/versions wiring and the project rows and labels each
app still writes for itself.

### Seventeenth scan: a shared thing waits in your bin

Version 0.3.0 put every shared row's removal through the addressee's own bin:
`binned_at` on the eight `*_shares` tables, one `<prefix>_share_bin` function
each, and the same remove → bin → restore / remove-link-for-good shape in `vn`,
`vf`, `vi`/`vr`/`vz` and the desk shell (`vd`, `vc`, `va`). The same release
carries the `vn` N ↔ M scroll/list fix from 0.2.2. It is new code, not moved
code, so ncloc rose by 352 while duplicated lines stayed at 1,603 (4.7 %); one
more bug, no new code smells or vulnerabilities. Scanned commit `ab61f00`:

| | cut 14 | without www | scan 16 | scan 17 |
| --- | --- | --- | --- | --- |
| ncloc | 27,494 | 25,772 | 26,200 | 26,552 |
| duplicated lines | 1,779 (5.0 %) | 1,720 (5.1 %) | 1,603 (4.7 %) | 1,603 (4.7 %) |
| cyclomatic | 7,951 | 7,789 | 8,034 | 8,252 |
| cognitive | 5,818 | 5,706 | 5,868 | 6,164 |
| bugs | 89 | 88 | 84 | 85 |
| code smells | 55 | 47 | 54 | 54 |
| vulnerabilities | 0 | 0 | 0 | 0 |

Top duplicated files are unchanged in shape: `vd/app.js` 69.2 %,
`va/app.js` 31.2 %, `vp/app.js` 17.6 %, `vc/app.js` 14.8 %, `vi/app.js` 13.8 %
(the desk's artifact/bin/versions wiring, and the project rows and labels each
app still writes for itself). The shared-bin shell code itself did not enter the
duplication list: what all apps share is one function and one drawn row, not
copied blocks.

### Eighteenth scan: the bug list is empty

Version 0.3.3 closed every open bug. The 61 `javascript:S9383` findings were
deliberate fire-and-forget calls (event handlers, boots, view repaints) and are
now explicitly ignored with `void`; the 24 `Web:InputWithoutLabelCheck`
findings were inputs, text areas and selects in `va`, `vc`, `vf`, `vi`, `vn`,
`vr` and `vz`, and each got an `aria-label`. No line was added or removed, so
the size and duplication measures did not move — the change is what the
findings asked for, not a rewrite:

| | scan 17 | scan 18 |
| --- | --- | --- |
| ncloc | 26,552 | 26,552 |
| duplicated lines | 1,603 (4.7 %) | 1,603 (4.7 %) |
| cyclomatic | 8,252 | 8,252 |
| cognitive | 6,164 | 6,164 |
| bugs | 85 | 0 |
| code smells | 54 | 54 |
| vulnerabilities | 0 | 0 |

The fifty-four code smells and the top duplicated files are the same ones the
seventeenth scan named; none of them is a bug, and none was touched by this
sweep. A suite fix rides with the release: `settings-check` now polls for the
saved model instead of waiting a fixed 250 ms, because on a loaded laptop the
save arrived after the guess and `va` was reported broken twice.

## What to do next

1. The Dockerfile copy: narrow it or accept it in SonarQube with the
   `.dockerignore` reason written down.
2. `PATH` for the two `spawn` calls; and move the mail account and password
   out of the `python3 -c` argument string into stdin.
3. The backtracking expressions that parse other people's text
   (`editor.js`, `md.js`, `boxes.js`, `fetch.js`) — a hang is a denial of
   service in a tab.
4. `openNode`'s dead `fromRoute` argument, the always-1 ternary in `vr`, and
   the duplicate CSS property.
5. Not fixable by SonarQube: SQL and RLS stay with the gate. The next scan
   will judge *new code* only, which is the point of the gate.
