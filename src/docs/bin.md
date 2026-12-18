# The recycle bin

Pressing ✕ never destroys words. In every app that can lose a row — vn, vi, vr,
vz, vd, vc and va — the row goes to a place with a name, a number and a
different look. Deleting for good is a second, separate act.

One table column, one block of CSS, seven apps.

## What the bin is

- **`deleted_at timestamptz`** on the rows that can be lost: `vi_ideas`,
  `vr_reqs`, `vd_artifacts`/`vd_outputs`, `vc_artifacts`/`vc_outputs`,
  `va_artifacts`/`va_outputs`. Live means `deleted_at is null`; that is the
  whole model. vn had this from the start; the rest caught up
  (`20261210000000_bin_all.sql`, `…_bin_artifacts.sql`).
- **Every list knows the difference.** `listX(projectId, { bin })` is one query
  with `is null` or `not is null`. Nothing is copied to a second table, nothing
  is archived, no id changes — so a restore puts the row back exactly where it
  was, in the same order.
- **An editor bins its own row; only the owner destroys.** The owner may
  move any row in the document. An editor may move a row whose `user_id` is its
  own, but the permanent delete is the owner's alone: `vpl_bin_is_the_owners()`
  and `vpl_delete_is_the_owners()` enforce both halves. A guest-written row can
  wait in the project's bin; it cannot leave it for good by the guest's hand.
- **A shared thing waits in your bin before the link goes for good.** A grant
  addressed to you lives in `<prefix>_shares` with a nullable `binned_at`.
  Removing a shared row sets `binned_at` for the caller's own email only
  through the security-definer `<prefix>_share_bin(p_target, p_binned)` — the
  owner's note/job/folder is never touched. The bin shows my own deleted rows
  and my binned grants side by side; restore clears `binned_at`, and ✕ from the
  bin calls `leaveShare`, which deletes only the grant addressed to me. The
  public/read share functions (`vr_read_share`, `vd_read_share`,
  `vc_read_share`, `va_read_share`) still skip the owner's binned rows, so a
  public reader reads the same document the owner sees. See
  `20261231000500_a_shared_thing_can_wait_in_your_bin.sql`.
- **Emptying is a verb, not a side effect.** `emptyBin` / `empty all` deletes
  rows by id, and only for the owner. vn's per-note purge asks first and names
  what it will take; the others are one press on a row that has already left
  the page.
- **A folder is a thing in both directions.** Binning a note in vn takes the
  subtree under it (`subtreeIds`), restoring it brings the subtree back
  together, and deleting it for good takes the subtree with it — the dialog
  says how many notes under it go along. The database's `on delete set null`
  used to leave the children alive with a dangling `parent_id`, which the tree
  then drew at the top level: "deleting the folder promoted its contents".
  `db.updateNotes(ids, patch)` and `db.purgeNotes(ids)` do the subtree in one
  call, and the `tree-check` suite walks bin → restore → purge to keep it so.

## What it looks like

One block in `src/packages/shell/tokens.css`, so the seven cannot drift:

- **`.bin-banner`** — a bordered box above the list that is *not* the list:
  a mono uppercase `.bin-banner-title` ("recycle bin") and a
  `.bin-banner-note` that counts what is inside, in words —
  "3 keys in the bin — restore one, or empty it for good".
- **`.bin-btn`** — the button under the list. Resting it is a quiet ghost with a
  count; **open it is filled with `--mark`** and its label changes to the way
  back (`back to the wall`, `back to the sheet`, `back to the inputs`,
  `back to notes`). A button whose word says "back" must go back — that was a
  real bug: pressing it while the bin was open re-opened the bin.
- **`.bin-mode`** — the list itself changes: tinted paper, a `--mark` strip down
  the leading edge, and every row's tools visible (in the bin you are looking at
  rows to act on, not to read).
- **`.row-restore`** — `restore` is a word, not an icon, and it sits where the
  ✕ sits in the live list.

- **It has to be findable.** A button at the end of a long column is a button
  halfway down a page nobody scrolls. `.bin-foot` is `position: sticky; bottom:
  0`, so it sits on screen while the pile scrolls past it, and `.bin-banner` is
  sticky at the top for the same reason. Opening the bin also scrolls the place
  into view — a tinted list with its sign above the fold is not an explanation.
  In vi the button was inside the *ideation panel*, so it existed on one stage
  out of five; it is the column's footer now.
- **Sticky needs a real scroller.** `overflow-y: auto` on a box with no height
  is not a scroll container — it only stops `position: sticky` from working,
  because the box itself is as tall as its content. vi's `.funnel` dropped it.

