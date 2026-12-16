-- Disk IO, part two: the share check was asked once per row
--
-- Indexes alone did not settle it (the shares tables already had covering
-- indexes; the planner is right to read eighty rows from memory). What cost the
-- budget was how often it asked: `vn_notes_shared_read` called
-- `vn_share_role(id, email)` for every row a list query looked at, and every
-- list query looks at every visible row — a recursive walk up the tree and a
-- join for each one. A page that lists 1,500 notes did that for the ~1,300 that
-- are not its own, on every load.
--
-- Asking once per query instead: the set of notes shared with the viewer is
-- computed by one function call, and the policy is a plain `id in (...)`, which
-- the planner evaluates as a hashed subplan — one walk, then a hash lookup per
-- row, no recursion per row.

create or replace function public.vn_shared_note_ids(viewer_email text)
returns setof uuid
language sql stable security definer
set search_path = public
as $$
  with recursive down (id, depth) as (
    select s.note_id, 0
      from public.vn_shares s
     where viewer_email is not null
       and s.email is not null
       and lower(s.email) = lower(viewer_email)
    union
    select c.id, d.depth + 1
      from public.vn_notes c
      join down d on c.parent_id = d.id
     where d.depth < 64
  )
  select distinct id from down;
$$;

revoke all on function public.vn_shared_note_ids(text) from public;
grant execute on function public.vn_shared_note_ids(text) to anon, authenticated;

comment on function public.vn_shared_note_ids(text) is
  'Every note shared with this address, and everything under a shared one. Called once per query by the policy; the ancestor walk per returned row was the Disk IO bill.';

drop policy if exists vn_notes_shared_read on public.vn_notes;
create policy vn_notes_shared_read on public.vn_notes
  for select to authenticated, anon
  using (id in (select public.vn_shared_note_ids(lower(auth.jwt() ->> 'email'))));

/* the downward walk joins on parent_id */
create index if not exists vn_notes_parent_idx on public.vn_notes (parent_id);

analyze public.vn_notes;

-- ── and the rows nobody needs ──────────────────────────────────────────────
-- Supabase's auth table held 563 accounts; 540 of them were test throwaways
-- (265 @example.com, 161 anonymous from before anonymous sign-in was closed,
-- 100 +timestamp@terg.hr and n…light/dark@terg.hr from the suites, 22 @vpl.local
-- scratch accounts). Their notes are what every list query had to walk past.
-- The purge function now recognises those shapes and the suite's own accounts
-- (vpl-agent@terg.hr, vpl-guest@terg.hr) are deliberately not matched.

create or replace function public.vn_purge_test_accounts()
returns integer
language plpgsql security definer
set search_path = public, auth
as $$
declare
  doomed uuid[];
begin
  select coalesce(array_agg(id), '{}') into doomed
    from auth.users
   where coalesce(is_anonymous, false)
      or (email is not null and (
             email ~ '^[a-z0-9]+[-+]?[0-9]{6,}@example\.com$'
          or email ~ '^[a-z0-9]+\+[0-9]{6,}.*@terg\.hr$'
          or email ~ '^n[0-9]+(1560|390)?(light|dark)@terg\.hr$'
          or email ~ '^miki[0-9]{0,}@vpl\.local$'
      ));

  if array_length(doomed, 1) is null then
    return 0;
  end if;

  delete from public.vn_shares
   where owner_id = any(doomed)
      or note_id in (select id from public.vn_notes where user_id = any(doomed));
  delete from public.vn_shares
   where lower(email) in (select lower(email) from auth.users
                            where id = any(doomed) and email is not null);

  delete from public.vn_notes where user_id = any(doomed);
  delete from public.vi_ideas where user_id = any(doomed);
  delete from auth.users where id = any(doomed);

  return array_length(doomed, 1);
end;
$$;

revoke all on function public.vn_purge_test_accounts() from public, anon, authenticated;

select public.vn_purge_test_accounts() as removed;
