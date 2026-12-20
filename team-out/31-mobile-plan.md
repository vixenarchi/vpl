# Round 4 — mobile plan (VPL-UX-06) + dark mode cause (VPL-UX-07)

Plan against `master 0.7.22` (`ed524ab`, voice mic in chat). Client side only: HTML/CSS/JS.
No DB, no config, no keys. Read from the tree, not from assumptions.

**Working tree, checked before planning (`git status --short`):** `src/apps/vn/chat.html` and
`src/apps/vn/team.html` are **already modified, uncommitted** (+56/−25 and +30/−8) — a peer
started owners B and C: literals are already mapped to `var()` and a phone block already exists
in both. Those edits are *not* on master and are **not verified** (see §5). Every other file
below is untouched and is the real work.

## 1. How the shell is built today

The shell is **copies, not imports**. `src/packages/shell/` is the source;
`src/tools/stage.sh` copies it into `src/apps/<app>/vendor/`. Three places gate that copy and all
three must agree: `APPS` list `stage.sh:21`, the `--check` case list `stage.sh:35`, the rm+cp
loop `stage.sh:58`. Every app links `/vendor/tokens.css` (714 L) and `/vendor/theme.js` (16 L).

| module | what it owns |
| --- | --- |
| `desk.js` (650 L) | the shared desk screen for vd/va/vc: `renderDesk()` writes `.bar` + `.body` + `#projects` + `#spec` from a template (`desk.js:45-115`). `#btn-projects` toggles `document.body.dataset.rail` (`desk.js:380-382`) — but **no shell rule reads that attribute**: each app's own CSS does (`vd/style.css:318-326`, `va:328-334`, `vc:421-428`, `vz:305-311`, `vr:470-476`). vn/vi/vf keep their own static markup. |
| `rail.js` (132 L) | the resizable list column. Adds `.vpl-rail`, a 9 px `.rail-grip`, and writes `--rail-w` as a **stylesheet rule inside `@media (min-width: 721px)`** (`rail.js:61`) so a phone never inherits a dragged width. Grip hidden at `<= 720 px` (`tokens.css:396-400`). |
| `dock.js` (496 L) | the chat line + app switcher. `SUITE_APPS` nine doors at `dock.js:35`, markup `dock.js:167-193` (`apps` button, `✎`, input, `ask`, transcript, `.app-switch`), `.dock { position: fixed; bottom: 0; z-index: 60 }` at `tokens.css:512`. It is a **chat input, not navigation** — the suite has no bottom nav bar anywhere. |

### The ONE place a media query belongs

**`src/packages/shell/tokens.css`**, one new block appended after the last rule:
`@media (max-width: 430px) { … }` — the suite's single phone breakpoint. It sits beside the
existing `640px` floors (`tokens.css:679-683` icons `2.4rem`, `:703` buttons `2.1rem`,
`:711-714` wrap rules) and below the `26rem` brand-word rule (`:651`). Everything shell-wide that
a phone needs — 40 px = `2.5rem` targets, `--bar-h` bottom padding + `env(safe-area-inset-bottom)`,
dock promoted to a bottom bar, app switcher opening upward — goes there **and nowhere else**.

Exception, and it stays in the app's file: page layout that the shell cannot see. Only three
such blocks exist and each belongs to one owner: `chat.html` (700 px query, needs to be 430),
`team.html` (640 px query, needs 430), `vn/style.css:417` (720 px drawer, already correct).

## 2. Breakpoint table (`<= 430 px`, `26.875rem`)

| screen / file | what changes | why |
| --- | --- | --- |
| `tokens.css` (all nine apps) | `body` gets `padding-bottom: var(--bar-h)` + safe-area inset; `button, a.icon, .dialog-x` floor `2.5rem` (40 px); `.bar` height stays `3.1rem` | requirement is 40 px, today's phone floor is `2.4rem`/`2.1rem` (38/34 px) |
| `dock.js` / `.dock` | `.dock` loses `position: fixed` and becomes the bottom bar row; `.app-switch` opens upward with `width: calc(100vw - 1rem)`; `.dock-input` `font-size: 16px` | nav + switcher must be thumb-reachable; 16 px stops Chrome zoom-on-focus |
| `desk.js` `.bar` / `.body` / `#projects` | `.body { grid-template-columns: 1fr }`; `#projects` full-width overlay under the bar, `translateX(-101%)` until `body[data-rail='open']` | single column, no sideways scroll. Behaviour class already exists (`desk.js:380`), so **CSS only, no desk.js edit** |
| `chat.html` (owner B) | 700 px query → 430 px: `.wrap` one column, `aside` a short strip above the thread (`max-height: 34vh`), `.ch` min 44 px, `#channels` wrapped 2-per-row, `.m { max-width: 100% }`, mic/send 44 px, `#gate { margin: 8vh 12px; max-width: none }` | read chat, reach channels + mic |
| `team.html` (owner C) | 640 px query → 430 px: `.row` and `form.add` one column (`minmax(0,1fr)`), 44 px inputs/buttons, `#gate` full width, `main { padding: 0 12px }` | the 5-column grid is the sidebar scroll source |
| `vn/style.css` (owner D) | inside existing `:417` block: `body` bottom padding for the bar, editor toolbar wrap | notes read/edit basics only |

