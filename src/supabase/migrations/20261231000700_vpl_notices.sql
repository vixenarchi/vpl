-- vpl_notices — the line the people running the suite put in front of everyone:
-- an announcement ("test system, data is dumped hourly") or an offer. Until now
-- the list lived in src/packages/shell/notices.js and turning a sentence on was
-- an edit and a deploy. Now it is a row; the shell reads it on boot and the
-- admin page (vn/admin) writes it. The code list stays as the seed/fallback.

create table if not exists public.vpl_notices (
  id uuid primary key default gen_random_uuid(),
  active boolean not null default true,
  apps text[] not null default array['*'],
  tone text not null default 'notice' check (tone in ('notice', 'heads-up', 'offer')),
  text text not null,
  href text,
  until timestamptz,
  created_by uuid default auth.uid() references auth.users (id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

alter table public.vpl_notices enable row level security;

-- the sentence is public by design (it ships to every browser); the write is
-- the team owner's alone
drop policy if exists vpl_notices_read on public.vpl_notices;
create policy vpl_notices_read on public.vpl_notices
  for select to anon, authenticated using (true);

drop policy if exists vpl_notices_owner_insert on public.vpl_notices;
create policy vpl_notices_owner_insert on public.vpl_notices
  for insert to authenticated with check (public.is_team_owner());

drop policy if exists vpl_notices_owner_update on public.vpl_notices;
create policy vpl_notices_owner_update on public.vpl_notices
  for update to authenticated using (public.is_team_owner()) with check (public.is_team_owner());

drop policy if exists vpl_notices_owner_delete on public.vpl_notices;
create policy vpl_notices_owner_delete on public.vpl_notices
  for delete to authenticated using (public.is_team_owner());

grant select on public.vpl_notices to anon, authenticated;
grant insert, update, delete on public.vpl_notices to authenticated;
