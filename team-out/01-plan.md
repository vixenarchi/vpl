# 01 · One direction: **Warm Quiet**

Author: Creative Lead (architect). No app code touched. This is the plan only.

## The problem, measured

The shell already has a good idea — warm paper, one accent — but nine apps
drifted away from it:

- 10 distinct `border-radius` values in app CSS (2, 3, 4, 5, 6, 7, 8, 10, 14, 999)
  and 48 separate `4px` + 31 `3px` declarations.
- 15 distinct `font-size` rem values between `0.66` and `1.5`, four of them
  within one pixel of each other (`0.72 / 0.74 / 0.76 / 0.78`).
- Every app re-declares its own palette words beside the shell's: `--rule`,
  `--rule-strong` (vr, vz, va, vc, vd), `--ok` (vz, va, vc, vd), `--paper-sheet`
  (va, vc, vd), `--must / --optional` (vr), `--c-ctx / --c-ide / --c-exp / --c-sel`
  (vi). Five names for what the shell calls `--line`, `--line-strong`, `--tone-shared`.
- The rail is sized by two variables: `--list-w` (vn, vf) and `--rail-w` (vr, vi, vz…),
  with three different default widths (12rem, 14rem, 15rem).
- vf/style.css carries a duplicated dark-mode block and a stray "vpl · vn" comment
  at lines 10–40.

## 1. Direction: **Warm Quiet**

A shared paper desk. Surfaces are warm off-white, edges are drawn only where two
things must be told apart, and the one accent marks the thing you are about to
do. No card shadows on lists, no second accent, no border where air will do.
Hierarchy comes from size and space, not from boxes.

The suite should read as one letterhead with nine rooms.

## 2. Palette (5 colours, both modes)

| Token | Light | Dark | Role |
|---|---|---|---|
| `--paper` | `#faf8f4` | `#1a1816` | page and pane surface |
| `--paper-3` | `#e9e3d8` | `#33302c` | hover, hairlines, quiet fills |
| `--ink` | `#1f1d1a` | `#f7f3ec` | text and the primary button |
| `--line` | `#d8d0c2` | `#8a8177` | the only edge colour |
| `--mark` | `#b4531f` | `#ffb06b` | the single accent: the thing to reach for |

Retained and mapped, not new: `--tone-shared #4a6b52`, `--tone-read #4a5f76`,
`--danger #a3352b` exist for meaning, not decoration. Every app-local alias
(`--rule`, `--ok`, `--paper-sheet`, `--line-strong`, `--must`, `--optional`) is
aliased to one of the five in `tokens.css` and then deleted from app CSS.

## 3. Type scale (five steps, no in-betweens)

| Step | Token | Size / line | Used for |
|---|---|---|---|
| micro | `--t-1` | 0.75rem / 1.25 | labels, counts, pills, meta |
| small | `--t-2` | 0.875rem / 1.4 | list rows, controls, chrome |
| body | `--t-3` | 1rem / 1.55 | the writing surface |
| lead | `--t-4` | 1.25rem / 1.35 | pane titles, section heads |
| display | `--t-5` | 1.75rem / 1.2 | document title, gate title |

Rules: nothing below 0.75rem on screen (`max()` clamp stays for 10.5px labels);
serif (`--serif`) only for brand word and document display; mono only for
app marks, counts and code.

## 4. Spacing scale (4px base)

`--s-1 .25rem` · `--s-2 .5rem` · `--s-3 .75rem` · `--s-4 1rem` · `--s-6 1.5rem` ·
`--s-8 2rem`. Anything not on the scale is a bug: the current CSS uses 0.35,
0.4, 0.45, 0.55, 0.6, 0.65, 0.7 rem — all collapse to the nearest step.

## 5. Radii and elevation

`--r-sm 4px` (chips, marks) · `--r-md 8px` (buttons, fields, rows) ·
`--r-lg 12px` (dialogs, popovers) · `--r-pill 999px` (counts, tone words only).
Elevation is two steps only: `--e-1 0 1px 2px rgb(31 29 26 / 6%)` for popovers,
`--e-2 0 12px 30px rgb(31 29 26 / 9%)` for the gate card and dialogs. Lists get
no shadow ever.

## 6. The five rules that make nine apps feel like one product

1. **One accent, and it means "act here".** `--mark` appears on the primary
   button, the focused field, the open bin and the assistant's reply edge. Nowhere
   else. If a screen has two orange things, one of them is decoration and loses.
