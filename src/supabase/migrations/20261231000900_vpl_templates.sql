-- vpl_templates — the "what to make" of the document apps (vd now, vc next) as
-- rows instead of a code list: a template is a name, a prompt and a shape, and
-- it is the person's to write and to share. The code list (templates.js) stays
-- as the built-ins, the fallback and the seed.
--
-- va_templates already existed with the same idea and its own shape; this one
-- is the general one — `extra` jsonb carries whatever an app needs beyond the
-- common columns (vc's nouns, a batch flag).

create table if not exists public.vpl_templates (
  id uuid primary key default gen_random_uuid(),
  app text not null check (app in ('vd', 'vc')),
  label text not null check (length(btrim(label)) between 1 and 80),
  about text not null default '',
  needs text not null default '',
  out text not null default '',
  kind text not null default 'doc',
  system text not null default '',
  task text not null check (length(btrim(task)) between 8 and 20000),
  shape text not null default '',
  extra jsonb not null default '{}'::jsonb,
  owner_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  visibility text not null default 'private' check (visibility in ('private', 'team')),
  deleted_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists vpl_templates_owner on public.vpl_templates (app, owner_id);

drop trigger if exists vpl_templates_touch on public.vpl_templates;
create trigger vpl_templates_touch before update on public.vpl_templates
  for each row execute function public.touch_updated_at();

alter table public.vpl_templates enable row level security;

drop policy if exists vpl_templates_read on public.vpl_templates;
create policy vpl_templates_read on public.vpl_templates
  for select to authenticated
  using (
    owner_id = auth.uid()
    or (
      visibility = 'team' and deleted_at is null
      and exists (
        select 1 from public.team_members m
        where lower(m.member) = lower(coalesce(auth.jwt() ->> 'email', ''))
      )
    )
  );

drop policy if exists vpl_templates_make on public.vpl_templates;
create policy vpl_templates_make on public.vpl_templates
  for insert to authenticated with check (owner_id = auth.uid());

drop policy if exists vpl_templates_change on public.vpl_templates;
create policy vpl_templates_change on public.vpl_templates
  for update to authenticated using (owner_id = auth.uid()) with check (owner_id = auth.uid());

drop policy if exists vpl_templates_drop on public.vpl_templates;
create policy vpl_templates_drop on public.vpl_templates
  for delete to authenticated using (owner_id = auth.uid());

grant select, insert, update, delete on public.vpl_templates to authenticated;
