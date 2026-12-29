-- va_templates: a template can stay the person's own ("private") or be shared
-- with the team ("team") — everyone whose address is in team_members can read
-- it and use it for their own job. The built-in four live in the code; these
-- are rows.

alter table public.va_templates
  add column if not exists visibility text not null default 'private'
  check (visibility in ('private', 'team'));

drop policy if exists va_templates_read_team on public.va_templates;
create policy va_templates_read_team on public.va_templates
  for select to authenticated
  using (
    visibility = 'team'
    and deleted_at is null
    and exists (
      select 1 from public.team_members m
      where lower(m.member) = lower(coalesce(auth.jwt() ->> 'email', ''))
    )
  );
