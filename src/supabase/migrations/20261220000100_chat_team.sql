-- CHAT-01/02/03 + TEAM-01: one team list, channels, and one message envelope
-- shared by every transport (api, link adapter, git relay).
create table if not exists public.team_members (
  member text primary key,
  name text not null default '',
  role text not null default 'member',
  about text not null default '',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create table if not exists public.chat_channels (
  id text primary key,
  name text not null default '',
  kind text not null default 'channel',
  owner_id uuid,
  created_at timestamptz not null default now()
);
create table if not exists public.chat_members (
  channel text not null references public.chat_channels(id) on delete cascade,
  member text not null references public.team_members(member) on delete cascade,
  role text not null default 'member',
  added_at timestamptz not null default now(),
  primary key (channel, member)
);
create table if not exists public.chat_messages (
  id uuid primary key default gen_random_uuid(),
  channel text not null references public.chat_channels(id) on delete cascade,
  from_member text not null,
  to_member text,
  at timestamptz not null default now(),
  kind text not null default 'message',
  body text not null default '',
  reply_to uuid references public.chat_messages(id) on delete set null,
  transport text not null default 'api',
  created_at timestamptz not null default now()
);
create index if not exists chat_messages_channel_at on public.chat_messages(channel, at desc);
create table if not exists public.chat_reads (
  channel text not null,
  member text not null,
  last_read_at timestamptz not null default 'epoch',
  primary key (channel, member)
);
alter table public.team_members enable row level security;
alter table public.chat_channels enable row level security;
alter table public.chat_members enable row level security;
alter table public.chat_messages enable row level security;
alter table public.chat_reads enable row level security;
do $$ declare t text; begin
  foreach t in array array['team_members','chat_channels','chat_members','chat_messages','chat_reads'] loop
    execute format('drop policy if exists %I on public.%I', t || '_team', t);
    execute format('create policy %I on public.%I for all to authenticated using (true) with check (true)', t || '_team', t);
  end loop;
end $$;
create or replace view public.chat_envelope with (security_invoker = true) as
  select id, channel, from_member as "from", to_member as "to", at, kind, body, reply_to
    from public.chat_messages;
grant select on public.chat_envelope to authenticated;
grant select, insert, update, delete on public.team_members, public.chat_channels, public.chat_members, public.chat_messages, public.chat_reads to authenticated;

create or replace function public.chat_send(
  p_channel text, p_from text, p_to text default null,
  p_kind text default 'message', p_body text default '', p_reply_to uuid default null)
returns jsonb language plpgsql security definer set search_path = public as $$
declare r public.chat_messages;
begin
  if auth.uid() is null then raise exception 'sign in first'; end if;
  insert into public.chat_messages(channel, from_member, to_member, kind, body, reply_to)
    values (p_channel, p_from, p_to, coalesce(p_kind, 'message'), p_body, p_reply_to)
    returning * into r;
  return jsonb_build_object('id', r.id, 'channel', r.channel, 'from', r.from_member,
    'to', r.to_member, 'at', r.at, 'kind', r.kind, 'body', r.body, 'reply_to', r.reply_to);
end $$;
create or replace function public.chat_mark_read(p_channel text, p_member text)
returns void language sql security definer set search_path = public as $$
  insert into public.chat_reads(channel, member, last_read_at)
  values (p_channel, p_member, now())
  on conflict (channel, member) do update set last_read_at = now();
$$;
create or replace function public.chat_unread(p_member text)
returns table(channel text, unread bigint) language sql security definer set search_path = public as $$
  select c.id as channel,
         count(m.id) filter (where m.from_member <> p_member
           and m.at > coalesce(r.last_read_at, 'epoch'::timestamptz)) as unread
    from public.chat_channels c
    left join public.chat_reads r on r.channel = c.id and r.member = p_member
    left join public.chat_messages m on m.channel = c.id
   group by c.id, r.last_read_at
   order by c.id;
$$;
grant execute on function public.chat_send(text, text, text, text, text, uuid) to authenticated;
grant execute on function public.chat_mark_read(text, text) to authenticated;
grant execute on function public.chat_unread(text) to authenticated;
