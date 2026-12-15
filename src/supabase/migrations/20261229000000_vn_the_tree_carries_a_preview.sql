-- vn: the tree carries a preview, not the whole note.
--
-- Opening vn used to fetch every note with its whole body: 1363 KB on an account
-- holding 1 MB of markdown, before the first click. That is the price of a click
-- being instant — the body is in memory because boot put it there — and it was
-- never written down as a trade. The tree needs a body for exactly two things: the
-- forty characters under the title, and the filter matching words inside a note.
-- Both want the *beginning* of a note, not all of it.
--
-- So: a stored generated column holding the first 200 characters. The list selects
-- it instead of `body`; the pane asks for the one body it is about to show. The
-- tree's weight stops growing with the size of the notes and starts growing with
-- the number of them, which is the right shape.
--
-- Generated, not a trigger: a trigger is a second place that must remember to run,
-- and a body written by an import or by `vn_import_bundle` would not go through the
-- app at all. `left(body, 200)` is immutable, so the column keeps itself true.
--
-- Why 200 and not 40: `hint()` on the client strips markdown (fences, links,
-- emphasis) before it takes forty characters, so a note beginning with a code fence
-- must still have words left. 200 survives that and costs almost nothing.

alter table public.vn_notes
  add column if not exists preview text
  generated always as (left(body, 200)) stored;

comment on column public.vn_notes.preview is
  'the first 200 characters of body, for the tree and the filter; the pane fetches body itself';
