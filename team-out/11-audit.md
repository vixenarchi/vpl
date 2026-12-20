# Warm Quiet — app-level drift audit (round 2)

Scope: `src/apps/{vn,vr,vf,vd,vc,va,vz,vp,vi}` at master `07956de` (0.7.21).
Read-only audit. The shell (`src/packages/shell/tokens.css`, `desk.js`) is the source of truth;
every app ships a staged copy in `vendor/`. Nothing below needs a DB, config or key.

Standards used: paper `#faf8f4`/`#f2eee6`, ink `#1f1d1a`, ink-3 `#8a8378`, accent `#b4531f`,
type `0.70/0.78/0.86/1.00/1.32/1.90 rem`, spacing `4-8-12-16-24-32`, radii `4/8/pill`.

Two structural facts drive most of the list:

1. **The shell has no type or spacing tokens.** `tokens.css` defines `--radius` and colours only.
   So each app invents its own scale: vn and vf each contain **34 distinct `font-size` values**,
   vr 26, vp 13, and none of the 34 sit on the approved six. Adding `--fs-1…--fs-6` and
   `--s1…--s6` to `tokens.css` is the single highest-leverage fix; without it every app keeps drifting.
2. **The rail is written twice.** `desk.js` builds `.bar / .projects / .proj-row / .dock` for all nine,
   but six apps still keep their own copy of those selectors in `style.css` (vn, vr, vc, vz, vi hand-rolled;
   vd and va use `desk.js` and *also* override it). Two owners for one class is how the rail drifts.

## 1. Where each app fights Warm Quiet

