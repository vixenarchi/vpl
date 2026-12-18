-- AUD-05 — an editor bins the row it wrote; only the owner destroys
--
-- The bin was deliberately the owner's decision: `vpl_bin_is_the_owners()`
-- refused every editor, including an editor binning a row it had just written.
-- The delete policies were older and broader: they allowed `user_id =
-- auth.uid()` or the project owner, so the same editor could skip the bin and
-- destroy its own live row with one DELETE. The documentation promised the
-- editor could bin its own row and could not destroy anything for good; the
-- database did the opposite.
--
-- Two halves, one rule:
--
--   bin/restore  the project owner may move any row; an editor may move a row
--                whose `user_id` is its own. It still cannot touch the owner's
--                row or container.
--   delete       only the project owner may destroy a row. The editor's row can
--                wait in the project's bin, but ending it for good belongs to
--                the owner.
--
-- The delete policy stays as it is; the trigger is the second lock, because a
-- row-level policy cannot say "only from the bin". A worker (no auth.uid()) is
-- untouched.

create or replace function public.vpl_bin_is_the_owners()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  tbl   text := tg_table_name;
  owner uuid;
begin
  if auth.uid() is null then return new; end if;          -- the worker, not a person
  if new.deleted_at is not distinct from old.deleted_at then return new; end if;

  if right(tbl, 9) = '_projects' or tbl = 'vc_standards' then
    owner := old.user_id;                                 -- a container is its own owner
  else
    execute format('select user_id from public.%I where id = $1',
                   split_part(tbl, '_', 1) || '_projects')
      into owner using old.project_id;
  end if;
  owner := coalesce(owner, old.user_id);

  if owner = auth.uid() then return new; end if;
  if old.user_id = auth.uid()
     and new.user_id is not distinct from old.user_id then
    return new;                                           -- the author's own row
  end if;
  raise exception 'only the owner may put this in the bin, or take it out'
    using errcode = 'insufficient_privilege';
end;
$$;

comment on function public.vpl_bin_is_the_owners() is
  'A bin is the owner''s decision; an editor may bin or restore a row whose user_id is its own, never the owner''s.';

create or replace function public.vpl_delete_is_the_owners()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  tbl   text := tg_table_name;
  owner uuid;
begin
  if auth.uid() is null then return old; end if;          -- the worker, not a person

  if right(tbl, 9) = '_projects' or tbl = 'vc_standards' then
    owner := old.user_id;
  else
    execute format('select user_id from public.%I where id = $1',
                   split_part(tbl, '_', 1) || '_projects')
      into owner using old.project_id;
  end if;
  owner := coalesce(owner, old.user_id);

  if owner = auth.uid() then return old; end if;
  raise exception 'only the owner may destroy this for good'
    using errcode = 'insufficient_privilege';
end;
$$;

comment on function public.vpl_delete_is_the_owners() is
  'An editor may write, and may bin its own row, but only the project owner ends a row for good.';

do $$
declare
  t text;
begin
  foreach t in array array[
    'vi_projects', 'vr_projects', 'vz_projects', 'vd_projects', 'vc_projects', 'va_projects',
    'vi_ideas', 'vr_reqs', 'vz_pairs', 'vd_artifacts', 'vd_outputs',
    'vc_artifacts', 'vc_targets', 'vc_outputs', 'vc_standards',
    'va_artifacts', 'va_outputs'
  ] loop
    execute format('drop trigger if exists %I on public.%I', t || '_delete_guard', t);
    execute format('create trigger %I before delete on public.%I '
                   'for each row execute function public.vpl_delete_is_the_owners()',
                   t || '_delete_guard', t);
  end loop;
end;
$$;
