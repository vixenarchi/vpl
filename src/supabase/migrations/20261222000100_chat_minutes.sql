-- CHAT-09: a room's project, its draft requirements, and one minutes record.
create table if not exists public.chat_room_projects (
  channel text primary key references public.chat_channels(id) on delete cascade,
  project_id uuid not null references public.vr_projects(id) on delete cascade,
  set_at timestamptz not null default now()
);
create table if not exists public.chat_minutes (
  id uuid primary key default gen_random_uuid(),
  channel text not null references public.chat_channels(id) on delete cascade,
  project_id uuid not null references public.vr_projects(id) on delete cascade,
  span_id uuid not null references public.chat_recording_spans(id) on delete cascade,
  started_at timestamptz not null,
  ended_at timestamptz not null,
  recipients text[] not null default '{}',
  draft_refs jsonb not null default '[]'::jsonb,
  not_captured text not null default '',
  created_at timestamptz not null default now(),
  sent_at timestamptz,
  send_error text
);
alter table public.chat_room_projects enable row level security;
alter table public.chat_minutes enable row level security;
do $$ declare t text; begin
  foreach t in array array['chat_room_projects','chat_minutes'] loop
    execute format('drop policy if exists %I on public.%I', t || '_team', t);
    execute format('create policy %I on public.%I for all to authenticated using (true) with check (true)', t || '_team', t);
  end loop;
end $$;
grant select, insert, update, delete on public.chat_room_projects, public.chat_minutes to authenticated;

create or replace function public.chat_recording_toggle(p_channel text, p_on boolean)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  actor text := coalesce(auth.jwt()->>'email', '');
  actor_role text;
  project uuid;
  r public.chat_recording;
  sp public.chat_recording_spans;
  prev_end timestamptz;
  gap text;
  drafts jsonb := '[]'::jsonb;
  made_id uuid;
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
    select project_id into project from public.chat_room_projects where channel = p_channel;
    if project is null then raise exception 'no project for this room'; end if;
    insert into public.chat_recording(channel, enabled, changed_by, changed_at)
      values (p_channel, true, actor, now())
      on conflict (channel) do update set enabled = true, changed_by = actor, changed_at = now();
    if not exists (select 1 from public.chat_recording_spans where channel = p_channel and ended_at is null) then
      insert into public.chat_recording_spans(channel, started_by) values (p_channel, actor);
    end if;
  else
    update public.chat_recording_spans
       set ended_at = now(), ended_by = actor
     where channel = p_channel and ended_at is null
     returning * into sp;
    insert into public.chat_recording(channel, enabled, changed_by, changed_at)
      values (p_channel, false, actor, now())
      on conflict (channel) do update set enabled = false, changed_by = actor, changed_at = now();

    if sp.id is not null then
      select project_id into project from public.chat_room_projects where channel = p_channel;
      if project is not null then
        select max(ended_at) into prev_end
          from public.chat_recording_spans
         where channel = p_channel and ended_at < sp.started_at;
        gap := case when prev_end is null
          then 'There is no earlier recorded span; everything before ' || sp.started_at || ' was not captured.'
          else 'The room was off from ' || prev_end || ' to ' || sp.started_at || '; messages in that gap are not in this summary.' end;

        with candidates as (
          select m.id, m.from_member, m.at, trim(s) as sentence
            from public.chat_messages m
            cross join lateral regexp_split_to_table(m.body, '[.!?\n]+') as s
           where m.channel = p_channel
             and m.at >= sp.started_at and m.at < sp.ended_at
             and length(trim(s)) > 10
             and s ~* '(mora|treba|zahtjev|ne smije|dodati|popraviti|želimo|zelimo|need|must|should|required|shall|want)'
        ), numbered as (
          select *, row_number() over (order by at, id) as n from candidates
        ), inserted as (
          insert into public.vr_reqs(project_id, user_id, ref, kind, title, statement, detail, status, source, pos)
          select project,
                 (select user_id from public.vr_projects where id = project),
                 'CHAT-' || to_char(now(), 'YYYYMMDD-HH24MISS') || '-' || lpad(n::text, 2, '0'),
                 'requirement', left(sentence, 80), sentence,
                 'Captured from #' || p_channel || ' by ' || from_member || ' at ' || at ||
                 ' (message ' || id || '); quote: "' || sentence || '"',
                 'draft', 'chat:' || p_channel, n
            from numbered
          returning id, ref, statement, created_at
        )
        select coalesce(jsonb_agg(jsonb_build_object(
                 'id', id, 'ref', ref, 'statement', statement, 'created_at', created_at
               )), '[]'::jsonb)
          into drafts from inserted;

        insert into public.chat_minutes(channel, project_id, span_id, started_at, ended_at,
                 recipients, draft_refs, not_captured)
          values (p_channel, project, sp.id, sp.started_at, sp.ended_at,
                  coalesce((select array_agg(cm.member)
                     from public.chat_members cm
                     join public.team_members tm on tm.member = cm.member
                    where cm.channel = p_channel and tm.role <> 'agent'), '{}'),
                  drafts, gap)
          returning id into made_id;
      end if;
    end if;
  end if;

  select * into r from public.chat_recording where channel = p_channel;
  return jsonb_build_object(
    'channel', r.channel, 'enabled', r.enabled,
    'changed_by', r.changed_by, 'changed_at', r.changed_at,
    'started_at', (select started_at from public.chat_recording_spans
                    where channel = p_channel and ended_at is null
                    order by started_at desc limit 1),
    'minutes_id', made_id,
    'draft_count', jsonb_array_length(drafts)
  );
end $$;
grant execute on function public.chat_recording_toggle(text, boolean) to authenticated;
