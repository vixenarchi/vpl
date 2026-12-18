# Best practices

How to use this suite well — including the parts where the honest answer is
"this is not the usual way to use a notes app, and here is how to make that
work for you". Written from what actually happened to this account, not from
general advice.

`src/docs/limitations.md` says what the suite cannot do. This says how to stay
comfortable inside those limits.

---

## Keep one thing per app

The suite is eleven small tools that share a login. The most common way to make
it feel broken is to use one app for a job it was not built for, and the second
most common is to keep the same fact in two apps.

| If it is… | it belongs in |
| --- | --- |
| prose you will reread and edit | **vn** (a note) |
| a decision you are still making | **vi** (a funnel) |
| a sentence that must be testable | **vr** (a requirement) |
| a word and what it means here | **vz** (a dictionary) |
| raw material → one written document | **vd** |
| a document that must pass a standard | **vc** |
| work the model does in the background | **va** |
| bytes: a file, a PDF, a photo | **vf** |
| a key to give someone | **vp** |

**A copy is a promise to keep two things equal.** Moving something between apps
is a deliberate copy (clipboard markdown), not a link. Copy it, then delete the
original, or do not copy it.

## The account, and why you may want more than one

This is the part that is genuinely unusual about how this suite is used, and it
deserves its own section.

The suite has **one login, one database, one 1 GB quota, and no per-project
isolation**. Every note you have ever written is in the same tree as the note you
are writing now. That is wonderful for a personal tool and it stops being
wonderful at a certain size.

### When one account is wrong

Consider a **second account for a second purpose** when any of these is true:

- **Your notes have become documentation.** If `vn` holds a manual you maintain —
  release notes, an operations runbook, a specification — that document has a
  different lifecycle from your shopping list. It is reviewed, it is cited, it
  gets stale. Mixing it with daily notes means both are harder to find.
- **You are handing the account to someone else.** Sharing is per note and per
  address. There is no "share this project". A second account with one thing in
  it is easier to share than a first account with four hundred.
- **You are near the quota.** The 1 GB is shared by everything: files, attachments,
  exports. A "documents" account that holds the PDFs keeps the working account
  light.
- **You want a clean surface to demonstrate.** A demo account you can empty and
  refill is worth more than a tidy-up of the account you actually work in.
- **You are testing.** The suite's own tests assume they may create and delete
  rows in the account they sign into. Never point them at the account whose data
  you care about if you can avoid it — that is what a dedicated test account is
  for.

### When one account is right

Do **not** split when:

- the two things are read together (a note and the file it is about);
- you would be the only reader of both anyway;
- you are splitting to avoid tidying up. Two messy accounts is worse than one.

### If you do split, write down which is which

A second account whose purpose is not written down becomes a second place to
look for something and not find it. Put the purpose in the first note of the
account, and put the address in the account you use daily.

The mechanical part: sign out in one tab and in with the other, or use two
browser profiles. The suite has no account switcher and will not grow one.

## Notes that survive

- **One note, one subject.** The tree is the only structure. A note that is
  "everything about the project" becomes the note nobody opens.
- **Use the tree for depth, not for filing.** Two or three levels is comfortable.
  Ten is a filing cabinet you will stop opening.
- **The title is the handle.** Filters and search read titles and hints. A note
  called "notes" is invisible in a way a note called "invoice 2026-03 supplier
  Gama" is not.
- **Let the bin be the undo.** Deleting is two-step on purpose. Emptying the bin
  is the only irreversible act in the suite; do it deliberately.

## Working with the model

- **A key on your account beats a key in the box**, because a new browser adopts
  it. The key still lives in `vpl_ai` and is read by the client, so treat it like
  a password: it is spendable by anyone who has it.
- **Use `vp_` keys for people, provider keys for yourself.** A `vp_` key has a
  call budget and a date; it can be revoked without touching your provider
  account. Use one per person, not one shared.
- **Short documents are the target, not long ones.** The map-reduce reader in
  `vf` will get through 1000 pages, in about 20 minutes, and lose the work if the
  tab closes. For anything you will ask about twice, read it once and keep the
  summary as a note.
- **A summary is a quotation of the model, not of the document.** When the answer
  matters, open the page and check it.

## Files

- **Name files so the name is the description.** `vf` searches titles and file
  names, never inside the text. The name is the only index you get.
- **One folder per thing.** A folder is a place, not a tag. The same folder in
  three places is three copies.
- **Sharing is by code, and the code must be presented.** Send the link; do not
  paste the folder's contents somewhere else. A link you lose is a folder you
  cannot find again from inside the app.
- **Read before you share.** Reading a document sends its text to the model you
  configured, and nowhere else.

## Publishing

- **Everything is private by default.**
- **A published sheet in `vz` is a public address.** Treat the code as public
  information by definition.
- **Before publishing, ask who the address is for.** A page for yourself belongs
  in your notes, not on the internet.

## When somebody shares something with you

Every app shows what was shared with you beside what you own, marked `shared`.
The jobs those two kinds of row support are not the same, and the difference
matters the first time you reach for one:

- **A note somebody shared with you is theirs.** You cannot rename it, you
  cannot bin it, and you cannot pass it on — sharing is one step, never a chain.
