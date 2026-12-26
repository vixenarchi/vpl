-- the language a person chose.
--
-- Until now the choice lived only in localStorage: one browser, one person,
-- and a second browser started English again. This is the row that makes it
-- the person's setting and not the machine's.
--
-- One row per account, one column. The row is the person's own: the policy says
-- auth.uid() = user_id, so the database — not the page — decides whose language
-- this is. A person who never chose has no row and reads English.

create table if not exists public.user_settings (
  user_id    uuid primary key references auth.users(id) on delete cascade,
  lang       text not null default 'en',
  updated_at timestamptz not null default now(),
  constraint user_settings_lang_len check (char_length(lang) between 2 and 8)
);

alter table public.user_settings enable row level security;

drop policy if exists user_settings_own on public.user_settings;
create policy user_settings_own on public.user_settings
  for all to authenticated
  using (auth.uid() = user_id)
  with check (auth.uid() = user_id);

grant select, insert, update on public.user_settings to authenticated;