| App | File | Selector | What it does wrong | Should become |
|---|---|---|---|---|
| vn | `src/apps/vn/style.css` | `[data-theme='dark'] .list-head` (L15–18), `[data-theme='dark'] .list` (L35–38) | hardcoded `background: #2b2824` — a colour that exists only in this app | `var(--paper-3)`; the border stays `--line-strong` |
| vn | `src/apps/vn/style.css` | `:root` dark block | duplicates shell dark block instead of reading it | delete, read `tokens.css` |
| vn | `src/apps/vn/style.css` | `.gate-brand-mark` / `.note-head h1` (L100, L315) | `border-radius: 14px`, `font-size: 1.75rem` off-scale | `var(--radius)`; `--fs-5` (1.32) |
| vn | `src/apps/vn/style.css` | `.gate-row button`, `.list-item` (L157, L163, L244) | `border-radius: 10px / 6px` | `--radius` for controls, `4px` for rows |
| vn | `src/apps/vn/style.css` | `.rendered h1…h4` (L352–355) | `1.6/1.32/1.14/1.00` — a second type scale inside the note | `1.90/1.32/1.00/` + `--fs-3` |
| vn | `src/apps/vn/style.css` | `.note-status`, `.tag`, `.list-item .sub` (L123, L140, L256) | `0.74/0.68/0.75rem` micro-sizes | `--fs-1` (0.70) / `--fs-2` (0.78) |
| vn | `src/apps/vn/app.js` | `meta[name=theme-color]` (L295) | `#1a1816` / `#faf8f4` copied by hand | read `--paper` via `getComputedStyle` |
| vn | `src/apps/vn/team.js` | `#msg` inline (L41) | `style.color = 'green' / '#a5281b'` | `var(--tone-shared)` / `var(--danger)` |
| vr | `src/apps/vr/style.css` | `:root` (L11–20) | declares `--rule / --rule-strong / --must / --optional / --wish / --ok` — six app-local colour tokens | `--line`, `--line-strong`, `--mark`, `--tone-public/shared/read` |
| vr | `src/apps/vr/style.css` | `.chip-value[data-color='blue'\|'violet']` (L275–279) | `#2b5f8a`, `#6b4b8a`, `#8fb8d8`, `#bfa4d8` — four hexes outside the palette | `--tone-read` / `--tone-shared` |
| vr | `src/apps/vr/style.css` | `.brief summary`, `.side-head` (L85, L152, L189) | `font-size: 0.68rem`, `letter-spacing: 0.16em` uppercase labels | `--fs-1` + one shared `.eyebrow` in the shell |
| vr | `src/apps/vr/style.css` | `.proj-row`, `.tt-row`, `.chip` (L60, L97, L214, L231, L266) | `border-radius: 3px` ×5 | `4px` (or `--radius` for chips/buttons) |
| vr | `src/apps/vr/style.css` | `.proj-row .pick` (L104) + `desk.js` `.proj-row` | rail row restyled app-side while `desk.js` owns the markup | drop; keep `desk.js` chrome |
| vf | `src/apps/vf/style.css` | `[data-theme='dark'] .list-head`, `.list` (L15, L36) | `background: #2b2824` duplicated from vn (drifting copy) | `var(--paper-3)` |
| vf | `src/apps/vf/style.css` | whole file vs `vn/style.css` | ~1080 lines near-identical to vn; values already differ (`0.66` vs `0.67`, `0.83` vs `0.84`) | extract shared note/tree CSS into the shell, keep one delta file |
| vf | `src/apps/vf/style.css` | `.note-actions button`, `.tag` (L285, L295, L384) | `border-radius: 6px`, `font-size: 0.67rem` | `--radius`, `--fs-1` |
| vd | `src/apps/vd/style.css` | `:root` (L11–15) | local `--rule / --rule-strong / --ok / --paper-sheet #fffdf9` | `--line / --line-strong / --tone-shared`; `--paper-2` for the sheet |
| vd | `src/apps/vd/style.css` | `.projects`, `.proj-head`, `.proj-list`, `.proj-row`, `.job-bin` (L54–85, L379) | 16 selectors re-declaring rail chrome that `desk.js` builds | delete; patch `tokens.css` once |
| vd | `src/apps/vd/style.css` | `.art .body`, `.side-tag`, `.share-btn` (L177, L155, L226) | `border-radius: 3px / 2px / 4px`; `.share-btn` re-invents `button.primary` with `--ink` fill | `--radius`; use `class="primary"` |
| vc | `src/apps/vc/style.css` | `:root` (L9–13) | same four local tokens as vd, plus `--paper-sheet` | as vd |
| vc | `src/apps/vc/style.css` | `.projects`, `.proj-head`, `.proj-row`, `.job-bin`, `.proj-row button.leave` (L52–83, L557–575) | **16** rail selectors duplicated on top of `desk.js` | delete |
| vc | `src/apps/vc/style.css` | `.verdict`, `.lib-tag`, `.lib-edit input` (L198, L219, L249, L262, L267) | `border-radius: 2px / 3px`; `font-size: 0.67/0.72rem` | `4px`; `--fs-1/--fs-2` |
| va | `src/apps/va/style.css` | `:root` (L11–14) | local `--rule / --rule-strong / --ok / --paper-sheet` | as vd |
| va | `src/apps/va/style.css` | `.projects`, `.proj-head`, `.proj-row`, `.job-bin` (L54–85, L458–479) | **16** rail selectors duplicated on top of `desk.js` | delete |
| va | `src/apps/va/style.css` | `.art .body`, `.tpl-btn`, `.share-btn` (L186–194, L123, L235) | `border-radius: 3px / 4px`; own primary button again | `--radius`; `class="primary"` |
| vz | `src/apps/vz/style.css` | `:root` (L14–18) | `--rule`, `--rule-strong`, `--ok`, plus `--key: #1f1d1a` / `--val: #4a453e` — near-copies of `--ink` / `--ink-2` | delete; use `--ink` and `--ink-2` |
| vz | `src/apps/vz/style.css` | `.proj-row`, `.bin-row` (L78–100, L141, L174) | rail row + `border-radius: 3px` ×3 | delete rail rules; `4px` |
| vz | `src/apps/vz/style.css` | `.welcome` (L207–212) | `padding: 1.6rem 1.8rem`, `border-radius: 4px`, `font-size: 1.6rem` | `24px/32px` scale, `--radius`, `--fs-5` |
| vz | `src/apps/vz/style.css` | `.e-key`, `.kv dt`, `.add-hint` (L179, L184, L194) | `0.84/0.78/0.72rem` | `--fs-3 / --fs-2 / --fs-1` |
| vp | `src/apps/vp/style.css` | `.wrap`, `.card`, `.slip` (L50–63, L130, L163) | px layout: `max-width: 920px`, `padding: 20px 16px 80px`, `gap: 16px` | 4-8-12-16-24-32 scale (`16px/24px/32px`), or rem |
| vp | `src/apps/vp/style.css` | `.card` (L59), `.form-row input` (L80), `.gate-mark` (L30) | `border-radius: 12px / 7px / 4px` — three radii, none of them `--radius` | `var(--radius)` (and `4px` for the mark) |
| vp | `src/apps/vp/style.css` | `.lede`, `.none`, `.msg`, `.kv dt` (L70–76, L136, L184) | `.84rem`, `.82rem`, `.8rem`, `.78rem` — four micro sizes | `--fs-2 / --fs-3` |
| vp | `src/apps/vp/style.css` | `body` (L16) | `var(--sans, system-ui, sans-serif)` — silent fallback hides a broken token | `var(--sans)` |
| vp | `src/apps/vp/style.css` | `@media print` (L202) | `background: #fff; color: #000` | keep (print is not screen Warm Quiet), but gate behind `.print` |
| vi | `src/apps/vi/style.css` | `:root` (L13–27) + `[data-theme='dark']` (L38–55) | **full second palette**: `--paper-page #fbf6ea`, `--ink-line #1b1712`, six `--c-*` chroma, `--comic-shadow` | keep only `--c-*` stops; `--paper-page → --paper`, `--ink-line → --ink` |
| vi | `src/apps/vi/style.css` | `:root` (L26–34) | `--display`, `--hand`, `--round` — three private font stacks | `--sans` / `--serif`; one `--display` alias, no `--hand` |
| vi | `src/apps/vi/style.css` | `.bar`, `.projects`, `.proj-row`, `.proj-head .icon` (L79–124, L700) | 14 rail selectors duplicated on top of `desk.js`, and overrides the bar button look | delete rail block |
| vi | `src/apps/vi/style.css` | `.stop`, `.panel textarea`, `.note` (L164, L248, L280) | `border: 3px / 2.5px solid`, `border-radius: 7px / 5px` | `1px solid var(--line)` panels; `--radius` |
| vi | `src/apps/vi/style.css` | `.panel-head h2` (L274) | `font-size: 1.6rem` + `text-transform: lowercase` | `--fs-5` (1.32) |
| all | `src/packages/shell/tokens.css` | — | **no `--fs-*` / `--s*` tokens**, so the scale below cannot be adopted | add `--fs-1…6` = 0.70/0.78/0.86/1.00/1.32/1.90 and `--s1…s6` = 4/8/12/16/24/32 |