2. **An edge is a decision, not a default.** A border exists only where two
   surfaces of the same tone meet. Panes get 1px `--line` on the inside edge;
   nothing gets a box around it just to look finished.
3. **Same bar, same order, in all ten HTML pages.** ☰ · `[xx] name` · ＋ · air ·
   notice · who · ⚙ · out. The shell already asserts this; the plan makes it a
   test, not a habit.
4. **The rail is a left column with one width variable.** `--rail-w` only,
   default 15rem, clamped 170–460px, remembered per app. Retire `--list-w`.
5. **Hierarchy from size and air, not weight and boxes.** One display line per
   screen, then `--s-6` of nothing, then content. No bold-on-bold, no nested
   bordered containers.

## 7. Concrete changes, by file (no file appears twice)

### Owner A — shell foundation (the palette and the scales)

| File | Change |
|---|---|
| `src/packages/shell/tokens.css` | Add `--t-1..5`, `--s-1..8`, `--r-sm/md/lg/pill`, `--e-1/2`. Map `--line-strong` → `--line`, keep `--mark-wash` explicit. Replace every raw `px` radius with a token (13 sites). Delete the unused `[data-theme='vi']` duplicate palette block or fold it into the alias set. |
| `src/packages/shell/theme.js` | One `THEMES` list, three entries max (light, dark, paper). No palette copied into an app. |
| `src/packages/shell/ui.js` | Gate card and toast use the new radii/type tokens; no behaviour change. |

### Owner B — chrome and the rail

| File | Change |
|---|---|
| `src/packages/shell/dock.js` | Dock line: `--t-2` input, `--r-md` controls, `--s-2` gaps. Transcript rows lose the left bar except the assistant row (rule 1). |
| `src/packages/shell/rail.js` | Write `--rail-w` only; rename `setVar` default, keep the per-app key. |
| `src/packages/shell/notices.js` | Notice pill on `--r-pill` + `--t-1`, tone word stays mono; remove the second border on `heads-up`. |

### Owner A — apps
| File | Change |
|---|---|
| `src/apps/vn/style.css` | Drop `--list-w`; map local sizes to `--t-*`; rows lose their bottom border, gain `--s-2` padding. |
| `src/apps/vr/style.css` | Delete `--rule/--rule-strong/--must/--optional`; `--must` becomes `--mark`, `--optional` becomes `--ink-2`. |
| `src/apps/vf/style.css` | Delete the duplicated dark block at lines 10–40 and the stray "vpl · vn" comment; drop `--list-w`. |
| `src/apps/vn/index.html`, `src/apps/vf/index.html` | Vendor copy refresh note only — no markup change; listed so the vendored `tokens.css` is restaged. |

### Owner B — apps
| File | Change |
|---|---|
| `src/apps/vi/style.css` | `--c-ctx/--c-ide/--c-exp/--c-sel` → `--paper-3` + `--mark` tints; keep the ide highlight as the one exception with a comment. |
| `src/apps/vz/style.css`, `src/apps/va/style.css`, `src/apps/vc/style.css`, `src/apps/vd/style.css` | `--rule`→`--line`, `--rule-strong`→`--line`, `--ok`→`--tone-shared`, `--paper-sheet`→`--paper`. |
| `src/apps/vp/style.css` | Radius and spacing pass only. |
| `src/packages/shell/desk.js`, `src/packages/shell/jobdesk.js` | Shared list/row markup uses one row class; the bin banner is the shell's, not per app. |

Overlap is impossible: A owns `tokens.css`, `theme.js`, `ui.js`, `vn`, `vr`, `vf`;
B owns `dock.js`, `rail.js`, `notices.js`, `desk.js`, `jobdesk.js`, `vi`, `vz`,
`va`, `vc`, `vd`, `vp`. No shared file.

## 8. Order of work and proof

1. A lands the token layer first; until then B only deletes aliases (no visual diff).
2. Both stage (`./src/tools/stage.sh`) and run `./src/tools/test-all.sh`; the
   `version` group needs the SemVer bump in the same commit.
3. Gate for the direction: every app's `style.css` contains zero hex colours
   outside `tokens.css`, and zero `border-radius` in px.

## 9. Out of scope

Database, RLS, permissions, `config.local.js`, deploy, master branch, app JS logic.
