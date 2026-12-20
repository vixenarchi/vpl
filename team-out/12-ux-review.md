# 12 · UX review — the referee

**Role:** UX expert. **Scope:** client side only (HTML/CSS/JS). **No code changed.**
**Base:** master `07956de`, VERSION 0.7.21, plus the working-tree changes present
when this review ran.

**What I could read:** `/repo/vpl/team-out/` contained one file, `11-audit.md` (a
design-token and colour audit). There was no per-friction claim from the other
roles, so each verdict below is against the shipped client itself —
`src/packages/shell/{desk,dock,rail,ui,switcher}.js` and the nine
`src/apps/*/index.html`.

**Uncommitted state matters here.** The working tree at review time carried:
`src/packages/shell/switcher.js` (untracked), the switcher `import` added to all
nine `index.html`, `rail.js` + `switcher.js` added to the `stage.sh` manifest, and
all nine `vendor/` copies staged. Friction 3 is met *in the working tree only*.
Nothing is committed; `git status` still shows those files as modified or
untracked.

---

## 1. Global find — **not met**

**A user can filter the list they are already looking at without leaving the app,
but cannot search across their jobs or across the nine apps.**

What exists: vn and vf put `#q` in the rail (`filter… (Ctrl+Shift+F)`), vr has
`find a requirement`, vz has `find a key or a value`. Every one of those is scoped
to the open project's own rows. Nothing in the shell searches across jobs:
`desk.js` and `rail.js` contain no query path over `S.projects`, and the only
`type="search"` in `dock.js` is the app switcher, which filters nine app *names*,
not content. `switcher.js`, the newest file, searches nothing either.

**Smallest remaining gap:** the desk rail has no filter at all — `#proj-list` in
`desk.js` is a bare `<ul>`, so vd, va and vc cannot even filter what they have.
One `<input>` above `#proj-list`, reusing the vn/vf `#q` pattern and matching on
title, closes the inconsistency. Cross-app content search is a much larger piece
and is correctly outside this round.

---

## 2. Pending create state — **not met**

**A user can press ＋ and get a new job, but cannot tell that the job is still
being created, and can press ＋ twice and get two jobs.**

`desk.js` `#btn-new` is a plain async handler: `await db.createProject(...)`, then
`openJob`, then `hooks.loadProjects()`. The button is never disabled, never changes
its label, carries no `aria-busy`; nothing on screen moves until the network
returns. The same shape repeats in vi (`newProject`, line 368) and vz (line 362).
vr is the only app that reacts, and it guards the wrong half — `S.ready = false`
stops typing landing in the old document, while `#btn-new` stays live, so a double
click still creates two rows.

**Smallest remaining gap:** one helper that sets `disabled` + `aria-busy` and a
"creating…" label around the `await`, called from the three sites. That fixes the
blank state and the double-create together.

---

## 3. Header switcher — **met (working tree)**

**A user can go from any of the nine apps to any other from the app bar, in one
click, and see where they are, without opening the dock or knowing Ctrl+K.**

`switcher.js` mounts itself: it finds `header.bar` (vd and va build theirs from
`desk.js`, so it watches the DOM for up to 8 s rather than polling ticks), inserts
a `#btn-switcher` **before `#who`** — the seat just left of the person's name —
and renders a panel of nine real `<a>` links. Middle-click and Ctrl-click work
because they are links, not menu rows. The current app is marked twice: a caret
button that names it, and `aria-current="page"` on its row. Escape closes and
returns focus to the button; arrows walk the list. It reads `apps.json` when
present and stays silent when not. No fonts, no icons, no external assets.

All nine apps load it: the eight with static bars (vn, vi, vr, vz, vc, vp, vf)
and vd/va by the desk-built bar path. This closes the gap I would otherwise have
filed, since the only other door was the dock at the bottom of the page.

**Smallest remaining gap:** the `MutationObserver` that waits for the vd/va bar
gives up after 8000 ms and never retries. On a slow or restored session those two
apps end up with no switcher and no message. A second observer armed on `load`, or
re-running `mount()` from `desk.js` after `renderDesk`, would remove the last
silent-miss case.

---

## 4. Welcome empty states — **mostly met**

**A user who opens an app for the first time can read what the app is for and
press one button to start, without hunting for the ＋ in the bar.**

vd and va pass `welcome: { title, paragraph, start, fine }` into `renderDesk`,
which renders the mark, heading, paragraph, a primary `#btn-first` wired to
`#btn-new`, and a muted line warning that every figure must come from the papers.
vi, vr, vz and vc carry equivalent hand-written cards ("one funnel, four stops",
"one document, one sheet", "a project is a dictionary", "rules and proofs in,
verdicts out"), each with its own `#btn-first`. Six of nine are done properly.

Three are not. vn opens on `no note open.` beside `no notes yet.` in the rail. vp
opens on `nothing yet.` / `no keys yet.` / `no calls yet.`. vf opens on
`no folders yet.` and an empty `#view-none` placeholder. None of the three says
what the app is for or offers a start button in that spot.

**Smallest remaining gap:** vn, vp and vf need the same three-sentence card the
other six have. The paragraph already exists in each app's own lede; only the
`#welcome` section and the `#btn-first` wiring are missing.

---

## 5. One-click share — **half met**

**A user can make a read-only link and get it on the clipboard in one click in vn
and vr, without reopening the dialog or selecting text by hand.**

0.7.21 did exactly that: vn writes "the link is live and copied — anyone who has
it can read this chapter" and flips `share-make` to `copied`; vr copies inside the
same click and says `copied`. The honest no-link-on-open rule survives — a link is
only born when someone presses the button.

The desk does not. `mountShareDialog` in `ui.js`, which vd, va and vc all use,
creates the link, repaints, says "a link that reads; it never writes", and then
leaves a separate `copy the link` button for a second click. vi and vz behave the
same way. Two clicks for the one action the friction is named after.

**Smallest remaining gap:** copy the vn/vr shape into `ui.js`'s `#share-make`
handler — clipboard write inside the same `try`, message switches to "live and
copied", label flips. One handler, three desk apps fixed; vi and vz need the same
paragraph.

---

## Three things a first-time user still cannot do

1. **Search their own work.** No way to find a job by its title in vd, va or vc,
   and no way at all to ask "where did I write about this" across the nine apps.
2. **Tell that a new job is being created.** ＋ goes quiet for the length of the
   network call, so a double click silently produces two jobs and the person
   cannot tell which one is theirs.
3. **Start from a welcome card in vn, vp or vf.** Those three open on a status
   sentence rather than a card that says what the app is for.

---

## Finish — five lines

1. Global find — **not met** (per-list filter in vn/vf/vr/vz only; desk rail has none; nothing crosses apps).
2. Pending create state — **not met** (＋ never disables, shows no progress; double click creates two jobs).
3. Header switcher — **met** in the working tree (`switcher.js`, all nine apps); residual gap is the 8 s bar-wait ceiling in vd/va.
4. Welcome empty states — **met** for vd, va, vi, vr, vz, vc; **not met** for vn, vp, vf.
5. One-click share — **met** in vn and vr; **not met** in vd, va, vc, vi, vz.