## 2. Five worst offenders, by visibility

1. **vi — a whole different product.** It is the first screen a new user sees at `/vi`, and it
   replaces paper, ink, all three font stacks and every radius with a comic layer. Worst ratio of
   own tokens to shell tokens (~30 vs 0). Fix cost: high, but it is one file plus one palette block.
2. **vn — the note is the flagship surface.** Hardcoded `#2b2824` list panes in dark, a second
   type scale inside `.rendered`, and 34 font sizes. Visible on every note open.
3. **vc / va / vd — the rail is styled twice.** 16 selectors each above `desk.js`; the three apps
   therefore look subtly different from each other in the same sidebar. High visibility, low fix cost.
4. **vp — the card box.** px spacing, three radii, `.84rem` micro type. Every screen of vp is one
   centred card, so the drift is the whole page, but the surface is small.
5. **vr — colour tokens plus chips.** Six local colour variables and four off-palette hexes in the
   table cells, which is the busiest part of the vr screen.
   (vz and vf are next: vz duplicates `--ink` as `--key/--val`; vf is a drifting copy of vn.)

## 3. Owners — one app per owner, no shared files

Nobody may edit a file owned by someone else. `src/packages/shell/tokens.css` is touched only by
its owner, first, because everyone else waits on `--fs-*` / `--s*`.

| Owner | Files they own | Work |
|---|---|---|
| **A — shell tokens** | `src/packages/shell/tokens.css`, `desk.js` docs only | add `--fs-1…6`, `--s1…s6`; add one `.eyebrow` label style. Lands first. |
| **B — vi** | `src/apps/vi/style.css`, `vi/app.js` | palette fold-down, font stacks, rail block, radii |
| **C — vn + vf** | `src/apps/vn/*`, `src/apps/vf/*` | `#2b2824` → `--paper-3`; un-dup the vn/vf stylesheet pair; type scale |
| **D — vc + va + vd** | `src/apps/vc/style.css`, `va/style.css`, `vd/style.css` | delete the 16 duplicated rail selectors each; local `--rule`/`--ok` → shell |
| **E — vr + vz + vp** | `src/apps/vr/style.css`, `vz/style.css`, `vp/style.css` | vr colour tokens + chips; vz `--key/--val`; vp px→scale, radii |

Sequence: A first (unblocks type/spacing), then B–E in parallel. B–E must not touch `vendor/`;
staging regenerates those copies.
