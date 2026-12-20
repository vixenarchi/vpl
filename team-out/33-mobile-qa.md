# Round 4 — mobile + dark mode QA (VPL-UX-06, VPL-UX-07)

Read-only QA at `master 0.7.22` (`ed524ab`). **The tree moved while this ran**: the first pass saw only
`chat.html` + `team.html`; the final pass sees `src/packages/shell/mobile.css` (new, untracked),
`src/packages/shell/rail.js`, six `src/apps/*/style.css` 430 px blocks and `src/apps/vn/team.js`.
Everything below is the final tree.

```
 M src/apps/va/style.css  M src/apps/vc/style.css  M src/apps/vd/style.css
 M src/apps/vf/style.css  M src/apps/vi/style.css  M src/apps/vn/style.css
 M src/apps/vn/chat.html  M src/apps/vn/team.html  M src/apps/vn/team.js
 M src/packages/shell/rail.js      ?? src/packages/shell/mobile.css
```

## 1. Stage + syntax — PASS

```
for a in vn vi vr vz vd vc vp va vf; do bash src/tools/stage.sh $a; done
bash src/tools/stage.sh --check   → stage: every app carries the current shell   (exit 0)
```

`mobile.css` is picked up by the `*.css` glob in both the `check_one()` case-list and the `rm` list
(`stage.sh:39`, `:79`), so it is judged and does not go stale. **9/9** apps carry `vendor/mobile.css`.

`node --check` — the three modified JS files, all OK:

```
OK src/apps/vn/team.js        OK src/packages/shell/dock.js     OK src/packages/shell/rail.js
```

`chat.html` and `team.html` carry **no inline `<script>`**, so there is no inline JS to check.

Brace balance (comments and strings stripped) — every modified CSS file plus both page `<style>` blocks:

```
OK src/apps/va/style.css   OK src/apps/vc/style.css   OK src/apps/vd/style.css
OK src/apps/vf/style.css   OK src/apps/vi/style.css   OK src/apps/vn/style.css
OK src/packages/shell/mobile.css   ({} 0 diff, () 0 diff, [] 0 diff)
OK src/apps/vn/chat.html    { } 53/53   ( ) 49/49   [ ] 9/9
OK src/apps/vn/team.html    { } 29/29   ( ) 21/21   [ ] 6/6
```

## 2. Horizontal overflow at 360 px — PASS (CSS read)

No `width:` ≥ 200 px and no `min-width` ≥ 100 px survives in `chat.html`, `team.html`,
`mobile.css` or any modified `style.css`. The only wide floors left are selects, not columns:

```
src/apps/va/style.css:119  .pick-row select { width: auto; min-width: 13rem }
src/apps/vc/style.css:113  same;  :248 .pick-row > * { flex: 1 1 20rem; min-width: 12rem }
src/apps/vd/style.css:119  .pick-row select { width: auto; min-width: 13rem }
```

13 rem = 208 px and 20 rem = 320 px — both under 360. `mobile.css:48` also pins
`img, svg, video, canvas, iframe { max-width: 100% }` and `pre, table, .compare` to `overflow-x: auto`,
so a wide code block scrolls inside its own box instead of the page.

Collapsing the layout:

- `chat.html:15` `240px 1fr` → `minmax(0, 1fr)` at `:54` `@media (max-width: 700px)`.
- `team.html:15,18` five-column grid → `minmax(0, 1fr)` at `:32` `@media(max-width:640px)`,
  plus `.row > * { min-width: 0; overflow-wrap: anywhere }`.
- `#gate { max-width: 360px; margin: 12vh auto }` on both pages → `max-width: none; margin: 8vh/6vh 12px`
  inside the phone query, so a 360 px card is never wider than a 360 px screen.
