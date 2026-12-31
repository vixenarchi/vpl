-- A channel is a row a person may make; the one who made it may put it away.
-- Anything else a member does not want to see is put away for that member
-- alone (chat_hidden) — the room keeps its messages either way.
--
-- The tables that hang off chat_channels already cascade on delete
-- (chat_messages, chat_members, chat_minutes, chat_recording, chat_room_projects),
-- so deleting the row is the whole job.

alter table public.chat_channels
  add column if not exists owner_id uuid default auth.uid();

create table if not exists public.chat_hidden (
  channel text not null,
  member text not null,
  at timestamptz not null default now(),
  primary key (channel, member)
);

alter table public.chat_hidden enable row level security;

drop policy if exists chat_hidden_own on public.chat_hidden;
create policy chat_hidden_own on public.chat_hidden
  for all to authenticated using (true) with check (true);

grant select, insert, delete on public.chat_hidden to authenticated;
