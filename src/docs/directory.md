# The public directory (1.1.2027)

One list of what the suite's people published, on the start page (`vpl`), readable
with or without an account.

## What is in it

A view, not a new table: `public.vpl_directory` is a `union all` over

| app | from | flag |
|---|---|---|
| `vn` | `vn_notes` | `is_public` (the same switch "make link" sets) |
| `vz` | `vz_projects` | `published` |

Read access is `grant select … to anon, authenticated`; the rows are the public ones
only. `visibility` on `vc_standards`, `va_templates` and `vpl_templates` now accepts
`public` as well, so those three join the view the day their publish switch lands.

## add to mine

`vpl_directory_copy(p_app, p_id)` — a **copy**, never a grant: a new row owned by the
caller (`is_public = false`, `published = false`, title with " (copy)"). A public item
is readable, never writable; the original stays the author's. Today: `vn` and `vz`.

## The screen

On `vpl.terg.hr` below the wheel: a search field (`ilike` on title and preview), an app
filter, and one row per item — app badge, title, owner, **open**, **add to mine**. The
empty state says where publishing lives ("publish something from its share dialog").

## Still to do

- a publish switch in the share dialogs of vr / vc / va / vd, and their copy branches;
- search that scales (a `tsvector` on the view) once the list is more than a page.