Overflow rule every owner must meet at 360 px: `document.documentElement.scrollWidth <= innerWidth`,
no `min-width` above `100%`, no fixed px width on a column.

## 3. Per-file owners (no file has two owners)

| owner | files | scope |
| --- | --- | --- |
| **A — shell** | `src/packages/shell/tokens.css`, `src/packages/shell/dock.js` | the 430 px block, bottom bar, 40 px floor, switcher geometry. `desk.js` and `rail.js` stay untouched; `stage.sh` only if a new vendor file lands |
| **B — chat** | `src/apps/vn/chat.html` | 430 px single column, mic/send 40 px, dark tokens. **Peer work already in tree — owner B finishes and verifies, does not restart** |
| **C — team** | `src/apps/vn/team.html` | stacked rows, one-column add form, dark tokens. Same caveat |
| **D — notes** | `src/apps/vn/style.css` | 430 px bottom padding, toolbar wrap. Does not touch `.bar` (shell-owned) |
| **E — stage + evidence** | `src/tools/stage.sh` (list only, if needed), run of the checks in §5 | after A–D: `bash src/tools/stage.sh <app>` per edited app, then `bash src/tools/stage.sh --check` must print `stage: every app carries the current shell` |

`/repo/vpl` is one working tree, so owners must not run `git add`/`git stash`/`git checkout` — a
stash by one owner wipes the uncommitted chat/team work another owner depends on.

## 4. Dark-mode cause, file and line

`theme.js` only writes the attribute when `localStorage['vpl.theme']` holds a value, and
`settings.js:47` *deletes* the attribute for light, so **`data-theme="light"` hard-coded at
`src/apps/vn/chat.html:2` and `src/apps/vn/team.html:2` always wins**, and the pages' inline
`<style>` painted raw literals instead of the tokens — **on master, 31 hex literals in `chat.html`
(lines 10–37: `#ddd8ce` 11, `#f6f4ef`/`#1f1d1a` 10, `#fff` 19–21/24/33–35, `#cfc9bd` 28/33/36,
`#a5281b` 37) and 14 in `team.html` (lines 10–23)**, so the `[data-theme='dark']` swap at
`tokens.css:41-58` never reached bar, sidebar, bubbles, inputs, buttons or the login card.

Fix (owners B and C, own file only): drop `data-theme="light"` from `<html>`, map each literal to
`var(--paper)` / `var(--paper-2)` / `var(--paper-3)` / `var(--ink)` / `var(--line)` /
`var(--line-strong)` / `var(--danger)` / `var(--mark)`. Two exceptions keep a semantic mapping:
`.m.me` (was blue `#e8f1ff`) → `var(--paper-3)`, `.badge` (was `#c0392b`) → `var(--danger)`.
Bubbles and the gate keep a visible border in dark: `tokens.css:63-65` gives inputs an explicit
`--line` border; `.m` uses `var(--line)`.

## 5. Verification each owner must show

1. `bash src/tools/stage.sh <app>` for every edited app, then `bash src/tools/stage.sh --check` →
   `stage: every app carries the current shell` (exit 0). Without stage, the apps keep old copies.
2. 360×640 and 390×844 in Chrome: `scrollWidth <= innerWidth`, every `button`/`a.icon` ≥ 40×40.
3. Settings → ◐ dark, then `/chat` and `/team`: bar, sidebar, bubbles, inputs, buttons, gate all
   dark; `localStorage['vpl.theme']` survives one reload.
4. The in-tree chat/team edits are uncommitted and unverified — a "met" claim needs the numbers
   above, not the diff.
