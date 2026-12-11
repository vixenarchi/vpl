# Import and export — a folder of markdown in, the same folder out

Every app in this suite will eventually need this pair, because a person who
keeps their work here has to be able to take it out again and to bring a folder
they already have in. `vn` is the first, because notes are the shape everything
else borrows: a document, its words, and the tree they sit in.

This page says what exists, why the heavy part lives in the database, and what is
deliberately not done yet.

## What exists

- **`vn` in the browser — `⇪ import` in the rail**, or a `.zip` dropped anywhere
  on the note list. A zip of `.md` files becomes a tree: a directory is a
  container note, a file is a note titled with its name.
- **`vn` in the browser — `⇩ zip` in the note bar.** That note and everything
  under it, out as a zip.
- **`POST /bundle`** on `api.terg.hr` — the same import for a caller with a token
  (the command line tool, a skill, an agent).
- **`GET /bundle?from=<note>`** — the same export, as `{tree, files}`.
- **`node src/tools/vpl-bundle.mjs import|export`** — the command-line face of
  both, for a folder on disk.
- **`vn_import_bundle(p_into, p_notes)`** in the database — the whole tree in one
  transaction, as the caller.

## The zip never reaches the edge

A Worker on the free plan gets **10 ms of CPU per invocation**. Unpacking a
megabyte of deflate costs more than that, so the rule stays: **the caller unpacks
and sends a list of paths and bodies.** The browser does it with
`DecompressionStream('deflate-raw')` (`src/apps/vn/lib/zip.js`, no dependency,
reads one entry at a time so peak memory is one note), and the command-line tool
does it with `node:zlib`.

Writing is the same in reverse: `CompressionStream` in the browser, `zlib` in the
tool. The browser's zip is checked against the system `unzip` in `bundle-check`.

## The loop lives in the database, not in the function

The first version of `/bundle` wrote a tree **note by note**: a lookup, a create
and an update each. The real example — 131 files in 12 folders — is ~145 requests:

- **50** is the free plan's subrequest limit per invocation, so the import could
  not run as one function call at all;
- **145 round trips** at the 0.4–1.2 s measured against this project is a minute
  of waiting, per import.

So the loop moved to where the rows are. `vn_import_bundle` walks the paths
inside one transaction and returns a report:

| field | means |
| --- | --- |
| `created` | notes made, containers included |
| `updated` | notes whose words changed |
| `unchanged` | notes already identical |
| `binned` | files left alone because a note or a container on the way is in the bin |
| `dirs` | how many of the new notes were containers |

Measured: **131 files and 12 folders in one call, ~1.3 s**; a second import of the
same zip is `0 created, 131 unchanged` in ~0.9 s.

The function is **`security invoker`**. It runs as the person who called it, every
write is answered by row level security exactly as it would be from the page, and
it holds no key of its own.

## The rules, and where they were learned

- **A directory is a container note; a `.md` file is a note titled with its name.**
  The path only places a note — it is not stored — so renaming a note renames its
  file and nothing breaks.
- **An import is not a way to undo a deletion.** A binned note stays binned; a
  binned container blocks its whole branch (its children would be invisible), and
  those files are counted as skipped rather than written somewhere nobody looks.
- **A title is a title, and case is part of it.** A real folder contained both
  `I18N.md` and a folder `i18n/`. Matching titles with `lower()` welded them into
  one note and the export came back as `I18N/I18N.md`. Two names that differ only
  in case are two notes; the match is exact.
- **A container is a note, so it counts as one.** The tool said "131 created (12 of
  them containers)" while the function said "119 created, 12 dirs" — the same
  import described two ways, which is how a person stops trusting both numbers.
- **Exporting from a note gives its contents, never itself.** Otherwise a folder
  named `sub`, imported below `sub`, grows a `sub/sub` on every round trip.

## Round trip, proved

`bundle-check.mjs` (group `bundle`, part of the gate) imports a folder, exports it,
and compares byte for byte; imports twice and expects `unchanged`; bins a note and
a container and expects them left alone; imports 120 notes in one call; and checks
that `I18N.md` and `i18n/` stay two notes.

Against the real example (`docs.zip`, 131 files, 998 KB): import → export →
`diff -r` with the original extracted folder is **identical, every path and every
byte**.

## What is not done, and why

- **Relative links between notes stay text.** 40 files in the example link to
  `01-setup.md` or `../tutorial/README.md`. In the app those are not addresses.
  Turning them into note links means the reader has to resolve a path to a note,
  and that is a feature of the reader, not of the import.
- **A note's title is its file name.** The files also carry a nicer `# H1`
  (*"Prihvatni list — 1.1.3"*). Using the H1 would read better in the tree but the
  file name would no longer be recoverable, because the app does not store it.
  Decided: file name for now; the H1 is the first line of the note.
- **The way back in is not the same path as the way out for a shared note.** An
  export includes only what the caller may read.
- **No progress bar, only sentences.** The status line says *reading 40 of 131*,
  *writing 131 notes*, then the report. A bar is a design question, not a
  correctness one.

## The other seven apps

Each one will need the same pair, and the honest order is:

1. **`vr`** — a document is a sheet of rows, so both directions are CSV-shaped,
   not zip-shaped. The same rule applies: the loop belongs in the database
   (`vr_import_rows(jsonb)`), the door stays thin.
2. **`vd`** — documents already have versions; an export must be the current
   version, an import a new one.
3. **`vz`** — a dictionary is a list of terms: one CSV in, one CSV out.
4. **`vc`, `vp`, `vi`, `va`** — last, because their contents point at other rows
   (a control points at evidence, a key at a model), so an export has to say what
   it cannot carry.

What should be shared rather than copied: **the browser zip module**
(`src/apps/vn/lib/zip.js` → `src/packages/shell/zip.js` when the second app needs
it), and **the shape of the report** (`created / updated / unchanged / binned`),
so a person reading one import's answer has read them all.
