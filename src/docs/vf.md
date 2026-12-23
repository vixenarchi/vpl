# vf — files

A tree of folders whose leaves are bytes. The fourth thing the suite does with
someone's work, and the only one where the work is not words.

```
vf.terg.hr        the folders, on the left; what is in the open one, on the right
```

## What it is

Drop-in storage for a small team: literature, sketches, a folder of papers, a
zip of documentation. A folder holds files and folders. A file is uploaded,
downloaded, and shared by link — a link to one file, or one link for a whole
folder and everything under it.

There is **no preview**, no version history, no tags, no description and no
search inside anything. The name is the only thing a file has, so the filter
matches the name and nothing else. That is not a limitation to be removed later;
it is what makes this app small enough to be trustworthy.

## What it deliberately is not

- **Not a document editor.** `vn` is where words live. `vf` keeps the file that
  a note links to.
- **Not a model app.** There is no "generate": no template, no prompt, no output
  pane. `vd` and `vc` are the desk; this one has no desk.
- **Not a photo library.** A thumbnail needs an image pipeline, a cache and a
  cache invalidation policy. A download link needs none of those.
- **Not a synced folder.** Nothing here watches a directory on a laptop.

## The four columns

```sql
vf_nodes (id, user_id, parent_id, position, kind, title,
          file_path, file_name, file_size, file_mime,
          deleted_at, created_at, updated_at)
```

`kind` is `dir` or `file`, and a check constraint keeps the two honest: a folder
has no bytes and a file has a path. This is the one structural difference from
`vn`, where a folder is only a note that happens to have children — so an empty
folder there is indistinguishable from a leaf. Here it is a column.

`file_name` keeps the name as it was typed, accents intact. `file_path` is the
bucket key, which allows a narrow alphabet, so it is sanitised (`županija.pdf`
becomes `zupanija.pdf`). Both are needed: one is what a download is called, the
other is what the storage policy reads.

## The bucket, and the one thing vd refuses

`vf-files` is private, 10 MB per object, and the **first segment of the path is
the row's own id**:

```
vf-files/<node id>/<uuid>-<sanitised name>
```

So the storage policy asks `vf_can_read(<that node>)`, which walks up the parent
chain to the nearest grant. A code on a folder therefore covers every file
inside it — the policy and the app ask the same question the same way, which is
why they never disagree.

This is where `vf` departs from `vd` on purpose. `vd_read_share` returns a file's
*name* and never its path: a reader with a link learns that a paper exists and
cannot have it. For a documents app that is defensible. For a files app it makes
the link pointless — so `vf_read_share` returns the whole subtree *including*
`file_path`, and the storage policy answers `anon` as well as `authenticated`.

What that means in practice, measured rather than assumed:

| request | answer |
|---|---|
| a visitor with no account, a code for the folder | **200**, the bytes |
| the same visitor, a file in an unshared folder | refused, `Object not found` |
| the same visitor, a code that does not exist | no rows |
| a second signed-in person with no grant | refused |

`vf_code_role(code)` tells the reader whether to offer an upload; it returns the
role behind a link and nothing else.

## Sharing is vn's sharing

One row per grant in `vf_shares`, with exactly one of `code` or `email`:

- **code** — a public link. Read-only, covers the subtree, switched off by
  deleting the row. The code is minted by a trigger, never by the client, because
  a client that can choose its token can choose a guessable one.
- **email**, role `view` or `edit` — a person who already has an account.
  `edit` lets them add files and folders *inside* what was shared. Deleting is
  still the owner's alone (`vf_nodes_only_owner_bins`), because an editor
  throwing away somebody else's paper is not editing. Removing a shared folder
  or file from your own list moves only your grant to your bin (`binned_at`,
  `vf_share_bin`); restore brings it back, and ✕ in the bin removes only the
  grant — the owner's tree and bytes stay untouched.

The trigger exists because of a bug worth remembering: a column DEFAULT on `code`
means an email grant is handed a code as well, arrives with both targets filled,
and is refused by the check constraint. `vn` fixed this in
`20261116002000_vpl_share_code.sql`; `vf` had the same fault and fixed it in
`20261227000300_vf_share_code.sql`, found the first time a folder was shared with
a person.

## The bucket is a shared cupboard

The whole suite is one Supabase organisation on one free plan: **1 GB of file
storage and 5 GB of egress a month, across every app**. So:

- `vf` is the only app that removes bytes when a row is purged
  (`purgeNode` → `removeBytes` → delete). Everywhere else the row goes and the
  object stays, invisible and permanent.
- `vpl_delete_my_account` deletes a person's objects *before* their rows, because
  a row that is gone cannot tell us which object it named.
