-- va: "what to make" was a list you could only read, and not even that
--
-- The picker rendered `esc(t.label)` from the four built-in templates, which
-- carry `name`, not `label` — every <option> came out empty. And the four were
-- the only choices: a template is a name, a task (the prompt), a shape (what
-- the answer looks like) and a system line, so it is the person's to add and
-- remove.

create table if not exists public.va_templates (
  id         uuid primary key default gen_random_uuid(),
  owner_id   uuid not null default auth.uid() references auth.users (id) on delete cascade,
  name       text not null check (length(btrim(name)) between 1 and 60),
  about      text not null default '',
  needs      text not null default '',
  task       text not null check (length(btrim(task)) between 8 and 20000),
  shape      text not null default '',
  system     text not null default '',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  deleted_at timestamptz
);

create index if not exists va_templates_owner
  on public.va_templates (owner_id, created_at);

drop trigger if exists va_templates_touch on public.va_templates;
create trigger va_templates_touch before update on public.va_templates
  for each row execute function public.touch_updated_at();

alter table public.va_templates enable row level security;

/* Your own templates, plus any template a job shared with you is drawn with —
 * a guest reading a shared job sees what it was asked to make, not "undefined". */
drop policy if exists va_templates_read on public.va_templates;
create policy va_templates_read on public.va_templates for select to authenticated
  using (owner_id = auth.uid()
     or exists (
       select 1 from public.va_projects p
        where p.template = va_templates.id::text
          and public.va_share_role(p.id, lower(coalesce(auth.jwt() ->> 'email', ''))) is not null));

drop policy if exists va_templates_make on public.va_templates;
create policy va_templates_make on public.va_templates for insert to authenticated
  with check (owner_id = auth.uid());

drop policy if exists va_templates_change on public.va_templates;
create policy va_templates_change on public.va_templates for update to authenticated
  using (owner_id = auth.uid()) with check (owner_id = auth.uid());

drop policy if exists va_templates_drop on public.va_templates;
create policy va_templates_drop on public.va_templates for delete to authenticated
  using (owner_id = auth.uid());

comment on table public.va_templates is
  'va''s "what to make": the person''s own templates, id as text so a job''s template column can name either a built-in or one of these.';
