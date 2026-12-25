-- ADMIN-01: the team list has an owner and a link.
--
-- vn/admin.html shows team_members to whoever has the link, and lets a signed-in
-- owner add, retitle or remove a member. Until now the policy was
-- `for all to authenticated using (true) with check (true)` — any signed-in
-- person could edit the list, and nobody at all could read it by link.
--
-- Reading is the link. Writing is the owner. The database says so.

-- 1. who is an owner — SECURITY DEFINER, because a policy on team_members must
--    not read team_members through RLS (42P17, the same lesson as
--    vrouter_members_read and vrouter_budgets).
create or replace function public.is_team_owner() returns boolean
language sql security definer set search_path = public stable as $$
  select exists (select 1 from public.team_members
                  where lower(member) = lower(auth.jwt() ->> 'email')
                    and role = 'owner');
$$;
revoke all on function public.is_team_owner() from public;
grant execute on function public.is_team_owner() to authenticated;

-- 2. the old blanket policy
drop policy if exists team_members_team on public.team_members;

-- 3. reading: the link (anon + authenticated)
drop policy if exists team_members_read_link on public.team_members;
create policy team_members_read_link on public.team_members
  for select to anon, authenticated using (true);

-- 4. writing: an owner
drop policy if exists team_members_owner_insert on public.team_members;
create policy team_members_owner_insert on public.team_members
  for insert to authenticated with check (public.is_team_owner());
drop policy if exists team_members_owner_update on public.team_members;
create policy team_members_owner_update on public.team_members
  for update to authenticated using (public.is_team_owner()) with check (public.is_team_owner());
drop policy if exists team_members_owner_delete on public.team_members;
create policy team_members_owner_delete on public.team_members
  for delete to authenticated using (public.is_team_owner());

-- 5. anon may read: PostgREST answers from the grant, not from the policy
grant select on public.team_members to anon;
