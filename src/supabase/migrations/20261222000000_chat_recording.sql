-- CHAT-08: a recording switch for a room, visible to everyone.
-- The interval, not a client flag, decides what belongs to the minutes.
create table if not exists public.chat_recording (
  channel text primary key references public.chat_channels(id) on delete cascade,
  enabled boolean not null default false,
  changed_by text,
  changed_at timestamptz not null default now()
);

create table if not exists public.chat_recording_spans (
  id uuid primary key default gen_random_uuid(),
  channel text not null references public.chat_channels(id) on delete cascade,
  started_at timestamptz not null default now(),
  ended_at timestamptz,
  started_by text not null,
  ended_by text
);

create index if not exists chat_recording_spans_channel_at
  on public.chat_recording_spans(channel, started_at desc);

alter table public.chat_recording enable row level security;
alter table public.chat_recording_spans enable row level security;
do $$ declare t text; begin
  foreach t in array array['chat_recording','chat_recording_spans'] loop
    execute format('drop policy if exists %I on public.%I', t || '_team', t);
    execute format('create policy %I on public.%I for all to authenticated using (true) with check (true)', t || '_team', t);
  end loop;
end $$;
grant select, insert, update, delete on public.chat_recording, public.chat_recording_spans to authenticated;

create or replace function public.chat_recording_toggle(p_channel text, p_on boolean)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  actor text := coalesce(auth.jwt()->>'email', '');
  actor_role text;
  r public.chat_recording;
begin
  if auth.uid() is null then raise exception 'sign in first'; end if;
  select role into actor_role from public.team_members where member = actor;
  if actor_role is null then raise exception 'not a team member'; end if;
  if not exists (select 1 from public.chat_members where channel = p_channel and member = actor) then
    raise exception 'not a member of this channel';
  end if;
  if p_on and actor_role = 'agent' then
    raise exception 'an agent may ask, but may not start the minutes';
  end if;

  if p_on then
    insert into public.chat_recording(channel, enabled, changed_by, changed_at)
      values (p_channel, true, actor, now())
      on conflict (channel) do update set enabled = true, changed_by = actor, changed_at = now();
    if not exists (
      select 1 from public.chat_recording_spans
       where channel = p_channel and ended_at is null
    ) then
      insert into public.chat_recording_spans(channel, started_by)
        values (p_channel, actor);
    end if;
  else
    update public.chat_recording_spans
       set ended_at = now(), ended_by = actor
     where channel = p_channel and ended_at is null;
    insert into public.chat_recording(channel, enabled, changed_by, changed_at)
      values (p_channel, false, actor, now())
      on conflict (channel) do update set enabled = false, changed_by = actor, changed_at = now();
  end if;

  select * into r from public.chat_recording where channel = p_channel;
  return jsonb_build_object(
    'channel', r.channel, 'enabled', r.enabled,
    'changed_by', r.changed_by, 'changed_at', r.changed_at,
    'started_at', (select started_at from public.chat_recording_spans
                    where channel = p_channel and ended_at is null
                    order by started_at desc limit 1));
end $$;
grant execute on function public.chat_recording_toggle(text, boolean) to authenticated;

create or replace function public.chat_recording_state(p_channel text)
returns jsonb language sql security definer set search_path = public as $$
  select coalesce(
    (select jsonb_build_object(
       'channel', c.id, 'enabled', coalesce(r.enabled, false),
       'changed_by', r.changed_by, 'changed_at', r.changed_at,
       'started_at', (select started_at from public.chat_recording_spans s
                       where s.channel = c.id and s.ended_at is null
                       order by s.started_at desc limit 1))
       from public.chat_channels c
       left join public.chat_recording r on r.channel = c.id
      where c.id = p_channel),
    jsonb_build_object('channel', p_channel, 'enabled', false));
$$;
grant execute on function public.chat_recording_state(text) to authenticated;

-- The transcript is the union of the recorded spans, never the whole channel.
create or replace function public.chat_recording_read(p_channel text)
returns table(id uuid, from_member text, at timestamptz, body text, span_id uuid)
language sql security definer set search_path = public as $$
  select m.id, m.from_member, m.at, m.body, s.id
    from public.chat_messages m
    join public.chat_recording_spans s
      on s.channel = m.channel
     and m.at >= s.started_at
     and m.at < coalesce(s.ended_at, now())
   where m.channel = p_channel
   order by m.at asc;
$$;
grant execute on function public.chat_recording_read(text) to authenticated;