- A failed upload removes its own row: a `kind = 'file'` row naming a path that
  was never written is a download that 404s, and the person has no way to tell
  that from a lost file.

## What is copied, and why

`vf` is a copy of two neighbours, not one:

- the **tree, the drag, the bin, the rail and the share dialog** are `vn`'s,
  unchanged where the thing is the same thing;
- the **bucket, the signed URL and the upload flow** are `vd`'s.

There is no `lib/tree.js` equivalent in `vn` — the tree lives inside its
`app.js`. Here it is split out, because the folder list and the file list are
different enough to be different files.

## The suites

`src/apps/vn/test/vf-check.mjs` — 41 checks. An owner keeps literature, a
visitor with no account downloads it, a colleague with `edit` adds to it, a
phone lays it out, the bin takes the bytes with it.

`bin-check.mjs` covers `vf` too, through the `MAP` entry: the bin as a place, the
restore, the purge, and the two chips fitting the rail.

Both are in the gate. The check that would have caught every other app leaking
storage is in `vf-check`: after a purge, the same signed URL must stop returning
the bytes.

## Local

```bash
cp src/apps/vf/config.example.js src/apps/vf/config.local.js   # url + anon key
PORT=8109 ./src/serve vf
APP=vf PORT=8109 node src/apps/vn/test/vf-check.mjs
```

`vf` is on port **8109** in the gate, and `./src/deploy vf` publishes it.

**A new app needs three addresses, not one**, and forgetting the third looks
like a different bug entirely:

1. the CNAME (`vf.terg.hr` → `vpl-vf.pages.dev`, proxied);
2. the domain **attached to the Pages project** — a CNAME alone gives `522`;
3. the address in `additional_redirect_urls` in `src/supabase/config.toml`,
   pushed with `npx supabase config push`. Without it Google sign-in returns to
   the Site URL (`https://vn.terg.hr`) and the person lands on the wrong app —
   which is exactly what happened here, and it was reported as "logging in on
   vf throws me to vn".

The API worker also needs the origin in `_origins.js`, or the page loads and the
model calls are refused.

## A link is a key, not a badge

`vf_share_role` is what the table policy asks, and it must only ever answer
about an **address**:

```
where s.email is not null
  and lower(s.email) = lower(viewer_email)
```

A `code` is deliberately not in that clause. It is a secret handed to whoever
the link was sent to, and the way in for that holder is `vf_read_share(code)` —
a function given the code, returning that subtree and nothing else. Putting
`code is not null` into the role function makes every public link a grant held
by *every signed-in person*, and the folder appears in their rail as if they
owned it. That was live for a day and was reported as a suite failing to create
a folder inside a read-only one.

The bucket needs a second, different question, because a visitor with a link has
no address on any grant:

| function | question |
|---|---|
| `vf_can_read(node)` | may **this person** read it? (an address) |
| `vf_object_code_ok(name, presented)` | is the code **on this request** the one minted here or above? |

The second one must take the code as an argument and compare it. An earlier
version asked only "was a code made anywhere on this path", which is a question
about the folder rather than about the caller — and with nothing but the public
anon key, which is in the source of every page, anyone could list the bucket,
see which folders had been linked, and mint signed urls for them without ever
being handed a code:

```
POST /storage/v1/object/list/vf-files   → the linked folders   (must return [])
POST /storage/v1/object/sign/…          → 200                  (must be 400)
```

The code travels as the `x-vf-code` header on the sign request. `publicFileUrl`
in `lib/db.js` makes that call itself, with `fetch`, because Supabase's storage
client has no way to add a header to it.

The second must be `security definer`: asked as the caller it would run a
subquery over `vf_nodes`, which an anonymous visitor may not select from, and
it would answer "no" — a download failing with `Object not found`, which looks
like a missing file rather than a missing permission.

## One documented file-delivery path for agents

A private `vf-files` object is delivered **only** by the authenticated storage
endpoint, with the bucket name in the URL and the person's Supabase JWT:

```bash
GET {SUPABASE_URL}/storage/v1/object/authenticated/vf-files/{node_id}/{file_name}
apikey: {anon}
Authorization: Bearer {access_token}
```

Tested 2026-12-22 with `lab@vpl.local`:

- `0.40.0` handoff -> `200`, `2,574,947` bytes
- `0.39.2` handoff -> `200`, `2,566,013` bytes

`/object/public/vf-files/...` is not the path for a private bucket and answers
`Bucket not found`; `/object/sign/...` is for the browser's short-lived signed
URLs. A path without the `vf-files` bucket segment is the same false
`Bucket not found`. The storage RLS policy was not changed: `vf_files_read`
still asks `vf_can_read(vf_path_node(name))`, and the share rows for
`lab@vpl.local` and `swarmlab@vpl.local` are live.
