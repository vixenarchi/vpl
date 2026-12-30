-- vc_standards: a standard in the library can be shared with the team
-- ("team") — everyone whose address is in team_members reads it and can copy
-- it into a check. Private stays private (the default).

alter table public.vc_standards
  add column if not exists visibility text not null default 'private'
  check (visibility in ('private', 'team'));

drop policy if exists vc_standards_read_team on public.vc_standards;
create policy vc_standards_read_team on public.vc_standards
  for select to authenticated
  using (
    visibility = 'team'
    and deleted_at is null
    and exists (
      select 1 from public.team_members m
      where lower(m.member) = lower(coalesce(auth.jwt() ->> 'email', ''))
    )
  );