**Colour is never the only signal.** The open bin is a filled button *and* a
banner with a count *and* a tinted pane with an edge — three of the four
survive a black-and-white screenshot.

vn keeps its own names (`.trash-banner`, `.bin-mode` on `.list`) because it got
there first; vz keeps a bin *view* (`#binview`) rather than a mode, because a
dictionary's sheet and its bin are two panes of one place. Both wear the same
words and the same filled button.

## The rules this cost us

- **The bin is a mode, not an address.** In vn any route change — a note, the
  list, a link somebody pasted — leaves the bin, and the bin's colours come off
  in one place. A route that quietly set `showingTrash = false` used to leave
  the tint and the edge on a list of live notes.
- **`replaceState` fires no `hashchange`** — so the router's own record has to
  be told too, or the next click on that same note is a route it believes it is
  already on and nothing happens.
- **Counts are relative in tests.** An account that has used an app has used its
  bin. `bin-check.mjs` measures *this* row: the bin before, the bin after.
- **A copy keeps each version's timestamp.** Copying a job inserted every row in
  one statement, all with the same `now()`; "the newest document" then stopped
  being a fact and the desk opened whichever came back first.
- **A guest reads the newest version.** The share functions aggregated oldest
  first while the desk listed newest first, so a reader opened the first draft.
  (`20261210000400_share_newest.sql`.)

## The test

`src/apps/vn/test/bin-check.mjs`, one suite, seven apps:

```bash
cd src/apps/vn/test
for a in vn:8102 vi:8100 vr:8101 vz:8103 vd:8104 vc:8105 va:8107; do
  APP=${a%%:*} PORT=${a##*:} node bin-check.mjs
done
```

Per app it asserts: ✕ takes the row off the list; the button carries the count;
the bin holds it; the button says it is open (`aria-pressed`) **and** its word
changes **and** it is filled; a banner names the place and counts what is in it;
the list itself changes; restore takes it out and puts it back; delete-for-good
removes it and it does not return; no page errors.

`src/tools/test-all.sh` runs all seven as `vn · bin` … `va · bin`.

## v1.7 — the bin is a chip in the rail, in every app

A place belongs where you can see it from anywhere, and it needs a name. After
the first real walk through `vc`, the same complaint was found in five more
apps, so the shape became one shape everywhere:

- **The bin sits in the left column, in words.** `🗑️ inputs`, `🗑️ notes`,
  `🗑️ rows`, `🗑️ words`, `🗑️ checks N`, `🗑️ jobs N` — a mark, a word, and the
  number when there is something in it. `vn` keeps its bin at the foot of the tree
  because it is also a **drag target** (*drop a note on the bin*), and the tree
  is the thing you drag across.
- **No bar at the foot of the work column.** `vi`, `vr`, `vd`, `va` and `vz` each
  had a `.bin-foot` below the sheet, the list or the words — the thing you had to
  scroll past, and the thing that could sit on top of what was under it (in `vc`
  it covered the batch button, which is why *run all* did not take a click).
  `empty all` moved into the banner, so the banner now owns the whole place: the
  title, the sentence, the noting-for-good.
- **Two bins do not share a glyph.** `vd`, `va`, `vc` keep the rows bin and the
  job bin side by side in the rail's head; without a word two bins are a puzzle.
- **The chip is the shell's**, in `src/packages/shell/tokens.css` (`.job-bin`,
  `.bin-word`), so the apps agree on its height (`1.9rem`, above the 30 px
  tap floor), its fill when open, and its quietness when empty.
- **A drawer must stop above the dock.** On a phone the left column slides over
  the work, and in `vn` it ran to the bottom of the screen — the bin pinned to
  its foot was **under the chat line**, unreachable. The drawer now ends at
  `var(--dock-h)`. (`vz`'s bin moved out of the rail's foot for the same reason,
  and not only on a phone.)

`bin-check.mjs` grew five assertions that are asked of **every** app: the bin has
a button, it is in the left column, it carries a word, no `.bin-foot` remains
visible, and `elementFromPoint` over its middle lands on it. `vn`'s passes on the
left-column test rather than the rail test, because its bin lives in the tree.

Proved in all seven: `bin-check` **26/26** each (vn, vi, vr, vz, vd, vc, va);
`chrome-check` 48–50/0; `ux-sniff` 0 problems; `vi-check` 20, `vr-check` 59,
`vz-check` 53, `vd-check` 47, `vc-check` 41, `va-check` 47.

## A container bins too (v1.8)

