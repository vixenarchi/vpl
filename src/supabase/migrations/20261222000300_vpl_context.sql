-- CHAT-10: one short context the suite carries between apps.
create table if not exists public.vpl_context (
  user_id uuid not null references auth.users(id) on delete cascade,
  firm_id text not null default 'personal',
  app text not null default '',
  item text not null default '',
  text text not null default '',
  updated_at timestamptz not null default now(),
  primary key (user_id, firm_id)
);
alter table public.vpl_context enable row level security;
do $$ begin
  drop policy if exists vpl_context_own on public.vpl_context;
  create policy vpl_context_own on public.vpl_context
    for all to authenticated
    using (user_id = (select auth.uid()))
    with check (user_id = (select auth.uid()));
end $$;
revoke all on public.vpl_context from anon;
grant select, insert, update, delete on public.vpl_context to authenticated;
create or replace function public.vpl_context_touch()
returns trigger language plpgsql set search_path = public as $$
begin new.updated_at := now(); return new; end; $$;
drop trigger if exists vpl_context_touch on public.vpl_context;
create trigger vpl_context_touch before update on public.vpl_context
  for each row execute function public.vpl_context_touch();