- `mobile.css:25` is the single `@media (max-width: 430px)` block (bottom bar, drawer, 40 px floor,
  `font-size: max(16px, 1rem)` on inputs at `:117` to stop Chrome's zoom-on-focus sideways scroll).

**Caveat, not a fail:** `chat.html` still opens at **700 px** and `team.html` at **640 px**, so the pages
have three phone breakpoints beside the shell's one 430 px. A 500 px viewport gets the phone layout on
chat and team but the desk layout on the shell.

## 3. Hardcoded light colours — PASS for the two pages, 6 literals remain

| file | before | after | left |
| --- | --- | --- | --- |
| `chat.html` | 31 | 3 | `#faf8f4`, `#1f1d1a`, `#e0d9cd` |
| `team.html` | 14 | 3 | `#faf8f4`, `#1f1d1a`, `#e0d9cd` |

**6 remain, 45 before.** All six are inside `var()` fallbacks — none is a bare colour:

```
chat.html:12  background: var(--paper, #faf8f4); color: var(--ink, #1f1d1a)
chat.html:13  border-bottom: 1px solid var(--line, #e0d9cd)
team.html:12,13  the same three, same shape
```

`#fff` and `#cfc9bd` are gone; `var(--` went 1 → 45 (chat) and 1 → 19 (team). The six survivors are the
correct shape: they only fire if `tokens.css` fails to load.

`data-theme="light"` is **gone from both** pages — `<html lang="en">` on line 2 of each, matching
`vn/index.html:2`. So the `<head>` order (`theme.js:8` before the page's own style, tokens first) lets the
`[data-theme='dark']` swap at `tokens.css:41` bind to the bar, sidebar, bubbles, inputs, buttons and the
sign-in card. Explicit dark overrides exist where a border needs a stronger tone
(`chat.html:45-48`, `[data-theme='dark'] aside` at `:46`).

## 4. Preview — exact

```
cd /repo/vpl
PORT=8102 ./src/serve vn     # stages the shell, serves no-cache, prints the port
```

Chrome → DevTools → device toolbar → **Responsive**, `360 × 640` (Honor 8x class), then `390 × 844`.
Repeat with "Show device frame" off to catch a notchless `100vh - 48px` mismatch.

1. `/chat` — channels strip above the thread, mic and send buttons ≥ 44 px, one column,
   `document.documentElement.scrollWidth <= window.innerWidth`.
2. `/team` — member rows stacked, add-form one column, every `input`/`select`/`button` 44 px full width.
3. `/` (notes) — rail opens as a drawer at ≤ 430 px from the bottom-bar rail button, and the back gesture
   or Escape closes it (`rail.js` `mountDrawer`).
4. Settings → ◐ dark → back to `/chat` and `/team`: bar, sidebar, bubbles, inputs, buttons and the sign-in
   card dark. Reload once — still dark, because `theme.js` reads `localStorage['vpl.theme']`.
5. Sideways-scroll probe on every page:
   `[...document.querySelectorAll('*')].filter(e => e.getBoundingClientRect().right > innerWidth + 1)`
   should be empty.

## 5. Top 5 risks

1. **`chat.html` and `team.html` link neither `/vendor/mobile.css` nor `dock.js`.** Grepped: zero hits in
   both files. So on a phone those two screens get **no bottom bar, no app switcher, no drawer button and
   no 16 px input floor** — the only nav is the inline `notes` / `chat` links. Requirement text for
   VPL-UX-06 names "a bottom bar with nav + app switcher" on chat; that part lands on the nine
   `index.html` doors, not on these two documents. Their own 44 px floors are present, so the targets pass.
2. **Three breakpoints, not one.** chat 700 px, team 640 px, shell `mobile.css` 430 px, reader
   `vn/style.css` 720 px and 46 rem. A 500 px window is a phone on chat and a desk on the shell. The plan
   asked for one number.
3. **No browser artefact behind any of this.** This is a CSS read. `src/tools/test-all.sh` needs
   Playwright 1.65 and `~/.config/vpl/test.env` and exits 78 without accounts, so overflow and dark mode
   are *argued*, not *observed*. The five DevTools checks in §4 are the cheapest way to close that.
4. **`mobile.css` is untracked and unverified against real pages.** It is 124 lines of new shell CSS with
   `.vpl-bar`, `.vpl-tab`, `.dock` repositioning and the drawer. `stage.sh` copies it and `--check` is green,
   but nothing in the repo links it from a page I could read for the bar's markup — `.vpl-bar` is only built
   by `dock.js:79`, which the two page documents never load.
5. **`rail.js` drawer has no test.** `mountDrawer` (`rail.js:132+`) adds `vpl-rail-open`, an `aria-expanded`
   button, Escape and row-pick close. It is a new 70-line function with no `node --check` failure but no
   runtime exercise either — a drawer that fails to close traps the note under an overlay.

---

pass/fail: stage+check PASS (9/9, `mobile.css` green) · node --check PASS (team.js, dock.js, rail.js; 0 inline scripts) · CSS braces PASS (8 css + 2 style blocks)
light colours: 6 left in chat.html+team.html, 45 before, every one inside a `var()` fallback; `data-theme="light"` removed from both
overflow: PASS by CSS read — no fixed width ≥ 200 px or column `min-width` > 360 px; only 13 rem / 20 rem selects remain
caveat: chat (700 px) and team (640 px) link neither `mobile.css` nor `dock.js` → no bottom bar or switcher on those two screens
preview: `PORT=8102 ./src/serve vn` → `/chat`, `/team`, `/` at 360×640 and 390×844 in the DevTools device toolbar