- **But the grant is addressed to you, so you can put it aside.** Removing a
  shared thing is reversible: it goes to **your recycle bin** first (only the
  grant addressed to your own email learns `binned_at`; the owner's row is never
  touched). In `vn` the share dialog offers *move to my recycle bin*; the other
  apps' shared rows carry `remove` where your own rows carry a `✕`. From the bin
  you can restore it, or press ✕ to remove the link for good.
- **Only removing the link for good deletes the grant.** That is the bin's ✕:
  it deletes the grant addressed to you, not the owner's note/funnel/file, and
  not before you explicitly asked from the bin. The owner's row is the same
  record; until that second step your grant sits in your bin with `binned_at`
  set, and their thing stays live for them.
- **Removing a link is not deleting the thing.** The note, the funnel, the file
  stays exactly where it was, with the person who made it. Nothing you could
  read is lost, and the owner keeps it after your link is gone.
- **A grant you received cannot be granted onward.** If somebody has to reach a
  colleague, ask the owner; a chain of shares would make "who can see this" a
  question with no answer.

Since `vn` shows it, one design note that is easy to get wrong if you build
something similar: the delete is verified by asking for the deleted row back.
PostgREST answers a delete that RLS refuses with no error and no rows — so a
screen that trusts the absence of an error will tell a person "removed" while the
row sits there. The check is one `.select('id')` and a length.

## Keeping it light

The suite is for a small team over a day or two, and for yourself every day. That
is a shape where a heavy page is paid many times over, so weight is treated as a
property with a number attached:

- **Ask `node src/apps/vn/test/weigh.mjs` before believing anything.** It reports
  the bytes a new person downloads and the bytes a returning one does, per app.
  A page that feels fast on your machine is not evidence.
- **The gate is the expensive screen, not the app.** Everything the app is made of
  is imported at boot, so the sign-in screen and the workspace weigh nearly the
  same. If you add a library, it should load when a person reaches the thing that
  needs it, not when they arrive.
- **What a returning visitor downloads should be the data, not the code.** If the
  second visit is not much smaller than the first, the cache headers are wrong
  rather than the app being big.
- **A list that is a place, not a page, is fetched when you go there.** The
  recycle bin is the example: its rows arrive when it is opened, and the count on
  the button costs a header.

## Keeping it fast

The suite was built with one rule that is worth knowing as a user, because it
explains its behaviour:

- **A click never waits for a save, and never asks the network for something the
  screen already has.** So a click always responds *now*, and the "●" in the tab
  title is how the app tells you a write is still going. If you close the tab
  while the dot is showing, the write may not have landed.
- **Re-clicking the row you are already in does nothing, on purpose.** If nothing
  appears to happen, the app is telling you that you are already there.
- **The ceiling is six connections to the database.** Nothing in the suite issues
  a request per interaction any more, but a slow link still means a slow *first*
  open of anything. Subsequent clicks within what is loaded are instant.

## When something looks broken

In this order — it is the order that actually finds things:

1. **Look at the tab title.** "●" means unsaved. That is the most common "it lost
   my text".
2. **Reload once.** No realtime means two tabs disagree; a reload settles it.
3. **Check the address.** A wrong address is the most common "the login is
   broken". A custom domain needs two things: the CNAME *and* the domain attached
   to the Pages project.
4. **Check the key.** "the model said no" is almost always the key, the budget, or
   the date.
5. **Only then look at the code**, and read `src/docs/reminders.md` first.

## Maintaining it

- **Run the gate before believing anything.** `./src/tools/test-all.sh`, 89 groups
  in 38 lanes (`VPL_JOBS=8` for eight at a time). A single suite is
  `node src/apps/vn/test/<name>.mjs` with the servers up.
- **Back up before you change, and verify after you commit**:
  `./tools/backup.sh`, then `./tools/backup.sh --verify <stamp>`. The verifier
  checks every checksum and that every bundle is whole.
- **Deploy only the apps whose code changed.** `./src/deploy <app>`.
- **A new test must fail on the old code.** Otherwise it is an instrument, not a
  test.
- **Write the number down.** "Fast enough" is not a measurement; "7 ms, 5000
  rows" is.

## Importing a folder of documents

The first thing worth knowing: `vn` will take a zip of markdown and turn its
folders into a tree.

```bash
node src/tools/vpl-bundle.mjs import docs.zip              # at the top level
node src/tools/vpl-bundle.mjs import docs.zip --into TERG    # under one note
node src/tools/vpl-bundle.mjs export --out terg-docs.zip     # back out, same shape
```

Measured: 143 files across 12 folders (1.02 MB of markdown) imported in **1.08 s**
— the tree is written inside one database transaction, not one request per file.

Things worth doing before and after:

- **Import into a note, not the top level**, unless the folder really is the whole
  account. `--into` takes a title or an id; the folder becomes a container under it.
- **Re-running is safe.** A directory that exists is reused, a note with the same
  title under the same parent is updated, and a note in the bin stays in the bin —
  an import is not a way to undo a deletion.
- **Only `.md` travels**, both ways. Anything else in the zip is ignored, and the
  round trip gives back the same folder with the same names.
- **One folder is one tree.** A hundred deep-nested folders is a tree you will not
  open; the flat-ish shape you would keep on disk is the shape to import.
- **After a big import, reload once.** The tree is fetched at open; nothing polls.

And the thing this suite learned the hard way: an account past **1000 notes** used
to lose part of its tree in silence (see `lessons_learned.md` § 13). That is fixed
for `vn`. If you import something very large into another app, look at whether the
last item you expect is actually there.