The bin held rows. A funnel, a document, a dictionary and a project still went
away from the rail with one press and a sentence nobody could undo: `delete "the
dog house" and every row in it?`. The rows inside were the person's work, and the
warning was the only protection.

Now the container is a row like the others:

- **`deleted_at` on `vi_projects`, `vr_projects`, `vz_projects`**
  (`20261223000000_project_bin_vi_vr_vz.sql`; `vd`, `vc`, `va` already had it from
  `20261214000000`). One nullable column each, one index for "binned, newest
  first".
- **✕ in the rail bins.** No confirm. The rail's bin chip carries the count, and
  the list itself changes colour — the same promise the rows get.
- **The rail's bin is a second switch in the rail's head**, beside the rows'
  bin: `🗑️ documents` next to `🗑️ rows` in vr, `🗑️ dictionaries` beside
  `🗑️ words` in vz, `🗑️ funnels` in vi. Two bins do not share a glyph or a
  word.
- **Restoring opens what came back.** A document that returns into a list nobody
  is looking at returned silently; the restore puts it back *and* opens it.
- **Deleting for good asks with the name in the sentence**, in the bin only.
- **A binned dictionary stops answering at its public address**
  (`20261223000100_vz_public_respects_the_bin.sql`): `vz_read_public` now asks
  `deleted_at is null` as well as `published`. Measured: a binned published
  project returns `null`, a live one still returns its keys.

Proved in all three: `bin-check` 26/26, plus a probe that bins, restores and
purges a container in vi (122 → 121 → 122 → 0 in the bin), vr (50 → 49 → 50),
vz (57 → 56 → 57). `vr-check` 59, `vz-check` 53, `vi-check` 20, `e2e` 25,
`mode-check` 23 — all green after the change.

## v1.9 — a chip is as wide as its own word

The complaint came with a screenshot: the two chips looked *broken*. The bin
said `🗑️ notes` and the import beside it said `imp` — the rest of the word cut
through a letter at the column's edge.

The cause is the flex default. `.list-head` in `vn` is a row (a filter field and
the bin), and the field is told `flex: 1 1 auto; min-width: 0` so it gives way to
the chips. Every other child of that row gave way *too*: a chip with
`flex-shrink: 1` and `min-width: 1.9rem` shrank below the width of its own text,
and `overflow` then hid the difference. At 240 px the bin needed 69 px and had
53; "import" needed 46 and had 40.

Three fixes, and each one is the shape of the rule:

- **`.job-bin` is `flex: 0 0 auto`.** A chip is as wide as its content, always.
  The field is the thing that gives way, because the field is what a person meant
  to look at next.
- **The head wraps, with the field on its own line** (`flex-wrap: wrap` on
  `.list-head`, `flex: 1 1 100%` on the field). A row that breaks wherever it runs
  out of room puts one chip beside the field and the other under it; two lines,
  and both of them tidy.
- **`.proj-head` wraps too.** `vi`, `vr`, `vz`, `vd`, `vc` and `va` put their two
  bins in the rail's head beside a name. Once the chips stopped shrinking they
  were pushed *out* of the column instead, which the drag-a-narrow-rail case in
  `bin-check` caught immediately.

**The mark is a picture now.** `♲` (U+2672) and `⇪` (U+21EA) were a puzzle next to
a word, and not emoji at all. They are `🗑️` (U+1F5D1 U+FE0F) and `📥` (U+1F4E5).
The variation selector after the wastebasket is not decoration: without it many
fonts render U+1F5D1 in **text** presentation, and a thin monochrome glyph on a
dark chip is a smudge. `.bin-mark` carries the size (`0.78rem`, `line-height: 1`)
so the mark does not set the chip's height.

`bin-check.mjs` gained two assertions and now asks all seven apps:

- **`and are never narrower than their own word`** — `scrollWidth >
  clientWidth + 1` on any chip. With the old rule put back it fails with the
  measurement, not an opinion: `{"text":"🗑️notes190","needs":69,"has":53}` and
  `{"text":"📥import","needs":46,"has":40}`. The sibling suite `clip-check` asks
  the same question of every box in every app and counted **141** clipped boxes
  under the old rule — the whole `vn` list inherits the head's layout.
- **`each chip carries a mark that says what it does`** —
  `/\p{Extended_Pictographic}/u` on `.bin-mark`.

and the narrow-rail case asks the first one again after the grip is dragged in.

Measured after the change: all seven apps, both at 1280 px and at 320 px, every
chip `clipped: false`, `right` inside the rail, no horizontal scroll. Live on
`vn.terg.hr`, `vpl-vi/vr/vz/vd/vc/va.pages.dev`.
