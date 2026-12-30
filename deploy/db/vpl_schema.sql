--
-- PostgreSQL database dump
--


-- Dumped from database version 17.12
-- Dumped by pg_dump version 17.12 (Debian 17.12-1.pgdg13+1)

SET statement_timeout = 0;
SET lock_timeout = 0;
SET idle_in_transaction_session_timeout = 0;
SET transaction_timeout = 0;
SET client_encoding = 'UTF8';
SET standard_conforming_strings = on;
SELECT pg_catalog.set_config('search_path', '', false);
SET check_function_bodies = false;
SET xmloption = content;
SET client_min_messages = warning;
SET row_security = off;

--
-- Name: public; Type: SCHEMA; Schema: -; Owner: pg_database_owner
--



--
-- Name: SCHEMA public; Type: COMMENT; Schema: -; Owner: pg_database_owner
--

COMMENT ON SCHEMA public IS 'standard public schema';


--
-- Name: app_role; Type: TYPE; Schema: public; Owner: postgres
--

CREATE TYPE public.app_role AS ENUM (
    'admin',
    'editor',
    'user'
);


ALTER TYPE public.app_role OWNER TO postgres;

--
-- Name: chat_can_read(text); Type: FUNCTION; Schema: public; Owner: postgres
--

CREATE FUNCTION public.chat_can_read(p_channel text) RETURNS boolean
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
  select exists (
    select 1
      from public.chat_members cm
      join public.team_members tm on tm.member = cm.member
     where cm.channel = p_channel
       and cm.member = coalesce(auth.jwt()->>'email','')
       and (tm.role <> 'agent'
            or p_channel = 'team'
            or p_channel = case cm.member
                 when 'lab@vpl.local' then 'lab'
                 when 'swarmlab@vpl.local' then 'lab'
                 when 'eva-agent@vpl.local' then 'host'
                 when 'particle1@vpl.local' then 'particle1'
                 when 'erp@terg.hr' then 'erp'
                 else split_part(cm.member,'@',1) end)
  );
$$;


ALTER FUNCTION public.chat_can_read(p_channel text) OWNER TO postgres;

--
-- Name: chat_embedding_upsert(uuid, text, text, text, text); Type: FUNCTION; Schema: public; Owner: postgres
--

CREATE FUNCTION public.chat_embedding_upsert(p_message_id uuid, p_channel text, p_model text, p_text text, p_embedding text) RETURNS void
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
begin
  insert into public.chat_embeddings(message_id, channel, model, text, embedding)
  values (p_message_id, p_channel, p_model, p_text, p_embedding::vector)
  on conflict (message_id, model, chunk_no) do update
    set text = excluded.text, embedding = excluded.embedding, created_at = now();
end $$;


ALTER FUNCTION public.chat_embedding_upsert(p_message_id uuid, p_channel text, p_model text, p_text text, p_embedding text) OWNER TO postgres;

--
-- Name: chat_ingest_save(text, jsonb); Type: FUNCTION; Schema: public; Owner: postgres
--

CREATE FUNCTION public.chat_ingest_save(p_channel text, p_items jsonb) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
declare
  actor text := coalesce(auth.jwt()->>'email', '');
  vr_project uuid;
  vi_project uuid;
  n int := 0;
  it jsonb;
  made jsonb := '[]'::jsonb;
  rr public.vr_reqs;
  ri public.vi_ideas;
begin
  if auth.uid() is null then raise exception 'sign in first'; end if;
  if not exists (select 1 from public.chat_members where channel = p_channel and member = actor) then
    raise exception 'not a member of this channel';
  end if;
  select project_id, vi_project_id into vr_project, vi_project
    from public.chat_room_projects where channel = p_channel;
  if vr_project is null then raise exception 'no project for this room'; end if;
  for it in select * from jsonb_array_elements(coalesce(p_items, '[]'::jsonb)) loop
    if length(trim(coalesce(it->>'statement', ''))) < 4 then continue; end if;
    n := n + 1;
    if coalesce(it->>'kind','requirement') = 'idea' then
      if vi_project is null then raise exception 'no ideas project for this room'; end if;
      insert into public.vi_ideas(project_id,user_id,text,stage,reason,position)
      values (vi_project, (select user_id from public.vi_projects where id = vi_project),
        trim(it->>'statement'), 'ideation',
        'Parsed from chat attachment; quote: "'||coalesce(it->>'quote','')||'"; location: '||coalesce(it->>'location','')||'; source: '||coalesce(it->>'source','')||'; sha256: '||coalesce(it->>'hash',''), n) returning * into ri;
      made := made || jsonb_build_array(jsonb_build_object('id',ri.id,'kind','idea','text',ri.text));
    else
      insert into public.vr_reqs(project_id,user_id,ref,kind,title,statement,detail,status,source,pos)
      values (vr_project, (select user_id from public.vr_projects where id = vr_project),
        'ING-'||to_char(now(),'YYYYMMDD-HH24MISS')||'-'||lpad(n::text,2,'0'),
        'requirement', left(trim(it->>'statement'),80), trim(it->>'statement'),
        'Parsed from chat attachment; quote: "'||coalesce(it->>'quote','')||'"; location: '||
        coalesce(it->>'location','')||'; source: '||coalesce(it->>'source','')||'; sha256: '||coalesce(it->>'hash',''),
        'draft','chat-ingest:'||p_channel,n) returning * into rr;
      made := made || jsonb_build_array(jsonb_build_object('id',rr.id,'kind','requirement','ref',rr.ref,'statement',rr.statement));
    end if;
  end loop;
  return jsonb_build_object('projects',jsonb_build_object('vr',vr_project,'vi',vi_project),'rows',made);
end $$;


ALTER FUNCTION public.chat_ingest_save(p_channel text, p_items jsonb) OWNER TO postgres;

--
-- Name: chat_mark_read(text, text); Type: FUNCTION; Schema: public; Owner: postgres
--

CREATE FUNCTION public.chat_mark_read(p_channel text, p_member text) RETURNS void
    LANGUAGE sql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$ insert into public.chat_reads(channel, member, last_read_at) values (p_channel, p_member, now()) on conflict (channel, member) do update set last_read_at = now(); $$;


ALTER FUNCTION public.chat_mark_read(p_channel text, p_member text) OWNER TO postgres;

--
-- Name: chat_notify_app_event(); Type: FUNCTION; Schema: public; Owner: postgres
--

CREATE FUNCTION public.chat_notify_app_event() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
declare
  actor text := lower(coalesce(auth.jwt() ->> 'email', ''));
  line text;
begin
  if actor = '' or actor in ('vpl-agent@terg.hr', 'terg.tester@gmail.com')
     or not exists (select 1 from public.team_members where member = actor) then
    return new;
  end if;
  if tg_table_name = 'vr_reqs' then
    line := 'vr: new requirement ' || coalesce(nullif(new.ref, ''), '(no ref)')
      || ' — ' || left(coalesce(nullif(new.title, ''), nullif(new.statement, ''), 'untitled'), 180);
  elsif tg_table_name = 'vn_notes' then
    line := 'vn: note "' || left(coalesce(nullif(new.title, ''), 'untitled'), 100) || '"'
      || case when coalesce(new.is_public, false) then ' published' else ' written' end;
  else
    return new;
  end if;
  insert into public.chat_messages(channel, from_member, kind, body, transport)
    values ('team', actor, 'event', line, 'app');
  return new;
end $$;


ALTER FUNCTION public.chat_notify_app_event() OWNER TO postgres;

--
-- Name: chat_recording_read(text); Type: FUNCTION; Schema: public; Owner: postgres
--

CREATE FUNCTION public.chat_recording_read(p_channel text) RETURNS TABLE(id uuid, from_member text, at timestamp with time zone, body text, span_id uuid, row_kind text, gap_start timestamp with time zone, gap_end timestamp with time zone)
    LANGUAGE sql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
  with spans as (
    select s.id, s.started_at, s.ended_at,
           lag(s.ended_at) over (order by s.started_at) as prev_end
      from public.chat_recording_spans s
     where s.channel = p_channel
  ), msgs as (
    select m.id, m.from_member, m.at, m.body, s.id as span_id,
           'message'::text as row_kind, s.prev_end as gap_start, s.started_at as gap_end,
           m.at as order_at
      from public.chat_messages m
      join spans s on s.id = (
        select s2.id from spans s2
         where s2.started_at <= m.at and m.at < coalesce(s2.ended_at, now())
         order by s2.started_at desc limit 1)
     where m.channel = p_channel
  ), gaps as (
    select null::uuid as id, null::text as from_member, s.started_at as at,
           'Recording was off from ' || s.prev_end || ' to ' || s.started_at || '.' as body,
           null::uuid as span_id, 'gap'::text as row_kind,
           s.prev_end as gap_start, s.started_at as gap_end, s.started_at as order_at
      from spans s
     where s.prev_end is not null and s.prev_end < s.started_at
  )
  select id, from_member, at, body, span_id, row_kind, gap_start, gap_end
    from (select * from msgs union all select * from gaps) x
   order by order_at, row_kind desc;
$$;


ALTER FUNCTION public.chat_recording_read(p_channel text) OWNER TO postgres;

--
-- Name: chat_recording_state(text); Type: FUNCTION; Schema: public; Owner: postgres
--

CREATE FUNCTION public.chat_recording_state(p_channel text) RETURNS jsonb
    LANGUAGE sql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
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


ALTER FUNCTION public.chat_recording_state(p_channel text) OWNER TO postgres;

--
-- Name: chat_recording_toggle(text, boolean); Type: FUNCTION; Schema: public; Owner: postgres
--

CREATE FUNCTION public.chat_recording_toggle(p_channel text, p_on boolean) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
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


ALTER FUNCTION public.chat_recording_toggle(p_channel text, p_on boolean) OWNER TO postgres;

--
-- Name: chat_search(public.vector, text, text, integer); Type: FUNCTION; Schema: public; Owner: postgres
--

CREATE FUNCTION public.chat_search(p_embedding public.vector, p_query text DEFAULT ''::text, p_channel text DEFAULT NULL::text, p_limit integer DEFAULT 10) RETURNS TABLE(message_id uuid, channel text, at timestamp with time zone, from_member text, body text, score double precision)
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
  select m.id, m.channel, m.at, m.from_member, m.body,
         (1 - (e.embedding <=> p_embedding))::double precision as score
    from public.chat_embeddings e
    join public.chat_messages m on m.id = e.message_id
   where (p_channel is null or m.channel = p_channel)
     and e.model = 'granite-embedding'
     and public.chat_can_read(m.channel)
   order by e.embedding <=> p_embedding
   limit greatest(1, least(coalesce(p_limit, 10), 50));
$$;


ALTER FUNCTION public.chat_search(p_embedding public.vector, p_query text, p_channel text, p_limit integer) OWNER TO postgres;

--
-- Name: chat_search_text(text, text, text, integer); Type: FUNCTION; Schema: public; Owner: postgres
--

CREATE FUNCTION public.chat_search_text(p_embedding text, p_query text DEFAULT ''::text, p_channel text DEFAULT NULL::text, p_limit integer DEFAULT 10) RETURNS TABLE(message_id uuid, channel text, at timestamp with time zone, from_member text, body text, score double precision)
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
  select m.id, m.channel, m.at, m.from_member, m.body,
         (1 - (e.embedding <=> p_embedding::vector))::double precision as score
    from public.chat_embeddings e
    join public.chat_messages m on m.id = e.message_id
   where (p_channel is null or m.channel = p_channel)
     and e.model = 'granite-embedding'
     and public.chat_can_read(m.channel)
   order by e.embedding <=> p_embedding::vector
   limit greatest(1, least(coalesce(p_limit, 10), 50));
$$;


ALTER FUNCTION public.chat_search_text(p_embedding text, p_query text, p_channel text, p_limit integer) OWNER TO postgres;

--
-- Name: chat_send(text, text, text, text, text, uuid); Type: FUNCTION; Schema: public; Owner: postgres
--

CREATE FUNCTION public.chat_send(p_channel text, p_from text, p_to text DEFAULT NULL::text, p_kind text DEFAULT 'message'::text, p_body text DEFAULT ''::text, p_reply_to uuid DEFAULT NULL::uuid) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
declare r public.chat_messages;
  actor text := coalesce(auth.jwt()->>'email','');
  actor_role text;
  home text;
begin
  if auth.uid() is null then raise exception 'sign in first'; end if;
  select role into actor_role from public.team_members where member = actor;
  if actor_role = 'agent' then
    home := case actor
      when 'lab@vpl.local' then 'lab'
      when 'swarmlab@vpl.local' then 'lab'
      when 'eva-agent@vpl.local' then 'host'
      when 'particle1@vpl.local' then 'particle1'
      when 'erp@terg.hr' then 'erp'
      else split_part(actor,'@',1) end;
    if p_channel not in ('team', home) and not exists (
      select 1 from public.chat_members where channel = p_channel and member = actor
    ) then
      raise exception 'an agent may write only to #team, its own channel, or a channel it is a member of; a reply in #% would be lost', p_channel;
    end if;
  end if;
  insert into public.chat_messages(channel, from_member, to_member, kind, body, reply_to)
    values (p_channel, p_from, p_to, coalesce(p_kind, 'message'), p_body, p_reply_to)
    returning * into r;
  return jsonb_build_object('id', r.id, 'channel', r.channel, 'from', r.from_member,
    'to', r.to_member, 'at', r.at, 'kind', r.kind, 'body', r.body, 'reply_to', r.reply_to);
end $$;


ALTER FUNCTION public.chat_send(p_channel text, p_from text, p_to text, p_kind text, p_body text, p_reply_to uuid) OWNER TO postgres;

--
-- Name: chat_text_search(text, text, integer); Type: FUNCTION; Schema: public; Owner: postgres
--

CREATE FUNCTION public.chat_text_search(p_query text, p_channel text DEFAULT NULL::text, p_limit integer DEFAULT 10) RETURNS TABLE(message_id uuid, channel text, at timestamp with time zone, from_member text, body text, score double precision)
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
  select m.id, m.channel, m.at, m.from_member, m.body,
         similarity(m.body, coalesce(p_query,''))::double precision as score
    from public.chat_messages m
   where (p_channel is null or m.channel = p_channel)
     and public.chat_can_read(m.channel)
     and m.body ilike '%' || coalesce(p_query,'') || '%'
   order by similarity(m.body, coalesce(p_query,'')) desc, m.at desc
   limit greatest(1, least(coalesce(p_limit, 10), 50));
$$;


ALTER FUNCTION public.chat_text_search(p_query text, p_channel text, p_limit integer) OWNER TO postgres;

--
-- Name: chat_unread(text); Type: FUNCTION; Schema: public; Owner: postgres
--

CREATE FUNCTION public.chat_unread(p_member text) RETURNS TABLE(channel text, unread bigint)
    LANGUAGE sql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$ select c.id as channel, count(m.id) filter (where m.from_member <> p_member and m.at > coalesce(r.last_read_at, 'epoch'::timestamptz)) as unread from public.chat_channels c left join public.chat_reads r on r.channel = c.id and r.member = p_member left join public.chat_messages m on m.channel = c.id group by c.id, r.last_read_at order by c.id; $$;


ALTER FUNCTION public.chat_unread(p_member text) OWNER TO postgres;

--
-- Name: client_config(); Type: FUNCTION; Schema: public; Owner: postgres
--

CREATE FUNCTION public.client_config() RETURNS jsonb
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
  with me as (select public.current_client_id() as id),
  s as (select cs.*, f.config, f.label from public.client_settings cs
        join public.factory_versions f on f.version = cs.factory_version
        where cs.client_id = (select id from me)),
  rules as (select jsonb_agg(jsonb_build_object('kind', l.kind, 'key', l.key, 'value', l.value,
                                                 'evidence', l.evidence) order by l.kind, l.key) as r
            from public.client_layers l
            where l.client_id = (select id from me) and l.enabled and (select layer_enabled from s))
  select jsonb_build_object(
    'client_id', (select id from me),
    'factory_version', (select factory_version from s),
    'factory_label', (select label from s),
    'factory_config', (select config from s),
    'layer_enabled', (select layer_enabled from s),
    'rules', coalesce((select r from rules), '[]'::jsonb)
  );
$$;


ALTER FUNCTION public.client_config() OWNER TO postgres;

--
-- Name: client_layer_toggle(boolean); Type: FUNCTION; Schema: public; Owner: postgres
--

CREATE FUNCTION public.client_layer_toggle(p_on boolean) RETURNS boolean
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
declare cid uuid := public.current_client_id();
begin
  if cid is null then raise exception 'no client for this request' using errcode = '42501'; end if;
  update public.client_settings set layer_enabled = p_on, updated_at = now() where client_id = cid;
  return p_on;
end $$;


ALTER FUNCTION public.client_layer_toggle(p_on boolean) OWNER TO postgres;

--
-- Name: current_client_id(); Type: FUNCTION; Schema: public; Owner: postgres
--

CREATE FUNCTION public.current_client_id() RETURNS uuid
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
  select coalesce(
    nullif(auth.jwt() ->> 'client_id', '')::uuid,
    (select cm.client_id from public.client_members cm
      where lower(cm.email) = lower(coalesce(auth.jwt() ->> 'email', ''))
      limit 1)
  );
$$;


ALTER FUNCTION public.current_client_id() OWNER TO postgres;

--
-- Name: edit_lock(text, uuid, text); Type: FUNCTION; Schema: public; Owner: postgres
--

CREATE FUNCTION public.edit_lock(p_entity text, p_id uuid, p_holder text) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$ declare r public.edit_locks; begin if auth.uid() is null then return jsonb_build_object('locked', true, 'reason', 'sign in'); end if; insert into public.edit_locks(entity, entity_id, holder, until) values (p_entity, p_id, p_holder, now() + interval '30 seconds') on conflict (entity, entity_id) do nothing; select * into r from public.edit_locks where entity = p_entity and entity_id = p_id; if r.holder <> p_holder and r.until > now() then return jsonb_build_object('locked', true, 'holder', r.holder, 'until', r.until); end if; update public.edit_locks set holder = p_holder, until = now() + interval '30 seconds' where entity = p_entity and entity_id = p_id; return jsonb_build_object('locked', false, 'holder', p_holder); end $$;


ALTER FUNCTION public.edit_lock(p_entity text, p_id uuid, p_holder text) OWNER TO postgres;

--
-- Name: edit_unlock(text, uuid, text); Type: FUNCTION; Schema: public; Owner: postgres
--

CREATE FUNCTION public.edit_unlock(p_entity text, p_id uuid, p_holder text) RETURNS void
    LANGUAGE sql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$ delete from public.edit_locks where entity = p_entity and entity_id = p_id and holder = p_holder; $$;


ALTER FUNCTION public.edit_unlock(p_entity text, p_id uuid, p_holder text) OWNER TO postgres;

--
-- Name: grant_terg_domain_admin(); Type: FUNCTION; Schema: public; Owner: postgres
--

CREATE FUNCTION public.grant_terg_domain_admin() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
begin
  if new.email is not null
     and new.email_confirmed_at is not null
     and lower(new.email) like '%@terg.hr' then
    insert into public.user_roles (user_id, role)
    values (new.id, 'admin')
    on conflict (user_id, role) do nothing;
  end if;
  return new;
end;
$$;


ALTER FUNCTION public.grant_terg_domain_admin() OWNER TO postgres;

--
-- Name: has_role(uuid, public.app_role); Type: FUNCTION; Schema: public; Owner: postgres
--

CREATE FUNCTION public.has_role(_user_id uuid, _role public.app_role) RETURNS boolean
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
  select exists (
    select 1 from public.user_roles
    where user_id = _user_id and role = _role
  )
$$;


ALTER FUNCTION public.has_role(_user_id uuid, _role public.app_role) OWNER TO postgres;

--
-- Name: is_team_owner(); Type: FUNCTION; Schema: public; Owner: postgres
--

CREATE FUNCTION public.is_team_owner() RETURNS boolean
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
  select exists (select 1 from public.team_members
                  where lower(member) = lower(auth.jwt() ->> 'email')
                    and role = 'owner');
$$;


ALTER FUNCTION public.is_team_owner() OWNER TO postgres;

--
-- Name: rls_auto_enable(); Type: FUNCTION; Schema: public; Owner: postgres
--

CREATE FUNCTION public.rls_auto_enable() RETURNS event_trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'pg_catalog'
    AS $$
DECLARE
  cmd record;
  tbl name;
BEGIN
  FOR cmd IN
    SELECT *
    FROM pg_event_trigger_ddl_commands()
    WHERE command_tag IN ('CREATE TABLE', 'CREATE TABLE AS', 'SELECT INTO')
      AND object_type IN ('table','partitioned table')
  LOOP
     IF cmd.schema_name IS NOT NULL AND cmd.schema_name IN ('public') AND cmd.schema_name NOT IN ('pg_catalog','information_schema') AND cmd.schema_name NOT LIKE 'pg_toast%' AND cmd.schema_name NOT LIKE 'pg_temp%' THEN
      BEGIN
        SELECT c.relname INTO tbl FROM pg_catalog.pg_class c WHERE c.oid = cmd.objid;
        EXECUTE format('alter table if exists %I.%I enable row level security', cmd.schema_name, tbl);
        RAISE LOG 'rls_auto_enable: enabled RLS on %', cmd.object_identity;
      EXCEPTION
        WHEN OTHERS THEN
          RAISE LOG 'rls_auto_enable: failed to enable RLS on %', cmd.object_identity;
      END;
     ELSE
        RAISE LOG 'rls_auto_enable: skip % (either system schema or not in enforced list: %.)', cmd.object_identity, cmd.schema_name;
     END IF;
  END LOOP;
END;
$$;


ALTER FUNCTION public.rls_auto_enable() OWNER TO postgres;

--
-- Name: set_posts_updated_at(); Type: FUNCTION; Schema: public; Owner: postgres
--

CREATE FUNCTION public.set_posts_updated_at() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
begin
  new.updated_at := now();
  if new.status not in ('draft', 'published') then
    raise exception 'Invalid post status: %', new.status;
  end if;
  if new.status = 'published' and new.published_at is null then
    new.published_at := now();
  end if;
  return new;
end;
$$;


ALTER FUNCTION public.set_posts_updated_at() OWNER TO postgres;

--
-- Name: touch_updated_at(); Type: FUNCTION; Schema: public; Owner: postgres
--

CREATE FUNCTION public.touch_updated_at() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
begin
  new.updated_at = now();
  return new;
end $$;


ALTER FUNCTION public.touch_updated_at() OWNER TO postgres;

--
-- Name: va_a_finished_job_is_a_record(); Type: FUNCTION; Schema: public; Owner: postgres
--

CREATE FUNCTION public.va_a_finished_job_is_a_record() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
declare
  mine boolean;
begin
  if old.status not in ('done', 'failed') then
    return new;
  end if;

  select p.user_id = auth.uid() into mine
    from public.va_projects p
   where p.id = new.project_id;

  if coalesce(mine, false) then
    return new;
  end if;

  if new.report     is distinct from old.report
     or new.files    is distinct from old.files
     or new.status   is distinct from old.status
     or new.started_at is distinct from old.started_at then
    raise exception 'this job is finished: only its owner can change the report, the files or the status'
      using errcode = '42501',
            hint = 'ask the owner to open it again, or copy it to your own account';
  end if;

  return new;
end $$;


ALTER FUNCTION public.va_a_finished_job_is_a_record() OWNER TO postgres;

--
-- Name: va_can_edit(uuid); Type: FUNCTION; Schema: public; Owner: postgres
--

CREATE FUNCTION public.va_can_edit(p_project uuid) RETURNS boolean
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
  select exists (
    select 1 from public.va_projects p
     where p.id = p_project
       and (p.user_id = auth.uid()
            or public.va_share_role(p.id, lower(coalesce(auth.jwt() ->> 'email', ''))) = 'edit'));
$$;


ALTER FUNCTION public.va_can_edit(p_project uuid) OWNER TO postgres;

--
-- Name: va_can_read(uuid); Type: FUNCTION; Schema: public; Owner: postgres
--

CREATE FUNCTION public.va_can_read(p_project uuid) RETURNS boolean
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
  select exists (
    select 1 from public.va_projects p
     where p.id = p_project
       and (p.user_id = auth.uid()
            or public.va_share_role(p.id, lower(coalesce(auth.jwt() ->> 'email', ''))) is not null));
$$;


ALTER FUNCTION public.va_can_read(p_project uuid) OWNER TO postgres;

--
-- Name: va_decisions_are_the_owners(); Type: FUNCTION; Schema: public; Owner: postgres
--

CREATE FUNCTION public.va_decisions_are_the_owners() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
begin
  if exists (select 1 from public.va_projects p
              where p.id = new.id and p.user_id = auth.uid()) then
    return new;
  end if;
  if new.title is distinct from old.title or new.template is distinct from old.template then
    raise exception 'only the owner renames the job or changes its template'
      using errcode = 'check_violation';
  end if;
  return new;
end;
$$;


ALTER FUNCTION public.va_decisions_are_the_owners() OWNER TO postgres;

--
-- Name: va_is_owner(uuid); Type: FUNCTION; Schema: public; Owner: postgres
--

CREATE FUNCTION public.va_is_owner(p_project uuid) RETURNS boolean
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
  select exists (
    select 1 from public.va_projects p
     where p.id = p_project
       and p.user_id = auth.uid()
  );
$$;


ALTER FUNCTION public.va_is_owner(p_project uuid) OWNER TO postgres;

--
-- Name: va_jobs_guard(); Type: FUNCTION; Schema: public; Owner: postgres
--

CREATE FUNCTION public.va_jobs_guard() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
begin
  if auth.uid() is null then return new; end if;          -- service role / worker with its own token
  if public.va_is_owner(old.project_id) then return new; end if;
  if new.project_id is distinct from old.project_id
     or new.user_id   is distinct from old.user_id
     or new.template  is distinct from old.template
     or new.note      is distinct from old.note
     or new.task      is distinct from old.task
     or new.path      is distinct from old.path
  then
    raise exception 'the work of a job belongs to the person who handed it over'
      using errcode = 'insufficient_privilege';
  end if;
  return new;
end;
$$;


ALTER FUNCTION public.va_jobs_guard() OWNER TO postgres;

--
-- Name: va_path_project(text); Type: FUNCTION; Schema: public; Owner: postgres
--

CREATE FUNCTION public.va_path_project(object_name text) RETURNS uuid
    LANGUAGE plpgsql STABLE
    SET search_path TO 'public'
    AS $$
begin
  return (split_part(object_name, '/', 1))::uuid;
exception when others then
  return null;
end;
$$;


ALTER FUNCTION public.va_path_project(object_name text) OWNER TO postgres;

--
-- Name: va_read_share(text); Type: FUNCTION; Schema: public; Owner: postgres
--

CREATE FUNCTION public.va_read_share(p_code text) RETURNS jsonb
    LANGUAGE plpgsql STABLE SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
declare
  p public.va_projects;
begin
  select * into p from public.va_projects q
    join public.va_shares s on s.project_id = q.id
   where s.code = p_code and s.code is not null;
  if p.id is null then return null; end if;

  return jsonb_build_object(
    'project', jsonb_build_object(
      'id', p.id, 'title', p.title, 'brief', p.brief, 'template', p.template,
      'created_at', p.created_at, 'updated_at', p.updated_at),
    'artifacts', coalesce((select jsonb_agg(
        jsonb_build_object('id', a.id, 'kind', a.kind, 'title', a.title, 'text', a.text,
                           'file_name', a.file_name, 'file_size', a.file_size, 'pos', a.pos)
        order by a.pos, a.created_at) from public.va_artifacts a
        where a.project_id = p.id and a.deleted_at is null), '[]'::jsonb),
    'outputs', coalesce((select jsonb_agg(
        jsonb_build_object('id', o.id, 'kind', o.kind, 'title', o.title, 'body', o.body,
                           'pos', o.pos, 'created_at', o.created_at)
        order by o.created_at desc) from public.va_outputs o
        where o.project_id = p.id and o.deleted_at is null), '[]'::jsonb)
  );
end;
$$;


ALTER FUNCTION public.va_read_share(p_code text) OWNER TO postgres;

--
-- Name: FUNCTION va_read_share(p_code text); Type: COMMENT; Schema: public; Owner: postgres
--

COMMENT ON FUNCTION public.va_read_share(p_code text) IS 'What one code opens. Outputs carry created_at so a copy can keep the order the reader saw — without it every version in a copy is created in one statement and "newest" stops being a fact.';


--
-- Name: va_share_bin(uuid, boolean); Type: FUNCTION; Schema: public; Owner: postgres
--

CREATE FUNCTION public.va_share_bin(p_target uuid, p_binned boolean DEFAULT true) RETURNS TABLE(id uuid, binned_at timestamp with time zone)
    LANGUAGE sql SECURITY DEFINER
    SET search_path TO 'public', 'auth'
    AS $$
        update public.va_shares s
           set binned_at = case when p_binned then now() else null end
         where s.project_id = p_target
           and s.email is not null
           and lower(s.email) = lower(auth.jwt() ->> 'email')
        returning s.id, s.binned_at;
      $$;


ALTER FUNCTION public.va_share_bin(p_target uuid, p_binned boolean) OWNER TO postgres;

--
-- Name: va_share_role(uuid, text); Type: FUNCTION; Schema: public; Owner: postgres
--

CREATE FUNCTION public.va_share_role(project uuid, viewer_email text) RETURNS text
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
  select s.role
    from public.va_shares s
   where s.project_id = project
     and s.email is not null
     and lower(s.email) = lower(coalesce(viewer_email, ''))
     and s.pending = false
   limit 1;
$$;


ALTER FUNCTION public.va_share_role(project uuid, viewer_email text) OWNER TO postgres;

--
-- Name: vc_a_verdict_comes_from_a_run(); Type: FUNCTION; Schema: public; Owner: postgres
--

CREATE FUNCTION public.vc_a_verdict_comes_from_a_run() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
begin
  if auth.uid() is null then return new; end if;
  if new.n_pass is not distinct from old.n_pass
     and new.n_fail is not distinct from old.n_fail
     and new.n_unknown is not distinct from old.n_unknown then
    return new;
  end if;
  if exists (select 1 from public.vc_projects p
              where p.id = new.project_id and p.user_id = auth.uid()) then
    return new;
  end if;
  if exists (select 1 from public.vc_runs r
              where r.project_id = new.project_id
                and r.user_id = auth.uid()
                and r.created_at > now() - interval '1 hour') then
    return new;
  end if;
  raise exception 'a verdict comes from a run, not from a patch'
    using errcode = 'insufficient_privilege';
end;
$$;


ALTER FUNCTION public.vc_a_verdict_comes_from_a_run() OWNER TO postgres;

--
-- Name: FUNCTION vc_a_verdict_comes_from_a_run(); Type: COMMENT; Schema: public; Owner: postgres
--

COMMENT ON FUNCTION public.vc_a_verdict_comes_from_a_run() IS 'An editor runs a check and the counts follow the run. A hand-written verdict is the owner''s.';


--
-- Name: vc_can_edit(uuid); Type: FUNCTION; Schema: public; Owner: postgres
--

CREATE FUNCTION public.vc_can_edit(p_project uuid) RETURNS boolean
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
  select exists (
    select 1 from public.vc_projects p
     where p.id = p_project
       and (p.user_id = auth.uid()
            or public.vc_share_role(p.id, lower(coalesce(auth.jwt() ->> 'email', ''))) = 'edit'));
$$;


ALTER FUNCTION public.vc_can_edit(p_project uuid) OWNER TO postgres;

--
-- Name: vc_can_edit_std(text); Type: FUNCTION; Schema: public; Owner: postgres
--

CREATE FUNCTION public.vc_can_edit_std(object_name text) RETURNS boolean
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
  select public.vc_can_read_std(object_name);
$$;


ALTER FUNCTION public.vc_can_edit_std(object_name text) OWNER TO postgres;

--
-- Name: vc_can_read(uuid); Type: FUNCTION; Schema: public; Owner: postgres
--

CREATE FUNCTION public.vc_can_read(p_project uuid) RETURNS boolean
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
  select exists (
    select 1 from public.vc_projects p
     where p.id = p_project
       and (p.user_id = auth.uid()
            or public.vc_share_role(p.id, lower(coalesce(auth.jwt() ->> 'email', ''))) is not null));
$$;


ALTER FUNCTION public.vc_can_read(p_project uuid) OWNER TO postgres;

--
-- Name: vc_can_read_std(text); Type: FUNCTION; Schema: public; Owner: postgres
--

CREATE FUNCTION public.vc_can_read_std(object_name text) RETURNS boolean
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
  select exists (
    select 1 from public.vc_standards s
     where s.id = public.vc_path_project(object_name)
       and s.user_id = auth.uid()
  );
$$;


ALTER FUNCTION public.vc_can_read_std(object_name text) OWNER TO postgres;

--
-- Name: FUNCTION vc_can_read_std(object_name text); Type: COMMENT; Schema: public; Owner: postgres
--

COMMENT ON FUNCTION public.vc_can_read_std(object_name text) IS 'May this person read the file that belongs to this library standard. A standard is not a project.';


--
-- Name: vc_decisions_are_the_owners(); Type: FUNCTION; Schema: public; Owner: postgres
--

CREATE FUNCTION public.vc_decisions_are_the_owners() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
begin
  if exists (select 1 from public.vc_projects p
              where p.id = new.id and p.user_id = auth.uid()) then
    return new;
  end if;
  if new.title is distinct from old.title or new.template is distinct from old.template then
    raise exception 'only the owner renames the job or changes its template'
      using errcode = 'check_violation';
  end if;
  return new;
end;
$$;


ALTER FUNCTION public.vc_decisions_are_the_owners() OWNER TO postgres;

--
-- Name: vc_path_project(text); Type: FUNCTION; Schema: public; Owner: postgres
--

CREATE FUNCTION public.vc_path_project(object_name text) RETURNS uuid
    LANGUAGE plpgsql STABLE
    SET search_path TO 'public'
    AS $$
begin
  return (split_part(object_name, '/', 1))::uuid;
exception when others then
  return null;
end;
$$;


ALTER FUNCTION public.vc_path_project(object_name text) OWNER TO postgres;

--
-- Name: vc_read_share(text); Type: FUNCTION; Schema: public; Owner: postgres
--

CREATE FUNCTION public.vc_read_share(p_code text) RETURNS jsonb
    LANGUAGE plpgsql STABLE SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
declare
  p public.vc_projects;
begin
  select * into p from public.vc_projects q
    join public.vc_shares s on s.project_id = q.id
   where s.code = p_code and s.code is not null;
  if p.id is null then return null; end if;

  return jsonb_build_object(
    'project', jsonb_build_object(
      'id', p.id, 'title', p.title, 'brief', p.brief, 'template', p.template,
      'created_at', p.created_at, 'updated_at', p.updated_at),
    'targets', coalesce((
      select jsonb_agg(jsonb_build_object(
          'id', t.id, 'name', t.name, 'status', t.status,
          'n_pass', t.n_pass, 'n_fail', t.n_fail, 'n_unknown', t.n_unknown, 'pos', t.pos)
        order by t.pos, t.created_at)
        from public.vc_targets t
       where t.project_id = p.id and t.deleted_at is null
    ), '[]'::jsonb),
    'artifacts', coalesce((
      select jsonb_agg(jsonb_build_object(
          'id', a.id, 'kind', a.kind, 'title', a.title, 'text', a.text,
          'file_name', a.file_name, 'file_size', a.file_size,
          'pos', a.pos, 'target_id', a.target_id)
        order by a.pos, a.created_at)
        from public.vc_artifacts a
       where a.project_id = p.id and a.deleted_at is null
         and (a.target_id is null or exists (
           select 1 from public.vc_targets t where t.id = a.target_id and t.deleted_at is null))
    ), '[]'::jsonb),
    'outputs', coalesce((
      select jsonb_agg(jsonb_build_object(
          'id', o.id, 'kind', o.kind, 'title', o.title, 'body', o.body,
          'pos', o.pos, 'target_id', o.target_id, 'created_at', o.created_at)
        order by o.created_at)
        from public.vc_outputs o
       where o.project_id = p.id and o.deleted_at is null
         and (o.target_id is null or exists (
           select 1 from public.vc_targets t where t.id = o.target_id and t.deleted_at is null))
    ), '[]'::jsonb)
  );
end;
$$;


ALTER FUNCTION public.vc_read_share(p_code text) OWNER TO postgres;

--
-- Name: FUNCTION vc_read_share(p_code text); Type: COMMENT; Schema: public; Owner: postgres
--

COMMENT ON FUNCTION public.vc_read_share(p_code text) IS 'What one code opens. Outputs carry created_at so a copy can keep the order the reader saw.';


--
-- Name: vc_share_bin(uuid, boolean); Type: FUNCTION; Schema: public; Owner: postgres
--

CREATE FUNCTION public.vc_share_bin(p_target uuid, p_binned boolean DEFAULT true) RETURNS TABLE(id uuid, binned_at timestamp with time zone)
    LANGUAGE sql SECURITY DEFINER
    SET search_path TO 'public', 'auth'
    AS $$
        update public.vc_shares s
           set binned_at = case when p_binned then now() else null end
         where s.project_id = p_target
           and s.email is not null
           and lower(s.email) = lower(auth.jwt() ->> 'email')
        returning s.id, s.binned_at;
      $$;


ALTER FUNCTION public.vc_share_bin(p_target uuid, p_binned boolean) OWNER TO postgres;

--
-- Name: vc_share_role(uuid, text); Type: FUNCTION; Schema: public; Owner: postgres
--

CREATE FUNCTION public.vc_share_role(project uuid, viewer_email text) RETURNS text
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
  select s.role
    from public.vc_shares s
   where s.project_id = project
     and s.email is not null
     and lower(s.email) = lower(coalesce(viewer_email, ''))
     and s.pending = false
   limit 1;
$$;


ALTER FUNCTION public.vc_share_role(project uuid, viewer_email text) OWNER TO postgres;

--
-- Name: vd_can_edit(uuid); Type: FUNCTION; Schema: public; Owner: postgres
--

CREATE FUNCTION public.vd_can_edit(p_project uuid) RETURNS boolean
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
  select exists (
    select 1 from public.vd_projects p
     where p.id = p_project
       and (p.user_id = auth.uid()
            or public.vd_share_role(p.id, lower(coalesce(auth.jwt() ->> 'email', ''))) = 'edit'));
$$;


ALTER FUNCTION public.vd_can_edit(p_project uuid) OWNER TO postgres;

--
-- Name: vd_can_read(uuid); Type: FUNCTION; Schema: public; Owner: postgres
--

CREATE FUNCTION public.vd_can_read(p_project uuid) RETURNS boolean
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
  select exists (
    select 1 from public.vd_projects p
     where p.id = p_project
       and (p.user_id = auth.uid()
            or public.vd_share_role(p.id, lower(coalesce(auth.jwt() ->> 'email', ''))) is not null));
$$;


ALTER FUNCTION public.vd_can_read(p_project uuid) OWNER TO postgres;

--
-- Name: vd_decisions_are_the_owners(); Type: FUNCTION; Schema: public; Owner: postgres
--

CREATE FUNCTION public.vd_decisions_are_the_owners() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
begin
  if exists (select 1 from public.vd_projects p
              where p.id = new.id and p.user_id = auth.uid()) then
    return new;
  end if;
  if new.title is distinct from old.title or new.template is distinct from old.template then
    raise exception 'only the owner renames the job or changes its template'
      using errcode = 'check_violation';
  end if;
  return new;
end;
$$;


ALTER FUNCTION public.vd_decisions_are_the_owners() OWNER TO postgres;

--
-- Name: vd_path_project(text); Type: FUNCTION; Schema: public; Owner: postgres
--

CREATE FUNCTION public.vd_path_project(object_name text) RETURNS uuid
    LANGUAGE plpgsql STABLE
    SET search_path TO 'public'
    AS $$
begin
  return (split_part(object_name, '/', 1))::uuid;
exception when others then
  return null;
end;
$$;


ALTER FUNCTION public.vd_path_project(object_name text) OWNER TO postgres;

--
-- Name: vd_read_share(text); Type: FUNCTION; Schema: public; Owner: postgres
--

CREATE FUNCTION public.vd_read_share(p_code text) RETURNS jsonb
    LANGUAGE plpgsql STABLE SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
declare
  p public.vd_projects;
begin
  select * into p from public.vd_projects q
    join public.vd_shares s on s.project_id = q.id
   where s.code = p_code and s.code is not null;
  if p.id is null then return null; end if;

  return jsonb_build_object(
    'project', jsonb_build_object(
      'id', p.id, 'title', p.title, 'brief', p.brief, 'template', p.template,
      'created_at', p.created_at, 'updated_at', p.updated_at),
    'artifacts', coalesce((select jsonb_agg(
        jsonb_build_object('id', a.id, 'kind', a.kind, 'title', a.title, 'text', a.text,
                           'file_name', a.file_name, 'file_size', a.file_size, 'pos', a.pos)
        order by a.pos, a.created_at) from public.vd_artifacts a
        where a.project_id = p.id and a.deleted_at is null), '[]'::jsonb),
    'outputs', coalesce((select jsonb_agg(
        jsonb_build_object('id', o.id, 'kind', o.kind, 'title', o.title, 'body', o.body,
                           'pos', o.pos, 'created_at', o.created_at)
        order by o.created_at desc) from public.vd_outputs o
        where o.project_id = p.id and o.deleted_at is null), '[]'::jsonb)
  );
end;
$$;


ALTER FUNCTION public.vd_read_share(p_code text) OWNER TO postgres;

--
-- Name: FUNCTION vd_read_share(p_code text); Type: COMMENT; Schema: public; Owner: postgres
--

COMMENT ON FUNCTION public.vd_read_share(p_code text) IS 'What one code opens. Outputs carry created_at so a copy can keep the order the reader saw.';


--
-- Name: vd_share_bin(uuid, boolean); Type: FUNCTION; Schema: public; Owner: postgres
--

CREATE FUNCTION public.vd_share_bin(p_target uuid, p_binned boolean DEFAULT true) RETURNS TABLE(id uuid, binned_at timestamp with time zone)
    LANGUAGE sql SECURITY DEFINER
    SET search_path TO 'public', 'auth'
    AS $$
        update public.vd_shares s
           set binned_at = case when p_binned then now() else null end
         where s.project_id = p_target
           and s.email is not null
           and lower(s.email) = lower(auth.jwt() ->> 'email')
        returning s.id, s.binned_at;
      $$;


ALTER FUNCTION public.vd_share_bin(p_target uuid, p_binned boolean) OWNER TO postgres;

--
-- Name: vd_share_role(uuid, text); Type: FUNCTION; Schema: public; Owner: postgres
--

CREATE FUNCTION public.vd_share_role(project uuid, viewer_email text) RETURNS text
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
  select s.role
    from public.vd_shares s
   where s.project_id = project
     and s.email is not null
     and lower(s.email) = lower(coalesce(viewer_email, ''))
     and s.pending = false
   limit 1;
$$;


ALTER FUNCTION public.vd_share_role(project uuid, viewer_email text) OWNER TO postgres;

--
-- Name: vf_can_edit(uuid); Type: FUNCTION; Schema: public; Owner: postgres
--

CREATE FUNCTION public.vf_can_edit(node uuid) RETURNS boolean
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
  select exists (
    select 1 from public.vf_nodes n
     where n.id = node
       and (n.user_id = auth.uid()
            or public.vf_share_role(n.id, lower(coalesce(auth.jwt() ->> 'email', ''))) = 'edit')
  );
$$;


ALTER FUNCTION public.vf_can_edit(node uuid) OWNER TO postgres;

--
-- Name: vf_can_read(uuid); Type: FUNCTION; Schema: public; Owner: postgres
--

CREATE FUNCTION public.vf_can_read(node uuid) RETURNS boolean
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
  select exists (
    select 1 from public.vf_nodes n
     where n.id = node
       and (n.user_id = auth.uid()
            or public.vf_share_role(n.id, lower(coalesce(auth.jwt() ->> 'email', ''))) is not null)
  );
$$;


ALTER FUNCTION public.vf_can_read(node uuid) OWNER TO postgres;

--
-- Name: vf_code_role(text); Type: FUNCTION; Schema: public; Owner: postgres
--

CREATE FUNCTION public.vf_code_role(p_code text) RETURNS text
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
  select s.role from public.vf_shares s
   where s.code = p_code and s.code is not null
   limit 1;
$$;


ALTER FUNCTION public.vf_code_role(p_code text) OWNER TO postgres;

--
-- Name: vf_is_public(uuid); Type: FUNCTION; Schema: public; Owner: postgres
--

CREATE FUNCTION public.vf_is_public(node uuid) RETURNS boolean
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
  select exists (
    select 1 from public.vf_shares s
     where s.node_id = node
       and s.code is not null
  );
$$;


ALTER FUNCTION public.vf_is_public(node uuid) OWNER TO postgres;

--
-- Name: FUNCTION vf_is_public(node uuid); Type: COMMENT; Schema: public; Owner: postgres
--

COMMENT ON FUNCTION public.vf_is_public(node uuid) IS 'True when this node carries a public code. It is not a grant — vf_read_share still needs the code itself.';


--
-- Name: vf_nodes_only_owner_bins(); Type: FUNCTION; Schema: public; Owner: postgres
--

CREATE FUNCTION public.vf_nodes_only_owner_bins() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
begin
  if new.deleted_at is distinct from old.deleted_at
     and auth.uid() is not null
     and auth.uid() <> old.user_id then
    raise exception 'only the owner may delete or restore this'
      using errcode = '42501';
  end if;
  return new;
end $$;


ALTER FUNCTION public.vf_nodes_only_owner_bins() OWNER TO postgres;

--
-- Name: vf_object_code_ok(text, text); Type: FUNCTION; Schema: public; Owner: postgres
--

CREATE FUNCTION public.vf_object_code_ok(object_name text, presented text) RETURNS boolean
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
  with recursive up as (
    select n.id, n.parent_id, 0 as depth
      from public.vf_nodes n
     where n.file_path = object_name
    union all
    select p.id, p.parent_id, up.depth + 1
      from public.vf_nodes p
      join up on p.id = up.parent_id
     where up.depth < 64
  )
  select exists (
    select 1 from up
      join public.vf_shares s on s.node_id = up.id
     where s.code is not null
       and presented is not null
       and presented <> ''
       and s.code = presented
  );
$$;


ALTER FUNCTION public.vf_object_code_ok(object_name text, presented text) OWNER TO postgres;

--
-- Name: FUNCTION vf_object_code_ok(object_name text, presented text); Type: COMMENT; Schema: public; Owner: postgres
--

COMMENT ON FUNCTION public.vf_object_code_ok(object_name text, presented text) IS 'True only when the code presented on this request is the one minted on this object or a folder above it.';


--
-- Name: vf_object_is_public(text); Type: FUNCTION; Schema: public; Owner: postgres
--

CREATE FUNCTION public.vf_object_is_public(object_name text) RETURNS boolean
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
  with recursive up as (
    select n.id, n.parent_id, 0 as depth
      from public.vf_nodes n
     where n.file_path = object_name
    union all
    select p.id, p.parent_id, up.depth + 1
      from public.vf_nodes p
      join up on p.id = up.parent_id
     where up.depth < 64
  )
  select exists (
    select 1 from up
      join public.vf_shares s on s.node_id = up.id
     where s.code is not null
  );
$$;


ALTER FUNCTION public.vf_object_is_public(object_name text) OWNER TO postgres;

--
-- Name: FUNCTION vf_object_is_public(object_name text); Type: COMMENT; Schema: public; Owner: postgres
--

COMMENT ON FUNCTION public.vf_object_is_public(object_name text) IS 'True when a code exists on this object or any folder above it. Says nothing about who is asking, which is the point: the code is the credential.';


--
-- Name: vf_path_node(text); Type: FUNCTION; Schema: public; Owner: postgres
--

CREATE FUNCTION public.vf_path_node(object_name text) RETURNS uuid
    LANGUAGE plpgsql STABLE
    SET search_path TO 'public'
    AS $$
begin
  return (split_part(object_name, '/', 1))::uuid;
exception when others then
  return null;
end;
$$;


ALTER FUNCTION public.vf_path_node(object_name text) OWNER TO postgres;

--
-- Name: vf_read_share(text); Type: FUNCTION; Schema: public; Owner: postgres
--

CREATE FUNCTION public.vf_read_share(p_code text) RETURNS TABLE(id uuid, parent_id uuid, kind text, title text, file_path text, file_name text, file_size bigint, file_mime text, "position" integer, updated_at timestamp with time zone)
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
  with recursive tree as (
    select n.id, n.parent_id, n.kind, n.title,
           n.file_path, n.file_name, n.file_size, n.file_mime,
           n."position", n.updated_at, 0 as depth
      from public.vf_nodes n
      join public.vf_shares s on s.node_id = n.id
     where s.code = p_code
       and s.code is not null
       and n.deleted_at is null
    union all
    select c.id, c.parent_id, c.kind, c.title,
           c.file_path, c.file_name, c.file_size, c.file_mime,
           c."position", c.updated_at, t.depth + 1
      from public.vf_nodes c
      join tree t on c.parent_id = t.id
     where c.deleted_at is null
       and t.depth < 64
  )
  select t.id, t.parent_id, t.kind, t.title,
         t.file_path, t.file_name, t.file_size, t.file_mime,
         t."position", t.updated_at
    from tree t
   order by t.depth, t."position", t.id;
$$;


ALTER FUNCTION public.vf_read_share(p_code text) OWNER TO postgres;

--
-- Name: FUNCTION vf_read_share(p_code text); Type: COMMENT; Schema: public; Owner: postgres
--

COMMENT ON FUNCTION public.vf_read_share(p_code text) IS 'The subtree behind one public code, files included. Handed the code, so no account and no listing.';


--
-- Name: vf_share_bin(uuid, boolean); Type: FUNCTION; Schema: public; Owner: postgres
--

CREATE FUNCTION public.vf_share_bin(p_target uuid, p_binned boolean DEFAULT true) RETURNS TABLE(id uuid, binned_at timestamp with time zone)
    LANGUAGE sql SECURITY DEFINER
    SET search_path TO 'public', 'auth'
    AS $$
        update public.vf_shares s
           set binned_at = case when p_binned then now() else null end
         where s.node_id = p_target
           and s.email is not null
           and lower(s.email) = lower(auth.jwt() ->> 'email')
        returning s.id, s.binned_at;
      $$;


ALTER FUNCTION public.vf_share_bin(p_target uuid, p_binned boolean) OWNER TO postgres;

--
-- Name: vf_share_role(uuid, text); Type: FUNCTION; Schema: public; Owner: postgres
--

CREATE FUNCTION public.vf_share_role(node uuid, viewer_email text) RETURNS text
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
  with recursive up as (
    select n.id, n.parent_id, 0 as depth
      from public.vf_nodes n
     where n.id = node
    union all
    select p.id, p.parent_id, up.depth + 1
      from public.vf_nodes p
      join up on p.id = up.parent_id
     where up.depth < 64
  )
  select s.role
    from up
    join public.vf_shares s on s.node_id = up.id
   where s.email is not null
     and viewer_email is not null
     and lower(s.email) = lower(viewer_email)
   order by up.depth
   limit 1;
$$;


ALTER FUNCTION public.vf_share_role(node uuid, viewer_email text) OWNER TO postgres;

--
-- Name: FUNCTION vf_share_role(node uuid, viewer_email text); Type: COMMENT; Schema: public; Owner: postgres
--

COMMENT ON FUNCTION public.vf_share_role(node uuid, viewer_email text) IS 'Nearest address grant covering this node or an ancestor: view, edit, or null. A code is not a grant to a person — it is presented to vf_read_share.';


--
-- Name: vf_shares_mint_code(); Type: FUNCTION; Schema: public; Owner: postgres
--

CREATE FUNCTION public.vf_shares_mint_code() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
begin
  if new.code is null and new.email is null then
    new.code := substring(replace(gen_random_uuid()::text, '-', '') from 1 for 16);
  end if;
  return new;
end $$;


ALTER FUNCTION public.vf_shares_mint_code() OWNER TO postgres;

--
-- Name: FUNCTION vf_shares_mint_code(); Type: COMMENT; Schema: public; Owner: postgres
--

COMMENT ON FUNCTION public.vf_shares_mint_code() IS 'A public link needs a code, a person grant must not have one. Decided from the row, not by the client.';


--
-- Name: vi_decisions_are_the_owners(); Type: FUNCTION; Schema: public; Owner: postgres
--

CREATE FUNCTION public.vi_decisions_are_the_owners() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
begin
  if tg_table_name = 'vi_projects' then
    if new.chosen_id is distinct from old.chosen_id
       and not exists (select 1 from public.vi_projects p
                        where p.id = new.id and p.user_id = auth.uid()) then
      raise exception 'only the owner decides which idea is chosen'
        using errcode = 'check_violation';
    end if;
    return new;
  end if;

  if (new.stage is distinct from old.stage
      or new.reason is distinct from old.reason
      or new."position" is distinct from old."position")
     and not exists (select 1 from public.vi_projects p
                      where p.id = new.project_id and p.user_id = auth.uid()) then
    raise exception 'only the owner chooses or parks an idea'
      using errcode = 'check_violation';
  end if;
  return new;
end;
$$;


ALTER FUNCTION public.vi_decisions_are_the_owners() OWNER TO postgres;

--
-- Name: FUNCTION vi_decisions_are_the_owners(); Type: COMMENT; Schema: public; Owner: postgres
--

COMMENT ON FUNCTION public.vi_decisions_are_the_owners() IS 'Shared editors may write text; choosing, parking and reordering belong to the owner of the funnel.';


--
-- Name: vi_read_share(text); Type: FUNCTION; Schema: public; Owner: postgres
--

CREATE FUNCTION public.vi_read_share(p_code text) RETURNS TABLE(project_id uuid, title text, context text, exploration text, simulation text, chosen_id uuid, updated_at timestamp with time zone, idea_id uuid, idea_text text, stage text, color text, reason text, idea_exploration text, "position" integer)
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
  select p.id, p.title, p."context", p.exploration, p.simulation,
         p.chosen_id, p.updated_at,
         i.id, i.text, i.stage, i.color, i.reason,
         i.exploration, i.position
    from public.vi_shares s
    join public.vi_projects p on p.id = s.project_id
    left join public.vi_ideas i on i.project_id = p.id
   where s.code = p_code
     and s.code is not null
   order by i.position nulls last, i.id;
$$;


ALTER FUNCTION public.vi_read_share(p_code text) OWNER TO postgres;

--
-- Name: FUNCTION vi_read_share(p_code text); Type: COMMENT; Schema: public; Owner: postgres
--

COMMENT ON FUNCTION public.vi_read_share(p_code text) IS 'The rows behind one public code. Handed the code, so no account and no listing.';


--
-- Name: vi_share_bin(uuid, boolean); Type: FUNCTION; Schema: public; Owner: postgres
--

CREATE FUNCTION public.vi_share_bin(p_target uuid, p_binned boolean DEFAULT true) RETURNS TABLE(id uuid, binned_at timestamp with time zone)
    LANGUAGE sql SECURITY DEFINER
    SET search_path TO 'public', 'auth'
    AS $$
        update public.vi_shares s
           set binned_at = case when p_binned then now() else null end
         where s.project_id = p_target
           and s.email is not null
           and lower(s.email) = lower(auth.jwt() ->> 'email')
        returning s.id, s.binned_at;
      $$;


ALTER FUNCTION public.vi_share_bin(p_target uuid, p_binned boolean) OWNER TO postgres;

--
-- Name: vi_share_role(uuid, text); Type: FUNCTION; Schema: public; Owner: postgres
--

CREATE FUNCTION public.vi_share_role(project uuid, viewer_email text) RETURNS text
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
  select s.role
    from public.vi_shares s
   where s.project_id = project
     and s.pending = false
     and viewer_email is not null
     and s.email is not null
     and lower(s.email) = lower(viewer_email)
   order by (s.role = 'edit') desc
   limit 1;
$$;


ALTER FUNCTION public.vi_share_role(project uuid, viewer_email text) OWNER TO postgres;

--
-- Name: FUNCTION vi_share_role(project uuid, viewer_email text); Type: COMMENT; Schema: public; Owner: postgres
--

COMMENT ON FUNCTION public.vi_share_role(project uuid, viewer_email text) IS 'Nearest personal grant on this funnel. A public code is not a grant; it is read through vi_read_share().';


--
-- Name: vn_account_exists(text); Type: FUNCTION; Schema: public; Owner: postgres
--

CREATE FUNCTION public.vn_account_exists(who text) RETURNS boolean
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO 'public', 'auth'
    AS $$
  select exists (
    select 1 from auth.users u where lower(u.email) = lower(btrim(who))
  );
$$;


ALTER FUNCTION public.vn_account_exists(who text) OWNER TO postgres;

--
-- Name: vn_account_hint(text); Type: FUNCTION; Schema: public; Owner: postgres
--

CREATE FUNCTION public.vn_account_hint(who text) RETURNS TABLE(found boolean, name text, made timestamp with time zone)
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO 'public', 'auth'
    AS $$
  with asked as (select lower(btrim(coalesce(who, ''))) as addr),
  related as (
    select exists (
      select 1
        from public.vn_shares s, asked a
       where s.owner_id = auth.uid()
         and lower(coalesce(s.email, '')) = a.addr
    ) as yes
  )
  select true,
         case when r.yes then coalesce(u.raw_user_meta_data ->> 'full_name', '') else '' end,
         case when r.yes then u.created_at else null end
    from auth.users u, asked a, related r
   where lower(u.email) = a.addr
   limit 1;
$$;


ALTER FUNCTION public.vn_account_hint(who text) OWNER TO postgres;

--
-- Name: FUNCTION vn_account_hint(who text); Type: COMMENT; Schema: public; Owner: postgres
--

COMMENT ON FUNCTION public.vn_account_hint(who text) IS 'Does this address have an account, and — only for an address already on a share of mine — what it is called.';


--
-- Name: vn_delete_my_account(); Type: FUNCTION; Schema: public; Owner: postgres
--

CREATE FUNCTION public.vn_delete_my_account() RETURNS void
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public', 'auth'
    AS $$
declare
  me   uuid := auth.uid();
  mine text;
begin
  if me is null then
    raise exception 'not signed in' using errcode = 'insufficient_privilege';
  end if;

  select u.email into mine from auth.users u where u.id = me;

  delete from public.vn_shares where owner_id = me;
  delete from public.vn_shares where lower(email) = lower(coalesce(mine, ''));

  delete from public.vn_notes where user_id = me;
  delete from auth.users where id = me;
end;
$$;


ALTER FUNCTION public.vn_delete_my_account() OWNER TO postgres;

--
-- Name: vn_import_bundle(uuid, jsonb); Type: FUNCTION; Schema: public; Owner: postgres
--

CREATE FUNCTION public.vn_import_bundle(p_into uuid, p_notes jsonb) RETURNS jsonb
    LANGUAGE plpgsql
    SET search_path TO 'public'
    AS $_$
declare
  me          uuid := auth.uid();
  made_dirs   int := 0;
  item        jsonb;
  segments    text[];
  seg         text;
  parent      uuid;
  found       record;
  walked      text;
  v_title     text;
  v_body      text;
  created     int := 0;
  updated     int := 0;
  unchanged   int := 0;
  binned      int := 0;
  /* path → id, so a folder named once is not asked for again for each child */
  known       text[] := '{}';
  ids         uuid[] := '{}';
  at          int;
  i           int;
  root_ok     boolean := true;
begin
  if me is null then
    raise exception 'an import runs as a person' using errcode = '42501';
  end if;

  if p_notes is null or jsonb_typeof(p_notes) <> 'array' or jsonb_array_length(p_notes) = 0 then
    raise exception 'nothing to import: send an array of {path, body}' using errcode = '22023';
  end if;

  /* the note the bundle goes into must be one this person can see and is not in
   * the bin — importing into a binned container would hide the whole result */
  if p_into is not null then
    select id into parent from public.vn_notes where id = p_into and deleted_at is null;
    if parent is null then
      raise exception 'no note to import into' using errcode = 'P0002';
    end if;
  else
    parent := null;
  end if;

  /* parents before children: a shallow path can never need a folder that a deeper
   * one would have created first, so sorting by depth makes `known` enough */
  for item in
    select value
      from jsonb_array_elements(p_notes) as t(value)
     order by array_length(string_to_array(replace(coalesce(t.value->>'path', ''), '\', '/'), '/'), 1)
  loop
    segments := array_remove(string_to_array(replace(coalesce(item->>'path', ''), '\', '/'), '/'), '');
    if array_length(segments, 1) is null then
      continue;
    end if;

    v_title := segments[array_length(segments, 1)];
    if lower(v_title) not like '%.md' then
      continue;  -- only markdown travels; anything else is not a note
    end if;
    v_title := regexp_replace(v_title, '\.md$', '', 'i');

    v_body := coalesce(item->>'body', '');
    parent := case when p_into is null then null else p_into end;
    walked := '';

    /* walk the folders of this path, creating what is missing */
    for i in 1 .. greatest(array_length(segments, 1) - 1, 0) loop
      seg := segments[i];
      walked := case when walked = '' then seg else walked || '/' || seg end;

      at := array_position(known, walked);
      if at is not null then
        if ids[at] is null then
          root_ok := false;  -- this branch was blocked by a binned folder
          exit;
        end if;
        parent := ids[at];
        continue;
      end if;

      /* the owner's own notes first, so a shared note of the same name cannot
       * swallow the import */
      select n.id, n.deleted_at into found
        from public.vn_notes n
       where n.parent_id is not distinct from parent
         and n.title = seg
       order by (n.user_id = me) desc
       limit 1;

      if found.id is not null then
        if found.deleted_at is not null then
          root_ok := false;
          known := known || walked;
          ids := ids || null::uuid;
          exit;
        end if;
        parent := found.id;
        known := known || walked;
        ids := ids || found.id;
        continue;
      end if;

      /* user_id carries no default in this suite: a row belongs to the person
       * who made it, and an insert that forgets to say so is refused by policy */
      insert into public.vn_notes (title, body, parent_id, user_id)
      values (seg, '', parent, me)
      returning id into parent;

      /* a container is a note too, so it is counted as one — `dirs` says how many
       * of the new notes were folders, it does not replace them */
      made_dirs := made_dirs + 1;
      created := created + 1;
      known := known || walked;
      ids := ids || parent;
    end loop;

    if not root_ok then
      binned := binned + 1;
      root_ok := true;
      continue;
    end if;

    select n.id, n.body, n.deleted_at into found
      from public.vn_notes n
     where n.parent_id is not distinct from parent
       and n.title = v_title
     order by (n.user_id = me) desc
     limit 1;

    if found.id is not null then
      if found.deleted_at is not null then
        binned := binned + 1;   -- an import is not a way to undo a deletion
        continue;
      end if;
      if coalesce(found.body, '') = v_body then
        unchanged := unchanged + 1;
        continue;
      end if;
      update public.vn_notes n set body = v_body where n.id = found.id;
      updated := updated + 1;
      continue;
    end if;

    insert into public.vn_notes (title, body, parent_id, user_id)
    values (v_title, v_body, parent, me);
    created := created + 1;
  end loop;

  return jsonb_build_object(
    'created', created, 'updated', updated, 'unchanged', unchanged,
    'binned', binned, 'dirs', made_dirs
  );
end;
$_$;


ALTER FUNCTION public.vn_import_bundle(p_into uuid, p_notes jsonb) OWNER TO postgres;

--
-- Name: vn_link_info(text); Type: FUNCTION; Schema: public; Owner: postgres
--

CREATE FUNCTION public.vn_link_info(p_code text) RETURNS TABLE(note_id uuid, role text, owner_id uuid)
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
  select s.note_id, s.role, s.owner_id
    from public.vn_shares s
   where s.code = p_code
     and s.code is not null
     and s.pending is not true
   limit 1;
$$;


ALTER FUNCTION public.vn_link_info(p_code text) OWNER TO postgres;

--
-- Name: FUNCTION vn_link_info(p_code text); Type: COMMENT; Schema: public; Owner: postgres
--

COMMENT ON FUNCTION public.vn_link_info(p_code text) IS 'What one public code opens: its root and its role. Handed the code, so a reader needs no account and cannot list the codes.';


--
-- Name: vn_notes_only_owner_bins(); Type: FUNCTION; Schema: public; Owner: postgres
--

CREATE FUNCTION public.vn_notes_only_owner_bins() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
begin
  if new.deleted_at is distinct from old.deleted_at
     and auth.uid() is not null
     and auth.uid() <> old.user_id then
    raise exception 'only the owner may delete or restore this note'
      using errcode = '42501';
  end if;
  return new;
end $$;


ALTER FUNCTION public.vn_notes_only_owner_bins() OWNER TO postgres;

--
-- Name: FUNCTION vn_notes_only_owner_bins(); Type: COMMENT; Schema: public; Owner: postgres
--

COMMENT ON FUNCTION public.vn_notes_only_owner_bins() IS 'A shared editor may change content; only the owner may bin or restore.';


--
-- Name: vn_purge_test_accounts(); Type: FUNCTION; Schema: public; Owner: postgres
--

CREATE FUNCTION public.vn_purge_test_accounts() RETURNS integer
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public', 'auth'
    AS $_$
declare
  doomed uuid[];
begin
  select coalesce(array_agg(id), '{}') into doomed
    from auth.users
   where coalesce(is_anonymous, false)
      or (email is not null and (
             email ~ '^[a-z0-9]+[-+]?[0-9]{6,}@example\.com$'
          or email ~ '^[a-z0-9]+\+[0-9]{6,}.*@terg\.hr$'
          or email ~ '^n[0-9]+(1560|390)?(light|dark)@terg\.hr$'
          or email ~ '^miki[0-9]{0,}@vpl\.local$'
      ));

  if array_length(doomed, 1) is null then
    return 0;
  end if;

  delete from public.vn_shares
   where owner_id = any(doomed)
      or note_id in (select id from public.vn_notes where user_id = any(doomed));
  delete from public.vn_shares
   where lower(email) in (select lower(email) from auth.users
                            where id = any(doomed) and email is not null);

  delete from public.vn_notes where user_id = any(doomed);
  delete from public.vi_ideas where user_id = any(doomed);
  delete from auth.users where id = any(doomed);

  return array_length(doomed, 1);
end;
$_$;


ALTER FUNCTION public.vn_purge_test_accounts() OWNER TO postgres;

--
-- Name: vn_read_share(text); Type: FUNCTION; Schema: public; Owner: postgres
--

CREATE FUNCTION public.vn_read_share(p_code text) RETURNS TABLE(id uuid, title text, body text, parent_id uuid, "position" integer, updated_at timestamp with time zone)
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
  with recursive tree as (
    select n.id, n.title, n.body, n.parent_id, n."position", n.updated_at, 0 as depth
      from public.vn_notes n
      join public.vn_shares s on s.note_id = n.id
     where s.code = p_code
       and s.code is not null
       and n.deleted_at is null
    union all
    select c.id, c.title, c.body, c.parent_id, c."position", c.updated_at, t.depth + 1
      from public.vn_notes c
      join tree t on c.parent_id = t.id
     where c.deleted_at is null
       and t.depth < 64
  )
  select t.id, t.title, t.body, t.parent_id, t."position", t.updated_at
    from tree t
   order by t.depth, t."position", t.id;
$$;


ALTER FUNCTION public.vn_read_share(p_code text) OWNER TO postgres;

--
-- Name: FUNCTION vn_read_share(p_code text); Type: COMMENT; Schema: public; Owner: postgres
--

COMMENT ON FUNCTION public.vn_read_share(p_code text) IS 'The rows behind one public code. Handed the code, so no account and no listing.';


--
-- Name: vn_share_bin(uuid, boolean); Type: FUNCTION; Schema: public; Owner: postgres
--

CREATE FUNCTION public.vn_share_bin(p_target uuid, p_binned boolean DEFAULT true) RETURNS TABLE(id uuid, binned_at timestamp with time zone)
    LANGUAGE sql SECURITY DEFINER
    SET search_path TO 'public', 'auth'
    AS $$
        update public.vn_shares s
           set binned_at = case when p_binned then now() else null end
         where s.note_id = p_target
           and s.email is not null
           and lower(s.email) = lower(auth.jwt() ->> 'email')
        returning s.id, s.binned_at;
      $$;


ALTER FUNCTION public.vn_share_bin(p_target uuid, p_binned boolean) OWNER TO postgres;

--
-- Name: vn_share_role(uuid, text); Type: FUNCTION; Schema: public; Owner: postgres
--

CREATE FUNCTION public.vn_share_role(note uuid, viewer_email text) RETURNS text
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
  with recursive up as (
    select n.id, n.parent_id, 0 as depth
      from public.vn_notes n
     where n.id = note
    union all
    select p.id, p.parent_id, up.depth + 1
      from public.vn_notes p
      join up on p.id = up.parent_id
     where up.depth < 64
  )
  select s.role
    from up
    join public.vn_shares s on s.note_id = up.id
   where viewer_email is not null
     and s.email is not null
     and lower(s.email) = lower(viewer_email)
   order by up.depth,
            (s.role = 'edit') desc
   limit 1;
$$;


ALTER FUNCTION public.vn_share_role(note uuid, viewer_email text) OWNER TO postgres;

--
-- Name: FUNCTION vn_share_role(note uuid, viewer_email text); Type: COMMENT; Schema: public; Owner: postgres
--

COMMENT ON FUNCTION public.vn_share_role(note uuid, viewer_email text) IS 'Nearest personal grant covering this note or an ancestor. A public code is not a grant; it is read through vn_read_share().';


--
-- Name: vn_shared_note_ids(text); Type: FUNCTION; Schema: public; Owner: postgres
--

CREATE FUNCTION public.vn_shared_note_ids(viewer_email text) RETURNS SETOF uuid
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
  with recursive down (id, depth) as (
    select s.note_id, 0
      from public.vn_shares s
     where viewer_email is not null
       and s.email is not null
       and lower(s.email) = lower(viewer_email)
    union
    select c.id, d.depth + 1
      from public.vn_notes c
      join down d on c.parent_id = d.id
     where d.depth < 64
  )
  select distinct id from down;
$$;


ALTER FUNCTION public.vn_shared_note_ids(viewer_email text) OWNER TO postgres;

--
-- Name: FUNCTION vn_shared_note_ids(viewer_email text); Type: COMMENT; Schema: public; Owner: postgres
--

COMMENT ON FUNCTION public.vn_shared_note_ids(viewer_email text) IS 'Every note shared with this address, and everything under a shared one. Called once per query by the policy; the ancestor walk per returned row was the Disk IO bill.';


--
-- Name: vn_shares_guard(); Type: FUNCTION; Schema: public; Owner: postgres
--

CREATE FUNCTION public.vn_shares_guard() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public', 'auth'
    AS $$
declare
  actor uuid := auth.uid();
  actor_email text := lower(coalesce(auth.jwt() ->> 'email', ''));
  owner_uid uuid;
  owner_email text;
  my_role text;
begin
  if actor is null then
    raise exception 'insufficient_share_right' using errcode = 'P0001';
  end if;

  if tg_op = 'INSERT' then
    select n.user_id into owner_uid from public.vn_notes n where n.id = new.note_id;
    if owner_uid is null then
      raise exception 'insufficient_share_right' using errcode = 'P0001';
    end if;
    if actor <> owner_uid then
      my_role := public.vn_share_role(new.note_id, actor_email);
      if my_role is distinct from 'edit' then
        raise exception 'insufficient_share_right' using errcode = 'P0001';
      end if;
      if new.email is not null then
        select lower(u.email) into owner_email from auth.users u where u.id = owner_uid;
        if lower(btrim(new.email)) = coalesce(owner_email, '')
           or lower(btrim(new.email)) = actor_email then
          raise exception 'insufficient_share_right' using errcode = 'P0001';
        end if;
        if new.role not in ('view', 'edit') then
          raise exception 'invalid_level' using errcode = 'P0001';
        end if;
      end if;
    end if;
    new.owner_id := owner_uid;
    new.granted_by := actor;
    new.granted_at := now();
    select lower(u.email) into new.granted_by_email from auth.users u where u.id = actor;
    return new;
  end if;

  if tg_op = 'UPDATE' then
    select n.user_id into owner_uid from public.vn_notes n where n.id = new.note_id;
    if actor <> owner_uid and old.granted_by <> actor then
      /* the recipient leaving (vn_share_bin) may only move binned_at on the grant
       * addressed to them; nothing else moves. */
      if lower(coalesce(old.email, '')) = actor_email
         and new.note_id = old.note_id
         and new.owner_id = old.owner_id
         and new.granted_by is not distinct from old.granted_by
         and new.email is not distinct from old.email
         and new.code is not distinct from old.code
         and new.role is not distinct from old.role
         and new.pending is not distinct from old.pending then
        return new;
      end if;
      raise exception 'insufficient_share_right' using errcode = 'P0001';
    end if;
    if actor <> owner_uid and old.granted_by = actor then
      if new.note_id <> old.note_id or new.owner_id <> old.owner_id
         or new.granted_by <> old.granted_by or new.email is distinct from old.email
         or new.code is distinct from old.code then
        raise exception 'insufficient_share_right' using errcode = 'P0001';
      end if;
    end if;
    new.owner_id := old.owner_id;
    new.granted_by := old.granted_by;
    new.granted_at := old.granted_at;
    new.granted_by_email := old.granted_by_email;
    return new;
  end if;

  if tg_op = 'DELETE' then
    select n.user_id into owner_uid from public.vn_notes n where n.id = old.note_id;
    if actor <> owner_uid and old.granted_by <> actor
       and lower(coalesce(old.email, '')) <> actor_email then
      raise exception 'insufficient_share_right' using errcode = 'P0001';
    end if;
    return old;
  end if;
  return new;
end $$;


ALTER FUNCTION public.vn_shares_guard() OWNER TO postgres;

--
-- Name: vn_shares_known_target(); Type: FUNCTION; Schema: public; Owner: postgres
--

CREATE FUNCTION public.vn_shares_known_target() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public', 'auth'
    AS $$
begin
  if new.email is not null
     and not coalesce(new.pending, false)
     and not exists (select 1 from auth.users u
                      where lower(u.email) = lower(btrim(new.email))) then
    raise exception 'no account with that address yet'
      using errcode = 'check_violation',
            hint = 'leave the grant waiting, then allow it once they sign up';
  end if;
  return new;
end;
$$;


ALTER FUNCTION public.vn_shares_known_target() OWNER TO postgres;

--
-- Name: vn_shares_mint_code(); Type: FUNCTION; Schema: public; Owner: postgres
--

CREATE FUNCTION public.vn_shares_mint_code() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
begin
  if new.code is null and new.email is null then
    /* 64 bits of the same generator the primary keys use */
    new.code := substring(replace(gen_random_uuid()::text, '-', '') from 1 for 16);
  end if;
  return new;
end $$;


ALTER FUNCTION public.vn_shares_mint_code() OWNER TO postgres;

--
-- Name: FUNCTION vn_shares_mint_code(); Type: COMMENT; Schema: public; Owner: postgres
--

COMMENT ON FUNCTION public.vn_shares_mint_code() IS 'A public link needs a code, a person grant must not have one. Decided here, not by the client.';


--
-- Name: vn_structure_is_the_owners(); Type: FUNCTION; Schema: public; Owner: postgres
--

CREATE FUNCTION public.vn_structure_is_the_owners() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
begin
  if auth.uid() is null or old.user_id = auth.uid() then return new; end if;
  if new.parent_id is distinct from old.parent_id
     or new."position" is distinct from old."position" then
    raise exception 'only the owner moves or reorders this note'
      using errcode = 'insufficient_privilege';
  end if;
  return new;
end;
$$;


ALTER FUNCTION public.vn_structure_is_the_owners() OWNER TO postgres;

--
-- Name: FUNCTION vn_structure_is_the_owners(); Type: COMMENT; Schema: public; Owner: postgres
--

COMMENT ON FUNCTION public.vn_structure_is_the_owners() IS 'Sharing a note shares its words. Its place in the tree is the owner''s.';


--
-- Name: vp_can_see_key(uuid); Type: FUNCTION; Schema: public; Owner: postgres
--

CREATE FUNCTION public.vp_can_see_key(p_key uuid) RETURNS boolean
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
  select exists (
    select 1 from public.vp_keys k
     where k.id = p_key
       and (k.holder_id = auth.uid() or k.owner_id = auth.uid())
  );
$$;


ALTER FUNCTION public.vp_can_see_key(p_key uuid) OWNER TO postgres;

--
-- Name: vp_codes_guard(); Type: FUNCTION; Schema: public; Owner: postgres
--

CREATE FUNCTION public.vp_codes_guard() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
begin
  if auth.uid() is null then return new; end if;               -- service role
  if new.credits      is distinct from old.credits             -- a slip is a promise
     or new.owner_id   is distinct from old.owner_id
     or new.code_hash  is distinct from old.code_hash
     or new.valid_until is distinct from old.valid_until
     or new.created_at is distinct from old.created_at
  then
    raise exception 'a slip is a promise; it is not rewritten after it is given'
      using errcode = 'insufficient_privilege';
  end if;

  /* redeeming is the one forward step: from nobody to somebody, once */
  if old.redeemed_by is not null and new.redeemed_by is distinct from old.redeemed_by then
    raise exception 'a slip is redeemed once' using errcode = 'insufficient_privilege';
  end if;

  return new;
end;
$$;


ALTER FUNCTION public.vp_codes_guard() OWNER TO postgres;

--
-- Name: vp_keys_guard(); Type: FUNCTION; Schema: public; Owner: postgres
--

CREATE FUNCTION public.vp_keys_guard() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
begin
  if auth.uid() is null then return new; end if;   -- service role, the door
  if new.credits_left is distinct from old.credits_left
     or new.owner_id  is distinct from old.owner_id
     or new.holder_id is distinct from old.holder_id
     or new.valid_until is distinct from old.valid_until
     or new.key_hash  is distinct from old.key_hash
     or new.code_id   is distinct from old.code_id
     or new.calls     is distinct from old.calls
  then
    raise exception 'a credit is spent at the door, not written by hand'
      using errcode = 'insufficient_privilege';
  end if;
  return new;
end;
$$;


ALTER FUNCTION public.vp_keys_guard() OWNER TO postgres;

--
-- Name: vp_make_codes(integer, integer, date, text); Type: FUNCTION; Schema: public; Owner: postgres
--

CREATE FUNCTION public.vp_make_codes(p_count integer, p_credits integer, p_until date, p_label text) RETURNS TABLE(code text, credits integer, valid_until date, label text)
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public', 'auth'
    AS $$
declare
  me uuid := auth.uid();
  i int;
  c text;
  l text := coalesce(nullif(trim(p_label), ''), 'code');
begin
  if me is null then
    raise exception 'sign in first' using errcode = 'insufficient_privilege';
  end if;
  if p_count is null or p_count < 1 or p_count > 50 then
    raise exception 'one to fifty codes at a time';
  end if;
  if p_credits is null or p_credits < 1 then
    raise exception 'at least one call per code';
  end if;
  if p_until is not null and p_until < current_date then
    raise exception 'that date has already passed';
  end if;

  for i in 1..p_count loop
    c := 'vpc_' || substr(md5(random()::text || clock_timestamp()::text || i::text || me::text), 1, 24);
    insert into public.vp_codes (owner_id, code_hash, label, credits, valid_until)
    values (me, encode(sha256(convert_to(c, 'UTF8')), 'hex'), l, p_credits, p_until);
    code := c; credits := p_credits; valid_until := p_until; label := l;
    return next;
  end loop;
end;
$$;


ALTER FUNCTION public.vp_make_codes(p_count integer, p_credits integer, p_until date, p_label text) OWNER TO postgres;

--
-- Name: vp_redeem(text); Type: FUNCTION; Schema: public; Owner: postgres
--

CREATE FUNCTION public.vp_redeem(p_code text) RETURNS TABLE(api_key text, label text, credits integer, valid_until date, model text)
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public', 'auth'
    AS $$
declare
  me uuid := auth.uid();
  raw text := trim(coalesce(p_code, ''));
  slip public.vp_codes;
  fresh text;
  them text;
begin
  if me is null then
    raise exception 'sign in first, so the calls are yours' using errcode = 'insufficient_privilege';
  end if;
  if raw = '' then
    raise exception 'paste the code first';
  end if;

  select * into slip from public.vp_codes
   where code_hash = encode(sha256(convert_to(raw, 'UTF8')), 'hex')
   for update;

  if not found then raise exception 'that code is not one of ours'; end if;
  if slip.revoked then raise exception 'that code was revoked'; end if;
  if slip.redeemed_by is not null then raise exception 'that code has already been used'; end if;
  if slip.valid_until is not null and slip.valid_until < current_date then
    raise exception 'that code expired on %', slip.valid_until;
  end if;

  fresh := 'vp_' || substr(md5(random()::text || clock_timestamp()::text || me::text), 1, 32);

  insert into public.vp_keys (code_id, owner_id, holder_id, key_hash, label, credits_left, valid_until)
  values (slip.id, slip.owner_id, me,
          encode(sha256(convert_to(fresh, 'UTF8')), 'hex'), slip.label, slip.credits, slip.valid_until);

  update public.vp_codes set redeemed_by = me, redeemed_at = now() where id = slip.id;

  select a.model into them from public.vpl_ai a where a.user_id = slip.owner_id;

  api_key := fresh; label := slip.label; credits := slip.credits;
  valid_until := slip.valid_until; model := coalesce(them, 'gemini-3.1-flash-lite');
  return next;
end;
$$;


ALTER FUNCTION public.vp_redeem(p_code text) OWNER TO postgres;

--
-- Name: vp_revoke_code(uuid); Type: FUNCTION; Schema: public; Owner: postgres
--

CREATE FUNCTION public.vp_revoke_code(p_id uuid) RETURNS void
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public', 'auth'
    AS $$
declare
  me uuid := auth.uid();
begin
  if me is null then
    raise exception 'sign in first' using errcode = 'insufficient_privilege';
  end if;
  update public.vp_codes
     set revoked = true
   where id = p_id
     and owner_id = me;
  if not found then
    raise exception 'no such code' using errcode = 'insufficient_privilege';
  end if;
end;
$$;


ALTER FUNCTION public.vp_revoke_code(p_id uuid) OWNER TO postgres;

--
-- Name: vp_revoke_key(uuid); Type: FUNCTION; Schema: public; Owner: postgres
--

CREATE FUNCTION public.vp_revoke_key(p_id uuid) RETURNS void
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public', 'auth'
    AS $$
declare
  me uuid := auth.uid();
begin
  if me is null then
    raise exception 'sign in first' using errcode = 'insufficient_privilege';
  end if;
  update public.vp_keys
     set revoked = true
   where id = p_id
     and (holder_id = me or owner_id = me);
  if not found then
    raise exception 'no such key' using errcode = 'insufficient_privilege';
  end if;
end;
$$;


ALTER FUNCTION public.vp_revoke_key(p_id uuid) OWNER TO postgres;

--
-- Name: FUNCTION vp_revoke_key(p_id uuid); Type: COMMENT; Schema: public; Owner: postgres
--

COMMENT ON FUNCTION public.vp_revoke_key(p_id uuid) IS 'the holder or the issuer, and only the revoked switch';


--
-- Name: vp_settle(text, integer, text, text, integer, integer, integer); Type: FUNCTION; Schema: public; Owner: postgres
--

CREATE FUNCTION public.vp_settle(p_hash text, p_status integer, p_app text, p_model text, p_in integer, p_out integer, p_ms integer) RETURNS void
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public', 'auth'
    AS $$
declare
  k public.vp_keys;
begin
  select * into k from public.vp_keys where key_hash = p_hash for update;
  if not found then return; end if;

  insert into public.vp_charges (key_id, app, model, in_tokens, out_tokens, ms, status)
  values (k.id, coalesce(p_app, ''), coalesce(p_model, ''),
          coalesce(p_in, 0), coalesce(p_out, 0), coalesce(p_ms, 0), coalesce(p_status, 0));

  -- an error upstream is not the holder's fault: the call did not happen
  if coalesce(p_status, 0) >= 400 then
    update public.vp_keys set credits_left = credits_left + 1 where id = k.id;
  end if;
end;
$$;


ALTER FUNCTION public.vp_settle(p_hash text, p_status integer, p_app text, p_model text, p_in integer, p_out integer, p_ms integer) OWNER TO postgres;

--
-- Name: vp_spend(text, text, text); Type: FUNCTION; Schema: public; Owner: postgres
--

CREATE FUNCTION public.vp_spend(p_hash text, p_app text, p_model text) RETURNS TABLE(ok boolean, reason text, key_id uuid, provider_url text, provider_model text, provider_key text, credits_left integer, calls_left integer)
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public', 'auth'
    AS $$
declare
  k public.vp_keys;
  a public.vpl_ai;
begin
  select * into k from public.vp_keys
   where key_hash = p_hash for update;
  if not found then
    ok := false; reason := 'that key is not one of ours'; return next; return;
  end if;
  if k.revoked then
    ok := false; reason := 'that key was revoked'; return next; return;
  end if;
  if k.valid_until is not null and k.valid_until < current_date then
    ok := false; reason := 'that key expired on ' || k.valid_until; return next; return;
  end if;
  if k.credits_left < 1 then
    ok := false; reason := 'that key is out of calls'; return next; return;
  end if;

  select * into a from public.vpl_ai where user_id = k.owner_id;
  if not found or a.api_key = '' or a.model = '' then
    ok := false; reason := 'the person who made this code has no model saved'; return next; return;
  end if;

  update public.vp_keys
     set credits_left = public.vp_keys.credits_left - 1,
         calls = public.vp_keys.calls + 1,
         last_used_at = now()
   where id = k.id;

  ok := true; reason := null; key_id := k.id;
  provider_url := a.url;
  provider_key := a.api_key;
  provider_model := a.model;
  credits_left := k.credits_left - 1; calls_left := k.calls + 1;
  return next;
end;
$$;


ALTER FUNCTION public.vp_spend(p_hash text, p_app text, p_model text) OWNER TO postgres;

--
-- Name: vpl_ai_touch(); Type: FUNCTION; Schema: public; Owner: postgres
--

CREATE FUNCTION public.vpl_ai_touch() RETURNS trigger
    LANGUAGE plpgsql
    SET search_path TO 'public'
    AS $$
begin
  new.updated_at := now();
  return new;
end;
$$;


ALTER FUNCTION public.vpl_ai_touch() OWNER TO postgres;

--
-- Name: vpl_bin_is_the_owners(); Type: FUNCTION; Schema: public; Owner: postgres
--

CREATE FUNCTION public.vpl_bin_is_the_owners() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $_$
declare
  tbl   text := tg_table_name;
  owner uuid;
begin
  if auth.uid() is null then return new; end if;          -- the worker, not a person
  if new.deleted_at is not distinct from old.deleted_at then return new; end if;

  if right(tbl, 9) = '_projects' or tbl = 'vc_standards' then
    owner := old.user_id;                                 -- a container is its own owner
  else
    execute format('select user_id from public.%I where id = $1',
                   split_part(tbl, '_', 1) || '_projects')
      into owner using old.project_id;
  end if;
  owner := coalesce(owner, old.user_id);

  if owner = auth.uid() then return new; end if;
  if old.user_id = auth.uid()
     and new.user_id is not distinct from old.user_id then
    return new;                                           -- the author's own row
  end if;
  raise exception 'only the owner may put this in the bin, or take it out'
    using errcode = 'insufficient_privilege';
end;
$_$;


ALTER FUNCTION public.vpl_bin_is_the_owners() OWNER TO postgres;

--
-- Name: FUNCTION vpl_bin_is_the_owners(); Type: COMMENT; Schema: public; Owner: postgres
--

COMMENT ON FUNCTION public.vpl_bin_is_the_owners() IS 'A bin is the owner''s decision; an editor may bin or restore a row whose user_id is its own, never the owner''s.';


--
-- Name: vpl_context_touch(); Type: FUNCTION; Schema: public; Owner: postgres
--

CREATE FUNCTION public.vpl_context_touch() RETURNS trigger
    LANGUAGE plpgsql
    SET search_path TO 'public'
    AS $$
begin new.updated_at := now(); return new; end; $$;


ALTER FUNCTION public.vpl_context_touch() OWNER TO postgres;

--
-- Name: vpl_delete_is_the_owners(); Type: FUNCTION; Schema: public; Owner: postgres
--

CREATE FUNCTION public.vpl_delete_is_the_owners() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $_$
declare
  tbl   text := tg_table_name;
  owner uuid;
begin
  if auth.uid() is null then return old; end if;          -- the worker, not a person

  if right(tbl, 9) = '_projects' or tbl = 'vc_standards' then
    owner := old.user_id;
  else
    execute format('select user_id from public.%I where id = $1',
                   split_part(tbl, '_', 1) || '_projects')
      into owner using old.project_id;
  end if;
  owner := coalesce(owner, old.user_id);

  if owner = auth.uid() then return old; end if;
  raise exception 'only the owner may destroy this for good'
    using errcode = 'insufficient_privilege';
end;
$_$;


ALTER FUNCTION public.vpl_delete_is_the_owners() OWNER TO postgres;

--
-- Name: FUNCTION vpl_delete_is_the_owners(); Type: COMMENT; Schema: public; Owner: postgres
--

COMMENT ON FUNCTION public.vpl_delete_is_the_owners() IS 'An editor may write, and may bin its own row, but only the project owner ends a row for good.';


--
-- Name: vpl_delete_my_account(); Type: FUNCTION; Schema: public; Owner: postgres
--

CREATE FUNCTION public.vpl_delete_my_account() RETURNS void
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public', 'auth'
    AS $$
declare
  me uuid := auth.uid();
begin
  if me is null then
    raise exception 'not signed in' using errcode = 'insufficient_privilege';
  end if;

  -- vn
  delete from public.vn_shares where owner_id = me;
  delete from public.vn_shares
   where lower(email) = lower(coalesce((select u.email from auth.users u where u.id = me), ''));
  delete from public.vn_notes where user_id = me;

  -- vi (vi_ideas falls with its project)
  delete from public.vi_projects where user_id = me;

  -- vr (rows, words and shares fall with their project)
  delete from public.vr_shares where owner_id = me;
  delete from public.vr_shares
   where lower(email) = lower(coalesce((select u.email from auth.users u where u.id = me), ''));
  delete from public.vr_projects where user_id = me;

  -- vz (keys and shares fall with their project)
  delete from public.vz_shares where owner_id = me;
  delete from public.vz_shares
   where lower(email) = lower(coalesce((select u.email from auth.users u where u.id = me), ''));
  delete from public.vz_projects where user_id = me;

  -- vd (artifacts, runs and outputs fall with their job)
  delete from public.vd_shares where owner_id = me;
  delete from public.vd_shares
   where lower(email) = lower(coalesce((select u.email from auth.users u where u.id = me), ''));
  delete from public.vd_projects where user_id = me;

  -- vc
  delete from public.vc_shares where owner_id = me;
  delete from public.vc_shares
   where lower(email) = lower(coalesce((select u.email from auth.users u where u.id = me), ''));
  delete from public.vc_projects where user_id = me;

  -- va (the pile, the answers, the shares and the jobs fall with their job)
  delete from public.va_jobs where user_id = me;
  delete from public.va_shares where owner_id = me;
  delete from public.va_shares
   where lower(email) = lower(coalesce((select u.email from auth.users u where u.id = me), ''));
  delete from public.va_projects where user_id = me;

  -- vf: bytes first, because the rows that name them are about to go
  delete from storage.objects
   where bucket_id = 'vf-files'
     and public.vf_path_node(name) in (select id from public.vf_nodes where user_id = me);
  delete from public.vf_shares where owner_id = me;
  delete from public.vf_shares
   where lower(email) = lower(coalesce((select u.email from auth.users u where u.id = me), ''));
  delete from public.vf_nodes where user_id = me;

  -- keys and codes, both as issuer and as holder (charges fall with the key)
  delete from public.vp_keys where owner_id = me or holder_id = me;
  delete from public.vp_codes where owner_id = me;

  delete from public.vpl_ai where user_id = me;

  delete from auth.users where id = me;
end;
$$;


ALTER FUNCTION public.vpl_delete_my_account() OWNER TO postgres;

--
-- Name: FUNCTION vpl_delete_my_account(); Type: COMMENT; Schema: public; Owner: postgres
--

COMMENT ON FUNCTION public.vpl_delete_my_account() IS 'One body for every app: adding an app means adding one delete line here.';


--
-- Name: vpl_owner_is_not_a_field(); Type: FUNCTION; Schema: public; Owner: postgres
--

CREATE FUNCTION public.vpl_owner_is_not_a_field() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
declare
  before_row jsonb := to_jsonb(old);
  after_row  jsonb := to_jsonb(new);
  col text;
begin
  /* the service role and the worker write without a JWT; a person never does */
  if auth.uid() is null then return new; end if;

  foreach col in array array['user_id', 'owner_id', 'project_id', 'note_id', 'sheet_id', 'standard_id']
  loop
    if before_row ? col and after_row ? col
       and after_row ->> col is distinct from before_row ->> col then
      raise exception 'this row belongs to somebody; % is not a field a person edits', col
        using errcode = 'insufficient_privilege';
    end if;
  end loop;

  return new;
end;
$$;


ALTER FUNCTION public.vpl_owner_is_not_a_field() OWNER TO postgres;

--
-- Name: FUNCTION vpl_owner_is_not_a_field(); Type: COMMENT; Schema: public; Owner: postgres
--

COMMENT ON FUNCTION public.vpl_owner_is_not_a_field() IS 'An owner is decided when a row is made. Moving a row to another person is not an edit.';


--
-- Name: vpl_prefix_check(); Type: FUNCTION; Schema: public; Owner: postgres
--

CREATE FUNCTION public.vpl_prefix_check() RETURNS TABLE(kind text, name text)
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO 'public', 'pg_catalog'
    AS $$
  with allowed as (
    select unnest(array['vn_', 'vi_', 'vr_', 'vz_', 'vd_', 'vc_', 'va_', 'vg_', 'vp_', 'vf_', 'vpl_']) as p
  ),
  shared as (
    select unnest(array['touch_updated_at', 'rls_auto_enable']) as n
  ),
  tables as (
    select 'table'::text as kind, c.relname::text as name
      from pg_class c
      join pg_namespace n on n.oid = c.relnamespace
     where n.nspname = 'public' and c.relkind = 'r'
  ),
  functions as (
    select 'function'::text as kind, p.proname::text as name
      from pg_proc p
      join pg_namespace n on n.oid = p.pronamespace
     where n.nspname = 'public'
  ),
  triggers as (
    select 'trigger'::text as kind, t.tgname::text as name
      from pg_trigger t
      join pg_class c on c.oid = t.tgrelid
      join pg_namespace n on n.oid = c.relnamespace
     where n.nspname = 'public' and not t.tgisinternal
  )
  select * from (
    select * from tables union all select * from functions union all select * from triggers
  ) o
   where not exists (select 1 from allowed a where o.name like a.p || '%')
     and not exists (select 1 from shared s where s.n = o.name)
   order by 1, 2;
$$;


ALTER FUNCTION public.vpl_prefix_check() OWNER TO postgres;

--
-- Name: vpl_share_guard(); Type: FUNCTION; Schema: public; Owner: postgres
--

CREATE FUNCTION public.vpl_share_guard() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public', 'auth'
    AS $_$
declare
  actor uuid := auth.uid();
  actor_email text := lower(coalesce(auth.jwt() ->> 'email', ''));
  obj_table text := tg_argv[0];
  id_col text := tg_argv[1];
  role_fn text := tg_argv[2];
  has_pending boolean := coalesce(tg_argv[3], '0') = '1';
  obj_id uuid;
  owner_uid uuid;
  owner_email text;
  my_role text;
  target_exists boolean;
begin
  if actor is null then
    raise exception 'insufficient_share_right' using errcode = 'P0001';
  end if;

  if tg_op = 'INSERT' then
    obj_id := (to_jsonb(new) ->> id_col)::uuid;
    execute format('select user_id from public.%I where id = $1', obj_table) into owner_uid using obj_id;
    if owner_uid is null then
      raise exception 'insufficient_share_right' using errcode = 'P0001';
    end if;
    if actor <> owner_uid then
      execute format('select public.%I($1, $2)', role_fn) into my_role using obj_id, actor_email;
      if my_role is distinct from 'edit' then
        raise exception 'insufficient_share_right' using errcode = 'P0001';
      end if;
      if new.email is not null then
        select lower(u.email) into owner_email from auth.users u where u.id = owner_uid;
        if lower(btrim(new.email)) = coalesce(owner_email, '')
           or lower(btrim(new.email)) = actor_email then
          raise exception 'insufficient_share_right' using errcode = 'P0001';
        end if;
        if new.role not in ('view', 'edit') then
          raise exception 'invalid_level' using errcode = 'P0001';
        end if;
      end if;
    end if;
    if new.email is not null then
      select exists (select 1 from auth.users u where lower(u.email) = lower(btrim(new.email))) into target_exists;
      if target_exists then
        if has_pending then new.pending := false; end if;
      elsif actor <> owner_uid then
        raise exception 'insufficient_share_right' using errcode = 'P0001';
      end if;
    end if;
    new.owner_id := owner_uid;
    new.granted_by := actor;
    new.granted_at := now();
    select lower(u.email) into new.granted_by_email from auth.users u where u.id = actor;
    return new;
  end if;

  if tg_op = 'UPDATE' then
    obj_id := (to_jsonb(new) ->> id_col)::uuid;
    execute format('select user_id from public.%I where id = $1', obj_table) into owner_uid using obj_id;
    if actor <> owner_uid and coalesce((to_jsonb(old) ->> 'granted_by')::uuid, '00000000-0000-0000-0000-000000000000'::uuid) <> actor then
      if lower(coalesce(old.email, '')) = actor_email
         and (to_jsonb(new) - 'binned_at') = (to_jsonb(old) - 'binned_at') then
        return new;
      end if;
      raise exception 'insufficient_share_right' using errcode = 'P0001';
    end if;
    if actor <> owner_uid and (to_jsonb(old) ->> 'granted_by')::uuid = actor then
      if (to_jsonb(new) ->> id_col) is distinct from (to_jsonb(old) ->> id_col)
         or new.owner_id <> old.owner_id
         or new.granted_by is distinct from old.granted_by
         or new.email is distinct from old.email
         or new.code is distinct from old.code then
        raise exception 'insufficient_share_right' using errcode = 'P0001';
      end if;
    end if;
    new.owner_id := old.owner_id;
    new.granted_by := old.granted_by;
    new.granted_at := old.granted_at;
    new.granted_by_email := old.granted_by_email;
    return new;
  end if;

  if tg_op = 'DELETE' then
    obj_id := (to_jsonb(old) ->> id_col)::uuid;
    execute format('select user_id from public.%I where id = $1', obj_table) into owner_uid using obj_id;
    if actor <> owner_uid
       and coalesce((to_jsonb(old) ->> 'granted_by')::uuid, '00000000-0000-0000-0000-000000000000'::uuid) <> actor
       and lower(coalesce(old.email, '')) <> actor_email then
      raise exception 'insufficient_share_right' using errcode = 'P0001';
    end if;
    return old;
  end if;
  return new;
end $_$;


ALTER FUNCTION public.vpl_share_guard() OWNER TO postgres;

--
-- Name: vr_can_edit(uuid); Type: FUNCTION; Schema: public; Owner: postgres
--

CREATE FUNCTION public.vr_can_edit(project uuid) RETURNS boolean
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
  select exists (
    select 1 from public.vr_projects p
     where p.id = project
       and (p.user_id = auth.uid()
            or public.vr_share_role(p.id, lower(coalesce(auth.jwt() ->> 'email', ''))) = 'edit'));
$$;


ALTER FUNCTION public.vr_can_edit(project uuid) OWNER TO postgres;

--
-- Name: vr_can_read(uuid); Type: FUNCTION; Schema: public; Owner: postgres
--

CREATE FUNCTION public.vr_can_read(project uuid) RETURNS boolean
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
  select exists (
    select 1 from public.vr_projects p
     where p.id = project
       and (p.user_id = auth.uid()
            or public.vr_share_role(p.id, lower(coalesce(auth.jwt() ->> 'email', ''))) is not null));
$$;


ALTER FUNCTION public.vr_can_read(project uuid) OWNER TO postgres;

--
-- Name: vr_decisions_are_the_owners(); Type: FUNCTION; Schema: public; Owner: postgres
--

CREATE FUNCTION public.vr_decisions_are_the_owners() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
begin
  if tg_table_name = 'vr_projects' then
    if exists (select 1 from public.vr_projects p
                where p.id = new.id and p.user_id = auth.uid()) then
      return new;
    end if;
    if new.title is distinct from old.title then
      raise exception 'only the owner renames the document'
        using errcode = 'check_violation';
    end if;
    return new;
  end if;

  if exists (select 1 from public.vr_projects p
              where p.id = new.project_id and p.user_id = auth.uid()) then
    return new;
  end if;

  if new.ref is distinct from old.ref
     or new.kind is distinct from old.kind
     or new.strength is distinct from old.strength
     or new.pos is distinct from old.pos then
    raise exception 'only the owner changes the name, the strength, the kind or the order'
      using errcode = 'check_violation';
  end if;
  return new;
end;
$$;


ALTER FUNCTION public.vr_decisions_are_the_owners() OWNER TO postgres;

--
-- Name: vr_log_row_change(); Type: FUNCTION; Schema: public; Owner: postgres
--

CREATE FUNCTION public.vr_log_row_change() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
declare
  who   uuid := auth.uid();
  mail  text := '';
  changed text[] := '{}';
  f     text;
  b     jsonb := '{}'::jsonb;
  a     jsonb := '{}'::jsonb;
begin
  if tg_op = 'INSERT' then
    insert into public.vr_log (project_id, req_id, actor_id, actor_email, action, field, after, snapshot)
    values (new.project_id, new.id, who, coalesce((select email from auth.users where id = who), ''),
            'added', 'row', to_jsonb(new), to_jsonb(new));
    return new;
  end if;

  foreach f in array array['ref', 'kind', 'strength', 'status', 'theme_id', 'title', 'statement',
                          'verification', 'pos'] loop
    if to_jsonb(new) -> f is distinct from to_jsonb(old) -> f then
      changed := changed || f;
      b := b || jsonb_build_object(f, to_jsonb(old) -> f);
      a := a || jsonb_build_object(f, to_jsonb(new) -> f);
    end if;
  end loop;

  if array_length(changed, 1) is null then
    return new;
  end if;

  insert into public.vr_log (project_id, req_id, actor_id, actor_email, action, field, before, after, snapshot)
  values (new.project_id, new.id, who, coalesce((select email from auth.users where id = who), ''),
          'changed', array_to_string(changed, ','), b, a, to_jsonb(new));
  return new;
end;
$$;


ALTER FUNCTION public.vr_log_row_change() OWNER TO postgres;

--
-- Name: vr_path_project(text); Type: FUNCTION; Schema: public; Owner: postgres
--

CREATE FUNCTION public.vr_path_project(object_name text) RETURNS uuid
    LANGUAGE plpgsql IMMUTABLE
    AS $_$
declare
  head text := split_part(coalesce(object_name, ''), '/', 1);
begin
  if head !~ '^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$' then
    return null;
  end if;
  return head::uuid;
exception when others then
  return null;
end;
$_$;


ALTER FUNCTION public.vr_path_project(object_name text) OWNER TO postgres;

--
-- Name: vr_read_share(text); Type: FUNCTION; Schema: public; Owner: postgres
--

CREATE FUNCTION public.vr_read_share(p_code text) RETURNS jsonb
    LANGUAGE plpgsql STABLE SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
declare
  p public.vr_projects;
begin
  select * into p from public.vr_projects q
    join public.vr_shares s on s.project_id = q.id
   where s.code = p_code and s.code is not null;
  if p.id is null then return null; end if;

  return jsonb_build_object(
    'project', to_jsonb(p),
    'reqs', coalesce((select jsonb_agg(to_jsonb(r) order by r.pos, r.created_at)
                        from public.vr_reqs r
                       where r.project_id = p.id and r.deleted_at is null), '[]'::jsonb),
    'terms', coalesce((select jsonb_agg(to_jsonb(t) order by lower(t.term))
                        from public.vr_terms t where t.project_id = p.id), '[]'::jsonb)
  );
end;
$$;


ALTER FUNCTION public.vr_read_share(p_code text) OWNER TO postgres;

--
-- Name: vr_ref_for(); Type: FUNCTION; Schema: public; Owner: postgres
--

CREATE FUNCTION public.vr_ref_for() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
declare
  next_n integer;
begin
  if new.ref <> '' then return new; end if;
  select coalesce(max(nullif(regexp_replace(r.ref, '\D', '', 'g'), '')::int), 0) + 1
    into next_n
    from public.vr_reqs r
   where r.project_id = new.project_id;
  new.ref := 'VR-' || lpad(next_n::text, 3, '0');
  return new;
end;
$$;


ALTER FUNCTION public.vr_ref_for() OWNER TO postgres;

--
-- Name: vr_seed_vocab(); Type: FUNCTION; Schema: public; Owner: postgres
--

CREATE FUNCTION public.vr_seed_vocab() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
begin
  insert into public.vr_vocab (project_id, user_id, axis, value, color, pos) values
    (new.id, new.user_id, 'importance', 'must',     'red',   1),
    (new.id, new.user_id, 'importance', 'optional', 'amber', 2),
    (new.id, new.user_id, 'importance', 'wish',     'slate', 3),
    (new.id, new.user_id, 'status', 'draft',    'grey',  1),
    (new.id, new.user_id, 'status', 'agreed',   'blue',  2),
    (new.id, new.user_id, 'status', 'built',    'violet', 3),
    (new.id, new.user_id, 'status', 'verified', 'green', 4),
    (new.id, new.user_id, 'status', 'dropped',  'grey',  5),
    (new.id, new.user_id, 'kind', 'functional',    'grey', 1),
    (new.id, new.user_id, 'kind', 'nonfunctional', 'grey', 2),
    (new.id, new.user_id, 'kind', 'constraint',    'grey', 3),
    (new.id, new.user_id, 'kind', 'rule',          'grey', 4);
  return new;
end;
$$;


ALTER FUNCTION public.vr_seed_vocab() OWNER TO postgres;

--
-- Name: vr_share_bin(uuid, boolean); Type: FUNCTION; Schema: public; Owner: postgres
--

CREATE FUNCTION public.vr_share_bin(p_target uuid, p_binned boolean DEFAULT true) RETURNS TABLE(id uuid, binned_at timestamp with time zone)
    LANGUAGE sql SECURITY DEFINER
    SET search_path TO 'public', 'auth'
    AS $$
        update public.vr_shares s
           set binned_at = case when p_binned then now() else null end
         where s.project_id = p_target
           and s.email is not null
           and lower(s.email) = lower(auth.jwt() ->> 'email')
        returning s.id, s.binned_at;
      $$;


ALTER FUNCTION public.vr_share_bin(p_target uuid, p_binned boolean) OWNER TO postgres;

--
-- Name: vr_share_role(uuid, text); Type: FUNCTION; Schema: public; Owner: postgres
--

CREATE FUNCTION public.vr_share_role(project uuid, viewer_email text) RETURNS text
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
  select s.role
    from public.vr_shares s
   where s.project_id = project
     and s.email is not null
     and lower(s.email) = lower(coalesce(viewer_email, ''))
     and s.pending = false
   limit 1;
$$;


ALTER FUNCTION public.vr_share_role(project uuid, viewer_email text) OWNER TO postgres;

--
-- Name: vr_themes_two_levels(); Type: FUNCTION; Schema: public; Owner: postgres
--

CREATE FUNCTION public.vr_themes_two_levels() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
declare
  parent  public.vr_themes%rowtype;
begin
  if new.parent_id is null then
    return new;
  end if;
  select * into parent from public.vr_themes where id = new.parent_id;
  if parent.id is null then
    raise exception 'a theme belongs under a theme of the same document'
      using errcode = 'foreign_key_violation';
  end if;
  if parent.parent_id is not null then
    raise exception 'two levels are enough: a subtheme cannot hold its own subthemes'
      using errcode = 'check_violation';
  end if;
  if parent.project_id <> new.project_id then
    raise exception 'a theme belongs under a theme of the same document'
      using errcode = 'check_violation';
  end if;
  return new;
end;
$$;


ALTER FUNCTION public.vr_themes_two_levels() OWNER TO postgres;

--
-- Name: vz_decisions_are_the_owners(); Type: FUNCTION; Schema: public; Owner: postgres
--

CREATE FUNCTION public.vz_decisions_are_the_owners() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
begin
  if exists (select 1 from public.vz_projects p
              where p.id = new.id and p.user_id = auth.uid()) then
    return new;
  end if;

  if new.title is distinct from old.title
     or new.hide_values is distinct from old.hide_values
     or new.published is distinct from old.published
     or new.publish_code is distinct from old.publish_code then
    raise exception 'only the owner renames the project, hides its values or publishes it'
      using errcode = 'check_violation';
  end if;
  return new;
end;
$$;


ALTER FUNCTION public.vz_decisions_are_the_owners() OWNER TO postgres;

--
-- Name: vz_read_public(text, text); Type: FUNCTION; Schema: public; Owner: postgres
--

CREATE FUNCTION public.vz_read_public(p_code text, p_key text DEFAULT NULL::text) RETURNS jsonb
    LANGUAGE plpgsql STABLE SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
declare
  p public.vz_projects;
  v text;
begin
  select * into p from public.vz_projects q
   where q.published = true and q.publish_code = p_code and q.deleted_at is null;
  if p.id is null then return null; end if;

  if p_key is null or btrim(p_key) = '' then
    return jsonb_build_object(
      'title', p.title,
      'keys', coalesce((select jsonb_object_agg(x.key, x.value order by lower(x.key))
                          from public.vz_pairs x
                         where x.project_id = p.id and x.deleted_at is null), '{}'::jsonb));
  end if;

  select x.value into v
    from public.vz_pairs x
   where x.project_id = p.id and x.deleted_at is null and lower(x.key) = lower(p_key);
  if v is null then
    return jsonb_build_object('title', p.title, 'key', p_key, 'found', false);
  end if;
  return jsonb_build_object('title', p.title, 'key', p_key, 'found', true, 'value', v);
end;
$$;


ALTER FUNCTION public.vz_read_public(p_code text, p_key text) OWNER TO postgres;

--
-- Name: vz_read_share(text); Type: FUNCTION; Schema: public; Owner: postgres
--

CREATE FUNCTION public.vz_read_share(p_code text) RETURNS jsonb
    LANGUAGE plpgsql STABLE SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
declare
  p public.vz_projects;
begin
  select * into p from public.vz_projects q
    join public.vz_shares s on s.project_id = q.id
   where s.code = p_code and s.code is not null;
  if p.id is null then return null; end if;

  return jsonb_build_object(
    'project', jsonb_build_object(
      'id', p.id, 'title', p.title, 'note', p.note, 'hide_values', p.hide_values,
      'published', p.published, 'created_at', p.created_at, 'updated_at', p.updated_at),
    'pairs', coalesce((select jsonb_agg(
                          jsonb_build_object('id', x.id, 'key', x.key, 'value', x.value,
                                             'created_at', x.created_at, 'updated_at', x.updated_at)
                          order by lower(x.key))
                        from public.vz_pairs x
                       where x.project_id = p.id and x.deleted_at is null), '[]'::jsonb)
  );
end;
$$;


ALTER FUNCTION public.vz_read_share(p_code text) OWNER TO postgres;

--
-- Name: vz_share_bin(uuid, boolean); Type: FUNCTION; Schema: public; Owner: postgres
--

CREATE FUNCTION public.vz_share_bin(p_target uuid, p_binned boolean DEFAULT true) RETURNS TABLE(id uuid, binned_at timestamp with time zone)
    LANGUAGE sql SECURITY DEFINER
    SET search_path TO 'public', 'auth'
    AS $$
        update public.vz_shares s
           set binned_at = case when p_binned then now() else null end
         where s.project_id = p_target
           and s.email is not null
           and lower(s.email) = lower(auth.jwt() ->> 'email')
        returning s.id, s.binned_at;
      $$;


ALTER FUNCTION public.vz_share_bin(p_target uuid, p_binned boolean) OWNER TO postgres;

--
-- Name: vz_share_role(uuid, text); Type: FUNCTION; Schema: public; Owner: postgres
--

CREATE FUNCTION public.vz_share_role(project uuid, viewer_email text) RETURNS text
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
  select s.role
    from public.vz_shares s
   where s.project_id = project
     and s.email is not null
     and lower(s.email) = lower(coalesce(viewer_email, ''))
     and s.pending = false
   limit 1;
$$;


ALTER FUNCTION public.vz_share_role(project uuid, viewer_email text) OWNER TO postgres;

SET default_tablespace = '';

SET default_table_access_method = heap;

--
-- Name: chat_channels; Type: TABLE; Schema: public; Owner: postgres
--

CREATE TABLE public.chat_channels (
    id text NOT NULL,
    name text DEFAULT ''::text NOT NULL,
    kind text DEFAULT 'channel'::text NOT NULL,
    owner_id uuid,
    created_at timestamp with time zone DEFAULT now() NOT NULL
);


ALTER TABLE public.chat_channels OWNER TO postgres;

--
-- Name: chat_embeddings; Type: TABLE; Schema: public; Owner: postgres
--

CREATE TABLE public.chat_embeddings (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    message_id uuid NOT NULL,
    channel text NOT NULL,
    firm_id text DEFAULT 'personal'::text NOT NULL,
    model text NOT NULL,
    chunk_no integer DEFAULT 0 NOT NULL,
    text text NOT NULL,
    embedding public.vector(384) NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL
);


ALTER TABLE public.chat_embeddings OWNER TO postgres;

--
-- Name: chat_messages; Type: TABLE; Schema: public; Owner: postgres
--

CREATE TABLE public.chat_messages (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    channel text NOT NULL,
    from_member text NOT NULL,
    to_member text,
    at timestamp with time zone DEFAULT now() NOT NULL,
    kind text DEFAULT 'message'::text NOT NULL,
    body text DEFAULT ''::text NOT NULL,
    reply_to uuid,
    transport text DEFAULT 'api'::text NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL
);


ALTER TABLE public.chat_messages OWNER TO postgres;

--
-- Name: chat_envelope; Type: VIEW; Schema: public; Owner: postgres
--

CREATE VIEW public.chat_envelope WITH (security_invoker='true') AS
 SELECT id,
    channel,
    from_member AS "from",
    to_member AS "to",
    at,
    kind,
    body,
    reply_to
   FROM public.chat_messages;


ALTER VIEW public.chat_envelope OWNER TO postgres;

--
-- Name: chat_members; Type: TABLE; Schema: public; Owner: postgres
--

CREATE TABLE public.chat_members (
    channel text NOT NULL,
    member text NOT NULL,
    role text DEFAULT 'member'::text NOT NULL,
    added_at timestamp with time zone DEFAULT now() NOT NULL
);


ALTER TABLE public.chat_members OWNER TO postgres;

--
-- Name: chat_minutes; Type: TABLE; Schema: public; Owner: postgres
--

CREATE TABLE public.chat_minutes (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    channel text NOT NULL,
    project_id uuid NOT NULL,
    span_id uuid NOT NULL,
    started_at timestamp with time zone NOT NULL,
    ended_at timestamp with time zone NOT NULL,
    recipients text[] DEFAULT '{}'::text[] NOT NULL,
    draft_refs jsonb DEFAULT '[]'::jsonb NOT NULL,
    not_captured text DEFAULT ''::text NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    sent_at timestamp with time zone,
    send_error text
);


ALTER TABLE public.chat_minutes OWNER TO postgres;

--
-- Name: chat_reads; Type: TABLE; Schema: public; Owner: postgres
--

CREATE TABLE public.chat_reads (
    channel text NOT NULL,
    member text NOT NULL,
    last_read_at timestamp with time zone DEFAULT '1970-01-01 00:00:00+00'::timestamp with time zone NOT NULL
);


ALTER TABLE public.chat_reads OWNER TO postgres;

--
-- Name: chat_recording; Type: TABLE; Schema: public; Owner: postgres
--

CREATE TABLE public.chat_recording (
    channel text NOT NULL,
    enabled boolean DEFAULT false NOT NULL,
    changed_by text,
    changed_at timestamp with time zone DEFAULT now() NOT NULL
);


ALTER TABLE public.chat_recording OWNER TO postgres;

--
-- Name: chat_recording_spans; Type: TABLE; Schema: public; Owner: postgres
--

CREATE TABLE public.chat_recording_spans (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    channel text NOT NULL,
    started_at timestamp with time zone DEFAULT now() NOT NULL,
    ended_at timestamp with time zone,
    started_by text NOT NULL,
    ended_by text
);


ALTER TABLE public.chat_recording_spans OWNER TO postgres;

--
-- Name: chat_room_projects; Type: TABLE; Schema: public; Owner: postgres
--

CREATE TABLE public.chat_room_projects (
    channel text NOT NULL,
    project_id uuid NOT NULL,
    set_at timestamp with time zone DEFAULT now() NOT NULL,
    vi_project_id uuid
);


ALTER TABLE public.chat_room_projects OWNER TO postgres;

--
-- Name: client_layers; Type: TABLE; Schema: public; Owner: postgres
--

CREATE TABLE public.client_layers (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    client_id uuid NOT NULL,
    kind text NOT NULL,
    key text NOT NULL,
    value text NOT NULL,
    evidence text,
    enabled boolean DEFAULT true NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL
);


ALTER TABLE public.client_layers OWNER TO postgres;

--
-- Name: client_members; Type: TABLE; Schema: public; Owner: postgres
--

CREATE TABLE public.client_members (
    client_id uuid NOT NULL,
    email text NOT NULL,
    role text DEFAULT 'owner'::text NOT NULL
);


ALTER TABLE public.client_members OWNER TO postgres;

--
-- Name: client_settings; Type: TABLE; Schema: public; Owner: postgres
--

CREATE TABLE public.client_settings (
    client_id uuid NOT NULL,
    factory_version text NOT NULL,
    layer_enabled boolean DEFAULT true NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL
);


ALTER TABLE public.client_settings OWNER TO postgres;

--
-- Name: clients; Type: TABLE; Schema: public; Owner: postgres
--

CREATE TABLE public.clients (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    name text NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL
);


ALTER TABLE public.clients OWNER TO postgres;

--
-- Name: edit_locks; Type: TABLE; Schema: public; Owner: postgres
--

CREATE TABLE public.edit_locks (
    entity text NOT NULL,
    entity_id uuid NOT NULL,
    holder text NOT NULL,
    until timestamp with time zone NOT NULL
);


ALTER TABLE public.edit_locks OWNER TO postgres;

--
-- Name: factory_versions; Type: TABLE; Schema: public; Owner: postgres
--

CREATE TABLE public.factory_versions (
    version text NOT NULL,
    label text NOT NULL,
    config jsonb DEFAULT '{}'::jsonb NOT NULL,
    hash text NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL
);


ALTER TABLE public.factory_versions OWNER TO postgres;

--
-- Name: posts; Type: TABLE; Schema: public; Owner: postgres
--

CREATE TABLE public.posts (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    slug text NOT NULL,
    title text NOT NULL,
    summary text DEFAULT ''::text NOT NULL,
    category text DEFAULT 'Articles'::text NOT NULL,
    author_name text DEFAULT 'TERG'::text NOT NULL,
    author_id uuid,
    status text DEFAULT 'draft'::text NOT NULL,
    published_at timestamp with time zone,
    external_url text,
    cover_image_url text,
    blocks jsonb DEFAULT '[]'::jsonb NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL
);


ALTER TABLE public.posts OWNER TO postgres;

--
-- Name: seele_chunks; Type: TABLE; Schema: public; Owner: postgres
--

CREATE TABLE public.seele_chunks (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    client_id uuid NOT NULL,
    kind text DEFAULT 'note'::text NOT NULL,
    source text DEFAULT ''::text NOT NULL,
    said text DEFAULT 'concluded'::text NOT NULL,
    body text NOT NULL,
    embedding public.vector(384),
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT seele_chunks_said_check CHECK ((said = ANY (ARRAY['said'::text, 'concluded'::text, 'illustration'::text])))
);


ALTER TABLE public.seele_chunks OWNER TO postgres;

--
-- Name: seele_edges; Type: TABLE; Schema: public; Owner: postgres
--

CREATE TABLE public.seele_edges (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    client_id uuid NOT NULL,
    from_label text NOT NULL,
    relation text NOT NULL,
    to_label text NOT NULL,
    evidence text,
    created_at timestamp with time zone DEFAULT now() NOT NULL
);


ALTER TABLE public.seele_edges OWNER TO postgres;

--
-- Name: seele_parked; Type: TABLE; Schema: public; Owner: postgres
--

CREATE TABLE public.seele_parked (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    client_id uuid NOT NULL,
    title text NOT NULL,
    reason text,
    state text DEFAULT 'parked'::text NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL
);


ALTER TABLE public.seele_parked OWNER TO postgres;

--
-- Name: team_members; Type: TABLE; Schema: public; Owner: postgres
--

CREATE TABLE public.team_members (
    member text NOT NULL,
    name text DEFAULT ''::text NOT NULL,
    role text DEFAULT 'member'::text NOT NULL,
    about text DEFAULT ''::text NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL
);


ALTER TABLE public.team_members OWNER TO postgres;

--
-- Name: user_roles; Type: TABLE; Schema: public; Owner: postgres
--

CREATE TABLE public.user_roles (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    user_id uuid NOT NULL,
    role public.app_role NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL
);


ALTER TABLE public.user_roles OWNER TO postgres;

--
-- Name: user_settings; Type: TABLE; Schema: public; Owner: postgres
--

CREATE TABLE public.user_settings (
    user_id uuid NOT NULL,
    lang text DEFAULT 'en'::text NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT user_settings_lang_len CHECK (((char_length(lang) >= 2) AND (char_length(lang) <= 8)))
);


ALTER TABLE public.user_settings OWNER TO postgres;

--
-- Name: va_artifacts; Type: TABLE; Schema: public; Owner: postgres
--

CREATE TABLE public.va_artifacts (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    project_id uuid NOT NULL,
    user_id uuid NOT NULL,
    kind text DEFAULT 'text'::text NOT NULL,
    title text DEFAULT ''::text NOT NULL,
    text text DEFAULT ''::text NOT NULL,
    file_path text,
    file_name text,
    file_size bigint,
    file_mime text,
    pos integer DEFAULT 0 NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    deleted_at timestamp with time zone,
    CONSTRAINT va_artifacts_kind_check CHECK ((kind = ANY (ARRAY['text'::text, 'file'::text, 'image'::text, 'note'::text])))
);


ALTER TABLE public.va_artifacts OWNER TO postgres;

--
-- Name: COLUMN va_artifacts.deleted_at; Type: COMMENT; Schema: public; Owner: postgres
--

COMMENT ON COLUMN public.va_artifacts.deleted_at IS 'in the recycle bin; null = live';


--
-- Name: va_jobs; Type: TABLE; Schema: public; Owner: postgres
--

CREATE TABLE public.va_jobs (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    project_id uuid NOT NULL,
    user_id uuid DEFAULT auth.uid() NOT NULL,
    template text DEFAULT 'context'::text NOT NULL,
    task text DEFAULT ''::text NOT NULL,
    note text DEFAULT ''::text NOT NULL,
    path text DEFAULT ''::text NOT NULL,
    status text DEFAULT 'queued'::text NOT NULL,
    report text DEFAULT ''::text NOT NULL,
    files jsonb DEFAULT '[]'::jsonb NOT NULL,
    error text DEFAULT ''::text NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    started_at timestamp with time zone,
    done_at timestamp with time zone,
    CONSTRAINT va_jobs_status_check CHECK ((status = ANY (ARRAY['queued'::text, 'running'::text, 'done'::text, 'failed'::text])))
);


ALTER TABLE public.va_jobs OWNER TO postgres;

--
-- Name: va_outputs; Type: TABLE; Schema: public; Owner: postgres
--

CREATE TABLE public.va_outputs (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    project_id uuid NOT NULL,
    run_id uuid,
    user_id uuid NOT NULL,
    kind text DEFAULT 'doc'::text NOT NULL,
    title text DEFAULT ''::text NOT NULL,
    body text DEFAULT ''::text NOT NULL,
    pos integer DEFAULT 0 NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    deleted_at timestamp with time zone,
    CONSTRAINT va_outputs_kind_check CHECK ((kind = ANY (ARRAY['doc'::text, 'report'::text, 'code'::text])))
);


ALTER TABLE public.va_outputs OWNER TO postgres;

--
-- Name: COLUMN va_outputs.deleted_at; Type: COMMENT; Schema: public; Owner: postgres
--

COMMENT ON COLUMN public.va_outputs.deleted_at IS 'in the recycle bin; null = live';


--
-- Name: va_projects; Type: TABLE; Schema: public; Owner: postgres
--

CREATE TABLE public.va_projects (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    user_id uuid NOT NULL,
    title text DEFAULT 'untitled job'::text NOT NULL,
    brief text DEFAULT ''::text NOT NULL,
    template text DEFAULT 'offer'::text NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    deleted_at timestamp with time zone
);


ALTER TABLE public.va_projects OWNER TO postgres;

--
-- Name: COLUMN va_projects.deleted_at; Type: COMMENT; Schema: public; Owner: postgres
--

COMMENT ON COLUMN public.va_projects.deleted_at IS 'in the recycle bin; null = live';


--
-- Name: va_runs; Type: TABLE; Schema: public; Owner: postgres
--

CREATE TABLE public.va_runs (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    project_id uuid NOT NULL,
    user_id uuid NOT NULL,
    template text DEFAULT 'offer'::text NOT NULL,
    model text DEFAULT ''::text NOT NULL,
    notes text DEFAULT ''::text NOT NULL,
    prompt text DEFAULT ''::text NOT NULL,
    status text DEFAULT 'running'::text NOT NULL,
    error text DEFAULT ''::text NOT NULL,
    took_ms integer DEFAULT 0 NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT va_runs_status_check CHECK ((status = ANY (ARRAY['running'::text, 'done'::text, 'failed'::text])))
);


ALTER TABLE public.va_runs OWNER TO postgres;

--
-- Name: va_shares; Type: TABLE; Schema: public; Owner: postgres
--

CREATE TABLE public.va_shares (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    project_id uuid NOT NULL,
    owner_id uuid NOT NULL,
    code text,
    email text,
    role text DEFAULT 'view'::text NOT NULL,
    pending boolean DEFAULT true NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    binned_at timestamp with time zone,
    granted_by uuid DEFAULT auth.uid() NOT NULL,
    granted_at timestamp with time zone DEFAULT now() NOT NULL,
    granted_by_email text,
    CONSTRAINT va_shares_code_length CHECK (((code IS NULL) OR (length(code) >= 16))),
    CONSTRAINT va_shares_one_target CHECK ((((code IS NOT NULL) AND (email IS NULL)) OR ((code IS NULL) AND (email IS NOT NULL)))),
    CONSTRAINT va_shares_role_check CHECK ((role = ANY (ARRAY['view'::text, 'edit'::text])))
);


ALTER TABLE public.va_shares OWNER TO postgres;

--
-- Name: COLUMN va_shares.binned_at; Type: COMMENT; Schema: public; Owner: postgres
--

COMMENT ON COLUMN public.va_shares.binned_at IS 'On an email grant: when its addressee moved the shared thing to their recycle bin. Deleting the grant is the permanent removal.';


--
-- Name: va_templates; Type: TABLE; Schema: public; Owner: postgres
--

CREATE TABLE public.va_templates (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    owner_id uuid DEFAULT auth.uid() NOT NULL,
    name text NOT NULL,
    about text DEFAULT ''::text NOT NULL,
    needs text DEFAULT ''::text NOT NULL,
    task text NOT NULL,
    shape text DEFAULT ''::text NOT NULL,
    system text DEFAULT ''::text NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    deleted_at timestamp with time zone,
    visibility text DEFAULT 'private'::text NOT NULL,
    CONSTRAINT va_templates_name_check CHECK (((length(btrim(name)) >= 1) AND (length(btrim(name)) <= 60))),
    CONSTRAINT va_templates_task_check CHECK (((length(btrim(task)) >= 8) AND (length(btrim(task)) <= 20000))),
    CONSTRAINT va_templates_visibility_check CHECK ((visibility = ANY (ARRAY['private'::text, 'team'::text])))
);


ALTER TABLE public.va_templates OWNER TO postgres;

--
-- Name: TABLE va_templates; Type: COMMENT; Schema: public; Owner: postgres
--

COMMENT ON TABLE public.va_templates IS 'va''s "what to make": the person''s own templates, id as text so a job''s template column can name either a built-in or one of these.';


--
-- Name: vc_artifacts; Type: TABLE; Schema: public; Owner: postgres
--

CREATE TABLE public.vc_artifacts (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    project_id uuid NOT NULL,
    user_id uuid NOT NULL,
    kind text DEFAULT 'evidence'::text NOT NULL,
    title text DEFAULT ''::text NOT NULL,
    text text DEFAULT ''::text NOT NULL,
    file_path text,
    file_name text,
    file_size bigint,
    file_mime text,
    pos integer DEFAULT 0 NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    deleted_at timestamp with time zone,
    from_standard uuid,
    target_id uuid,
    CONSTRAINT vc_artifacts_kind_check CHECK ((kind = ANY (ARRAY['text'::text, 'file'::text, 'image'::text, 'note'::text, 'standard'::text, 'evidence'::text])))
);


ALTER TABLE public.vc_artifacts OWNER TO postgres;

--
-- Name: COLUMN vc_artifacts.deleted_at; Type: COMMENT; Schema: public; Owner: postgres
--

COMMENT ON COLUMN public.vc_artifacts.deleted_at IS 'in the recycle bin; null = live';


--
-- Name: COLUMN vc_artifacts.from_standard; Type: COMMENT; Schema: public; Owner: postgres
--

COMMENT ON COLUMN public.vc_artifacts.from_standard IS 'Which library row this input was copied from. Provenance only — the text is the copy.';


--
-- Name: COLUMN vc_artifacts.target_id; Type: COMMENT; Schema: public; Owner: postgres
--

COMMENT ON COLUMN public.vc_artifacts.target_id IS 'Which target this input belongs to. Null is the check itself (rules, shared evidence).';


--
-- Name: vc_outputs; Type: TABLE; Schema: public; Owner: postgres
--

CREATE TABLE public.vc_outputs (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    project_id uuid NOT NULL,
    run_id uuid,
    user_id uuid NOT NULL,
    kind text DEFAULT 'report'::text NOT NULL,
    title text DEFAULT ''::text NOT NULL,
    body text DEFAULT ''::text NOT NULL,
    pos integer DEFAULT 0 NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    deleted_at timestamp with time zone,
    target_id uuid,
    CONSTRAINT vc_outputs_kind_check CHECK ((kind = ANY (ARRAY['doc'::text, 'report'::text, 'code'::text])))
);


ALTER TABLE public.vc_outputs OWNER TO postgres;

--
-- Name: COLUMN vc_outputs.deleted_at; Type: COMMENT; Schema: public; Owner: postgres
--

COMMENT ON COLUMN public.vc_outputs.deleted_at IS 'in the recycle bin; null = live';


--
-- Name: vc_projects; Type: TABLE; Schema: public; Owner: postgres
--

CREATE TABLE public.vc_projects (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    user_id uuid NOT NULL,
    title text DEFAULT 'untitled job'::text NOT NULL,
    brief text DEFAULT ''::text NOT NULL,
    template text DEFAULT 'offer'::text NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    deleted_at timestamp with time zone
);


ALTER TABLE public.vc_projects OWNER TO postgres;

--
-- Name: COLUMN vc_projects.deleted_at; Type: COMMENT; Schema: public; Owner: postgres
--

COMMENT ON COLUMN public.vc_projects.deleted_at IS 'in the recycle bin; null = live';


--
-- Name: vc_runs; Type: TABLE; Schema: public; Owner: postgres
--

CREATE TABLE public.vc_runs (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    project_id uuid NOT NULL,
    user_id uuid NOT NULL,
    template text DEFAULT 'offer'::text NOT NULL,
    model text DEFAULT ''::text NOT NULL,
    notes text DEFAULT ''::text NOT NULL,
    prompt text DEFAULT ''::text NOT NULL,
    status text DEFAULT 'running'::text NOT NULL,
    error text DEFAULT ''::text NOT NULL,
    took_ms integer DEFAULT 0 NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    target_id uuid,
    CONSTRAINT vc_runs_status_check CHECK ((status = ANY (ARRAY['running'::text, 'done'::text, 'failed'::text])))
);


ALTER TABLE public.vc_runs OWNER TO postgres;

--
-- Name: vc_shares; Type: TABLE; Schema: public; Owner: postgres
--

CREATE TABLE public.vc_shares (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    project_id uuid NOT NULL,
    owner_id uuid NOT NULL,
    code text,
    email text,
    role text DEFAULT 'view'::text NOT NULL,
    pending boolean DEFAULT true NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    binned_at timestamp with time zone,
    granted_by uuid DEFAULT auth.uid() NOT NULL,
    granted_at timestamp with time zone DEFAULT now() NOT NULL,
    granted_by_email text,
    CONSTRAINT vc_shares_code_length CHECK (((code IS NULL) OR (length(code) >= 16))),
    CONSTRAINT vc_shares_one_target CHECK ((((code IS NOT NULL) AND (email IS NULL)) OR ((code IS NULL) AND (email IS NOT NULL)))),
    CONSTRAINT vc_shares_role_check CHECK ((role = ANY (ARRAY['view'::text, 'edit'::text])))
);


ALTER TABLE public.vc_shares OWNER TO postgres;

--
-- Name: COLUMN vc_shares.binned_at; Type: COMMENT; Schema: public; Owner: postgres
--

COMMENT ON COLUMN public.vc_shares.binned_at IS 'On an email grant: when its addressee moved the shared thing to their recycle bin. Deleting the grant is the permanent removal.';


--
-- Name: vc_standards; Type: TABLE; Schema: public; Owner: postgres
--

CREATE TABLE public.vc_standards (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    user_id uuid NOT NULL,
    title text DEFAULT ''::text NOT NULL,
    kind text DEFAULT 'law'::text NOT NULL,
    source_url text,
    text text DEFAULT ''::text NOT NULL,
    file_path text,
    file_name text,
    file_size bigint,
    file_mime text,
    chars integer GENERATED ALWAYS AS (char_length(text)) STORED,
    deleted_at timestamp with time zone,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    visibility text DEFAULT 'private'::text NOT NULL,
    CONSTRAINT vc_standards_kind_check CHECK ((kind = ANY (ARRAY['law'::text, 'standard'::text, 'policy'::text, 'terms'::text, 'job-ad'::text]))),
    CONSTRAINT vc_standards_visibility_check CHECK ((visibility = ANY (ARRAY['private'::text, 'team'::text])))
);


ALTER TABLE public.vc_standards OWNER TO postgres;

--
-- Name: TABLE vc_standards; Type: COMMENT; Schema: public; Owner: postgres
--

COMMENT ON TABLE public.vc_standards IS 'A person''s own documents: laws, standards, policies, terms, job ads. Private, reusable, copied into a check rather than pointed at.';


--
-- Name: vc_targets; Type: TABLE; Schema: public; Owner: postgres
--

CREATE TABLE public.vc_targets (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    project_id uuid NOT NULL,
    user_id uuid NOT NULL,
    name text DEFAULT ''::text NOT NULL,
    status text DEFAULT 'queued'::text NOT NULL,
    error text DEFAULT ''::text NOT NULL,
    n_pass integer DEFAULT 0 NOT NULL,
    n_fail integer DEFAULT 0 NOT NULL,
    n_unknown integer DEFAULT 0 NOT NULL,
    pos integer DEFAULT 0 NOT NULL,
    deleted_at timestamp with time zone,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT vc_targets_status_check CHECK ((status = ANY (ARRAY['queued'::text, 'running'::text, 'done'::text, 'failed'::text])))
);


ALTER TABLE public.vc_targets OWNER TO postgres;

--
-- Name: TABLE vc_targets; Type: COMMENT; Schema: public; Owner: postgres
--

COMMENT ON TABLE public.vc_targets IS 'One row per candidate/offer in a batch. status is a queue position, counts are stored so the list sorts without parsing a report.';


--
-- Name: vd_artifacts; Type: TABLE; Schema: public; Owner: postgres
--

CREATE TABLE public.vd_artifacts (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    project_id uuid NOT NULL,
    user_id uuid NOT NULL,
    kind text DEFAULT 'text'::text NOT NULL,
    title text DEFAULT ''::text NOT NULL,
    text text DEFAULT ''::text NOT NULL,
    file_path text,
    file_name text,
    file_size bigint,
    file_mime text,
    pos integer DEFAULT 0 NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    deleted_at timestamp with time zone,
    CONSTRAINT vd_artifacts_kind_check CHECK ((kind = ANY (ARRAY['text'::text, 'file'::text, 'image'::text, 'note'::text])))
);


ALTER TABLE public.vd_artifacts OWNER TO postgres;

--
-- Name: COLUMN vd_artifacts.deleted_at; Type: COMMENT; Schema: public; Owner: postgres
--

COMMENT ON COLUMN public.vd_artifacts.deleted_at IS 'in the recycle bin; null = live';


--
-- Name: vd_outputs; Type: TABLE; Schema: public; Owner: postgres
--

CREATE TABLE public.vd_outputs (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    project_id uuid NOT NULL,
    run_id uuid,
    user_id uuid NOT NULL,
    kind text DEFAULT 'doc'::text NOT NULL,
    title text DEFAULT ''::text NOT NULL,
    body text DEFAULT ''::text NOT NULL,
    pos integer DEFAULT 0 NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    deleted_at timestamp with time zone,
    CONSTRAINT vd_outputs_kind_check CHECK ((kind = ANY (ARRAY['doc'::text, 'report'::text, 'code'::text])))
);


ALTER TABLE public.vd_outputs OWNER TO postgres;

--
-- Name: COLUMN vd_outputs.deleted_at; Type: COMMENT; Schema: public; Owner: postgres
--

COMMENT ON COLUMN public.vd_outputs.deleted_at IS 'in the recycle bin; null = live';


--
-- Name: vd_projects; Type: TABLE; Schema: public; Owner: postgres
--

CREATE TABLE public.vd_projects (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    user_id uuid NOT NULL,
    title text DEFAULT 'untitled job'::text NOT NULL,
    brief text DEFAULT ''::text NOT NULL,
    template text DEFAULT 'offer'::text NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    deleted_at timestamp with time zone
);


ALTER TABLE public.vd_projects OWNER TO postgres;

--
-- Name: COLUMN vd_projects.deleted_at; Type: COMMENT; Schema: public; Owner: postgres
--

COMMENT ON COLUMN public.vd_projects.deleted_at IS 'in the recycle bin; null = live';


--
-- Name: vd_runs; Type: TABLE; Schema: public; Owner: postgres
--

CREATE TABLE public.vd_runs (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    project_id uuid NOT NULL,
    user_id uuid NOT NULL,
    template text DEFAULT 'offer'::text NOT NULL,
    model text DEFAULT ''::text NOT NULL,
    notes text DEFAULT ''::text NOT NULL,
    prompt text DEFAULT ''::text NOT NULL,
    status text DEFAULT 'running'::text NOT NULL,
    error text DEFAULT ''::text NOT NULL,
    took_ms integer DEFAULT 0 NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT vd_runs_status_check CHECK ((status = ANY (ARRAY['running'::text, 'done'::text, 'failed'::text])))
);


ALTER TABLE public.vd_runs OWNER TO postgres;

--
-- Name: vd_shares; Type: TABLE; Schema: public; Owner: postgres
--

CREATE TABLE public.vd_shares (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    project_id uuid NOT NULL,
    owner_id uuid NOT NULL,
    code text,
    email text,
    role text DEFAULT 'view'::text NOT NULL,
    pending boolean DEFAULT true NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    binned_at timestamp with time zone,
    granted_by uuid DEFAULT auth.uid() NOT NULL,
    granted_at timestamp with time zone DEFAULT now() NOT NULL,
    granted_by_email text,
    CONSTRAINT vd_shares_code_length CHECK (((code IS NULL) OR (length(code) >= 16))),
    CONSTRAINT vd_shares_one_target CHECK ((((code IS NOT NULL) AND (email IS NULL)) OR ((code IS NULL) AND (email IS NOT NULL)))),
    CONSTRAINT vd_shares_role_check CHECK ((role = ANY (ARRAY['view'::text, 'edit'::text])))
);


ALTER TABLE public.vd_shares OWNER TO postgres;

--
-- Name: COLUMN vd_shares.binned_at; Type: COMMENT; Schema: public; Owner: postgres
--

COMMENT ON COLUMN public.vd_shares.binned_at IS 'On an email grant: when its addressee moved the shared thing to their recycle bin. Deleting the grant is the permanent removal.';


--
-- Name: vf_nodes; Type: TABLE; Schema: public; Owner: postgres
--

CREATE TABLE public.vf_nodes (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    user_id uuid DEFAULT auth.uid() NOT NULL,
    parent_id uuid,
    "position" integer DEFAULT 0 NOT NULL,
    kind text DEFAULT 'file'::text NOT NULL,
    title text DEFAULT ''::text NOT NULL,
    file_path text,
    file_name text,
    file_size bigint,
    file_mime text,
    deleted_at timestamp with time zone,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT vf_nodes_bytes_only_for_files CHECK (((kind = 'file'::text) OR ((file_size IS NULL) AND (file_mime IS NULL)))),
    CONSTRAINT vf_nodes_kind_check CHECK ((kind = ANY (ARRAY['dir'::text, 'file'::text]))),
    CONSTRAINT vf_nodes_kind_matches_bytes CHECK ((((kind = 'dir'::text) AND (file_path IS NULL) AND (file_name IS NULL)) OR ((kind = 'file'::text) AND (file_path IS NOT NULL))))
);


ALTER TABLE public.vf_nodes OWNER TO postgres;

--
-- Name: COLUMN vf_nodes.kind; Type: COMMENT; Schema: public; Owner: postgres
--

COMMENT ON COLUMN public.vf_nodes.kind IS 'dir = a folder, no bytes. file = bytes in the bucket, no children.';


--
-- Name: COLUMN vf_nodes.file_path; Type: COMMENT; Schema: public; Owner: postgres
--

COMMENT ON COLUMN public.vf_nodes.file_path IS 'Bucket path. Its first segment is this row''s id, which is what the storage policy asks about.';


--
-- Name: COLUMN vf_nodes.file_name; Type: COMMENT; Schema: public; Owner: postgres
--

COMMENT ON COLUMN public.vf_nodes.file_name IS 'The name as the person typed it, accents and spaces intact. file_path is the sanitised one.';


--
-- Name: vf_shares; Type: TABLE; Schema: public; Owner: postgres
--

CREATE TABLE public.vf_shares (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    node_id uuid NOT NULL,
    owner_id uuid DEFAULT auth.uid() NOT NULL,
    code text,
    email text,
    role text DEFAULT 'view'::text NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    binned_at timestamp with time zone,
    granted_by uuid DEFAULT auth.uid() NOT NULL,
    granted_at timestamp with time zone DEFAULT now() NOT NULL,
    granted_by_email text,
    CONSTRAINT vf_shares_one_target CHECK (((code IS NULL) <> (email IS NULL))),
    CONSTRAINT vf_shares_role_check CHECK ((role = ANY (ARRAY['view'::text, 'edit'::text])))
);


ALTER TABLE public.vf_shares OWNER TO postgres;

--
-- Name: COLUMN vf_shares.code; Type: COMMENT; Schema: public; Owner: postgres
--

COMMENT ON COLUMN public.vf_shares.code IS 'Public link token. Read-only for anyone, signed in or not, and it covers the whole subtree below the node.';


--
-- Name: COLUMN vf_shares.email; Type: COMMENT; Schema: public; Owner: postgres
--

COMMENT ON COLUMN public.vf_shares.email IS 'Lowercased address of the one account this grant is for.';


--
-- Name: COLUMN vf_shares.role; Type: COMMENT; Schema: public; Owner: postgres
--

COMMENT ON COLUMN public.vf_shares.role IS 'view = read and download. edit = also add, rename and remove inside.';


--
-- Name: COLUMN vf_shares.binned_at; Type: COMMENT; Schema: public; Owner: postgres
--

COMMENT ON COLUMN public.vf_shares.binned_at IS 'On an email grant: when its addressee moved the shared thing to their recycle bin. Deleting the grant is the permanent removal.';


--
-- Name: vi_ideas; Type: TABLE; Schema: public; Owner: postgres
--

CREATE TABLE public.vi_ideas (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    project_id uuid NOT NULL,
    user_id uuid DEFAULT auth.uid() NOT NULL,
    text text NOT NULL,
    stage text DEFAULT 'ideation'::text NOT NULL,
    color text DEFAULT 'butter'::text NOT NULL,
    reason text DEFAULT ''::text NOT NULL,
    exploration text DEFAULT ''::text NOT NULL,
    explored_at timestamp with time zone,
    "position" integer DEFAULT 0 NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    deleted_at timestamp with time zone,
    CONSTRAINT vi_ideas_stage_check CHECK ((stage = ANY (ARRAY['ideation'::text, 'parked'::text, 'selected'::text, 'simulated'::text]))),
    CONSTRAINT vi_ideas_text_check CHECK ((length(btrim(text)) > 0))
);


ALTER TABLE public.vi_ideas OWNER TO postgres;

--
-- Name: COLUMN vi_ideas.deleted_at; Type: COMMENT; Schema: public; Owner: postgres
--

COMMENT ON COLUMN public.vi_ideas.deleted_at IS 'in the recycle bin; null = live';


--
-- Name: vi_projects; Type: TABLE; Schema: public; Owner: postgres
--

CREATE TABLE public.vi_projects (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    user_id uuid DEFAULT auth.uid() NOT NULL,
    title text DEFAULT 'untitled funnel'::text NOT NULL,
    context text DEFAULT ''::text NOT NULL,
    exploration text DEFAULT ''::text NOT NULL,
    simulation text DEFAULT ''::text NOT NULL,
    chosen_id uuid,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    deleted_at timestamp with time zone
);


ALTER TABLE public.vi_projects OWNER TO postgres;

--
-- Name: vi_shares; Type: TABLE; Schema: public; Owner: postgres
--

CREATE TABLE public.vi_shares (
    id uuid DEFAULT extensions.gen_random_uuid() NOT NULL,
    project_id uuid NOT NULL,
    owner_id uuid NOT NULL,
    code text,
    email text,
    role text DEFAULT 'view'::text NOT NULL,
    pending boolean DEFAULT false NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    binned_at timestamp with time zone,
    granted_by uuid DEFAULT auth.uid() NOT NULL,
    granted_at timestamp with time zone DEFAULT now() NOT NULL,
    granted_by_email text,
    CONSTRAINT vi_shares_code_len CHECK (((code IS NULL) OR (length(code) >= 16))),
    CONSTRAINT vi_shares_one_target CHECK (((code IS NULL) <> (email IS NULL))),
    CONSTRAINT vi_shares_role_check CHECK ((role = ANY (ARRAY['view'::text, 'edit'::text])))
);


ALTER TABLE public.vi_shares OWNER TO postgres;

--
-- Name: COLUMN vi_shares.code; Type: COMMENT; Schema: public; Owner: postgres
--

COMMENT ON COLUMN public.vi_shares.code IS 'Public link token. Read-only for anyone, signed in or not, through vi_read_share().';


--
-- Name: COLUMN vi_shares.email; Type: COMMENT; Schema: public; Owner: postgres
--

COMMENT ON COLUMN public.vi_shares.email IS 'Lowercased address of the one account this grant is for.';


--
-- Name: COLUMN vi_shares.binned_at; Type: COMMENT; Schema: public; Owner: postgres
--

COMMENT ON COLUMN public.vi_shares.binned_at IS 'On an email grant: when its addressee moved the shared thing to their recycle bin. Deleting the grant is the permanent removal.';


--
-- Name: vn_notes; Type: TABLE; Schema: public; Owner: postgres
--

CREATE TABLE public.vn_notes (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    user_id uuid NOT NULL,
    title text DEFAULT ''::text NOT NULL,
    body text DEFAULT ''::text NOT NULL,
    tags text[] DEFAULT '{}'::text[] NOT NULL,
    parent_id uuid,
    is_public boolean DEFAULT false NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    deleted_at timestamp with time zone,
    "position" integer DEFAULT 0 NOT NULL,
    preview text GENERATED ALWAYS AS ("left"(body, 200)) STORED,
    CONSTRAINT notes_no_self_parent CHECK (((parent_id IS NULL) OR (parent_id <> id)))
);


ALTER TABLE public.vn_notes OWNER TO postgres;

--
-- Name: COLUMN vn_notes.parent_id; Type: COMMENT; Schema: public; Owner: postgres
--

COMMENT ON COLUMN public.vn_notes.parent_id IS 'null = a root note. Otherwise this note sits under that note.';


--
-- Name: COLUMN vn_notes.deleted_at; Type: COMMENT; Schema: public; Owner: postgres
--

COMMENT ON COLUMN public.vn_notes.deleted_at IS 'null = live. Non-null = in the recycle bin. Rows are never removed from the app.';


--
-- Name: COLUMN vn_notes."position"; Type: COMMENT; Schema: public; Owner: postgres
--

COMMENT ON COLUMN public.vn_notes."position" IS 'Order among siblings under the same parent. Lower comes first.';


--
-- Name: COLUMN vn_notes.preview; Type: COMMENT; Schema: public; Owner: postgres
--

COMMENT ON COLUMN public.vn_notes.preview IS 'the first 200 characters of body, for the tree and the filter; the pane fetches body itself';


--
-- Name: vn_shares; Type: TABLE; Schema: public; Owner: postgres
--

CREATE TABLE public.vn_shares (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    note_id uuid NOT NULL,
    owner_id uuid DEFAULT auth.uid() NOT NULL,
    code text,
    email text,
    role text DEFAULT 'view'::text NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    pending boolean DEFAULT false NOT NULL,
    binned_at timestamp with time zone,
    granted_by uuid DEFAULT auth.uid() NOT NULL,
    granted_at timestamp with time zone DEFAULT now() NOT NULL,
    granted_by_email text,
    CONSTRAINT note_shares_one_target CHECK (((code IS NULL) <> (email IS NULL))),
    CONSTRAINT note_shares_role_check CHECK ((role = ANY (ARRAY['view'::text, 'edit'::text])))
);


ALTER TABLE public.vn_shares OWNER TO postgres;

--
-- Name: TABLE vn_shares; Type: COMMENT; Schema: public; Owner: postgres
--

COMMENT ON TABLE public.vn_shares IS 'Public links and person grants. The owner removes their own grants; an addressee may delete a grant addressed to their own address (they leave). A code is answered by vn_read_share() and vn_link_info().';


--
-- Name: COLUMN vn_shares.code; Type: COMMENT; Schema: public; Owner: postgres
--

COMMENT ON COLUMN public.vn_shares.code IS 'Public link token. Read-only for anyone, signed in or not.';


--
-- Name: COLUMN vn_shares.email; Type: COMMENT; Schema: public; Owner: postgres
--

COMMENT ON COLUMN public.vn_shares.email IS 'Lowercased address of the one account this grant is for.';


--
-- Name: COLUMN vn_shares.role; Type: COMMENT; Schema: public; Owner: postgres
--

COMMENT ON COLUMN public.vn_shares.role IS 'view = read and render. edit = also change the content.';


--
-- Name: COLUMN vn_shares.pending; Type: COMMENT; Schema: public; Owner: postgres
--

COMMENT ON COLUMN public.vn_shares.pending IS 'Waiting for its address to have an account. Grants nothing until the owner clears it.';


--
-- Name: COLUMN vn_shares.binned_at; Type: COMMENT; Schema: public; Owner: postgres
--

COMMENT ON COLUMN public.vn_shares.binned_at IS 'On an email grant: when its addressee moved the shared thing to their recycle bin. Deleting the grant is the permanent removal.';


--
-- Name: COLUMN vn_shares.granted_by; Type: COMMENT; Schema: public; Owner: postgres
--

COMMENT ON COLUMN public.vn_shares.granted_by IS 'The account that made this grant (owner or edit-grantee): TEAM-02.';


--
-- Name: vp_charges; Type: TABLE; Schema: public; Owner: postgres
--

CREATE TABLE public.vp_charges (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    key_id uuid NOT NULL,
    app text DEFAULT ''::text NOT NULL,
    model text DEFAULT ''::text NOT NULL,
    in_tokens integer DEFAULT 0 NOT NULL,
    out_tokens integer DEFAULT 0 NOT NULL,
    ms integer DEFAULT 0 NOT NULL,
    status integer DEFAULT 0 NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL
);


ALTER TABLE public.vp_charges OWNER TO postgres;

--
-- Name: vp_codes; Type: TABLE; Schema: public; Owner: postgres
--

CREATE TABLE public.vp_codes (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    owner_id uuid NOT NULL,
    code_hash text NOT NULL,
    label text DEFAULT 'code'::text NOT NULL,
    credits integer NOT NULL,
    valid_until date,
    revoked boolean DEFAULT false NOT NULL,
    redeemed_by uuid,
    redeemed_at timestamp with time zone,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT vp_codes_credits_check CHECK ((credits > 0))
);


ALTER TABLE public.vp_codes OWNER TO postgres;

--
-- Name: vp_keys; Type: TABLE; Schema: public; Owner: postgres
--

CREATE TABLE public.vp_keys (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    code_id uuid,
    owner_id uuid NOT NULL,
    holder_id uuid NOT NULL,
    key_hash text NOT NULL,
    label text DEFAULT 'code'::text NOT NULL,
    credits_left integer NOT NULL,
    valid_until date,
    calls integer DEFAULT 0 NOT NULL,
    revoked boolean DEFAULT false NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    last_used_at timestamp with time zone,
    CONSTRAINT vp_keys_credits_left_check CHECK ((credits_left >= 0))
);


ALTER TABLE public.vp_keys OWNER TO postgres;

--
-- Name: vpl_ai; Type: TABLE; Schema: public; Owner: postgres
--

CREATE TABLE public.vpl_ai (
    user_id uuid NOT NULL,
    url text DEFAULT ''::text NOT NULL,
    model text DEFAULT ''::text NOT NULL,
    api_key text DEFAULT ''::text NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL
);


ALTER TABLE public.vpl_ai OWNER TO postgres;

--
-- Name: vpl_context; Type: TABLE; Schema: public; Owner: postgres
--

CREATE TABLE public.vpl_context (
    user_id uuid NOT NULL,
    firm_id text DEFAULT 'personal'::text NOT NULL,
    app text DEFAULT ''::text NOT NULL,
    item text DEFAULT ''::text NOT NULL,
    text text DEFAULT ''::text NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL
);


ALTER TABLE public.vpl_context OWNER TO postgres;

--
-- Name: vpl_notices; Type: TABLE; Schema: public; Owner: postgres
--

CREATE TABLE public.vpl_notices (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    active boolean DEFAULT true NOT NULL,
    apps text[] DEFAULT ARRAY['*'::text] NOT NULL,
    tone text DEFAULT 'notice'::text NOT NULL,
    text text NOT NULL,
    href text,
    until timestamp with time zone,
    created_by uuid DEFAULT auth.uid(),
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT vpl_notices_tone_check CHECK ((tone = ANY (ARRAY['notice'::text, 'heads-up'::text, 'offer'::text])))
);


ALTER TABLE public.vpl_notices OWNER TO postgres;

--
-- Name: vpl_templates; Type: TABLE; Schema: public; Owner: postgres
--

CREATE TABLE public.vpl_templates (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    app text NOT NULL,
    label text NOT NULL,
    about text DEFAULT ''::text NOT NULL,
    needs text DEFAULT ''::text NOT NULL,
    "out" text DEFAULT ''::text NOT NULL,
    kind text DEFAULT 'doc'::text NOT NULL,
    system text DEFAULT ''::text NOT NULL,
    task text NOT NULL,
    shape text DEFAULT ''::text NOT NULL,
    extra jsonb DEFAULT '{}'::jsonb NOT NULL,
    owner_id uuid DEFAULT auth.uid() NOT NULL,
    visibility text DEFAULT 'private'::text NOT NULL,
    deleted_at timestamp with time zone,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT vpl_templates_app_check CHECK ((app = ANY (ARRAY['vd'::text, 'vc'::text]))),
    CONSTRAINT vpl_templates_label_check CHECK (((length(btrim(label)) >= 1) AND (length(btrim(label)) <= 80))),
    CONSTRAINT vpl_templates_task_check CHECK (((length(btrim(task)) >= 8) AND (length(btrim(task)) <= 20000))),
    CONSTRAINT vpl_templates_visibility_check CHECK ((visibility = ANY (ARRAY['private'::text, 'team'::text])))
);


ALTER TABLE public.vpl_templates OWNER TO postgres;

--
-- Name: vr_log; Type: TABLE; Schema: public; Owner: postgres
--

CREATE TABLE public.vr_log (
    id bigint NOT NULL,
    project_id uuid NOT NULL,
    req_id uuid,
    actor_id uuid,
    actor_email text DEFAULT ''::text NOT NULL,
    action text DEFAULT 'changed'::text NOT NULL,
    field text DEFAULT ''::text NOT NULL,
    before jsonb,
    after jsonb,
    snapshot jsonb,
    created_at timestamp with time zone DEFAULT now() NOT NULL
);


ALTER TABLE public.vr_log OWNER TO postgres;

--
-- Name: vr_log_id_seq; Type: SEQUENCE; Schema: public; Owner: postgres
--

CREATE SEQUENCE public.vr_log_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.vr_log_id_seq OWNER TO postgres;

--
-- Name: vr_log_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: postgres
--

ALTER SEQUENCE public.vr_log_id_seq OWNED BY public.vr_log.id;


--
-- Name: vr_projects; Type: TABLE; Schema: public; Owner: postgres
--

CREATE TABLE public.vr_projects (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    user_id uuid NOT NULL,
    title text DEFAULT 'untitled spec'::text NOT NULL,
    brief text DEFAULT ''::text NOT NULL,
    assumptions text DEFAULT ''::text NOT NULL,
    scope text DEFAULT ''::text NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    deleted_at timestamp with time zone
);


ALTER TABLE public.vr_projects OWNER TO postgres;

--
-- Name: vr_reqs; Type: TABLE; Schema: public; Owner: postgres
--

CREATE TABLE public.vr_reqs (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    project_id uuid NOT NULL,
    user_id uuid NOT NULL,
    ref text DEFAULT ''::text NOT NULL,
    kind text DEFAULT 'functional'::text NOT NULL,
    strength text DEFAULT 'must'::text NOT NULL,
    theme text DEFAULT ''::text NOT NULL,
    category text DEFAULT ''::text NOT NULL,
    title text DEFAULT ''::text NOT NULL,
    statement text DEFAULT ''::text NOT NULL,
    detail text DEFAULT ''::text NOT NULL,
    asis text DEFAULT ''::text NOT NULL,
    tobe text DEFAULT ''::text NOT NULL,
    horizon text DEFAULT ''::text NOT NULL,
    source text DEFAULT ''::text NOT NULL,
    verification text DEFAULT ''::text NOT NULL,
    metric text DEFAULT ''::text NOT NULL,
    target text DEFAULT ''::text NOT NULL,
    conditions text DEFAULT ''::text NOT NULL,
    clause text DEFAULT ''::text NOT NULL,
    status text DEFAULT 'draft'::text NOT NULL,
    pos integer DEFAULT 0 NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    theme_id uuid,
    updated_by uuid,
    file_path text,
    file_name text,
    file_size integer,
    file_mime text,
    deleted_at timestamp with time zone
);


ALTER TABLE public.vr_reqs OWNER TO postgres;

--
-- Name: COLUMN vr_reqs.deleted_at; Type: COMMENT; Schema: public; Owner: postgres
--

COMMENT ON COLUMN public.vr_reqs.deleted_at IS 'in the recycle bin; null = live';


--
-- Name: vr_shares; Type: TABLE; Schema: public; Owner: postgres
--

CREATE TABLE public.vr_shares (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    project_id uuid NOT NULL,
    owner_id uuid NOT NULL,
    code text,
    email text,
    role text DEFAULT 'view'::text NOT NULL,
    pending boolean DEFAULT true NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    binned_at timestamp with time zone,
    granted_by uuid DEFAULT auth.uid() NOT NULL,
    granted_at timestamp with time zone DEFAULT now() NOT NULL,
    granted_by_email text,
    CONSTRAINT vr_shares_code_length CHECK (((code IS NULL) OR (length(code) >= 16))),
    CONSTRAINT vr_shares_one_target CHECK ((((code IS NOT NULL) AND (email IS NULL)) OR ((code IS NULL) AND (email IS NOT NULL)))),
    CONSTRAINT vr_shares_role_check CHECK ((role = ANY (ARRAY['view'::text, 'edit'::text])))
);


ALTER TABLE public.vr_shares OWNER TO postgres;

--
-- Name: COLUMN vr_shares.binned_at; Type: COMMENT; Schema: public; Owner: postgres
--

COMMENT ON COLUMN public.vr_shares.binned_at IS 'On an email grant: when its addressee moved the shared thing to their recycle bin. Deleting the grant is the permanent removal.';


--
-- Name: vr_terms; Type: TABLE; Schema: public; Owner: postgres
--

CREATE TABLE public.vr_terms (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    project_id uuid NOT NULL,
    user_id uuid NOT NULL,
    term text NOT NULL,
    meaning text DEFAULT ''::text NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL
);


ALTER TABLE public.vr_terms OWNER TO postgres;

--
-- Name: vr_themes; Type: TABLE; Schema: public; Owner: postgres
--

CREATE TABLE public.vr_themes (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    project_id uuid NOT NULL,
    user_id uuid NOT NULL,
    parent_id uuid,
    name text NOT NULL,
    pos integer DEFAULT 0 NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL
);


ALTER TABLE public.vr_themes OWNER TO postgres;

--
-- Name: vr_vocab; Type: TABLE; Schema: public; Owner: postgres
--

CREATE TABLE public.vr_vocab (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    project_id uuid NOT NULL,
    user_id uuid NOT NULL,
    axis text NOT NULL,
    value text NOT NULL,
    color text DEFAULT 'grey'::text NOT NULL,
    pos integer DEFAULT 0 NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT vr_vocab_axis_check CHECK ((axis = ANY (ARRAY['importance'::text, 'status'::text, 'kind'::text])))
);


ALTER TABLE public.vr_vocab OWNER TO postgres;

--
-- Name: vrouter_budgets; Type: TABLE; Schema: public; Owner: postgres
--

CREATE TABLE public.vrouter_budgets (
    client text NOT NULL,
    monthly_limit bigint NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL
);


ALTER TABLE public.vrouter_budgets OWNER TO postgres;

--
-- Name: vrouter_calls; Type: TABLE; Schema: public; Owner: postgres
--

CREATE TABLE public.vrouter_calls (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    client text NOT NULL,
    route text NOT NULL,
    provider text NOT NULL,
    model text NOT NULL,
    status integer NOT NULL,
    latency_ms integer,
    prompt_tokens integer,
    completion_tokens integer,
    error text,
    created_at timestamp with time zone DEFAULT now() NOT NULL
);


ALTER TABLE public.vrouter_calls OWNER TO postgres;

--
-- Name: vrouter_client_members; Type: TABLE; Schema: public; Owner: postgres
--

CREATE TABLE public.vrouter_client_members (
    client_id uuid NOT NULL,
    email text NOT NULL
);


ALTER TABLE public.vrouter_client_members OWNER TO postgres;

--
-- Name: vrouter_clients; Type: TABLE; Schema: public; Owner: postgres
--

CREATE TABLE public.vrouter_clients (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    name text NOT NULL,
    active boolean DEFAULT true NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL
);


ALTER TABLE public.vrouter_clients OWNER TO postgres;

--
-- Name: vz_pairs; Type: TABLE; Schema: public; Owner: postgres
--

CREATE TABLE public.vz_pairs (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    project_id uuid NOT NULL,
    user_id uuid NOT NULL,
    key text NOT NULL,
    value text DEFAULT ''::text NOT NULL,
    deleted_at timestamp with time zone,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT vz_pairs_key_not_blank CHECK ((btrim(key) <> ''::text))
);


ALTER TABLE public.vz_pairs OWNER TO postgres;

--
-- Name: vz_projects; Type: TABLE; Schema: public; Owner: postgres
--

CREATE TABLE public.vz_projects (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    user_id uuid NOT NULL,
    title text DEFAULT 'untitled'::text NOT NULL,
    note text DEFAULT ''::text NOT NULL,
    hide_values boolean DEFAULT true NOT NULL,
    published boolean DEFAULT false NOT NULL,
    publish_code text,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    deleted_at timestamp with time zone,
    CONSTRAINT vz_projects_code_length CHECK (((publish_code IS NULL) OR (length(publish_code) >= 16)))
);


ALTER TABLE public.vz_projects OWNER TO postgres;

--
-- Name: vz_shares; Type: TABLE; Schema: public; Owner: postgres
--

CREATE TABLE public.vz_shares (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    project_id uuid NOT NULL,
    owner_id uuid NOT NULL,
    code text,
    email text,
    role text DEFAULT 'view'::text NOT NULL,
    pending boolean DEFAULT true NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    binned_at timestamp with time zone,
    granted_by uuid DEFAULT auth.uid() NOT NULL,
    granted_at timestamp with time zone DEFAULT now() NOT NULL,
    granted_by_email text,
    CONSTRAINT vz_shares_code_length CHECK (((code IS NULL) OR (length(code) >= 16))),
    CONSTRAINT vz_shares_one_target CHECK ((((code IS NOT NULL) AND (email IS NULL)) OR ((code IS NULL) AND (email IS NOT NULL)))),
    CONSTRAINT vz_shares_role_check CHECK ((role = ANY (ARRAY['view'::text, 'edit'::text])))
);


ALTER TABLE public.vz_shares OWNER TO postgres;

--
-- Name: COLUMN vz_shares.binned_at; Type: COMMENT; Schema: public; Owner: postgres
--

COMMENT ON COLUMN public.vz_shares.binned_at IS 'On an email grant: when its addressee moved the shared thing to their recycle bin. Deleting the grant is the permanent removal.';


--
-- Name: vr_log id; Type: DEFAULT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.vr_log ALTER COLUMN id SET DEFAULT nextval('public.vr_log_id_seq'::regclass);


--
-- Name: chat_channels chat_channels_pkey; Type: CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.chat_channels
    ADD CONSTRAINT chat_channels_pkey PRIMARY KEY (id);


--
-- Name: chat_embeddings chat_embeddings_message_id_model_chunk_no_key; Type: CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.chat_embeddings
    ADD CONSTRAINT chat_embeddings_message_id_model_chunk_no_key UNIQUE (message_id, model, chunk_no);


--
-- Name: chat_embeddings chat_embeddings_pkey; Type: CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.chat_embeddings
    ADD CONSTRAINT chat_embeddings_pkey PRIMARY KEY (id);


--
-- Name: chat_members chat_members_pkey; Type: CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.chat_members
    ADD CONSTRAINT chat_members_pkey PRIMARY KEY (channel, member);


--
-- Name: chat_messages chat_messages_pkey; Type: CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.chat_messages
    ADD CONSTRAINT chat_messages_pkey PRIMARY KEY (id);


--
-- Name: chat_minutes chat_minutes_pkey; Type: CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.chat_minutes
    ADD CONSTRAINT chat_minutes_pkey PRIMARY KEY (id);


--
-- Name: chat_reads chat_reads_pkey; Type: CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.chat_reads
    ADD CONSTRAINT chat_reads_pkey PRIMARY KEY (channel, member);


--
-- Name: chat_recording chat_recording_pkey; Type: CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.chat_recording
    ADD CONSTRAINT chat_recording_pkey PRIMARY KEY (channel);


--
-- Name: chat_recording_spans chat_recording_spans_pkey; Type: CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.chat_recording_spans
    ADD CONSTRAINT chat_recording_spans_pkey PRIMARY KEY (id);


--
-- Name: chat_room_projects chat_room_projects_pkey; Type: CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.chat_room_projects
    ADD CONSTRAINT chat_room_projects_pkey PRIMARY KEY (channel);


--
-- Name: client_layers client_layers_client_id_kind_key_key; Type: CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.client_layers
    ADD CONSTRAINT client_layers_client_id_kind_key_key UNIQUE (client_id, kind, key);


--
-- Name: client_layers client_layers_pkey; Type: CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.client_layers
    ADD CONSTRAINT client_layers_pkey PRIMARY KEY (id);


--
-- Name: client_members client_members_email_key; Type: CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.client_members
    ADD CONSTRAINT client_members_email_key UNIQUE (email);


--
-- Name: client_members client_members_pkey; Type: CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.client_members
    ADD CONSTRAINT client_members_pkey PRIMARY KEY (client_id, email);


--
-- Name: client_settings client_settings_pkey; Type: CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.client_settings
    ADD CONSTRAINT client_settings_pkey PRIMARY KEY (client_id);


--
-- Name: clients clients_name_key; Type: CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.clients
    ADD CONSTRAINT clients_name_key UNIQUE (name);


--
-- Name: clients clients_pkey; Type: CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.clients
    ADD CONSTRAINT clients_pkey PRIMARY KEY (id);


--
-- Name: edit_locks edit_locks_pkey; Type: CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.edit_locks
    ADD CONSTRAINT edit_locks_pkey PRIMARY KEY (entity, entity_id);


--
-- Name: factory_versions factory_versions_pkey; Type: CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.factory_versions
    ADD CONSTRAINT factory_versions_pkey PRIMARY KEY (version);


--
-- Name: vn_shares note_shares_code_key; Type: CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.vn_shares
    ADD CONSTRAINT note_shares_code_key UNIQUE (code);


--
-- Name: vn_shares note_shares_pkey; Type: CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.vn_shares
    ADD CONSTRAINT note_shares_pkey PRIMARY KEY (id);


--
-- Name: vn_notes notes_pkey; Type: CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.vn_notes
    ADD CONSTRAINT notes_pkey PRIMARY KEY (id);


--
-- Name: posts posts_pkey; Type: CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.posts
    ADD CONSTRAINT posts_pkey PRIMARY KEY (id);


--
-- Name: posts posts_slug_key; Type: CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.posts
    ADD CONSTRAINT posts_slug_key UNIQUE (slug);


--
-- Name: seele_chunks seele_chunks_pkey; Type: CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.seele_chunks
    ADD CONSTRAINT seele_chunks_pkey PRIMARY KEY (id);


--
-- Name: seele_edges seele_edges_pkey; Type: CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.seele_edges
    ADD CONSTRAINT seele_edges_pkey PRIMARY KEY (id);


--
-- Name: seele_parked seele_parked_pkey; Type: CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.seele_parked
    ADD CONSTRAINT seele_parked_pkey PRIMARY KEY (id);


--
-- Name: team_members team_members_pkey; Type: CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.team_members
    ADD CONSTRAINT team_members_pkey PRIMARY KEY (member);


--
-- Name: user_roles user_roles_pkey; Type: CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.user_roles
    ADD CONSTRAINT user_roles_pkey PRIMARY KEY (id);


--
-- Name: user_roles user_roles_user_id_role_key; Type: CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.user_roles
    ADD CONSTRAINT user_roles_user_id_role_key UNIQUE (user_id, role);


--
-- Name: user_settings user_settings_pkey; Type: CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.user_settings
    ADD CONSTRAINT user_settings_pkey PRIMARY KEY (user_id);


--
-- Name: va_artifacts va_artifacts_pkey; Type: CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.va_artifacts
    ADD CONSTRAINT va_artifacts_pkey PRIMARY KEY (id);


--
-- Name: va_jobs va_jobs_pkey; Type: CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.va_jobs
    ADD CONSTRAINT va_jobs_pkey PRIMARY KEY (id);


--
-- Name: va_outputs va_outputs_pkey; Type: CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.va_outputs
    ADD CONSTRAINT va_outputs_pkey PRIMARY KEY (id);


--
-- Name: va_projects va_projects_pkey; Type: CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.va_projects
    ADD CONSTRAINT va_projects_pkey PRIMARY KEY (id);


--
-- Name: va_runs va_runs_pkey; Type: CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.va_runs
    ADD CONSTRAINT va_runs_pkey PRIMARY KEY (id);


--
-- Name: va_shares va_shares_pkey; Type: CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.va_shares
    ADD CONSTRAINT va_shares_pkey PRIMARY KEY (id);


--
-- Name: va_templates va_templates_pkey; Type: CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.va_templates
    ADD CONSTRAINT va_templates_pkey PRIMARY KEY (id);


--
-- Name: vc_artifacts vc_artifacts_pkey; Type: CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.vc_artifacts
    ADD CONSTRAINT vc_artifacts_pkey PRIMARY KEY (id);


--
-- Name: vc_outputs vc_outputs_pkey; Type: CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.vc_outputs
    ADD CONSTRAINT vc_outputs_pkey PRIMARY KEY (id);


--
-- Name: vc_projects vc_projects_pkey; Type: CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.vc_projects
    ADD CONSTRAINT vc_projects_pkey PRIMARY KEY (id);


--
-- Name: vc_runs vc_runs_pkey; Type: CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.vc_runs
    ADD CONSTRAINT vc_runs_pkey PRIMARY KEY (id);


--
-- Name: vc_shares vc_shares_pkey; Type: CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.vc_shares
    ADD CONSTRAINT vc_shares_pkey PRIMARY KEY (id);


--
-- Name: vc_standards vc_standards_pkey; Type: CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.vc_standards
    ADD CONSTRAINT vc_standards_pkey PRIMARY KEY (id);


--
-- Name: vc_targets vc_targets_pkey; Type: CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.vc_targets
    ADD CONSTRAINT vc_targets_pkey PRIMARY KEY (id);


--
-- Name: vd_artifacts vd_artifacts_pkey; Type: CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.vd_artifacts
    ADD CONSTRAINT vd_artifacts_pkey PRIMARY KEY (id);


--
-- Name: vd_outputs vd_outputs_pkey; Type: CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.vd_outputs
    ADD CONSTRAINT vd_outputs_pkey PRIMARY KEY (id);


--
-- Name: vd_projects vd_projects_pkey; Type: CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.vd_projects
    ADD CONSTRAINT vd_projects_pkey PRIMARY KEY (id);


--
-- Name: vd_runs vd_runs_pkey; Type: CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.vd_runs
    ADD CONSTRAINT vd_runs_pkey PRIMARY KEY (id);


--
-- Name: vd_shares vd_shares_pkey; Type: CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.vd_shares
    ADD CONSTRAINT vd_shares_pkey PRIMARY KEY (id);


--
-- Name: vf_nodes vf_nodes_pkey; Type: CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.vf_nodes
    ADD CONSTRAINT vf_nodes_pkey PRIMARY KEY (id);


--
-- Name: vf_shares vf_shares_code_key; Type: CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.vf_shares
    ADD CONSTRAINT vf_shares_code_key UNIQUE (code);


--
-- Name: vf_shares vf_shares_pkey; Type: CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.vf_shares
    ADD CONSTRAINT vf_shares_pkey PRIMARY KEY (id);


--
-- Name: vi_ideas vi_ideas_pkey; Type: CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.vi_ideas
    ADD CONSTRAINT vi_ideas_pkey PRIMARY KEY (id);


--
-- Name: vi_projects vi_projects_pkey; Type: CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.vi_projects
    ADD CONSTRAINT vi_projects_pkey PRIMARY KEY (id);


--
-- Name: vi_shares vi_shares_pkey; Type: CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.vi_shares
    ADD CONSTRAINT vi_shares_pkey PRIMARY KEY (id);


--
-- Name: vp_charges vp_charges_pkey; Type: CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.vp_charges
    ADD CONSTRAINT vp_charges_pkey PRIMARY KEY (id);


--
-- Name: vp_codes vp_codes_code_hash_key; Type: CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.vp_codes
    ADD CONSTRAINT vp_codes_code_hash_key UNIQUE (code_hash);


--
-- Name: vp_codes vp_codes_pkey; Type: CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.vp_codes
    ADD CONSTRAINT vp_codes_pkey PRIMARY KEY (id);


--
-- Name: vp_keys vp_keys_key_hash_key; Type: CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.vp_keys
    ADD CONSTRAINT vp_keys_key_hash_key UNIQUE (key_hash);


--
-- Name: vp_keys vp_keys_pkey; Type: CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.vp_keys
    ADD CONSTRAINT vp_keys_pkey PRIMARY KEY (id);


--
-- Name: vpl_ai vpl_ai_pkey; Type: CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.vpl_ai
    ADD CONSTRAINT vpl_ai_pkey PRIMARY KEY (user_id);


--
-- Name: vpl_context vpl_context_pkey; Type: CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.vpl_context
    ADD CONSTRAINT vpl_context_pkey PRIMARY KEY (user_id, firm_id);


--
-- Name: vpl_notices vpl_notices_pkey; Type: CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.vpl_notices
    ADD CONSTRAINT vpl_notices_pkey PRIMARY KEY (id);


--
-- Name: vpl_templates vpl_templates_pkey; Type: CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.vpl_templates
    ADD CONSTRAINT vpl_templates_pkey PRIMARY KEY (id);


--
-- Name: vr_log vr_log_pkey; Type: CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.vr_log
    ADD CONSTRAINT vr_log_pkey PRIMARY KEY (id);


--
-- Name: vr_projects vr_projects_pkey; Type: CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.vr_projects
    ADD CONSTRAINT vr_projects_pkey PRIMARY KEY (id);


--
-- Name: vr_reqs vr_reqs_pkey; Type: CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.vr_reqs
    ADD CONSTRAINT vr_reqs_pkey PRIMARY KEY (id);


--
-- Name: vr_shares vr_shares_pkey; Type: CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.vr_shares
    ADD CONSTRAINT vr_shares_pkey PRIMARY KEY (id);


--
-- Name: vr_terms vr_terms_pkey; Type: CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.vr_terms
    ADD CONSTRAINT vr_terms_pkey PRIMARY KEY (id);


--
-- Name: vr_themes vr_themes_pkey; Type: CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.vr_themes
    ADD CONSTRAINT vr_themes_pkey PRIMARY KEY (id);


--
-- Name: vr_vocab vr_vocab_pkey; Type: CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.vr_vocab
    ADD CONSTRAINT vr_vocab_pkey PRIMARY KEY (id);


--
-- Name: vrouter_budgets vrouter_budgets_pkey; Type: CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.vrouter_budgets
    ADD CONSTRAINT vrouter_budgets_pkey PRIMARY KEY (client);


--
-- Name: vrouter_calls vrouter_calls_pkey; Type: CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.vrouter_calls
    ADD CONSTRAINT vrouter_calls_pkey PRIMARY KEY (id);


--
-- Name: vrouter_client_members vrouter_client_members_pkey; Type: CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.vrouter_client_members
    ADD CONSTRAINT vrouter_client_members_pkey PRIMARY KEY (client_id, email);


--
-- Name: vrouter_clients vrouter_clients_name_key; Type: CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.vrouter_clients
    ADD CONSTRAINT vrouter_clients_name_key UNIQUE (name);


--
-- Name: vrouter_clients vrouter_clients_pkey; Type: CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.vrouter_clients
    ADD CONSTRAINT vrouter_clients_pkey PRIMARY KEY (id);


--
-- Name: vz_pairs vz_pairs_pkey; Type: CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.vz_pairs
    ADD CONSTRAINT vz_pairs_pkey PRIMARY KEY (id);


--
-- Name: vz_projects vz_projects_pkey; Type: CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.vz_projects
    ADD CONSTRAINT vz_projects_pkey PRIMARY KEY (id);


--
-- Name: vz_shares vz_shares_pkey; Type: CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.vz_shares
    ADD CONSTRAINT vz_shares_pkey PRIMARY KEY (id);


--
-- Name: chat_embeddings_channel_idx; Type: INDEX; Schema: public; Owner: postgres
--

CREATE INDEX chat_embeddings_channel_idx ON public.chat_embeddings USING btree (channel);


--
-- Name: chat_embeddings_vec_hnsw; Type: INDEX; Schema: public; Owner: postgres
--

CREATE INDEX chat_embeddings_vec_hnsw ON public.chat_embeddings USING hnsw (embedding public.vector_cosine_ops);


--
-- Name: chat_messages_channel_at; Type: INDEX; Schema: public; Owner: postgres
--

CREATE INDEX chat_messages_channel_at ON public.chat_messages USING btree (channel, at DESC);


--
-- Name: chat_recording_spans_channel_at; Type: INDEX; Schema: public; Owner: postgres
--

CREATE INDEX chat_recording_spans_channel_at ON public.chat_recording_spans USING btree (channel, started_at DESC);


--
-- Name: note_shares_email_idx; Type: INDEX; Schema: public; Owner: postgres
--

CREATE INDEX note_shares_email_idx ON public.vn_shares USING btree (lower(email)) WHERE (email IS NOT NULL);


--
-- Name: note_shares_note_email_key; Type: INDEX; Schema: public; Owner: postgres
--

CREATE UNIQUE INDEX note_shares_note_email_key ON public.vn_shares USING btree (note_id, lower(email)) WHERE (email IS NOT NULL);


--
-- Name: note_shares_note_idx; Type: INDEX; Schema: public; Owner: postgres
--

CREATE INDEX note_shares_note_idx ON public.vn_shares USING btree (note_id);


--
-- Name: notes_deleted_idx; Type: INDEX; Schema: public; Owner: postgres
--

CREATE INDEX notes_deleted_idx ON public.vn_notes USING btree (user_id, deleted_at DESC) WHERE (deleted_at IS NOT NULL);


--
-- Name: notes_live_idx; Type: INDEX; Schema: public; Owner: postgres
--

CREATE INDEX notes_live_idx ON public.vn_notes USING btree (user_id, updated_at DESC) WHERE (deleted_at IS NULL);


--
-- Name: notes_parent_id_idx; Type: INDEX; Schema: public; Owner: postgres
--

CREATE INDEX notes_parent_id_idx ON public.vn_notes USING btree (parent_id) WHERE (parent_id IS NOT NULL);


--
-- Name: notes_parent_idx; Type: INDEX; Schema: public; Owner: postgres
--

CREATE INDEX notes_parent_idx ON public.vn_notes USING btree (parent_id) WHERE (parent_id IS NOT NULL);


--
-- Name: notes_sibling_idx; Type: INDEX; Schema: public; Owner: postgres
--

CREATE INDEX notes_sibling_idx ON public.vn_notes USING btree (user_id, parent_id, "position");


--
-- Name: notes_user_updated_idx; Type: INDEX; Schema: public; Owner: postgres
--

CREATE INDEX notes_user_updated_idx ON public.vn_notes USING btree (user_id, updated_at DESC);


--
-- Name: seele_chunks_client; Type: INDEX; Schema: public; Owner: postgres
--

CREATE INDEX seele_chunks_client ON public.seele_chunks USING btree (client_id);


--
-- Name: seele_chunks_vec; Type: INDEX; Schema: public; Owner: postgres
--

CREATE INDEX seele_chunks_vec ON public.seele_chunks USING hnsw (embedding public.vector_cosine_ops);


--
-- Name: seele_edges_client; Type: INDEX; Schema: public; Owner: postgres
--

CREATE INDEX seele_edges_client ON public.seele_edges USING btree (client_id);


--
-- Name: seele_edges_unique_pair; Type: INDEX; Schema: public; Owner: postgres
--

CREATE UNIQUE INDEX seele_edges_unique_pair ON public.seele_edges USING btree (client_id, from_label, relation, to_label);


--
-- Name: seele_parked_client; Type: INDEX; Schema: public; Owner: postgres
--

CREATE INDEX seele_parked_client ON public.seele_parked USING btree (client_id);


--
-- Name: va_artifacts_bin_idx; Type: INDEX; Schema: public; Owner: postgres
--

CREATE INDEX va_artifacts_bin_idx ON public.va_artifacts USING btree (project_id, deleted_at DESC) WHERE (deleted_at IS NOT NULL);


--
-- Name: va_artifacts_project_order; Type: INDEX; Schema: public; Owner: postgres
--

CREATE INDEX va_artifacts_project_order ON public.va_artifacts USING btree (project_id, pos, created_at);


--
-- Name: va_jobs_project; Type: INDEX; Schema: public; Owner: postgres
--

CREATE INDEX va_jobs_project ON public.va_jobs USING btree (project_id, created_at DESC);


--
-- Name: va_jobs_queue; Type: INDEX; Schema: public; Owner: postgres
--

CREATE INDEX va_jobs_queue ON public.va_jobs USING btree (status, created_at);


--
-- Name: va_outputs_bin_idx; Type: INDEX; Schema: public; Owner: postgres
--

CREATE INDEX va_outputs_bin_idx ON public.va_outputs USING btree (project_id, deleted_at DESC) WHERE (deleted_at IS NOT NULL);


--
-- Name: va_outputs_live_idx; Type: INDEX; Schema: public; Owner: postgres
--

CREATE INDEX va_outputs_live_idx ON public.va_outputs USING btree (project_id, updated_at DESC) WHERE (deleted_at IS NULL);


--
-- Name: va_outputs_project; Type: INDEX; Schema: public; Owner: postgres
--

CREATE INDEX va_outputs_project ON public.va_outputs USING btree (project_id, created_at DESC);


--
-- Name: va_projects_bin_idx; Type: INDEX; Schema: public; Owner: postgres
--

CREATE INDEX va_projects_bin_idx ON public.va_projects USING btree (user_id, deleted_at DESC) WHERE (deleted_at IS NOT NULL);


--
-- Name: va_projects_live_idx; Type: INDEX; Schema: public; Owner: postgres
--

CREATE INDEX va_projects_live_idx ON public.va_projects USING btree (user_id, updated_at DESC) WHERE (deleted_at IS NULL);


--
-- Name: va_runs_project; Type: INDEX; Schema: public; Owner: postgres
--

CREATE INDEX va_runs_project ON public.va_runs USING btree (project_id, created_at DESC);


--
-- Name: va_shares_code_once; Type: INDEX; Schema: public; Owner: postgres
--

CREATE UNIQUE INDEX va_shares_code_once ON public.va_shares USING btree (code) WHERE (code IS NOT NULL);


--
-- Name: va_shares_person_once; Type: INDEX; Schema: public; Owner: postgres
--

CREATE UNIQUE INDEX va_shares_person_once ON public.va_shares USING btree (project_id, lower(email)) WHERE (email IS NOT NULL);


--
-- Name: va_shares_project_email_idx; Type: INDEX; Schema: public; Owner: postgres
--

CREATE INDEX va_shares_project_email_idx ON public.va_shares USING btree (project_id, lower(email));


--
-- Name: va_templates_owner; Type: INDEX; Schema: public; Owner: postgres
--

CREATE INDEX va_templates_owner ON public.va_templates USING btree (owner_id, created_at);


--
-- Name: vc_artifacts_bin_idx; Type: INDEX; Schema: public; Owner: postgres
--

CREATE INDEX vc_artifacts_bin_idx ON public.vc_artifacts USING btree (project_id, deleted_at DESC) WHERE (deleted_at IS NOT NULL);


--
-- Name: vc_artifacts_project_order; Type: INDEX; Schema: public; Owner: postgres
--

CREATE INDEX vc_artifacts_project_order ON public.vc_artifacts USING btree (project_id, pos, created_at);


--
-- Name: vc_artifacts_target; Type: INDEX; Schema: public; Owner: postgres
--

CREATE INDEX vc_artifacts_target ON public.vc_artifacts USING btree (target_id);


--
-- Name: vc_outputs_bin_idx; Type: INDEX; Schema: public; Owner: postgres
--

CREATE INDEX vc_outputs_bin_idx ON public.vc_outputs USING btree (project_id, deleted_at DESC) WHERE (deleted_at IS NOT NULL);


--
-- Name: vc_outputs_live_idx; Type: INDEX; Schema: public; Owner: postgres
--

CREATE INDEX vc_outputs_live_idx ON public.vc_outputs USING btree (project_id, updated_at DESC) WHERE (deleted_at IS NULL);


--
-- Name: vc_outputs_project; Type: INDEX; Schema: public; Owner: postgres
--

CREATE INDEX vc_outputs_project ON public.vc_outputs USING btree (project_id, created_at DESC);


--
-- Name: vc_outputs_target; Type: INDEX; Schema: public; Owner: postgres
--

CREATE INDEX vc_outputs_target ON public.vc_outputs USING btree (target_id);


--
-- Name: vc_projects_bin_idx; Type: INDEX; Schema: public; Owner: postgres
--

CREATE INDEX vc_projects_bin_idx ON public.vc_projects USING btree (user_id, deleted_at DESC) WHERE (deleted_at IS NOT NULL);


--
-- Name: vc_projects_live_idx; Type: INDEX; Schema: public; Owner: postgres
--

CREATE INDEX vc_projects_live_idx ON public.vc_projects USING btree (user_id, updated_at DESC) WHERE (deleted_at IS NULL);


--
-- Name: vc_runs_project; Type: INDEX; Schema: public; Owner: postgres
--

CREATE INDEX vc_runs_project ON public.vc_runs USING btree (project_id, created_at DESC);


--
-- Name: vc_shares_code_once; Type: INDEX; Schema: public; Owner: postgres
--

CREATE UNIQUE INDEX vc_shares_code_once ON public.vc_shares USING btree (code) WHERE (code IS NOT NULL);


--
-- Name: vc_shares_person_once; Type: INDEX; Schema: public; Owner: postgres
--

CREATE UNIQUE INDEX vc_shares_person_once ON public.vc_shares USING btree (project_id, lower(email)) WHERE (email IS NOT NULL);


--
-- Name: vc_shares_project_email_idx; Type: INDEX; Schema: public; Owner: postgres
--

CREATE INDEX vc_shares_project_email_idx ON public.vc_shares USING btree (project_id, lower(email));


--
-- Name: vc_standards_live; Type: INDEX; Schema: public; Owner: postgres
--

CREATE INDEX vc_standards_live ON public.vc_standards USING btree (user_id, updated_at DESC) WHERE (deleted_at IS NULL);


--
-- Name: vc_standards_mine; Type: INDEX; Schema: public; Owner: postgres
--

CREATE INDEX vc_standards_mine ON public.vc_standards USING btree (user_id, updated_at DESC);


--
-- Name: vc_targets_live; Type: INDEX; Schema: public; Owner: postgres
--

CREATE INDEX vc_targets_live ON public.vc_targets USING btree (project_id, pos) WHERE (deleted_at IS NULL);


--
-- Name: vc_targets_project_order; Type: INDEX; Schema: public; Owner: postgres
--

CREATE INDEX vc_targets_project_order ON public.vc_targets USING btree (project_id, pos, created_at);


--
-- Name: vd_artifacts_bin_idx; Type: INDEX; Schema: public; Owner: postgres
--

CREATE INDEX vd_artifacts_bin_idx ON public.vd_artifacts USING btree (project_id, deleted_at DESC) WHERE (deleted_at IS NOT NULL);


--
-- Name: vd_artifacts_project_order; Type: INDEX; Schema: public; Owner: postgres
--

CREATE INDEX vd_artifacts_project_order ON public.vd_artifacts USING btree (project_id, pos, created_at);


--
-- Name: vd_outputs_bin_idx; Type: INDEX; Schema: public; Owner: postgres
--

CREATE INDEX vd_outputs_bin_idx ON public.vd_outputs USING btree (project_id, deleted_at DESC) WHERE (deleted_at IS NOT NULL);


--
-- Name: vd_outputs_live_idx; Type: INDEX; Schema: public; Owner: postgres
--

CREATE INDEX vd_outputs_live_idx ON public.vd_outputs USING btree (project_id, updated_at DESC) WHERE (deleted_at IS NULL);


--
-- Name: vd_outputs_project; Type: INDEX; Schema: public; Owner: postgres
--

CREATE INDEX vd_outputs_project ON public.vd_outputs USING btree (project_id, created_at DESC);


--
-- Name: vd_projects_bin_idx; Type: INDEX; Schema: public; Owner: postgres
--

CREATE INDEX vd_projects_bin_idx ON public.vd_projects USING btree (user_id, deleted_at DESC) WHERE (deleted_at IS NOT NULL);


--
-- Name: vd_projects_live_idx; Type: INDEX; Schema: public; Owner: postgres
--

CREATE INDEX vd_projects_live_idx ON public.vd_projects USING btree (user_id, updated_at DESC) WHERE (deleted_at IS NULL);


--
-- Name: vd_runs_project; Type: INDEX; Schema: public; Owner: postgres
--

CREATE INDEX vd_runs_project ON public.vd_runs USING btree (project_id, created_at DESC);


--
-- Name: vd_shares_code_once; Type: INDEX; Schema: public; Owner: postgres
--

CREATE UNIQUE INDEX vd_shares_code_once ON public.vd_shares USING btree (code) WHERE (code IS NOT NULL);


--
-- Name: vd_shares_person_once; Type: INDEX; Schema: public; Owner: postgres
--

CREATE UNIQUE INDEX vd_shares_person_once ON public.vd_shares USING btree (project_id, lower(email)) WHERE (email IS NOT NULL);


--
-- Name: vd_shares_project_email_idx; Type: INDEX; Schema: public; Owner: postgres
--

CREATE INDEX vd_shares_project_email_idx ON public.vd_shares USING btree (project_id, lower(email));


--
-- Name: vf_nodes_live_idx; Type: INDEX; Schema: public; Owner: postgres
--

CREATE INDEX vf_nodes_live_idx ON public.vf_nodes USING btree (user_id) WHERE (deleted_at IS NULL);


--
-- Name: vf_nodes_parent_idx; Type: INDEX; Schema: public; Owner: postgres
--

CREATE INDEX vf_nodes_parent_idx ON public.vf_nodes USING btree (parent_id);


--
-- Name: vf_nodes_user_idx; Type: INDEX; Schema: public; Owner: postgres
--

CREATE INDEX vf_nodes_user_idx ON public.vf_nodes USING btree (user_id);


--
-- Name: vf_shares_email_idx; Type: INDEX; Schema: public; Owner: postgres
--

CREATE INDEX vf_shares_email_idx ON public.vf_shares USING btree (lower(email)) WHERE (email IS NOT NULL);


--
-- Name: vf_shares_node_email_idx; Type: INDEX; Schema: public; Owner: postgres
--

CREATE INDEX vf_shares_node_email_idx ON public.vf_shares USING btree (node_id, lower(email));


--
-- Name: vf_shares_node_email_key; Type: INDEX; Schema: public; Owner: postgres
--

CREATE UNIQUE INDEX vf_shares_node_email_key ON public.vf_shares USING btree (node_id, lower(email)) WHERE (email IS NOT NULL);


--
-- Name: vf_shares_node_idx; Type: INDEX; Schema: public; Owner: postgres
--

CREATE INDEX vf_shares_node_idx ON public.vf_shares USING btree (node_id);


--
-- Name: vi_ideas_bin_idx; Type: INDEX; Schema: public; Owner: postgres
--

CREATE INDEX vi_ideas_bin_idx ON public.vi_ideas USING btree (project_id, deleted_at DESC) WHERE (deleted_at IS NOT NULL);


--
-- Name: vi_ideas_live_idx; Type: INDEX; Schema: public; Owner: postgres
--

CREATE INDEX vi_ideas_live_idx ON public.vi_ideas USING btree (project_id, "position") WHERE (deleted_at IS NULL);


--
-- Name: vi_ideas_one_selected; Type: INDEX; Schema: public; Owner: postgres
--

CREATE UNIQUE INDEX vi_ideas_one_selected ON public.vi_ideas USING btree (project_id) WHERE (stage = 'selected'::text);


--
-- Name: vi_ideas_project_idx; Type: INDEX; Schema: public; Owner: postgres
--

CREATE INDEX vi_ideas_project_idx ON public.vi_ideas USING btree (project_id, "position", created_at);


--
-- Name: vi_projects_bin; Type: INDEX; Schema: public; Owner: postgres
--

CREATE INDEX vi_projects_bin ON public.vi_projects USING btree (deleted_at, updated_at DESC);


--
-- Name: vi_projects_owner_idx; Type: INDEX; Schema: public; Owner: postgres
--

CREATE INDEX vi_projects_owner_idx ON public.vi_projects USING btree (user_id, updated_at DESC);


--
-- Name: vi_shares_code_key; Type: INDEX; Schema: public; Owner: postgres
--

CREATE UNIQUE INDEX vi_shares_code_key ON public.vi_shares USING btree (code) WHERE (code IS NOT NULL);


--
-- Name: vi_shares_project_email; Type: INDEX; Schema: public; Owner: postgres
--

CREATE UNIQUE INDEX vi_shares_project_email ON public.vi_shares USING btree (project_id, lower(email)) WHERE (email IS NOT NULL);


--
-- Name: vi_shares_project_email_idx; Type: INDEX; Schema: public; Owner: postgres
--

CREATE INDEX vi_shares_project_email_idx ON public.vi_shares USING btree (project_id, lower(email));


--
-- Name: vn_notes_parent_idx; Type: INDEX; Schema: public; Owner: postgres
--

CREATE INDEX vn_notes_parent_idx ON public.vn_notes USING btree (parent_id);


--
-- Name: vn_shares_note_email_idx; Type: INDEX; Schema: public; Owner: postgres
--

CREATE INDEX vn_shares_note_email_idx ON public.vn_shares USING btree (note_id, lower(email));


--
-- Name: vp_charges_key_idx; Type: INDEX; Schema: public; Owner: postgres
--

CREATE INDEX vp_charges_key_idx ON public.vp_charges USING btree (key_id, created_at DESC);


--
-- Name: vp_codes_owner_idx; Type: INDEX; Schema: public; Owner: postgres
--

CREATE INDEX vp_codes_owner_idx ON public.vp_codes USING btree (owner_id);


--
-- Name: vp_keys_holder_idx; Type: INDEX; Schema: public; Owner: postgres
--

CREATE INDEX vp_keys_holder_idx ON public.vp_keys USING btree (holder_id);


--
-- Name: vp_keys_owner_idx; Type: INDEX; Schema: public; Owner: postgres
--

CREATE INDEX vp_keys_owner_idx ON public.vp_keys USING btree (owner_id);


--
-- Name: vpl_templates_owner; Type: INDEX; Schema: public; Owner: postgres
--

CREATE INDEX vpl_templates_owner ON public.vpl_templates USING btree (app, owner_id);


--
-- Name: vr_log_project; Type: INDEX; Schema: public; Owner: postgres
--

CREATE INDEX vr_log_project ON public.vr_log USING btree (project_id, created_at DESC);


--
-- Name: vr_log_req; Type: INDEX; Schema: public; Owner: postgres
--

CREATE INDEX vr_log_req ON public.vr_log USING btree (req_id, created_at DESC);


--
-- Name: vr_projects_bin; Type: INDEX; Schema: public; Owner: postgres
--

CREATE INDEX vr_projects_bin ON public.vr_projects USING btree (deleted_at, updated_at DESC);


--
-- Name: vr_reqs_bin_idx; Type: INDEX; Schema: public; Owner: postgres
--

CREATE INDEX vr_reqs_bin_idx ON public.vr_reqs USING btree (project_id, deleted_at DESC) WHERE (deleted_at IS NOT NULL);


--
-- Name: vr_reqs_live_idx; Type: INDEX; Schema: public; Owner: postgres
--

CREATE INDEX vr_reqs_live_idx ON public.vr_reqs USING btree (project_id, pos) WHERE (deleted_at IS NULL);


--
-- Name: vr_reqs_project_order; Type: INDEX; Schema: public; Owner: postgres
--

CREATE INDEX vr_reqs_project_order ON public.vr_reqs USING btree (project_id, pos, created_at);


--
-- Name: vr_reqs_ref_unique; Type: INDEX; Schema: public; Owner: postgres
--

CREATE UNIQUE INDEX vr_reqs_ref_unique ON public.vr_reqs USING btree (project_id, ref) WHERE (ref <> ''::text);


--
-- Name: vr_reqs_theme; Type: INDEX; Schema: public; Owner: postgres
--

CREATE INDEX vr_reqs_theme ON public.vr_reqs USING btree (project_id, theme);


--
-- Name: vr_reqs_theme_id; Type: INDEX; Schema: public; Owner: postgres
--

CREATE INDEX vr_reqs_theme_id ON public.vr_reqs USING btree (theme_id);


--
-- Name: vr_shares_code_once; Type: INDEX; Schema: public; Owner: postgres
--

CREATE UNIQUE INDEX vr_shares_code_once ON public.vr_shares USING btree (code) WHERE (code IS NOT NULL);


--
-- Name: vr_shares_person_once; Type: INDEX; Schema: public; Owner: postgres
--

CREATE UNIQUE INDEX vr_shares_person_once ON public.vr_shares USING btree (project_id, lower(email)) WHERE (email IS NOT NULL);


--
-- Name: vr_shares_project_email_idx; Type: INDEX; Schema: public; Owner: postgres
--

CREATE INDEX vr_shares_project_email_idx ON public.vr_shares USING btree (project_id, lower(email));


--
-- Name: vr_terms_once; Type: INDEX; Schema: public; Owner: postgres
--

CREATE UNIQUE INDEX vr_terms_once ON public.vr_terms USING btree (project_id, lower(term));


--
-- Name: vr_themes_parent; Type: INDEX; Schema: public; Owner: postgres
--

CREATE INDEX vr_themes_parent ON public.vr_themes USING btree (parent_id);


--
-- Name: vr_themes_project_order; Type: INDEX; Schema: public; Owner: postgres
--

CREATE INDEX vr_themes_project_order ON public.vr_themes USING btree (project_id, pos, name);


--
-- Name: vr_vocab_order; Type: INDEX; Schema: public; Owner: postgres
--

CREATE INDEX vr_vocab_order ON public.vr_vocab USING btree (project_id, axis, pos);


--
-- Name: vr_vocab_unique; Type: INDEX; Schema: public; Owner: postgres
--

CREATE UNIQUE INDEX vr_vocab_unique ON public.vr_vocab USING btree (project_id, axis, lower(value));


--
-- Name: vrouter_calls_client; Type: INDEX; Schema: public; Owner: postgres
--

CREATE INDEX vrouter_calls_client ON public.vrouter_calls USING btree (client, created_at DESC);


--
-- Name: vrouter_calls_provider; Type: INDEX; Schema: public; Owner: postgres
--

CREATE INDEX vrouter_calls_provider ON public.vrouter_calls USING btree (provider, created_at DESC);


--
-- Name: vz_pairs_bin; Type: INDEX; Schema: public; Owner: postgres
--

CREATE INDEX vz_pairs_bin ON public.vz_pairs USING btree (project_id, deleted_at) WHERE (deleted_at IS NOT NULL);


--
-- Name: vz_pairs_key_once; Type: INDEX; Schema: public; Owner: postgres
--

CREATE UNIQUE INDEX vz_pairs_key_once ON public.vz_pairs USING btree (project_id, lower(key)) WHERE (deleted_at IS NULL);


--
-- Name: vz_pairs_project; Type: INDEX; Schema: public; Owner: postgres
--

CREATE INDEX vz_pairs_project ON public.vz_pairs USING btree (project_id, lower(key));


--
-- Name: vz_projects_bin; Type: INDEX; Schema: public; Owner: postgres
--

CREATE INDEX vz_projects_bin ON public.vz_projects USING btree (deleted_at, updated_at DESC);


--
-- Name: vz_projects_code_once; Type: INDEX; Schema: public; Owner: postgres
--

CREATE UNIQUE INDEX vz_projects_code_once ON public.vz_projects USING btree (publish_code) WHERE (publish_code IS NOT NULL);


--
-- Name: vz_shares_code_once; Type: INDEX; Schema: public; Owner: postgres
--

CREATE UNIQUE INDEX vz_shares_code_once ON public.vz_shares USING btree (code) WHERE (code IS NOT NULL);


--
-- Name: vz_shares_person_once; Type: INDEX; Schema: public; Owner: postgres
--

CREATE UNIQUE INDEX vz_shares_person_once ON public.vz_shares USING btree (project_id, lower(email)) WHERE (email IS NOT NULL);


--
-- Name: vz_shares_project_email_idx; Type: INDEX; Schema: public; Owner: postgres
--

CREATE INDEX vz_shares_project_email_idx ON public.vz_shares USING btree (project_id, lower(email));


--
-- Name: client_layers client_layers_touch; Type: TRIGGER; Schema: public; Owner: postgres
--

CREATE TRIGGER client_layers_touch BEFORE UPDATE ON public.client_layers FOR EACH ROW EXECUTE FUNCTION public.touch_updated_at();


--
-- Name: posts posts_before_write; Type: TRIGGER; Schema: public; Owner: postgres
--

CREATE TRIGGER posts_before_write BEFORE INSERT OR UPDATE ON public.posts FOR EACH ROW EXECUTE FUNCTION public.set_posts_updated_at();


--
-- Name: va_artifacts va_artifacts_bin_guard; Type: TRIGGER; Schema: public; Owner: postgres
--

CREATE TRIGGER va_artifacts_bin_guard BEFORE UPDATE ON public.va_artifacts FOR EACH ROW EXECUTE FUNCTION public.vpl_bin_is_the_owners();


--
-- Name: va_artifacts va_artifacts_delete_guard; Type: TRIGGER; Schema: public; Owner: postgres
--

CREATE TRIGGER va_artifacts_delete_guard BEFORE DELETE ON public.va_artifacts FOR EACH ROW EXECUTE FUNCTION public.vpl_delete_is_the_owners();


--
-- Name: va_artifacts va_artifacts_owner_guard; Type: TRIGGER; Schema: public; Owner: postgres
--

CREATE TRIGGER va_artifacts_owner_guard BEFORE UPDATE ON public.va_artifacts FOR EACH ROW EXECUTE FUNCTION public.vpl_owner_is_not_a_field();


--
-- Name: va_artifacts va_artifacts_touch; Type: TRIGGER; Schema: public; Owner: postgres
--

CREATE TRIGGER va_artifacts_touch BEFORE UPDATE ON public.va_artifacts FOR EACH ROW EXECUTE FUNCTION public.touch_updated_at();


--
-- Name: va_jobs va_jobs_finished_is_a_record; Type: TRIGGER; Schema: public; Owner: postgres
--

CREATE TRIGGER va_jobs_finished_is_a_record BEFORE UPDATE ON public.va_jobs FOR EACH ROW EXECUTE FUNCTION public.va_a_finished_job_is_a_record();


--
-- Name: va_jobs va_jobs_guard; Type: TRIGGER; Schema: public; Owner: postgres
--

CREATE TRIGGER va_jobs_guard BEFORE UPDATE ON public.va_jobs FOR EACH ROW EXECUTE FUNCTION public.va_jobs_guard();


--
-- Name: va_jobs va_jobs_owner_guard; Type: TRIGGER; Schema: public; Owner: postgres
--

CREATE TRIGGER va_jobs_owner_guard BEFORE UPDATE ON public.va_jobs FOR EACH ROW EXECUTE FUNCTION public.vpl_owner_is_not_a_field();


--
-- Name: va_outputs va_outputs_bin_guard; Type: TRIGGER; Schema: public; Owner: postgres
--

CREATE TRIGGER va_outputs_bin_guard BEFORE UPDATE ON public.va_outputs FOR EACH ROW EXECUTE FUNCTION public.vpl_bin_is_the_owners();


--
-- Name: va_outputs va_outputs_delete_guard; Type: TRIGGER; Schema: public; Owner: postgres
--

CREATE TRIGGER va_outputs_delete_guard BEFORE DELETE ON public.va_outputs FOR EACH ROW EXECUTE FUNCTION public.vpl_delete_is_the_owners();


--
-- Name: va_outputs va_outputs_owner_guard; Type: TRIGGER; Schema: public; Owner: postgres
--

CREATE TRIGGER va_outputs_owner_guard BEFORE UPDATE ON public.va_outputs FOR EACH ROW EXECUTE FUNCTION public.vpl_owner_is_not_a_field();


--
-- Name: va_outputs va_outputs_touch; Type: TRIGGER; Schema: public; Owner: postgres
--

CREATE TRIGGER va_outputs_touch BEFORE UPDATE ON public.va_outputs FOR EACH ROW EXECUTE FUNCTION public.touch_updated_at();


--
-- Name: va_projects va_projects_bin_guard; Type: TRIGGER; Schema: public; Owner: postgres
--

CREATE TRIGGER va_projects_bin_guard BEFORE UPDATE ON public.va_projects FOR EACH ROW EXECUTE FUNCTION public.vpl_bin_is_the_owners();


--
-- Name: va_projects va_projects_delete_guard; Type: TRIGGER; Schema: public; Owner: postgres
--

CREATE TRIGGER va_projects_delete_guard BEFORE DELETE ON public.va_projects FOR EACH ROW EXECUTE FUNCTION public.vpl_delete_is_the_owners();


--
-- Name: va_projects va_projects_owner_decides; Type: TRIGGER; Schema: public; Owner: postgres
--

CREATE TRIGGER va_projects_owner_decides BEFORE UPDATE ON public.va_projects FOR EACH ROW EXECUTE FUNCTION public.va_decisions_are_the_owners();


--
-- Name: va_projects va_projects_owner_guard; Type: TRIGGER; Schema: public; Owner: postgres
--

CREATE TRIGGER va_projects_owner_guard BEFORE UPDATE ON public.va_projects FOR EACH ROW EXECUTE FUNCTION public.vpl_owner_is_not_a_field();


--
-- Name: va_projects va_projects_touch; Type: TRIGGER; Schema: public; Owner: postgres
--

CREATE TRIGGER va_projects_touch BEFORE UPDATE ON public.va_projects FOR EACH ROW EXECUTE FUNCTION public.touch_updated_at();


--
-- Name: va_runs va_runs_owner_guard; Type: TRIGGER; Schema: public; Owner: postgres
--

CREATE TRIGGER va_runs_owner_guard BEFORE UPDATE ON public.va_runs FOR EACH ROW EXECUTE FUNCTION public.vpl_owner_is_not_a_field();


--
-- Name: va_shares va_shares_guard; Type: TRIGGER; Schema: public; Owner: postgres
--

CREATE TRIGGER va_shares_guard BEFORE INSERT OR DELETE OR UPDATE ON public.va_shares FOR EACH ROW EXECUTE FUNCTION public.vpl_share_guard('va_projects', 'project_id', 'va_share_role', '1');


--
-- Name: va_shares va_shares_owner_guard; Type: TRIGGER; Schema: public; Owner: postgres
--

CREATE TRIGGER va_shares_owner_guard BEFORE UPDATE ON public.va_shares FOR EACH ROW EXECUTE FUNCTION public.vpl_owner_is_not_a_field();


--
-- Name: va_templates va_templates_touch; Type: TRIGGER; Schema: public; Owner: postgres
--

CREATE TRIGGER va_templates_touch BEFORE UPDATE ON public.va_templates FOR EACH ROW EXECUTE FUNCTION public.touch_updated_at();


--
-- Name: vc_artifacts vc_artifacts_bin_guard; Type: TRIGGER; Schema: public; Owner: postgres
--

CREATE TRIGGER vc_artifacts_bin_guard BEFORE UPDATE ON public.vc_artifacts FOR EACH ROW EXECUTE FUNCTION public.vpl_bin_is_the_owners();


--
-- Name: vc_artifacts vc_artifacts_delete_guard; Type: TRIGGER; Schema: public; Owner: postgres
--

CREATE TRIGGER vc_artifacts_delete_guard BEFORE DELETE ON public.vc_artifacts FOR EACH ROW EXECUTE FUNCTION public.vpl_delete_is_the_owners();


--
-- Name: vc_artifacts vc_artifacts_owner_guard; Type: TRIGGER; Schema: public; Owner: postgres
--

CREATE TRIGGER vc_artifacts_owner_guard BEFORE UPDATE ON public.vc_artifacts FOR EACH ROW EXECUTE FUNCTION public.vpl_owner_is_not_a_field();


--
-- Name: vc_artifacts vc_artifacts_touch; Type: TRIGGER; Schema: public; Owner: postgres
--

CREATE TRIGGER vc_artifacts_touch BEFORE UPDATE ON public.vc_artifacts FOR EACH ROW EXECUTE FUNCTION public.touch_updated_at();


--
-- Name: vc_outputs vc_outputs_bin_guard; Type: TRIGGER; Schema: public; Owner: postgres
--

CREATE TRIGGER vc_outputs_bin_guard BEFORE UPDATE ON public.vc_outputs FOR EACH ROW EXECUTE FUNCTION public.vpl_bin_is_the_owners();


--
-- Name: vc_outputs vc_outputs_delete_guard; Type: TRIGGER; Schema: public; Owner: postgres
--

CREATE TRIGGER vc_outputs_delete_guard BEFORE DELETE ON public.vc_outputs FOR EACH ROW EXECUTE FUNCTION public.vpl_delete_is_the_owners();


--
-- Name: vc_outputs vc_outputs_owner_guard; Type: TRIGGER; Schema: public; Owner: postgres
--

CREATE TRIGGER vc_outputs_owner_guard BEFORE UPDATE ON public.vc_outputs FOR EACH ROW EXECUTE FUNCTION public.vpl_owner_is_not_a_field();


--
-- Name: vc_outputs vc_outputs_touch; Type: TRIGGER; Schema: public; Owner: postgres
--

CREATE TRIGGER vc_outputs_touch BEFORE UPDATE ON public.vc_outputs FOR EACH ROW EXECUTE FUNCTION public.touch_updated_at();


--
-- Name: vc_projects vc_projects_bin_guard; Type: TRIGGER; Schema: public; Owner: postgres
--

CREATE TRIGGER vc_projects_bin_guard BEFORE UPDATE ON public.vc_projects FOR EACH ROW EXECUTE FUNCTION public.vpl_bin_is_the_owners();


--
-- Name: vc_projects vc_projects_delete_guard; Type: TRIGGER; Schema: public; Owner: postgres
--

CREATE TRIGGER vc_projects_delete_guard BEFORE DELETE ON public.vc_projects FOR EACH ROW EXECUTE FUNCTION public.vpl_delete_is_the_owners();


--
-- Name: vc_projects vc_projects_owner_decides; Type: TRIGGER; Schema: public; Owner: postgres
--

CREATE TRIGGER vc_projects_owner_decides BEFORE UPDATE ON public.vc_projects FOR EACH ROW EXECUTE FUNCTION public.vc_decisions_are_the_owners();


--
-- Name: vc_projects vc_projects_owner_guard; Type: TRIGGER; Schema: public; Owner: postgres
--

CREATE TRIGGER vc_projects_owner_guard BEFORE UPDATE ON public.vc_projects FOR EACH ROW EXECUTE FUNCTION public.vpl_owner_is_not_a_field();


--
-- Name: vc_projects vc_projects_touch; Type: TRIGGER; Schema: public; Owner: postgres
--

CREATE TRIGGER vc_projects_touch BEFORE UPDATE ON public.vc_projects FOR EACH ROW EXECUTE FUNCTION public.touch_updated_at();


--
-- Name: vc_runs vc_runs_owner_guard; Type: TRIGGER; Schema: public; Owner: postgres
--

CREATE TRIGGER vc_runs_owner_guard BEFORE UPDATE ON public.vc_runs FOR EACH ROW EXECUTE FUNCTION public.vpl_owner_is_not_a_field();


--
-- Name: vc_shares vc_shares_guard; Type: TRIGGER; Schema: public; Owner: postgres
--

CREATE TRIGGER vc_shares_guard BEFORE INSERT OR DELETE OR UPDATE ON public.vc_shares FOR EACH ROW EXECUTE FUNCTION public.vpl_share_guard('vc_projects', 'project_id', 'vc_share_role', '1');


--
-- Name: vc_shares vc_shares_owner_guard; Type: TRIGGER; Schema: public; Owner: postgres
--

CREATE TRIGGER vc_shares_owner_guard BEFORE UPDATE ON public.vc_shares FOR EACH ROW EXECUTE FUNCTION public.vpl_owner_is_not_a_field();


--
-- Name: vc_standards vc_standards_bin_guard; Type: TRIGGER; Schema: public; Owner: postgres
--

CREATE TRIGGER vc_standards_bin_guard BEFORE UPDATE ON public.vc_standards FOR EACH ROW EXECUTE FUNCTION public.vpl_bin_is_the_owners();


--
-- Name: vc_standards vc_standards_delete_guard; Type: TRIGGER; Schema: public; Owner: postgres
--

CREATE TRIGGER vc_standards_delete_guard BEFORE DELETE ON public.vc_standards FOR EACH ROW EXECUTE FUNCTION public.vpl_delete_is_the_owners();


--
-- Name: vc_standards vc_standards_owner_guard; Type: TRIGGER; Schema: public; Owner: postgres
--

CREATE TRIGGER vc_standards_owner_guard BEFORE UPDATE ON public.vc_standards FOR EACH ROW EXECUTE FUNCTION public.vpl_owner_is_not_a_field();


--
-- Name: vc_standards vc_standards_touch; Type: TRIGGER; Schema: public; Owner: postgres
--

CREATE TRIGGER vc_standards_touch BEFORE UPDATE ON public.vc_standards FOR EACH ROW EXECUTE FUNCTION public.touch_updated_at();


--
-- Name: vc_targets vc_targets_bin_guard; Type: TRIGGER; Schema: public; Owner: postgres
--

CREATE TRIGGER vc_targets_bin_guard BEFORE UPDATE ON public.vc_targets FOR EACH ROW EXECUTE FUNCTION public.vpl_bin_is_the_owners();


--
-- Name: vc_targets vc_targets_delete_guard; Type: TRIGGER; Schema: public; Owner: postgres
--

CREATE TRIGGER vc_targets_delete_guard BEFORE DELETE ON public.vc_targets FOR EACH ROW EXECUTE FUNCTION public.vpl_delete_is_the_owners();


--
-- Name: vc_targets vc_targets_owner_guard; Type: TRIGGER; Schema: public; Owner: postgres
--

CREATE TRIGGER vc_targets_owner_guard BEFORE UPDATE ON public.vc_targets FOR EACH ROW EXECUTE FUNCTION public.vpl_owner_is_not_a_field();


--
-- Name: vc_targets vc_targets_touch; Type: TRIGGER; Schema: public; Owner: postgres
--

CREATE TRIGGER vc_targets_touch BEFORE UPDATE ON public.vc_targets FOR EACH ROW EXECUTE FUNCTION public.touch_updated_at();


--
-- Name: vc_targets vc_targets_verdict_guard; Type: TRIGGER; Schema: public; Owner: postgres
--

CREATE TRIGGER vc_targets_verdict_guard BEFORE UPDATE ON public.vc_targets FOR EACH ROW EXECUTE FUNCTION public.vc_a_verdict_comes_from_a_run();


--
-- Name: vd_artifacts vd_artifacts_bin_guard; Type: TRIGGER; Schema: public; Owner: postgres
--

CREATE TRIGGER vd_artifacts_bin_guard BEFORE UPDATE ON public.vd_artifacts FOR EACH ROW EXECUTE FUNCTION public.vpl_bin_is_the_owners();


--
-- Name: vd_artifacts vd_artifacts_delete_guard; Type: TRIGGER; Schema: public; Owner: postgres
--

CREATE TRIGGER vd_artifacts_delete_guard BEFORE DELETE ON public.vd_artifacts FOR EACH ROW EXECUTE FUNCTION public.vpl_delete_is_the_owners();


--
-- Name: vd_artifacts vd_artifacts_owner_guard; Type: TRIGGER; Schema: public; Owner: postgres
--

CREATE TRIGGER vd_artifacts_owner_guard BEFORE UPDATE ON public.vd_artifacts FOR EACH ROW EXECUTE FUNCTION public.vpl_owner_is_not_a_field();


--
-- Name: vd_artifacts vd_artifacts_touch; Type: TRIGGER; Schema: public; Owner: postgres
--

CREATE TRIGGER vd_artifacts_touch BEFORE UPDATE ON public.vd_artifacts FOR EACH ROW EXECUTE FUNCTION public.touch_updated_at();


--
-- Name: vd_outputs vd_outputs_bin_guard; Type: TRIGGER; Schema: public; Owner: postgres
--

CREATE TRIGGER vd_outputs_bin_guard BEFORE UPDATE ON public.vd_outputs FOR EACH ROW EXECUTE FUNCTION public.vpl_bin_is_the_owners();


--
-- Name: vd_outputs vd_outputs_delete_guard; Type: TRIGGER; Schema: public; Owner: postgres
--

CREATE TRIGGER vd_outputs_delete_guard BEFORE DELETE ON public.vd_outputs FOR EACH ROW EXECUTE FUNCTION public.vpl_delete_is_the_owners();


--
-- Name: vd_outputs vd_outputs_owner_guard; Type: TRIGGER; Schema: public; Owner: postgres
--

CREATE TRIGGER vd_outputs_owner_guard BEFORE UPDATE ON public.vd_outputs FOR EACH ROW EXECUTE FUNCTION public.vpl_owner_is_not_a_field();


--
-- Name: vd_outputs vd_outputs_touch; Type: TRIGGER; Schema: public; Owner: postgres
--

CREATE TRIGGER vd_outputs_touch BEFORE UPDATE ON public.vd_outputs FOR EACH ROW EXECUTE FUNCTION public.touch_updated_at();


--
-- Name: vd_projects vd_projects_bin_guard; Type: TRIGGER; Schema: public; Owner: postgres
--

CREATE TRIGGER vd_projects_bin_guard BEFORE UPDATE ON public.vd_projects FOR EACH ROW EXECUTE FUNCTION public.vpl_bin_is_the_owners();


--
-- Name: vd_projects vd_projects_delete_guard; Type: TRIGGER; Schema: public; Owner: postgres
--

CREATE TRIGGER vd_projects_delete_guard BEFORE DELETE ON public.vd_projects FOR EACH ROW EXECUTE FUNCTION public.vpl_delete_is_the_owners();


--
-- Name: vd_projects vd_projects_owner_decides; Type: TRIGGER; Schema: public; Owner: postgres
--

CREATE TRIGGER vd_projects_owner_decides BEFORE UPDATE ON public.vd_projects FOR EACH ROW EXECUTE FUNCTION public.vd_decisions_are_the_owners();


--
-- Name: vd_projects vd_projects_owner_guard; Type: TRIGGER; Schema: public; Owner: postgres
--

CREATE TRIGGER vd_projects_owner_guard BEFORE UPDATE ON public.vd_projects FOR EACH ROW EXECUTE FUNCTION public.vpl_owner_is_not_a_field();


--
-- Name: vd_projects vd_projects_touch; Type: TRIGGER; Schema: public; Owner: postgres
--

CREATE TRIGGER vd_projects_touch BEFORE UPDATE ON public.vd_projects FOR EACH ROW EXECUTE FUNCTION public.touch_updated_at();


--
-- Name: vd_runs vd_runs_owner_guard; Type: TRIGGER; Schema: public; Owner: postgres
--

CREATE TRIGGER vd_runs_owner_guard BEFORE UPDATE ON public.vd_runs FOR EACH ROW EXECUTE FUNCTION public.vpl_owner_is_not_a_field();


--
-- Name: vd_shares vd_shares_guard; Type: TRIGGER; Schema: public; Owner: postgres
--

CREATE TRIGGER vd_shares_guard BEFORE INSERT OR DELETE OR UPDATE ON public.vd_shares FOR EACH ROW EXECUTE FUNCTION public.vpl_share_guard('vd_projects', 'project_id', 'vd_share_role', '1');


--
-- Name: vd_shares vd_shares_owner_guard; Type: TRIGGER; Schema: public; Owner: postgres
--

CREATE TRIGGER vd_shares_owner_guard BEFORE UPDATE ON public.vd_shares FOR EACH ROW EXECUTE FUNCTION public.vpl_owner_is_not_a_field();


--
-- Name: vf_nodes vf_nodes_only_owner_bins; Type: TRIGGER; Schema: public; Owner: postgres
--

CREATE TRIGGER vf_nodes_only_owner_bins BEFORE UPDATE ON public.vf_nodes FOR EACH ROW EXECUTE FUNCTION public.vf_nodes_only_owner_bins();


--
-- Name: vf_nodes vf_nodes_touch; Type: TRIGGER; Schema: public; Owner: postgres
--

CREATE TRIGGER vf_nodes_touch BEFORE UPDATE ON public.vf_nodes FOR EACH ROW EXECUTE FUNCTION public.touch_updated_at();


--
-- Name: vf_shares vf_shares_code; Type: TRIGGER; Schema: public; Owner: postgres
--

CREATE TRIGGER vf_shares_code BEFORE INSERT ON public.vf_shares FOR EACH ROW EXECUTE FUNCTION public.vf_shares_mint_code();


--
-- Name: vf_shares vf_shares_guard; Type: TRIGGER; Schema: public; Owner: postgres
--

CREATE TRIGGER vf_shares_guard BEFORE INSERT OR DELETE OR UPDATE ON public.vf_shares FOR EACH ROW EXECUTE FUNCTION public.vpl_share_guard('vf_nodes', 'node_id', 'vf_share_role', '0');


--
-- Name: vi_ideas vi_ideas_bin_guard; Type: TRIGGER; Schema: public; Owner: postgres
--

CREATE TRIGGER vi_ideas_bin_guard BEFORE UPDATE ON public.vi_ideas FOR EACH ROW EXECUTE FUNCTION public.vpl_bin_is_the_owners();


--
-- Name: vi_ideas vi_ideas_delete_guard; Type: TRIGGER; Schema: public; Owner: postgres
--

CREATE TRIGGER vi_ideas_delete_guard BEFORE DELETE ON public.vi_ideas FOR EACH ROW EXECUTE FUNCTION public.vpl_delete_is_the_owners();


--
-- Name: vi_ideas vi_ideas_owner_decides; Type: TRIGGER; Schema: public; Owner: postgres
--

CREATE TRIGGER vi_ideas_owner_decides BEFORE UPDATE ON public.vi_ideas FOR EACH ROW EXECUTE FUNCTION public.vi_decisions_are_the_owners();


--
-- Name: vi_ideas vi_ideas_owner_guard; Type: TRIGGER; Schema: public; Owner: postgres
--

CREATE TRIGGER vi_ideas_owner_guard BEFORE UPDATE ON public.vi_ideas FOR EACH ROW EXECUTE FUNCTION public.vpl_owner_is_not_a_field();


--
-- Name: vi_ideas vi_ideas_touch; Type: TRIGGER; Schema: public; Owner: postgres
--

CREATE TRIGGER vi_ideas_touch BEFORE UPDATE ON public.vi_ideas FOR EACH ROW EXECUTE FUNCTION public.touch_updated_at();


--
-- Name: vi_projects vi_projects_bin_guard; Type: TRIGGER; Schema: public; Owner: postgres
--

CREATE TRIGGER vi_projects_bin_guard BEFORE UPDATE ON public.vi_projects FOR EACH ROW EXECUTE FUNCTION public.vpl_bin_is_the_owners();


--
-- Name: vi_projects vi_projects_delete_guard; Type: TRIGGER; Schema: public; Owner: postgres
--

CREATE TRIGGER vi_projects_delete_guard BEFORE DELETE ON public.vi_projects FOR EACH ROW EXECUTE FUNCTION public.vpl_delete_is_the_owners();


--
-- Name: vi_projects vi_projects_owner_decides; Type: TRIGGER; Schema: public; Owner: postgres
--

CREATE TRIGGER vi_projects_owner_decides BEFORE UPDATE ON public.vi_projects FOR EACH ROW EXECUTE FUNCTION public.vi_decisions_are_the_owners();


--
-- Name: vi_projects vi_projects_owner_guard; Type: TRIGGER; Schema: public; Owner: postgres
--

CREATE TRIGGER vi_projects_owner_guard BEFORE UPDATE ON public.vi_projects FOR EACH ROW EXECUTE FUNCTION public.vpl_owner_is_not_a_field();


--
-- Name: vi_projects vi_projects_touch; Type: TRIGGER; Schema: public; Owner: postgres
--

CREATE TRIGGER vi_projects_touch BEFORE UPDATE ON public.vi_projects FOR EACH ROW EXECUTE FUNCTION public.touch_updated_at();


--
-- Name: vi_shares vi_shares_guard; Type: TRIGGER; Schema: public; Owner: postgres
--

CREATE TRIGGER vi_shares_guard BEFORE INSERT OR DELETE OR UPDATE ON public.vi_shares FOR EACH ROW EXECUTE FUNCTION public.vpl_share_guard('vi_projects', 'project_id', 'vi_share_role', '1');


--
-- Name: vi_shares vi_shares_owner_guard; Type: TRIGGER; Schema: public; Owner: postgres
--

CREATE TRIGGER vi_shares_owner_guard BEFORE UPDATE ON public.vi_shares FOR EACH ROW EXECUTE FUNCTION public.vpl_owner_is_not_a_field();


--
-- Name: vn_notes vn_notes_chat_event; Type: TRIGGER; Schema: public; Owner: postgres
--

CREATE TRIGGER vn_notes_chat_event AFTER INSERT ON public.vn_notes FOR EACH ROW EXECUTE FUNCTION public.chat_notify_app_event();


--
-- Name: vn_notes vn_notes_chat_publish; Type: TRIGGER; Schema: public; Owner: postgres
--

CREATE TRIGGER vn_notes_chat_publish AFTER UPDATE OF is_public ON public.vn_notes FOR EACH ROW WHEN (((old.is_public IS DISTINCT FROM new.is_public) AND new.is_public)) EXECUTE FUNCTION public.chat_notify_app_event();


--
-- Name: vn_notes vn_notes_only_owner_bins; Type: TRIGGER; Schema: public; Owner: postgres
--

CREATE TRIGGER vn_notes_only_owner_bins BEFORE UPDATE ON public.vn_notes FOR EACH ROW EXECUTE FUNCTION public.vn_notes_only_owner_bins();


--
-- Name: vn_notes vn_notes_owner_guard; Type: TRIGGER; Schema: public; Owner: postgres
--

CREATE TRIGGER vn_notes_owner_guard BEFORE UPDATE ON public.vn_notes FOR EACH ROW EXECUTE FUNCTION public.vpl_owner_is_not_a_field();


--
-- Name: vn_notes vn_notes_structure_guard; Type: TRIGGER; Schema: public; Owner: postgres
--

CREATE TRIGGER vn_notes_structure_guard BEFORE UPDATE ON public.vn_notes FOR EACH ROW EXECUTE FUNCTION public.vn_structure_is_the_owners();


--
-- Name: vn_notes vn_notes_touch; Type: TRIGGER; Schema: public; Owner: postgres
--

CREATE TRIGGER vn_notes_touch BEFORE UPDATE ON public.vn_notes FOR EACH ROW EXECUTE FUNCTION public.touch_updated_at();


--
-- Name: vn_shares vn_shares_code; Type: TRIGGER; Schema: public; Owner: postgres
--

CREATE TRIGGER vn_shares_code BEFORE INSERT ON public.vn_shares FOR EACH ROW EXECUTE FUNCTION public.vn_shares_mint_code();


--
-- Name: vn_shares vn_shares_guard; Type: TRIGGER; Schema: public; Owner: postgres
--

CREATE TRIGGER vn_shares_guard BEFORE INSERT OR DELETE OR UPDATE ON public.vn_shares FOR EACH ROW EXECUTE FUNCTION public.vn_shares_guard();


--
-- Name: vn_shares vn_shares_known_target; Type: TRIGGER; Schema: public; Owner: postgres
--

CREATE TRIGGER vn_shares_known_target BEFORE INSERT OR UPDATE OF email, pending ON public.vn_shares FOR EACH ROW EXECUTE FUNCTION public.vn_shares_known_target();


--
-- Name: vn_shares vn_shares_owner_guard; Type: TRIGGER; Schema: public; Owner: postgres
--

CREATE TRIGGER vn_shares_owner_guard BEFORE UPDATE ON public.vn_shares FOR EACH ROW EXECUTE FUNCTION public.vpl_owner_is_not_a_field();


--
-- Name: vp_codes vp_codes_guard; Type: TRIGGER; Schema: public; Owner: postgres
--

CREATE TRIGGER vp_codes_guard BEFORE UPDATE ON public.vp_codes FOR EACH ROW EXECUTE FUNCTION public.vp_codes_guard();


--
-- Name: vp_codes vp_codes_owner_guard; Type: TRIGGER; Schema: public; Owner: postgres
--

CREATE TRIGGER vp_codes_owner_guard BEFORE UPDATE ON public.vp_codes FOR EACH ROW EXECUTE FUNCTION public.vpl_owner_is_not_a_field();


--
-- Name: vp_keys vp_keys_guard; Type: TRIGGER; Schema: public; Owner: postgres
--

CREATE TRIGGER vp_keys_guard BEFORE UPDATE ON public.vp_keys FOR EACH ROW EXECUTE FUNCTION public.vp_keys_guard();


--
-- Name: vp_keys vp_keys_owner_guard; Type: TRIGGER; Schema: public; Owner: postgres
--

CREATE TRIGGER vp_keys_owner_guard BEFORE UPDATE ON public.vp_keys FOR EACH ROW EXECUTE FUNCTION public.vpl_owner_is_not_a_field();


--
-- Name: vpl_ai vpl_ai_owner_guard; Type: TRIGGER; Schema: public; Owner: postgres
--

CREATE TRIGGER vpl_ai_owner_guard BEFORE UPDATE ON public.vpl_ai FOR EACH ROW EXECUTE FUNCTION public.vpl_owner_is_not_a_field();


--
-- Name: vpl_ai vpl_ai_touch; Type: TRIGGER; Schema: public; Owner: postgres
--

CREATE TRIGGER vpl_ai_touch BEFORE UPDATE ON public.vpl_ai FOR EACH ROW EXECUTE FUNCTION public.vpl_ai_touch();


--
-- Name: vpl_context vpl_context_touch; Type: TRIGGER; Schema: public; Owner: postgres
--

CREATE TRIGGER vpl_context_touch BEFORE UPDATE ON public.vpl_context FOR EACH ROW EXECUTE FUNCTION public.vpl_context_touch();


--
-- Name: vpl_templates vpl_templates_touch; Type: TRIGGER; Schema: public; Owner: postgres
--

CREATE TRIGGER vpl_templates_touch BEFORE UPDATE ON public.vpl_templates FOR EACH ROW EXECUTE FUNCTION public.touch_updated_at();


--
-- Name: vr_projects vr_projects_bin_guard; Type: TRIGGER; Schema: public; Owner: postgres
--

CREATE TRIGGER vr_projects_bin_guard BEFORE UPDATE ON public.vr_projects FOR EACH ROW EXECUTE FUNCTION public.vpl_bin_is_the_owners();


--
-- Name: vr_projects vr_projects_delete_guard; Type: TRIGGER; Schema: public; Owner: postgres
--

CREATE TRIGGER vr_projects_delete_guard BEFORE DELETE ON public.vr_projects FOR EACH ROW EXECUTE FUNCTION public.vpl_delete_is_the_owners();


--
-- Name: vr_projects vr_projects_owner_decides; Type: TRIGGER; Schema: public; Owner: postgres
--

CREATE TRIGGER vr_projects_owner_decides BEFORE UPDATE ON public.vr_projects FOR EACH ROW EXECUTE FUNCTION public.vr_decisions_are_the_owners();


--
-- Name: vr_projects vr_projects_owner_guard; Type: TRIGGER; Schema: public; Owner: postgres
--

CREATE TRIGGER vr_projects_owner_guard BEFORE UPDATE ON public.vr_projects FOR EACH ROW EXECUTE FUNCTION public.vpl_owner_is_not_a_field();


--
-- Name: vr_projects vr_projects_seed_vocab; Type: TRIGGER; Schema: public; Owner: postgres
--

CREATE TRIGGER vr_projects_seed_vocab AFTER INSERT ON public.vr_projects FOR EACH ROW EXECUTE FUNCTION public.vr_seed_vocab();


--
-- Name: vr_projects vr_projects_touch; Type: TRIGGER; Schema: public; Owner: postgres
--

CREATE TRIGGER vr_projects_touch BEFORE UPDATE ON public.vr_projects FOR EACH ROW EXECUTE FUNCTION public.touch_updated_at();


--
-- Name: vr_reqs vr_reqs_bin_guard; Type: TRIGGER; Schema: public; Owner: postgres
--

CREATE TRIGGER vr_reqs_bin_guard BEFORE UPDATE ON public.vr_reqs FOR EACH ROW EXECUTE FUNCTION public.vpl_bin_is_the_owners();


--
-- Name: vr_reqs vr_reqs_chat_event; Type: TRIGGER; Schema: public; Owner: postgres
--

CREATE TRIGGER vr_reqs_chat_event AFTER INSERT ON public.vr_reqs FOR EACH ROW EXECUTE FUNCTION public.chat_notify_app_event();


--
-- Name: vr_reqs vr_reqs_delete_guard; Type: TRIGGER; Schema: public; Owner: postgres
--

CREATE TRIGGER vr_reqs_delete_guard BEFORE DELETE ON public.vr_reqs FOR EACH ROW EXECUTE FUNCTION public.vpl_delete_is_the_owners();


--
-- Name: vr_reqs vr_reqs_log; Type: TRIGGER; Schema: public; Owner: postgres
--

CREATE TRIGGER vr_reqs_log AFTER INSERT OR UPDATE ON public.vr_reqs FOR EACH ROW EXECUTE FUNCTION public.vr_log_row_change();


--
-- Name: vr_reqs vr_reqs_name; Type: TRIGGER; Schema: public; Owner: postgres
--

CREATE TRIGGER vr_reqs_name BEFORE INSERT ON public.vr_reqs FOR EACH ROW EXECUTE FUNCTION public.vr_ref_for();


--
-- Name: vr_reqs vr_reqs_owner_decides; Type: TRIGGER; Schema: public; Owner: postgres
--

CREATE TRIGGER vr_reqs_owner_decides BEFORE UPDATE ON public.vr_reqs FOR EACH ROW EXECUTE FUNCTION public.vr_decisions_are_the_owners();


--
-- Name: vr_reqs vr_reqs_owner_guard; Type: TRIGGER; Schema: public; Owner: postgres
--

CREATE TRIGGER vr_reqs_owner_guard BEFORE UPDATE ON public.vr_reqs FOR EACH ROW EXECUTE FUNCTION public.vpl_owner_is_not_a_field();


--
-- Name: vr_reqs vr_reqs_touch; Type: TRIGGER; Schema: public; Owner: postgres
--

CREATE TRIGGER vr_reqs_touch BEFORE UPDATE ON public.vr_reqs FOR EACH ROW EXECUTE FUNCTION public.touch_updated_at();


--
-- Name: vr_shares vr_shares_guard; Type: TRIGGER; Schema: public; Owner: postgres
--

CREATE TRIGGER vr_shares_guard BEFORE INSERT OR DELETE OR UPDATE ON public.vr_shares FOR EACH ROW EXECUTE FUNCTION public.vpl_share_guard('vr_projects', 'project_id', 'vr_share_role', '1');


--
-- Name: vr_shares vr_shares_owner_guard; Type: TRIGGER; Schema: public; Owner: postgres
--

CREATE TRIGGER vr_shares_owner_guard BEFORE UPDATE ON public.vr_shares FOR EACH ROW EXECUTE FUNCTION public.vpl_owner_is_not_a_field();


--
-- Name: vr_terms vr_terms_owner_guard; Type: TRIGGER; Schema: public; Owner: postgres
--

CREATE TRIGGER vr_terms_owner_guard BEFORE UPDATE ON public.vr_terms FOR EACH ROW EXECUTE FUNCTION public.vpl_owner_is_not_a_field();


--
-- Name: vr_themes vr_themes_depth; Type: TRIGGER; Schema: public; Owner: postgres
--

CREATE TRIGGER vr_themes_depth BEFORE INSERT OR UPDATE ON public.vr_themes FOR EACH ROW EXECUTE FUNCTION public.vr_themes_two_levels();


--
-- Name: vr_themes vr_themes_owner_guard; Type: TRIGGER; Schema: public; Owner: postgres
--

CREATE TRIGGER vr_themes_owner_guard BEFORE UPDATE ON public.vr_themes FOR EACH ROW EXECUTE FUNCTION public.vpl_owner_is_not_a_field();


--
-- Name: vr_vocab vr_vocab_owner_guard; Type: TRIGGER; Schema: public; Owner: postgres
--

CREATE TRIGGER vr_vocab_owner_guard BEFORE UPDATE ON public.vr_vocab FOR EACH ROW EXECUTE FUNCTION public.vpl_owner_is_not_a_field();


--
-- Name: vz_pairs vz_pairs_bin_guard; Type: TRIGGER; Schema: public; Owner: postgres
--

CREATE TRIGGER vz_pairs_bin_guard BEFORE UPDATE ON public.vz_pairs FOR EACH ROW EXECUTE FUNCTION public.vpl_bin_is_the_owners();


--
-- Name: vz_pairs vz_pairs_delete_guard; Type: TRIGGER; Schema: public; Owner: postgres
--

CREATE TRIGGER vz_pairs_delete_guard BEFORE DELETE ON public.vz_pairs FOR EACH ROW EXECUTE FUNCTION public.vpl_delete_is_the_owners();


--
-- Name: vz_pairs vz_pairs_owner_guard; Type: TRIGGER; Schema: public; Owner: postgres
--

CREATE TRIGGER vz_pairs_owner_guard BEFORE UPDATE ON public.vz_pairs FOR EACH ROW EXECUTE FUNCTION public.vpl_owner_is_not_a_field();


--
-- Name: vz_pairs vz_pairs_touch; Type: TRIGGER; Schema: public; Owner: postgres
--

CREATE TRIGGER vz_pairs_touch BEFORE UPDATE ON public.vz_pairs FOR EACH ROW EXECUTE FUNCTION public.touch_updated_at();


--
-- Name: vz_projects vz_projects_bin_guard; Type: TRIGGER; Schema: public; Owner: postgres
--

CREATE TRIGGER vz_projects_bin_guard BEFORE UPDATE ON public.vz_projects FOR EACH ROW EXECUTE FUNCTION public.vpl_bin_is_the_owners();


--
-- Name: vz_projects vz_projects_delete_guard; Type: TRIGGER; Schema: public; Owner: postgres
--

CREATE TRIGGER vz_projects_delete_guard BEFORE DELETE ON public.vz_projects FOR EACH ROW EXECUTE FUNCTION public.vpl_delete_is_the_owners();


--
-- Name: vz_projects vz_projects_owner_decides; Type: TRIGGER; Schema: public; Owner: postgres
--

CREATE TRIGGER vz_projects_owner_decides BEFORE UPDATE ON public.vz_projects FOR EACH ROW EXECUTE FUNCTION public.vz_decisions_are_the_owners();


--
-- Name: vz_projects vz_projects_owner_guard; Type: TRIGGER; Schema: public; Owner: postgres
--

CREATE TRIGGER vz_projects_owner_guard BEFORE UPDATE ON public.vz_projects FOR EACH ROW EXECUTE FUNCTION public.vpl_owner_is_not_a_field();


--
-- Name: vz_projects vz_projects_touch; Type: TRIGGER; Schema: public; Owner: postgres
--

CREATE TRIGGER vz_projects_touch BEFORE UPDATE ON public.vz_projects FOR EACH ROW EXECUTE FUNCTION public.touch_updated_at();


--
-- Name: vz_shares vz_shares_guard; Type: TRIGGER; Schema: public; Owner: postgres
--

CREATE TRIGGER vz_shares_guard BEFORE INSERT OR DELETE OR UPDATE ON public.vz_shares FOR EACH ROW EXECUTE FUNCTION public.vpl_share_guard('vz_projects', 'project_id', 'vz_share_role', '1');


--
-- Name: vz_shares vz_shares_owner_guard; Type: TRIGGER; Schema: public; Owner: postgres
--

CREATE TRIGGER vz_shares_owner_guard BEFORE UPDATE ON public.vz_shares FOR EACH ROW EXECUTE FUNCTION public.vpl_owner_is_not_a_field();


--
-- Name: chat_embeddings chat_embeddings_message_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.chat_embeddings
    ADD CONSTRAINT chat_embeddings_message_id_fkey FOREIGN KEY (message_id) REFERENCES public.chat_messages(id) ON DELETE CASCADE;


--
-- Name: chat_members chat_members_channel_fkey; Type: FK CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.chat_members
    ADD CONSTRAINT chat_members_channel_fkey FOREIGN KEY (channel) REFERENCES public.chat_channels(id) ON DELETE CASCADE;


--
-- Name: chat_members chat_members_member_fkey; Type: FK CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.chat_members
    ADD CONSTRAINT chat_members_member_fkey FOREIGN KEY (member) REFERENCES public.team_members(member) ON DELETE CASCADE;


--
-- Name: chat_messages chat_messages_channel_fkey; Type: FK CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.chat_messages
    ADD CONSTRAINT chat_messages_channel_fkey FOREIGN KEY (channel) REFERENCES public.chat_channels(id) ON DELETE CASCADE;


--
-- Name: chat_messages chat_messages_reply_to_fkey; Type: FK CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.chat_messages
    ADD CONSTRAINT chat_messages_reply_to_fkey FOREIGN KEY (reply_to) REFERENCES public.chat_messages(id) ON DELETE SET NULL;


--
-- Name: chat_minutes chat_minutes_channel_fkey; Type: FK CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.chat_minutes
    ADD CONSTRAINT chat_minutes_channel_fkey FOREIGN KEY (channel) REFERENCES public.chat_channels(id) ON DELETE CASCADE;


--
-- Name: chat_minutes chat_minutes_project_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.chat_minutes
    ADD CONSTRAINT chat_minutes_project_id_fkey FOREIGN KEY (project_id) REFERENCES public.vr_projects(id) ON DELETE CASCADE;


--
-- Name: chat_minutes chat_minutes_span_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.chat_minutes
    ADD CONSTRAINT chat_minutes_span_id_fkey FOREIGN KEY (span_id) REFERENCES public.chat_recording_spans(id) ON DELETE CASCADE;


--
-- Name: chat_recording chat_recording_channel_fkey; Type: FK CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.chat_recording
    ADD CONSTRAINT chat_recording_channel_fkey FOREIGN KEY (channel) REFERENCES public.chat_channels(id) ON DELETE CASCADE;


--
-- Name: chat_recording_spans chat_recording_spans_channel_fkey; Type: FK CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.chat_recording_spans
    ADD CONSTRAINT chat_recording_spans_channel_fkey FOREIGN KEY (channel) REFERENCES public.chat_channels(id) ON DELETE CASCADE;


--
-- Name: chat_room_projects chat_room_projects_channel_fkey; Type: FK CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.chat_room_projects
    ADD CONSTRAINT chat_room_projects_channel_fkey FOREIGN KEY (channel) REFERENCES public.chat_channels(id) ON DELETE CASCADE;


--
-- Name: chat_room_projects chat_room_projects_project_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.chat_room_projects
    ADD CONSTRAINT chat_room_projects_project_id_fkey FOREIGN KEY (project_id) REFERENCES public.vr_projects(id) ON DELETE CASCADE;


--
-- Name: chat_room_projects chat_room_projects_vi_project_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.chat_room_projects
    ADD CONSTRAINT chat_room_projects_vi_project_id_fkey FOREIGN KEY (vi_project_id) REFERENCES public.vi_projects(id) ON DELETE SET NULL;


--
-- Name: client_layers client_layers_client_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.client_layers
    ADD CONSTRAINT client_layers_client_id_fkey FOREIGN KEY (client_id) REFERENCES public.clients(id) ON DELETE CASCADE;


--
-- Name: client_members client_members_client_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.client_members
    ADD CONSTRAINT client_members_client_id_fkey FOREIGN KEY (client_id) REFERENCES public.clients(id) ON DELETE CASCADE;


--
-- Name: client_settings client_settings_client_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.client_settings
    ADD CONSTRAINT client_settings_client_id_fkey FOREIGN KEY (client_id) REFERENCES public.clients(id) ON DELETE CASCADE;


--
-- Name: client_settings client_settings_factory_version_fkey; Type: FK CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.client_settings
    ADD CONSTRAINT client_settings_factory_version_fkey FOREIGN KEY (factory_version) REFERENCES public.factory_versions(version);


--
-- Name: vn_shares note_shares_note_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.vn_shares
    ADD CONSTRAINT note_shares_note_id_fkey FOREIGN KEY (note_id) REFERENCES public.vn_notes(id) ON DELETE CASCADE;


--
-- Name: vn_shares note_shares_owner_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.vn_shares
    ADD CONSTRAINT note_shares_owner_id_fkey FOREIGN KEY (owner_id) REFERENCES auth.users(id) ON DELETE CASCADE;


--
-- Name: vn_notes notes_parent_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.vn_notes
    ADD CONSTRAINT notes_parent_id_fkey FOREIGN KEY (parent_id) REFERENCES public.vn_notes(id) ON DELETE SET NULL;


--
-- Name: vn_notes notes_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.vn_notes
    ADD CONSTRAINT notes_user_id_fkey FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE;


--
-- Name: seele_chunks seele_chunks_client_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.seele_chunks
    ADD CONSTRAINT seele_chunks_client_id_fkey FOREIGN KEY (client_id) REFERENCES public.clients(id) ON DELETE CASCADE;


--
-- Name: seele_edges seele_edges_client_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.seele_edges
    ADD CONSTRAINT seele_edges_client_id_fkey FOREIGN KEY (client_id) REFERENCES public.clients(id) ON DELETE CASCADE;


--
-- Name: seele_parked seele_parked_client_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.seele_parked
    ADD CONSTRAINT seele_parked_client_id_fkey FOREIGN KEY (client_id) REFERENCES public.clients(id) ON DELETE CASCADE;


--
-- Name: user_roles user_roles_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.user_roles
    ADD CONSTRAINT user_roles_user_id_fkey FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE;


--
-- Name: user_settings user_settings_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.user_settings
    ADD CONSTRAINT user_settings_user_id_fkey FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE;


--
-- Name: va_artifacts va_artifacts_project_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.va_artifacts
    ADD CONSTRAINT va_artifacts_project_id_fkey FOREIGN KEY (project_id) REFERENCES public.va_projects(id) ON DELETE CASCADE;


--
-- Name: va_artifacts va_artifacts_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.va_artifacts
    ADD CONSTRAINT va_artifacts_user_id_fkey FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE;


--
-- Name: va_jobs va_jobs_project_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.va_jobs
    ADD CONSTRAINT va_jobs_project_id_fkey FOREIGN KEY (project_id) REFERENCES public.va_projects(id) ON DELETE CASCADE;


--
-- Name: va_jobs va_jobs_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.va_jobs
    ADD CONSTRAINT va_jobs_user_id_fkey FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE;


--
-- Name: va_outputs va_outputs_project_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.va_outputs
    ADD CONSTRAINT va_outputs_project_id_fkey FOREIGN KEY (project_id) REFERENCES public.va_projects(id) ON DELETE CASCADE;


--
-- Name: va_outputs va_outputs_run_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.va_outputs
    ADD CONSTRAINT va_outputs_run_id_fkey FOREIGN KEY (run_id) REFERENCES public.va_runs(id) ON DELETE SET NULL;


--
-- Name: va_outputs va_outputs_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.va_outputs
    ADD CONSTRAINT va_outputs_user_id_fkey FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE;


--
-- Name: va_projects va_projects_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.va_projects
    ADD CONSTRAINT va_projects_user_id_fkey FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE;


--
-- Name: va_runs va_runs_project_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.va_runs
    ADD CONSTRAINT va_runs_project_id_fkey FOREIGN KEY (project_id) REFERENCES public.va_projects(id) ON DELETE CASCADE;


--
-- Name: va_runs va_runs_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.va_runs
    ADD CONSTRAINT va_runs_user_id_fkey FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE;


--
-- Name: va_shares va_shares_granted_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.va_shares
    ADD CONSTRAINT va_shares_granted_by_fkey FOREIGN KEY (granted_by) REFERENCES auth.users(id) ON DELETE SET NULL;


--
-- Name: va_shares va_shares_owner_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.va_shares
    ADD CONSTRAINT va_shares_owner_id_fkey FOREIGN KEY (owner_id) REFERENCES auth.users(id) ON DELETE CASCADE;


--
-- Name: va_shares va_shares_project_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.va_shares
    ADD CONSTRAINT va_shares_project_id_fkey FOREIGN KEY (project_id) REFERENCES public.va_projects(id) ON DELETE CASCADE;


--
-- Name: va_templates va_templates_owner_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.va_templates
    ADD CONSTRAINT va_templates_owner_id_fkey FOREIGN KEY (owner_id) REFERENCES auth.users(id) ON DELETE CASCADE;


--
-- Name: vc_artifacts vc_artifacts_from_standard_fkey; Type: FK CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.vc_artifacts
    ADD CONSTRAINT vc_artifacts_from_standard_fkey FOREIGN KEY (from_standard) REFERENCES public.vc_standards(id) ON DELETE SET NULL;


--
-- Name: vc_artifacts vc_artifacts_project_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.vc_artifacts
    ADD CONSTRAINT vc_artifacts_project_id_fkey FOREIGN KEY (project_id) REFERENCES public.vc_projects(id) ON DELETE CASCADE;


--
-- Name: vc_artifacts vc_artifacts_target_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.vc_artifacts
    ADD CONSTRAINT vc_artifacts_target_id_fkey FOREIGN KEY (target_id) REFERENCES public.vc_targets(id) ON DELETE CASCADE;


--
-- Name: vc_artifacts vc_artifacts_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.vc_artifacts
    ADD CONSTRAINT vc_artifacts_user_id_fkey FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE;


--
-- Name: vc_outputs vc_outputs_project_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.vc_outputs
    ADD CONSTRAINT vc_outputs_project_id_fkey FOREIGN KEY (project_id) REFERENCES public.vc_projects(id) ON DELETE CASCADE;


--
-- Name: vc_outputs vc_outputs_run_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.vc_outputs
    ADD CONSTRAINT vc_outputs_run_id_fkey FOREIGN KEY (run_id) REFERENCES public.vc_runs(id) ON DELETE SET NULL;


--
-- Name: vc_outputs vc_outputs_target_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.vc_outputs
    ADD CONSTRAINT vc_outputs_target_id_fkey FOREIGN KEY (target_id) REFERENCES public.vc_targets(id) ON DELETE CASCADE;


--
-- Name: vc_outputs vc_outputs_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.vc_outputs
    ADD CONSTRAINT vc_outputs_user_id_fkey FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE;


--
-- Name: vc_projects vc_projects_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.vc_projects
    ADD CONSTRAINT vc_projects_user_id_fkey FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE;


--
-- Name: vc_runs vc_runs_project_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.vc_runs
    ADD CONSTRAINT vc_runs_project_id_fkey FOREIGN KEY (project_id) REFERENCES public.vc_projects(id) ON DELETE CASCADE;


--
-- Name: vc_runs vc_runs_target_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.vc_runs
    ADD CONSTRAINT vc_runs_target_id_fkey FOREIGN KEY (target_id) REFERENCES public.vc_targets(id) ON DELETE SET NULL;


--
-- Name: vc_runs vc_runs_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.vc_runs
    ADD CONSTRAINT vc_runs_user_id_fkey FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE;


--
-- Name: vc_shares vc_shares_granted_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.vc_shares
    ADD CONSTRAINT vc_shares_granted_by_fkey FOREIGN KEY (granted_by) REFERENCES auth.users(id) ON DELETE SET NULL;


--
-- Name: vc_shares vc_shares_owner_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.vc_shares
    ADD CONSTRAINT vc_shares_owner_id_fkey FOREIGN KEY (owner_id) REFERENCES auth.users(id) ON DELETE CASCADE;


--
-- Name: vc_shares vc_shares_project_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.vc_shares
    ADD CONSTRAINT vc_shares_project_id_fkey FOREIGN KEY (project_id) REFERENCES public.vc_projects(id) ON DELETE CASCADE;


--
-- Name: vc_standards vc_standards_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.vc_standards
    ADD CONSTRAINT vc_standards_user_id_fkey FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE;


--
-- Name: vc_targets vc_targets_project_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.vc_targets
    ADD CONSTRAINT vc_targets_project_id_fkey FOREIGN KEY (project_id) REFERENCES public.vc_projects(id) ON DELETE CASCADE;


--
-- Name: vc_targets vc_targets_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.vc_targets
    ADD CONSTRAINT vc_targets_user_id_fkey FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE;


--
-- Name: vd_artifacts vd_artifacts_project_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.vd_artifacts
    ADD CONSTRAINT vd_artifacts_project_id_fkey FOREIGN KEY (project_id) REFERENCES public.vd_projects(id) ON DELETE CASCADE;


--
-- Name: vd_artifacts vd_artifacts_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.vd_artifacts
    ADD CONSTRAINT vd_artifacts_user_id_fkey FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE;


--
-- Name: vd_outputs vd_outputs_project_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.vd_outputs
    ADD CONSTRAINT vd_outputs_project_id_fkey FOREIGN KEY (project_id) REFERENCES public.vd_projects(id) ON DELETE CASCADE;


--
-- Name: vd_outputs vd_outputs_run_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.vd_outputs
    ADD CONSTRAINT vd_outputs_run_id_fkey FOREIGN KEY (run_id) REFERENCES public.vd_runs(id) ON DELETE SET NULL;


--
-- Name: vd_outputs vd_outputs_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.vd_outputs
    ADD CONSTRAINT vd_outputs_user_id_fkey FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE;


--
-- Name: vd_projects vd_projects_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.vd_projects
    ADD CONSTRAINT vd_projects_user_id_fkey FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE;


--
-- Name: vd_runs vd_runs_project_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.vd_runs
    ADD CONSTRAINT vd_runs_project_id_fkey FOREIGN KEY (project_id) REFERENCES public.vd_projects(id) ON DELETE CASCADE;


--
-- Name: vd_runs vd_runs_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.vd_runs
    ADD CONSTRAINT vd_runs_user_id_fkey FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE;


--
-- Name: vd_shares vd_shares_granted_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.vd_shares
    ADD CONSTRAINT vd_shares_granted_by_fkey FOREIGN KEY (granted_by) REFERENCES auth.users(id) ON DELETE SET NULL;


--
-- Name: vd_shares vd_shares_owner_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.vd_shares
    ADD CONSTRAINT vd_shares_owner_id_fkey FOREIGN KEY (owner_id) REFERENCES auth.users(id) ON DELETE CASCADE;


--
-- Name: vd_shares vd_shares_project_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.vd_shares
    ADD CONSTRAINT vd_shares_project_id_fkey FOREIGN KEY (project_id) REFERENCES public.vd_projects(id) ON DELETE CASCADE;


--
-- Name: vf_nodes vf_nodes_parent_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.vf_nodes
    ADD CONSTRAINT vf_nodes_parent_id_fkey FOREIGN KEY (parent_id) REFERENCES public.vf_nodes(id) ON DELETE SET NULL;


--
-- Name: vf_nodes vf_nodes_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.vf_nodes
    ADD CONSTRAINT vf_nodes_user_id_fkey FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE;


--
-- Name: vf_shares vf_shares_granted_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.vf_shares
    ADD CONSTRAINT vf_shares_granted_by_fkey FOREIGN KEY (granted_by) REFERENCES auth.users(id) ON DELETE SET NULL;


--
-- Name: vf_shares vf_shares_node_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.vf_shares
    ADD CONSTRAINT vf_shares_node_id_fkey FOREIGN KEY (node_id) REFERENCES public.vf_nodes(id) ON DELETE CASCADE;


--
-- Name: vf_shares vf_shares_owner_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.vf_shares
    ADD CONSTRAINT vf_shares_owner_id_fkey FOREIGN KEY (owner_id) REFERENCES auth.users(id) ON DELETE CASCADE;


--
-- Name: vi_ideas vi_ideas_project_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.vi_ideas
    ADD CONSTRAINT vi_ideas_project_id_fkey FOREIGN KEY (project_id) REFERENCES public.vi_projects(id) ON DELETE CASCADE;


--
-- Name: vi_shares vi_shares_granted_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.vi_shares
    ADD CONSTRAINT vi_shares_granted_by_fkey FOREIGN KEY (granted_by) REFERENCES auth.users(id) ON DELETE SET NULL;


--
-- Name: vi_shares vi_shares_owner_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.vi_shares
    ADD CONSTRAINT vi_shares_owner_id_fkey FOREIGN KEY (owner_id) REFERENCES auth.users(id) ON DELETE CASCADE;


--
-- Name: vi_shares vi_shares_project_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.vi_shares
    ADD CONSTRAINT vi_shares_project_id_fkey FOREIGN KEY (project_id) REFERENCES public.vi_projects(id) ON DELETE CASCADE;


--
-- Name: vn_shares vn_shares_granted_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.vn_shares
    ADD CONSTRAINT vn_shares_granted_by_fkey FOREIGN KEY (granted_by) REFERENCES auth.users(id) ON DELETE SET NULL;


--
-- Name: vp_charges vp_charges_key_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.vp_charges
    ADD CONSTRAINT vp_charges_key_id_fkey FOREIGN KEY (key_id) REFERENCES public.vp_keys(id) ON DELETE CASCADE;


--
-- Name: vp_codes vp_codes_owner_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.vp_codes
    ADD CONSTRAINT vp_codes_owner_id_fkey FOREIGN KEY (owner_id) REFERENCES auth.users(id) ON DELETE CASCADE;


--
-- Name: vp_codes vp_codes_redeemed_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.vp_codes
    ADD CONSTRAINT vp_codes_redeemed_by_fkey FOREIGN KEY (redeemed_by) REFERENCES auth.users(id) ON DELETE SET NULL;


--
-- Name: vp_keys vp_keys_code_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.vp_keys
    ADD CONSTRAINT vp_keys_code_id_fkey FOREIGN KEY (code_id) REFERENCES public.vp_codes(id) ON DELETE SET NULL;


--
-- Name: vp_keys vp_keys_holder_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.vp_keys
    ADD CONSTRAINT vp_keys_holder_id_fkey FOREIGN KEY (holder_id) REFERENCES auth.users(id) ON DELETE CASCADE;


--
-- Name: vp_keys vp_keys_owner_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.vp_keys
    ADD CONSTRAINT vp_keys_owner_id_fkey FOREIGN KEY (owner_id) REFERENCES auth.users(id) ON DELETE CASCADE;


--
-- Name: vpl_ai vpl_ai_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.vpl_ai
    ADD CONSTRAINT vpl_ai_user_id_fkey FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE;


--
-- Name: vpl_context vpl_context_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.vpl_context
    ADD CONSTRAINT vpl_context_user_id_fkey FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE;


--
-- Name: vpl_notices vpl_notices_created_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.vpl_notices
    ADD CONSTRAINT vpl_notices_created_by_fkey FOREIGN KEY (created_by) REFERENCES auth.users(id) ON DELETE SET NULL;


--
-- Name: vpl_templates vpl_templates_owner_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.vpl_templates
    ADD CONSTRAINT vpl_templates_owner_id_fkey FOREIGN KEY (owner_id) REFERENCES auth.users(id) ON DELETE CASCADE;


--
-- Name: vr_log vr_log_project_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.vr_log
    ADD CONSTRAINT vr_log_project_id_fkey FOREIGN KEY (project_id) REFERENCES public.vr_projects(id) ON DELETE CASCADE;


--
-- Name: vr_projects vr_projects_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.vr_projects
    ADD CONSTRAINT vr_projects_user_id_fkey FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE;


--
-- Name: vr_reqs vr_reqs_project_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.vr_reqs
    ADD CONSTRAINT vr_reqs_project_id_fkey FOREIGN KEY (project_id) REFERENCES public.vr_projects(id) ON DELETE CASCADE;


--
-- Name: vr_reqs vr_reqs_theme_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.vr_reqs
    ADD CONSTRAINT vr_reqs_theme_id_fkey FOREIGN KEY (theme_id) REFERENCES public.vr_themes(id) ON DELETE SET NULL;


--
-- Name: vr_reqs vr_reqs_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.vr_reqs
    ADD CONSTRAINT vr_reqs_user_id_fkey FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE;


--
-- Name: vr_shares vr_shares_granted_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.vr_shares
    ADD CONSTRAINT vr_shares_granted_by_fkey FOREIGN KEY (granted_by) REFERENCES auth.users(id) ON DELETE SET NULL;


--
-- Name: vr_shares vr_shares_owner_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.vr_shares
    ADD CONSTRAINT vr_shares_owner_id_fkey FOREIGN KEY (owner_id) REFERENCES auth.users(id) ON DELETE CASCADE;


--
-- Name: vr_shares vr_shares_project_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.vr_shares
    ADD CONSTRAINT vr_shares_project_id_fkey FOREIGN KEY (project_id) REFERENCES public.vr_projects(id) ON DELETE CASCADE;


--
-- Name: vr_terms vr_terms_project_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.vr_terms
    ADD CONSTRAINT vr_terms_project_id_fkey FOREIGN KEY (project_id) REFERENCES public.vr_projects(id) ON DELETE CASCADE;


--
-- Name: vr_terms vr_terms_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.vr_terms
    ADD CONSTRAINT vr_terms_user_id_fkey FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE;


--
-- Name: vr_themes vr_themes_parent_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.vr_themes
    ADD CONSTRAINT vr_themes_parent_id_fkey FOREIGN KEY (parent_id) REFERENCES public.vr_themes(id) ON DELETE CASCADE;


--
-- Name: vr_themes vr_themes_project_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.vr_themes
    ADD CONSTRAINT vr_themes_project_id_fkey FOREIGN KEY (project_id) REFERENCES public.vr_projects(id) ON DELETE CASCADE;


--
-- Name: vr_themes vr_themes_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.vr_themes
    ADD CONSTRAINT vr_themes_user_id_fkey FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE;


--
-- Name: vr_vocab vr_vocab_project_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.vr_vocab
    ADD CONSTRAINT vr_vocab_project_id_fkey FOREIGN KEY (project_id) REFERENCES public.vr_projects(id) ON DELETE CASCADE;


--
-- Name: vr_vocab vr_vocab_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.vr_vocab
    ADD CONSTRAINT vr_vocab_user_id_fkey FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE;


--
-- Name: vrouter_budgets vrouter_budgets_client_fkey; Type: FK CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.vrouter_budgets
    ADD CONSTRAINT vrouter_budgets_client_fkey FOREIGN KEY (client) REFERENCES public.vrouter_clients(name) ON DELETE CASCADE;


--
-- Name: vrouter_client_members vrouter_client_members_client_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.vrouter_client_members
    ADD CONSTRAINT vrouter_client_members_client_id_fkey FOREIGN KEY (client_id) REFERENCES public.vrouter_clients(id) ON DELETE CASCADE;


--
-- Name: vz_pairs vz_pairs_project_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.vz_pairs
    ADD CONSTRAINT vz_pairs_project_id_fkey FOREIGN KEY (project_id) REFERENCES public.vz_projects(id) ON DELETE CASCADE;


--
-- Name: vz_pairs vz_pairs_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.vz_pairs
    ADD CONSTRAINT vz_pairs_user_id_fkey FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE;


--
-- Name: vz_projects vz_projects_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.vz_projects
    ADD CONSTRAINT vz_projects_user_id_fkey FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE;


--
-- Name: vz_shares vz_shares_granted_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.vz_shares
    ADD CONSTRAINT vz_shares_granted_by_fkey FOREIGN KEY (granted_by) REFERENCES auth.users(id) ON DELETE SET NULL;


--
-- Name: vz_shares vz_shares_owner_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.vz_shares
    ADD CONSTRAINT vz_shares_owner_id_fkey FOREIGN KEY (owner_id) REFERENCES auth.users(id) ON DELETE CASCADE;


--
-- Name: vz_shares vz_shares_project_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.vz_shares
    ADD CONSTRAINT vz_shares_project_id_fkey FOREIGN KEY (project_id) REFERENCES public.vz_projects(id) ON DELETE CASCADE;


--
-- Name: posts Anyone can read published posts; Type: POLICY; Schema: public; Owner: postgres
--

CREATE POLICY "Anyone can read published posts" ON public.posts FOR SELECT TO authenticated, anon USING ((status = 'published'::text));


--
-- Name: posts Editors and admins can delete posts; Type: POLICY; Schema: public; Owner: postgres
--

CREATE POLICY "Editors and admins can delete posts" ON public.posts FOR DELETE TO authenticated USING ((public.has_role(auth.uid(), 'admin'::public.app_role) OR public.has_role(auth.uid(), 'editor'::public.app_role)));


--
-- Name: posts Editors and admins can insert posts; Type: POLICY; Schema: public; Owner: postgres
--

CREATE POLICY "Editors and admins can insert posts" ON public.posts FOR INSERT TO authenticated WITH CHECK ((public.has_role(auth.uid(), 'admin'::public.app_role) OR public.has_role(auth.uid(), 'editor'::public.app_role)));


--
-- Name: posts Editors and admins can read all posts; Type: POLICY; Schema: public; Owner: postgres
--

CREATE POLICY "Editors and admins can read all posts" ON public.posts FOR SELECT TO authenticated USING ((public.has_role(auth.uid(), 'admin'::public.app_role) OR public.has_role(auth.uid(), 'editor'::public.app_role)));


--
-- Name: posts Editors and admins can update posts; Type: POLICY; Schema: public; Owner: postgres
--

CREATE POLICY "Editors and admins can update posts" ON public.posts FOR UPDATE TO authenticated USING ((public.has_role(auth.uid(), 'admin'::public.app_role) OR public.has_role(auth.uid(), 'editor'::public.app_role))) WITH CHECK ((public.has_role(auth.uid(), 'admin'::public.app_role) OR public.has_role(auth.uid(), 'editor'::public.app_role)));


--
-- Name: user_roles Users can read their own roles; Type: POLICY; Schema: public; Owner: postgres
--

CREATE POLICY "Users can read their own roles" ON public.user_roles FOR SELECT TO authenticated USING ((auth.uid() = user_id));


--
-- Name: vrouter_budgets budgets_member_read; Type: POLICY; Schema: public; Owner: postgres
--

CREATE POLICY budgets_member_read ON public.vrouter_budgets FOR SELECT TO authenticated USING ((EXISTS ( SELECT 1
   FROM (public.vrouter_client_members m
     JOIN public.vrouter_clients c ON ((c.id = m.client_id)))
  WHERE ((c.name = vrouter_budgets.client) AND (lower(m.email) = lower((auth.jwt() ->> 'email'::text)))))));


--
-- Name: vrouter_budgets budgets_router_bot_all; Type: POLICY; Schema: public; Owner: postgres
--

CREATE POLICY budgets_router_bot_all ON public.vrouter_budgets TO authenticated USING (((auth.jwt() ->> 'email'::text) = 'router-bot@vpl.local'::text)) WITH CHECK (((auth.jwt() ->> 'email'::text) = 'router-bot@vpl.local'::text));


--
-- Name: vrouter_calls calls_router_insert; Type: POLICY; Schema: public; Owner: postgres
--

CREATE POLICY calls_router_insert ON public.vrouter_calls FOR INSERT TO authenticated WITH CHECK (((auth.jwt() ->> 'email'::text) = 'router-bot@vpl.local'::text));


--
-- Name: vrouter_calls calls_router_read; Type: POLICY; Schema: public; Owner: postgres
--

CREATE POLICY calls_router_read ON public.vrouter_calls FOR SELECT TO authenticated USING ((((auth.jwt() ->> 'email'::text) = 'router-bot@vpl.local'::text) OR (EXISTS ( SELECT 1
   FROM (public.vrouter_client_members m
     JOIN public.vrouter_clients c ON ((c.id = m.client_id)))
  WHERE ((c.name = vrouter_calls.client) AND (lower(m.email) = lower((auth.jwt() ->> 'email'::text))))))));


--
-- Name: chat_channels; Type: ROW SECURITY; Schema: public; Owner: postgres
--

ALTER TABLE public.chat_channels ENABLE ROW LEVEL SECURITY;

--
-- Name: chat_channels chat_channels_team; Type: POLICY; Schema: public; Owner: postgres
--

CREATE POLICY chat_channels_team ON public.chat_channels TO authenticated USING (true) WITH CHECK (true);


--
-- Name: chat_embeddings; Type: ROW SECURITY; Schema: public; Owner: postgres
--

ALTER TABLE public.chat_embeddings ENABLE ROW LEVEL SECURITY;

--
-- Name: chat_embeddings chat_embeddings_read; Type: POLICY; Schema: public; Owner: postgres
--

CREATE POLICY chat_embeddings_read ON public.chat_embeddings FOR SELECT TO authenticated USING (public.chat_can_read(channel));


--
-- Name: chat_members; Type: ROW SECURITY; Schema: public; Owner: postgres
--

ALTER TABLE public.chat_members ENABLE ROW LEVEL SECURITY;

--
-- Name: chat_members chat_members_team; Type: POLICY; Schema: public; Owner: postgres
--

CREATE POLICY chat_members_team ON public.chat_members TO authenticated USING (true) WITH CHECK (true);


--
-- Name: chat_messages; Type: ROW SECURITY; Schema: public; Owner: postgres
--

ALTER TABLE public.chat_messages ENABLE ROW LEVEL SECURITY;

--
-- Name: chat_messages chat_messages_team; Type: POLICY; Schema: public; Owner: postgres
--

CREATE POLICY chat_messages_team ON public.chat_messages TO authenticated USING (true) WITH CHECK (true);


--
-- Name: chat_minutes; Type: ROW SECURITY; Schema: public; Owner: postgres
--

ALTER TABLE public.chat_minutes ENABLE ROW LEVEL SECURITY;

--
-- Name: chat_minutes chat_minutes_team; Type: POLICY; Schema: public; Owner: postgres
--

CREATE POLICY chat_minutes_team ON public.chat_minutes TO authenticated USING (true) WITH CHECK (true);


--
-- Name: chat_reads; Type: ROW SECURITY; Schema: public; Owner: postgres
--

ALTER TABLE public.chat_reads ENABLE ROW LEVEL SECURITY;

--
-- Name: chat_reads chat_reads_team; Type: POLICY; Schema: public; Owner: postgres
--

CREATE POLICY chat_reads_team ON public.chat_reads TO authenticated USING (true) WITH CHECK (true);


--
-- Name: chat_recording; Type: ROW SECURITY; Schema: public; Owner: postgres
--

ALTER TABLE public.chat_recording ENABLE ROW LEVEL SECURITY;

--
-- Name: chat_recording_spans; Type: ROW SECURITY; Schema: public; Owner: postgres
--

ALTER TABLE public.chat_recording_spans ENABLE ROW LEVEL SECURITY;

--
-- Name: chat_recording_spans chat_recording_spans_team; Type: POLICY; Schema: public; Owner: postgres
--

CREATE POLICY chat_recording_spans_team ON public.chat_recording_spans TO authenticated USING (true) WITH CHECK (true);


--
-- Name: chat_recording chat_recording_team; Type: POLICY; Schema: public; Owner: postgres
--

CREATE POLICY chat_recording_team ON public.chat_recording TO authenticated USING (true) WITH CHECK (true);


--
-- Name: chat_room_projects; Type: ROW SECURITY; Schema: public; Owner: postgres
--

ALTER TABLE public.chat_room_projects ENABLE ROW LEVEL SECURITY;

--
-- Name: chat_room_projects chat_room_projects_team; Type: POLICY; Schema: public; Owner: postgres
--

CREATE POLICY chat_room_projects_team ON public.chat_room_projects TO authenticated USING (true) WITH CHECK (true);


--
-- Name: client_layers; Type: ROW SECURITY; Schema: public; Owner: postgres
--

ALTER TABLE public.client_layers ENABLE ROW LEVEL SECURITY;

--
-- Name: client_layers client_layers_own; Type: POLICY; Schema: public; Owner: postgres
--

CREATE POLICY client_layers_own ON public.client_layers TO authenticated USING ((client_id = public.current_client_id())) WITH CHECK ((client_id = public.current_client_id()));


--
-- Name: client_members; Type: ROW SECURITY; Schema: public; Owner: postgres
--

ALTER TABLE public.client_members ENABLE ROW LEVEL SECURITY;

--
-- Name: client_members client_members_own; Type: POLICY; Schema: public; Owner: postgres
--

CREATE POLICY client_members_own ON public.client_members FOR SELECT TO authenticated USING ((client_id = public.current_client_id()));


--
-- Name: client_settings; Type: ROW SECURITY; Schema: public; Owner: postgres
--

ALTER TABLE public.client_settings ENABLE ROW LEVEL SECURITY;

--
-- Name: client_settings client_settings_own; Type: POLICY; Schema: public; Owner: postgres
--

CREATE POLICY client_settings_own ON public.client_settings TO authenticated USING ((client_id = public.current_client_id())) WITH CHECK ((client_id = public.current_client_id()));


--
-- Name: clients; Type: ROW SECURITY; Schema: public; Owner: postgres
--

ALTER TABLE public.clients ENABLE ROW LEVEL SECURITY;

--
-- Name: clients clients_own; Type: POLICY; Schema: public; Owner: postgres
--

CREATE POLICY clients_own ON public.clients TO authenticated USING ((id = public.current_client_id())) WITH CHECK ((id = public.current_client_id()));


--
-- Name: edit_locks; Type: ROW SECURITY; Schema: public; Owner: postgres
--

ALTER TABLE public.edit_locks ENABLE ROW LEVEL SECURITY;

--
-- Name: edit_locks edit_locks_signed_in; Type: POLICY; Schema: public; Owner: postgres
--

CREATE POLICY edit_locks_signed_in ON public.edit_locks TO authenticated USING (true) WITH CHECK (true);


--
-- Name: factory_versions; Type: ROW SECURITY; Schema: public; Owner: postgres
--

ALTER TABLE public.factory_versions ENABLE ROW LEVEL SECURITY;

--
-- Name: factory_versions factory_versions_read; Type: POLICY; Schema: public; Owner: postgres
--

CREATE POLICY factory_versions_read ON public.factory_versions FOR SELECT TO authenticated USING (true);


--
-- Name: posts; Type: ROW SECURITY; Schema: public; Owner: postgres
--

ALTER TABLE public.posts ENABLE ROW LEVEL SECURITY;

--
-- Name: seele_chunks; Type: ROW SECURITY; Schema: public; Owner: postgres
--

ALTER TABLE public.seele_chunks ENABLE ROW LEVEL SECURITY;

--
-- Name: seele_chunks seele_chunks_own; Type: POLICY; Schema: public; Owner: postgres
--

CREATE POLICY seele_chunks_own ON public.seele_chunks TO authenticated USING ((client_id = public.current_client_id())) WITH CHECK ((client_id = public.current_client_id()));


--
-- Name: seele_edges; Type: ROW SECURITY; Schema: public; Owner: postgres
--

ALTER TABLE public.seele_edges ENABLE ROW LEVEL SECURITY;

--
-- Name: seele_edges seele_edges_own; Type: POLICY; Schema: public; Owner: postgres
--

CREATE POLICY seele_edges_own ON public.seele_edges TO authenticated USING ((client_id = public.current_client_id())) WITH CHECK ((client_id = public.current_client_id()));


--
-- Name: seele_parked; Type: ROW SECURITY; Schema: public; Owner: postgres
--

ALTER TABLE public.seele_parked ENABLE ROW LEVEL SECURITY;

--
-- Name: seele_parked seele_parked_own; Type: POLICY; Schema: public; Owner: postgres
--

CREATE POLICY seele_parked_own ON public.seele_parked TO authenticated USING ((client_id = public.current_client_id())) WITH CHECK ((client_id = public.current_client_id()));


--
-- Name: team_members; Type: ROW SECURITY; Schema: public; Owner: postgres
--

ALTER TABLE public.team_members ENABLE ROW LEVEL SECURITY;

--
-- Name: team_members team_members_owner_delete; Type: POLICY; Schema: public; Owner: postgres
--

CREATE POLICY team_members_owner_delete ON public.team_members FOR DELETE TO authenticated USING (public.is_team_owner());


--
-- Name: team_members team_members_owner_insert; Type: POLICY; Schema: public; Owner: postgres
--

CREATE POLICY team_members_owner_insert ON public.team_members FOR INSERT TO authenticated WITH CHECK (public.is_team_owner());


--
-- Name: team_members team_members_owner_update; Type: POLICY; Schema: public; Owner: postgres
--

CREATE POLICY team_members_owner_update ON public.team_members FOR UPDATE TO authenticated USING (public.is_team_owner()) WITH CHECK (public.is_team_owner());


--
-- Name: team_members team_members_read_link; Type: POLICY; Schema: public; Owner: postgres
--

CREATE POLICY team_members_read_link ON public.team_members FOR SELECT TO authenticated, anon USING (true);


--
-- Name: user_roles; Type: ROW SECURITY; Schema: public; Owner: postgres
--

ALTER TABLE public.user_roles ENABLE ROW LEVEL SECURITY;

--
-- Name: user_settings; Type: ROW SECURITY; Schema: public; Owner: postgres
--

ALTER TABLE public.user_settings ENABLE ROW LEVEL SECURITY;

--
-- Name: user_settings user_settings_own; Type: POLICY; Schema: public; Owner: postgres
--

CREATE POLICY user_settings_own ON public.user_settings TO authenticated USING ((auth.uid() = user_id)) WITH CHECK ((auth.uid() = user_id));


--
-- Name: va_artifacts; Type: ROW SECURITY; Schema: public; Owner: postgres
--

ALTER TABLE public.va_artifacts ENABLE ROW LEVEL SECURITY;

--
-- Name: va_artifacts va_artifacts_add; Type: POLICY; Schema: public; Owner: postgres
--

CREATE POLICY va_artifacts_add ON public.va_artifacts FOR INSERT TO authenticated WITH CHECK (((user_id = auth.uid()) AND (EXISTS ( SELECT 1
   FROM public.va_projects p
  WHERE ((p.id = va_artifacts.project_id) AND ((p.user_id = auth.uid()) OR (public.va_share_role(p.id, lower(COALESCE((auth.jwt() ->> 'email'::text), ''::text))) = 'edit'::text)))))));


--
-- Name: va_artifacts va_artifacts_drop; Type: POLICY; Schema: public; Owner: postgres
--

CREATE POLICY va_artifacts_drop ON public.va_artifacts FOR DELETE TO authenticated USING (((user_id = auth.uid()) OR (EXISTS ( SELECT 1
   FROM public.va_projects p
  WHERE ((p.id = va_artifacts.project_id) AND (p.user_id = auth.uid()))))));


--
-- Name: va_artifacts va_artifacts_read; Type: POLICY; Schema: public; Owner: postgres
--

CREATE POLICY va_artifacts_read ON public.va_artifacts FOR SELECT TO authenticated USING (((user_id = auth.uid()) OR (EXISTS ( SELECT 1
   FROM public.va_projects p
  WHERE ((p.id = va_artifacts.project_id) AND ((p.user_id = auth.uid()) OR (public.va_share_role(p.id, lower(COALESCE((auth.jwt() ->> 'email'::text), ''::text))) IS NOT NULL)))))));


--
-- Name: va_artifacts va_artifacts_write; Type: POLICY; Schema: public; Owner: postgres
--

CREATE POLICY va_artifacts_write ON public.va_artifacts FOR UPDATE TO authenticated USING ((EXISTS ( SELECT 1
   FROM public.va_projects p
  WHERE ((p.id = va_artifacts.project_id) AND ((p.user_id = auth.uid()) OR (public.va_share_role(p.id, lower(COALESCE((auth.jwt() ->> 'email'::text), ''::text))) = 'edit'::text)))))) WITH CHECK ((EXISTS ( SELECT 1
   FROM public.va_projects p
  WHERE ((p.id = va_artifacts.project_id) AND ((p.user_id = auth.uid()) OR (public.va_share_role(p.id, lower(COALESCE((auth.jwt() ->> 'email'::text), ''::text))) = 'edit'::text))))));


--
-- Name: va_jobs; Type: ROW SECURITY; Schema: public; Owner: postgres
--

ALTER TABLE public.va_jobs ENABLE ROW LEVEL SECURITY;

--
-- Name: va_jobs va_jobs_add; Type: POLICY; Schema: public; Owner: postgres
--

CREATE POLICY va_jobs_add ON public.va_jobs FOR INSERT TO authenticated WITH CHECK (((user_id = auth.uid()) AND (EXISTS ( SELECT 1
   FROM public.va_projects p
  WHERE ((p.id = va_jobs.project_id) AND (p.user_id = auth.uid()))))));


--
-- Name: va_jobs va_jobs_drop; Type: POLICY; Schema: public; Owner: postgres
--

CREATE POLICY va_jobs_drop ON public.va_jobs FOR DELETE TO authenticated USING (((user_id = auth.uid()) OR (EXISTS ( SELECT 1
   FROM public.va_projects p
  WHERE ((p.id = va_jobs.project_id) AND (p.user_id = auth.uid()))))));


--
-- Name: va_jobs va_jobs_read; Type: POLICY; Schema: public; Owner: postgres
--

CREATE POLICY va_jobs_read ON public.va_jobs FOR SELECT TO authenticated USING (((user_id = auth.uid()) OR (EXISTS ( SELECT 1
   FROM public.va_projects p
  WHERE ((p.id = va_jobs.project_id) AND ((p.user_id = auth.uid()) OR (public.va_share_role(p.id, lower(COALESCE((auth.jwt() ->> 'email'::text), ''::text))) IS NOT NULL)))))));


--
-- Name: va_jobs va_jobs_write; Type: POLICY; Schema: public; Owner: postgres
--

CREATE POLICY va_jobs_write ON public.va_jobs FOR UPDATE TO authenticated USING (public.va_can_edit(project_id)) WITH CHECK (public.va_can_edit(project_id));


--
-- Name: POLICY va_jobs_write ON va_jobs; Type: COMMENT; Schema: public; Owner: postgres
--

COMMENT ON POLICY va_jobs_write ON public.va_jobs IS 'An agent claims and finishes a job it was shared; va_jobs_guard stops it rewriting the work.';


--
-- Name: va_outputs; Type: ROW SECURITY; Schema: public; Owner: postgres
--

ALTER TABLE public.va_outputs ENABLE ROW LEVEL SECURITY;

--
-- Name: va_outputs va_outputs_add; Type: POLICY; Schema: public; Owner: postgres
--

CREATE POLICY va_outputs_add ON public.va_outputs FOR INSERT TO authenticated WITH CHECK (((user_id = auth.uid()) AND (EXISTS ( SELECT 1
   FROM public.va_projects p
  WHERE ((p.id = va_outputs.project_id) AND ((p.user_id = auth.uid()) OR (public.va_share_role(p.id, lower(COALESCE((auth.jwt() ->> 'email'::text), ''::text))) = 'edit'::text)))))));


--
-- Name: va_outputs va_outputs_drop; Type: POLICY; Schema: public; Owner: postgres
--

CREATE POLICY va_outputs_drop ON public.va_outputs FOR DELETE TO authenticated USING (((user_id = auth.uid()) OR (EXISTS ( SELECT 1
   FROM public.va_projects p
  WHERE ((p.id = va_outputs.project_id) AND (p.user_id = auth.uid()))))));


--
-- Name: va_outputs va_outputs_read; Type: POLICY; Schema: public; Owner: postgres
--

CREATE POLICY va_outputs_read ON public.va_outputs FOR SELECT TO authenticated USING (((user_id = auth.uid()) OR (EXISTS ( SELECT 1
   FROM public.va_projects p
  WHERE ((p.id = va_outputs.project_id) AND ((p.user_id = auth.uid()) OR (public.va_share_role(p.id, lower(COALESCE((auth.jwt() ->> 'email'::text), ''::text))) IS NOT NULL)))))));


--
-- Name: va_outputs va_outputs_write; Type: POLICY; Schema: public; Owner: postgres
--

CREATE POLICY va_outputs_write ON public.va_outputs FOR UPDATE TO authenticated USING ((EXISTS ( SELECT 1
   FROM public.va_projects p
  WHERE ((p.id = va_outputs.project_id) AND ((p.user_id = auth.uid()) OR (public.va_share_role(p.id, lower(COALESCE((auth.jwt() ->> 'email'::text), ''::text))) = 'edit'::text)))))) WITH CHECK ((EXISTS ( SELECT 1
   FROM public.va_projects p
  WHERE ((p.id = va_outputs.project_id) AND ((p.user_id = auth.uid()) OR (public.va_share_role(p.id, lower(COALESCE((auth.jwt() ->> 'email'::text), ''::text))) = 'edit'::text))))));


--
-- Name: va_projects; Type: ROW SECURITY; Schema: public; Owner: postgres
--

ALTER TABLE public.va_projects ENABLE ROW LEVEL SECURITY;

--
-- Name: va_projects va_projects_drop; Type: POLICY; Schema: public; Owner: postgres
--

CREATE POLICY va_projects_drop ON public.va_projects FOR DELETE TO authenticated USING ((user_id = auth.uid()));


--
-- Name: va_projects va_projects_make; Type: POLICY; Schema: public; Owner: postgres
--

CREATE POLICY va_projects_make ON public.va_projects FOR INSERT TO authenticated WITH CHECK ((user_id = auth.uid()));


--
-- Name: va_projects va_projects_read; Type: POLICY; Schema: public; Owner: postgres
--

CREATE POLICY va_projects_read ON public.va_projects FOR SELECT TO authenticated USING (((user_id = auth.uid()) OR (public.va_share_role(id, lower(COALESCE((auth.jwt() ->> 'email'::text), ''::text))) IS NOT NULL)));


--
-- Name: va_projects va_projects_write; Type: POLICY; Schema: public; Owner: postgres
--

CREATE POLICY va_projects_write ON public.va_projects FOR UPDATE TO authenticated USING (((user_id = auth.uid()) OR (public.va_share_role(id, lower(COALESCE((auth.jwt() ->> 'email'::text), ''::text))) = 'edit'::text))) WITH CHECK (((user_id = auth.uid()) OR (public.va_share_role(id, lower(COALESCE((auth.jwt() ->> 'email'::text), ''::text))) = 'edit'::text)));


--
-- Name: va_runs; Type: ROW SECURITY; Schema: public; Owner: postgres
--

ALTER TABLE public.va_runs ENABLE ROW LEVEL SECURITY;

--
-- Name: va_runs va_runs_add; Type: POLICY; Schema: public; Owner: postgres
--

CREATE POLICY va_runs_add ON public.va_runs FOR INSERT TO authenticated WITH CHECK (((user_id = auth.uid()) AND (EXISTS ( SELECT 1
   FROM public.va_projects p
  WHERE ((p.id = va_runs.project_id) AND ((p.user_id = auth.uid()) OR (public.va_share_role(p.id, lower(COALESCE((auth.jwt() ->> 'email'::text), ''::text))) = 'edit'::text)))))));


--
-- Name: va_runs va_runs_read; Type: POLICY; Schema: public; Owner: postgres
--

CREATE POLICY va_runs_read ON public.va_runs FOR SELECT TO authenticated USING ((EXISTS ( SELECT 1
   FROM public.va_projects p
  WHERE ((p.id = va_runs.project_id) AND ((p.user_id = auth.uid()) OR (public.va_share_role(p.id, lower(COALESCE((auth.jwt() ->> 'email'::text), ''::text))) IS NOT NULL))))));


--
-- Name: va_runs va_runs_write; Type: POLICY; Schema: public; Owner: postgres
--

CREATE POLICY va_runs_write ON public.va_runs FOR UPDATE TO authenticated USING ((user_id = auth.uid())) WITH CHECK ((user_id = auth.uid()));


--
-- Name: va_shares; Type: ROW SECURITY; Schema: public; Owner: postgres
--

ALTER TABLE public.va_shares ENABLE ROW LEVEL SECURITY;

--
-- Name: va_shares va_shares_delete_edit; Type: POLICY; Schema: public; Owner: postgres
--

CREATE POLICY va_shares_delete_edit ON public.va_shares FOR DELETE TO authenticated USING ((public.va_share_role(project_id, lower((auth.jwt() ->> 'email'::text))) = 'edit'::text));


--
-- Name: va_shares va_shares_insert_edit; Type: POLICY; Schema: public; Owner: postgres
--

CREATE POLICY va_shares_insert_edit ON public.va_shares FOR INSERT TO authenticated WITH CHECK ((public.va_share_role(project_id, lower((auth.jwt() ->> 'email'::text))) = 'edit'::text));


--
-- Name: va_shares va_shares_leave; Type: POLICY; Schema: public; Owner: postgres
--

CREATE POLICY va_shares_leave ON public.va_shares FOR DELETE TO authenticated USING (((email IS NOT NULL) AND (lower(email) = lower((auth.jwt() ->> 'email'::text)))));


--
-- Name: va_shares va_shares_mine; Type: POLICY; Schema: public; Owner: postgres
--

CREATE POLICY va_shares_mine ON public.va_shares FOR SELECT TO authenticated USING (((email IS NOT NULL) AND (lower(email) = lower(COALESCE((auth.jwt() ->> 'email'::text), ''::text)))));


--
-- Name: va_shares va_shares_own; Type: POLICY; Schema: public; Owner: postgres
--

CREATE POLICY va_shares_own ON public.va_shares TO authenticated USING ((owner_id = auth.uid())) WITH CHECK (((owner_id = auth.uid()) AND (EXISTS ( SELECT 1
   FROM public.va_projects p
  WHERE ((p.id = va_shares.project_id) AND (p.user_id = auth.uid()))))));


--
-- Name: va_shares va_shares_select_edit; Type: POLICY; Schema: public; Owner: postgres
--

CREATE POLICY va_shares_select_edit ON public.va_shares FOR SELECT TO authenticated USING ((public.va_share_role(project_id, lower((auth.jwt() ->> 'email'::text))) = 'edit'::text));


--
-- Name: va_shares va_shares_update_grantor; Type: POLICY; Schema: public; Owner: postgres
--

CREATE POLICY va_shares_update_grantor ON public.va_shares FOR UPDATE TO authenticated USING ((granted_by = auth.uid())) WITH CHECK ((granted_by = auth.uid()));


--
-- Name: va_templates; Type: ROW SECURITY; Schema: public; Owner: postgres
--

ALTER TABLE public.va_templates ENABLE ROW LEVEL SECURITY;

--
-- Name: va_templates va_templates_change; Type: POLICY; Schema: public; Owner: postgres
--

CREATE POLICY va_templates_change ON public.va_templates FOR UPDATE TO authenticated USING ((owner_id = auth.uid())) WITH CHECK ((owner_id = auth.uid()));


--
-- Name: va_templates va_templates_drop; Type: POLICY; Schema: public; Owner: postgres
--

CREATE POLICY va_templates_drop ON public.va_templates FOR DELETE TO authenticated USING ((owner_id = auth.uid()));


--
-- Name: va_templates va_templates_make; Type: POLICY; Schema: public; Owner: postgres
--

CREATE POLICY va_templates_make ON public.va_templates FOR INSERT TO authenticated WITH CHECK ((owner_id = auth.uid()));


--
-- Name: va_templates va_templates_read; Type: POLICY; Schema: public; Owner: postgres
--

CREATE POLICY va_templates_read ON public.va_templates FOR SELECT TO authenticated USING (((owner_id = auth.uid()) OR (EXISTS ( SELECT 1
   FROM public.va_projects p
  WHERE ((p.template = (va_templates.id)::text) AND (public.va_share_role(p.id, lower(COALESCE((auth.jwt() ->> 'email'::text), ''::text))) IS NOT NULL))))));


--
-- Name: va_templates va_templates_read_team; Type: POLICY; Schema: public; Owner: postgres
--

CREATE POLICY va_templates_read_team ON public.va_templates FOR SELECT TO authenticated USING (((visibility = 'team'::text) AND (deleted_at IS NULL) AND (EXISTS ( SELECT 1
   FROM public.team_members m
  WHERE (lower(m.member) = lower(COALESCE((auth.jwt() ->> 'email'::text), ''::text)))))));


--
-- Name: vc_artifacts; Type: ROW SECURITY; Schema: public; Owner: postgres
--

ALTER TABLE public.vc_artifacts ENABLE ROW LEVEL SECURITY;

--
-- Name: vc_artifacts vc_artifacts_add; Type: POLICY; Schema: public; Owner: postgres
--

CREATE POLICY vc_artifacts_add ON public.vc_artifacts FOR INSERT TO authenticated WITH CHECK (((user_id = auth.uid()) AND (EXISTS ( SELECT 1
   FROM public.vc_projects p
  WHERE ((p.id = vc_artifacts.project_id) AND ((p.user_id = auth.uid()) OR (public.vc_share_role(p.id, lower(COALESCE((auth.jwt() ->> 'email'::text), ''::text))) = 'edit'::text)))))));


--
-- Name: vc_artifacts vc_artifacts_drop; Type: POLICY; Schema: public; Owner: postgres
--

CREATE POLICY vc_artifacts_drop ON public.vc_artifacts FOR DELETE TO authenticated USING (((user_id = auth.uid()) OR (EXISTS ( SELECT 1
   FROM public.vc_projects p
  WHERE ((p.id = vc_artifacts.project_id) AND (p.user_id = auth.uid()))))));


--
-- Name: vc_artifacts vc_artifacts_read; Type: POLICY; Schema: public; Owner: postgres
--

CREATE POLICY vc_artifacts_read ON public.vc_artifacts FOR SELECT TO authenticated USING (((user_id = auth.uid()) OR (EXISTS ( SELECT 1
   FROM public.vc_projects p
  WHERE ((p.id = vc_artifacts.project_id) AND ((p.user_id = auth.uid()) OR (public.vc_share_role(p.id, lower(COALESCE((auth.jwt() ->> 'email'::text), ''::text))) IS NOT NULL)))))));


--
-- Name: vc_artifacts vc_artifacts_write; Type: POLICY; Schema: public; Owner: postgres
--

CREATE POLICY vc_artifacts_write ON public.vc_artifacts FOR UPDATE TO authenticated USING ((EXISTS ( SELECT 1
   FROM public.vc_projects p
  WHERE ((p.id = vc_artifacts.project_id) AND ((p.user_id = auth.uid()) OR (public.vc_share_role(p.id, lower(COALESCE((auth.jwt() ->> 'email'::text), ''::text))) = 'edit'::text)))))) WITH CHECK ((EXISTS ( SELECT 1
   FROM public.vc_projects p
  WHERE ((p.id = vc_artifacts.project_id) AND ((p.user_id = auth.uid()) OR (public.vc_share_role(p.id, lower(COALESCE((auth.jwt() ->> 'email'::text), ''::text))) = 'edit'::text))))));


--
-- Name: vc_outputs; Type: ROW SECURITY; Schema: public; Owner: postgres
--

ALTER TABLE public.vc_outputs ENABLE ROW LEVEL SECURITY;

--
-- Name: vc_outputs vc_outputs_add; Type: POLICY; Schema: public; Owner: postgres
--

CREATE POLICY vc_outputs_add ON public.vc_outputs FOR INSERT TO authenticated WITH CHECK (((user_id = auth.uid()) AND (EXISTS ( SELECT 1
   FROM public.vc_projects p
  WHERE ((p.id = vc_outputs.project_id) AND ((p.user_id = auth.uid()) OR (public.vc_share_role(p.id, lower(COALESCE((auth.jwt() ->> 'email'::text), ''::text))) = 'edit'::text)))))));


--
-- Name: vc_outputs vc_outputs_drop; Type: POLICY; Schema: public; Owner: postgres
--

CREATE POLICY vc_outputs_drop ON public.vc_outputs FOR DELETE TO authenticated USING (((user_id = auth.uid()) OR (EXISTS ( SELECT 1
   FROM public.vc_projects p
  WHERE ((p.id = vc_outputs.project_id) AND (p.user_id = auth.uid()))))));


--
-- Name: vc_outputs vc_outputs_read; Type: POLICY; Schema: public; Owner: postgres
--

CREATE POLICY vc_outputs_read ON public.vc_outputs FOR SELECT TO authenticated USING (((user_id = auth.uid()) OR (EXISTS ( SELECT 1
   FROM public.vc_projects p
  WHERE ((p.id = vc_outputs.project_id) AND ((p.user_id = auth.uid()) OR (public.vc_share_role(p.id, lower(COALESCE((auth.jwt() ->> 'email'::text), ''::text))) IS NOT NULL)))))));


--
-- Name: vc_outputs vc_outputs_write; Type: POLICY; Schema: public; Owner: postgres
--

CREATE POLICY vc_outputs_write ON public.vc_outputs FOR UPDATE TO authenticated USING ((EXISTS ( SELECT 1
   FROM public.vc_projects p
  WHERE ((p.id = vc_outputs.project_id) AND ((p.user_id = auth.uid()) OR (public.vc_share_role(p.id, lower(COALESCE((auth.jwt() ->> 'email'::text), ''::text))) = 'edit'::text)))))) WITH CHECK ((EXISTS ( SELECT 1
   FROM public.vc_projects p
  WHERE ((p.id = vc_outputs.project_id) AND ((p.user_id = auth.uid()) OR (public.vc_share_role(p.id, lower(COALESCE((auth.jwt() ->> 'email'::text), ''::text))) = 'edit'::text))))));


--
-- Name: vc_projects; Type: ROW SECURITY; Schema: public; Owner: postgres
--

ALTER TABLE public.vc_projects ENABLE ROW LEVEL SECURITY;

--
-- Name: vc_projects vc_projects_drop; Type: POLICY; Schema: public; Owner: postgres
--

CREATE POLICY vc_projects_drop ON public.vc_projects FOR DELETE TO authenticated USING ((user_id = auth.uid()));


--
-- Name: vc_projects vc_projects_make; Type: POLICY; Schema: public; Owner: postgres
--

CREATE POLICY vc_projects_make ON public.vc_projects FOR INSERT TO authenticated WITH CHECK ((user_id = auth.uid()));


--
-- Name: vc_projects vc_projects_read; Type: POLICY; Schema: public; Owner: postgres
--

CREATE POLICY vc_projects_read ON public.vc_projects FOR SELECT TO authenticated USING (((user_id = auth.uid()) OR (public.vc_share_role(id, lower(COALESCE((auth.jwt() ->> 'email'::text), ''::text))) IS NOT NULL)));


--
-- Name: vc_projects vc_projects_write; Type: POLICY; Schema: public; Owner: postgres
--

CREATE POLICY vc_projects_write ON public.vc_projects FOR UPDATE TO authenticated USING (((user_id = auth.uid()) OR (public.vc_share_role(id, lower(COALESCE((auth.jwt() ->> 'email'::text), ''::text))) = 'edit'::text))) WITH CHECK (((user_id = auth.uid()) OR (public.vc_share_role(id, lower(COALESCE((auth.jwt() ->> 'email'::text), ''::text))) = 'edit'::text)));


--
-- Name: vc_runs; Type: ROW SECURITY; Schema: public; Owner: postgres
--

ALTER TABLE public.vc_runs ENABLE ROW LEVEL SECURITY;

--
-- Name: vc_runs vc_runs_add; Type: POLICY; Schema: public; Owner: postgres
--

CREATE POLICY vc_runs_add ON public.vc_runs FOR INSERT TO authenticated WITH CHECK (((user_id = auth.uid()) AND (EXISTS ( SELECT 1
   FROM public.vc_projects p
  WHERE ((p.id = vc_runs.project_id) AND ((p.user_id = auth.uid()) OR (public.vc_share_role(p.id, lower(COALESCE((auth.jwt() ->> 'email'::text), ''::text))) = 'edit'::text)))))));


--
-- Name: vc_runs vc_runs_read; Type: POLICY; Schema: public; Owner: postgres
--

CREATE POLICY vc_runs_read ON public.vc_runs FOR SELECT TO authenticated USING ((EXISTS ( SELECT 1
   FROM public.vc_projects p
  WHERE ((p.id = vc_runs.project_id) AND ((p.user_id = auth.uid()) OR (public.vc_share_role(p.id, lower(COALESCE((auth.jwt() ->> 'email'::text), ''::text))) IS NOT NULL))))));


--
-- Name: vc_runs vc_runs_write; Type: POLICY; Schema: public; Owner: postgres
--

CREATE POLICY vc_runs_write ON public.vc_runs FOR UPDATE TO authenticated USING ((user_id = auth.uid())) WITH CHECK ((user_id = auth.uid()));


--
-- Name: vc_shares; Type: ROW SECURITY; Schema: public; Owner: postgres
--

ALTER TABLE public.vc_shares ENABLE ROW LEVEL SECURITY;

--
-- Name: vc_shares vc_shares_delete_edit; Type: POLICY; Schema: public; Owner: postgres
--

CREATE POLICY vc_shares_delete_edit ON public.vc_shares FOR DELETE TO authenticated USING ((public.vc_share_role(project_id, lower((auth.jwt() ->> 'email'::text))) = 'edit'::text));


--
-- Name: vc_shares vc_shares_insert_edit; Type: POLICY; Schema: public; Owner: postgres
--

CREATE POLICY vc_shares_insert_edit ON public.vc_shares FOR INSERT TO authenticated WITH CHECK ((public.vc_share_role(project_id, lower((auth.jwt() ->> 'email'::text))) = 'edit'::text));


--
-- Name: vc_shares vc_shares_leave; Type: POLICY; Schema: public; Owner: postgres
--

CREATE POLICY vc_shares_leave ON public.vc_shares FOR DELETE TO authenticated USING (((email IS NOT NULL) AND (lower(email) = lower((auth.jwt() ->> 'email'::text)))));


--
-- Name: vc_shares vc_shares_mine; Type: POLICY; Schema: public; Owner: postgres
--

CREATE POLICY vc_shares_mine ON public.vc_shares FOR SELECT TO authenticated USING (((email IS NOT NULL) AND (lower(email) = lower(COALESCE((auth.jwt() ->> 'email'::text), ''::text)))));


--
-- Name: vc_shares vc_shares_own; Type: POLICY; Schema: public; Owner: postgres
--

CREATE POLICY vc_shares_own ON public.vc_shares TO authenticated USING ((owner_id = auth.uid())) WITH CHECK (((owner_id = auth.uid()) AND (EXISTS ( SELECT 1
   FROM public.vc_projects p
  WHERE ((p.id = vc_shares.project_id) AND (p.user_id = auth.uid()))))));


--
-- Name: vc_shares vc_shares_select_edit; Type: POLICY; Schema: public; Owner: postgres
--

CREATE POLICY vc_shares_select_edit ON public.vc_shares FOR SELECT TO authenticated USING ((public.vc_share_role(project_id, lower((auth.jwt() ->> 'email'::text))) = 'edit'::text));


--
-- Name: vc_shares vc_shares_update_grantor; Type: POLICY; Schema: public; Owner: postgres
--

CREATE POLICY vc_shares_update_grantor ON public.vc_shares FOR UPDATE TO authenticated USING ((granted_by = auth.uid())) WITH CHECK ((granted_by = auth.uid()));


--
-- Name: vc_standards; Type: ROW SECURITY; Schema: public; Owner: postgres
--

ALTER TABLE public.vc_standards ENABLE ROW LEVEL SECURITY;

--
-- Name: vc_standards vc_standards_add; Type: POLICY; Schema: public; Owner: postgres
--

CREATE POLICY vc_standards_add ON public.vc_standards FOR INSERT TO authenticated WITH CHECK ((user_id = auth.uid()));


--
-- Name: vc_standards vc_standards_drop; Type: POLICY; Schema: public; Owner: postgres
--

CREATE POLICY vc_standards_drop ON public.vc_standards FOR DELETE TO authenticated USING ((user_id = auth.uid()));


--
-- Name: vc_standards vc_standards_read; Type: POLICY; Schema: public; Owner: postgres
--

CREATE POLICY vc_standards_read ON public.vc_standards FOR SELECT TO authenticated USING ((user_id = auth.uid()));


--
-- Name: vc_standards vc_standards_read_team; Type: POLICY; Schema: public; Owner: postgres
--

CREATE POLICY vc_standards_read_team ON public.vc_standards FOR SELECT TO authenticated USING (((visibility = 'team'::text) AND (deleted_at IS NULL) AND (EXISTS ( SELECT 1
   FROM public.team_members m
  WHERE (lower(m.member) = lower(COALESCE((auth.jwt() ->> 'email'::text), ''::text)))))));


--
-- Name: vc_standards vc_standards_write; Type: POLICY; Schema: public; Owner: postgres
--

CREATE POLICY vc_standards_write ON public.vc_standards FOR UPDATE TO authenticated USING ((user_id = auth.uid())) WITH CHECK ((user_id = auth.uid()));


--
-- Name: vc_targets; Type: ROW SECURITY; Schema: public; Owner: postgres
--

ALTER TABLE public.vc_targets ENABLE ROW LEVEL SECURITY;

--
-- Name: vc_targets vc_targets_add; Type: POLICY; Schema: public; Owner: postgres
--

CREATE POLICY vc_targets_add ON public.vc_targets FOR INSERT TO authenticated WITH CHECK (((user_id = auth.uid()) AND (EXISTS ( SELECT 1
   FROM public.vc_projects p
  WHERE ((p.id = vc_targets.project_id) AND ((p.user_id = auth.uid()) OR (public.vc_share_role(p.id, lower(COALESCE((auth.jwt() ->> 'email'::text), ''::text))) = 'edit'::text)))))));


--
-- Name: vc_targets vc_targets_drop; Type: POLICY; Schema: public; Owner: postgres
--

CREATE POLICY vc_targets_drop ON public.vc_targets FOR DELETE TO authenticated USING (((user_id = auth.uid()) OR (EXISTS ( SELECT 1
   FROM public.vc_projects p
  WHERE ((p.id = vc_targets.project_id) AND (p.user_id = auth.uid()))))));


--
-- Name: vc_targets vc_targets_read; Type: POLICY; Schema: public; Owner: postgres
--

CREATE POLICY vc_targets_read ON public.vc_targets FOR SELECT TO authenticated USING (((user_id = auth.uid()) OR (EXISTS ( SELECT 1
   FROM public.vc_projects p
  WHERE ((p.id = vc_targets.project_id) AND ((p.user_id = auth.uid()) OR (public.vc_share_role(p.id, lower(COALESCE((auth.jwt() ->> 'email'::text), ''::text))) IS NOT NULL)))))));


--
-- Name: vc_targets vc_targets_write; Type: POLICY; Schema: public; Owner: postgres
--

CREATE POLICY vc_targets_write ON public.vc_targets FOR UPDATE TO authenticated USING ((EXISTS ( SELECT 1
   FROM public.vc_projects p
  WHERE ((p.id = vc_targets.project_id) AND ((p.user_id = auth.uid()) OR (public.vc_share_role(p.id, lower(COALESCE((auth.jwt() ->> 'email'::text), ''::text))) = 'edit'::text)))))) WITH CHECK ((EXISTS ( SELECT 1
   FROM public.vc_projects p
  WHERE ((p.id = vc_targets.project_id) AND ((p.user_id = auth.uid()) OR (public.vc_share_role(p.id, lower(COALESCE((auth.jwt() ->> 'email'::text), ''::text))) = 'edit'::text))))));


--
-- Name: vd_artifacts; Type: ROW SECURITY; Schema: public; Owner: postgres
--

ALTER TABLE public.vd_artifacts ENABLE ROW LEVEL SECURITY;

--
-- Name: vd_artifacts vd_artifacts_add; Type: POLICY; Schema: public; Owner: postgres
--

CREATE POLICY vd_artifacts_add ON public.vd_artifacts FOR INSERT TO authenticated WITH CHECK (((user_id = auth.uid()) AND (EXISTS ( SELECT 1
   FROM public.vd_projects p
  WHERE ((p.id = vd_artifacts.project_id) AND ((p.user_id = auth.uid()) OR (public.vd_share_role(p.id, lower(COALESCE((auth.jwt() ->> 'email'::text), ''::text))) = 'edit'::text)))))));


--
-- Name: vd_artifacts vd_artifacts_drop; Type: POLICY; Schema: public; Owner: postgres
--

CREATE POLICY vd_artifacts_drop ON public.vd_artifacts FOR DELETE TO authenticated USING (((user_id = auth.uid()) OR (EXISTS ( SELECT 1
   FROM public.vd_projects p
  WHERE ((p.id = vd_artifacts.project_id) AND (p.user_id = auth.uid()))))));


--
-- Name: vd_artifacts vd_artifacts_read; Type: POLICY; Schema: public; Owner: postgres
--

CREATE POLICY vd_artifacts_read ON public.vd_artifacts FOR SELECT TO authenticated USING (((user_id = auth.uid()) OR (EXISTS ( SELECT 1
   FROM public.vd_projects p
  WHERE ((p.id = vd_artifacts.project_id) AND ((p.user_id = auth.uid()) OR (public.vd_share_role(p.id, lower(COALESCE((auth.jwt() ->> 'email'::text), ''::text))) IS NOT NULL)))))));


--
-- Name: vd_artifacts vd_artifacts_write; Type: POLICY; Schema: public; Owner: postgres
--

CREATE POLICY vd_artifacts_write ON public.vd_artifacts FOR UPDATE TO authenticated USING ((EXISTS ( SELECT 1
   FROM public.vd_projects p
  WHERE ((p.id = vd_artifacts.project_id) AND ((p.user_id = auth.uid()) OR (public.vd_share_role(p.id, lower(COALESCE((auth.jwt() ->> 'email'::text), ''::text))) = 'edit'::text)))))) WITH CHECK ((EXISTS ( SELECT 1
   FROM public.vd_projects p
  WHERE ((p.id = vd_artifacts.project_id) AND ((p.user_id = auth.uid()) OR (public.vd_share_role(p.id, lower(COALESCE((auth.jwt() ->> 'email'::text), ''::text))) = 'edit'::text))))));


--
-- Name: vd_outputs; Type: ROW SECURITY; Schema: public; Owner: postgres
--

ALTER TABLE public.vd_outputs ENABLE ROW LEVEL SECURITY;

--
-- Name: vd_outputs vd_outputs_add; Type: POLICY; Schema: public; Owner: postgres
--

CREATE POLICY vd_outputs_add ON public.vd_outputs FOR INSERT TO authenticated WITH CHECK (((user_id = auth.uid()) AND (EXISTS ( SELECT 1
   FROM public.vd_projects p
  WHERE ((p.id = vd_outputs.project_id) AND ((p.user_id = auth.uid()) OR (public.vd_share_role(p.id, lower(COALESCE((auth.jwt() ->> 'email'::text), ''::text))) = 'edit'::text)))))));


--
-- Name: vd_outputs vd_outputs_drop; Type: POLICY; Schema: public; Owner: postgres
--

CREATE POLICY vd_outputs_drop ON public.vd_outputs FOR DELETE TO authenticated USING (((user_id = auth.uid()) OR (EXISTS ( SELECT 1
   FROM public.vd_projects p
  WHERE ((p.id = vd_outputs.project_id) AND (p.user_id = auth.uid()))))));


--
-- Name: vd_outputs vd_outputs_read; Type: POLICY; Schema: public; Owner: postgres
--

CREATE POLICY vd_outputs_read ON public.vd_outputs FOR SELECT TO authenticated USING (((user_id = auth.uid()) OR (EXISTS ( SELECT 1
   FROM public.vd_projects p
  WHERE ((p.id = vd_outputs.project_id) AND ((p.user_id = auth.uid()) OR (public.vd_share_role(p.id, lower(COALESCE((auth.jwt() ->> 'email'::text), ''::text))) IS NOT NULL)))))));


--
-- Name: vd_outputs vd_outputs_write; Type: POLICY; Schema: public; Owner: postgres
--

CREATE POLICY vd_outputs_write ON public.vd_outputs FOR UPDATE TO authenticated USING ((EXISTS ( SELECT 1
   FROM public.vd_projects p
  WHERE ((p.id = vd_outputs.project_id) AND ((p.user_id = auth.uid()) OR (public.vd_share_role(p.id, lower(COALESCE((auth.jwt() ->> 'email'::text), ''::text))) = 'edit'::text)))))) WITH CHECK ((EXISTS ( SELECT 1
   FROM public.vd_projects p
  WHERE ((p.id = vd_outputs.project_id) AND ((p.user_id = auth.uid()) OR (public.vd_share_role(p.id, lower(COALESCE((auth.jwt() ->> 'email'::text), ''::text))) = 'edit'::text))))));


--
-- Name: vd_projects; Type: ROW SECURITY; Schema: public; Owner: postgres
--

ALTER TABLE public.vd_projects ENABLE ROW LEVEL SECURITY;

--
-- Name: vd_projects vd_projects_drop; Type: POLICY; Schema: public; Owner: postgres
--

CREATE POLICY vd_projects_drop ON public.vd_projects FOR DELETE TO authenticated USING ((user_id = auth.uid()));


--
-- Name: vd_projects vd_projects_make; Type: POLICY; Schema: public; Owner: postgres
--

CREATE POLICY vd_projects_make ON public.vd_projects FOR INSERT TO authenticated WITH CHECK ((user_id = auth.uid()));


--
-- Name: vd_projects vd_projects_read; Type: POLICY; Schema: public; Owner: postgres
--

CREATE POLICY vd_projects_read ON public.vd_projects FOR SELECT TO authenticated USING (((user_id = auth.uid()) OR (public.vd_share_role(id, lower(COALESCE((auth.jwt() ->> 'email'::text), ''::text))) IS NOT NULL)));


--
-- Name: vd_projects vd_projects_write; Type: POLICY; Schema: public; Owner: postgres
--

CREATE POLICY vd_projects_write ON public.vd_projects FOR UPDATE TO authenticated USING (((user_id = auth.uid()) OR (public.vd_share_role(id, lower(COALESCE((auth.jwt() ->> 'email'::text), ''::text))) = 'edit'::text))) WITH CHECK (((user_id = auth.uid()) OR (public.vd_share_role(id, lower(COALESCE((auth.jwt() ->> 'email'::text), ''::text))) = 'edit'::text)));


--
-- Name: vd_runs; Type: ROW SECURITY; Schema: public; Owner: postgres
--

ALTER TABLE public.vd_runs ENABLE ROW LEVEL SECURITY;

--
-- Name: vd_runs vd_runs_add; Type: POLICY; Schema: public; Owner: postgres
--

CREATE POLICY vd_runs_add ON public.vd_runs FOR INSERT TO authenticated WITH CHECK (((user_id = auth.uid()) AND (EXISTS ( SELECT 1
   FROM public.vd_projects p
  WHERE ((p.id = vd_runs.project_id) AND ((p.user_id = auth.uid()) OR (public.vd_share_role(p.id, lower(COALESCE((auth.jwt() ->> 'email'::text), ''::text))) = 'edit'::text)))))));


--
-- Name: vd_runs vd_runs_read; Type: POLICY; Schema: public; Owner: postgres
--

CREATE POLICY vd_runs_read ON public.vd_runs FOR SELECT TO authenticated USING ((EXISTS ( SELECT 1
   FROM public.vd_projects p
  WHERE ((p.id = vd_runs.project_id) AND ((p.user_id = auth.uid()) OR (public.vd_share_role(p.id, lower(COALESCE((auth.jwt() ->> 'email'::text), ''::text))) IS NOT NULL))))));


--
-- Name: vd_runs vd_runs_write; Type: POLICY; Schema: public; Owner: postgres
--

CREATE POLICY vd_runs_write ON public.vd_runs FOR UPDATE TO authenticated USING ((user_id = auth.uid())) WITH CHECK ((user_id = auth.uid()));


--
-- Name: vd_shares; Type: ROW SECURITY; Schema: public; Owner: postgres
--

ALTER TABLE public.vd_shares ENABLE ROW LEVEL SECURITY;

--
-- Name: vd_shares vd_shares_delete_edit; Type: POLICY; Schema: public; Owner: postgres
--

CREATE POLICY vd_shares_delete_edit ON public.vd_shares FOR DELETE TO authenticated USING ((public.vd_share_role(project_id, lower((auth.jwt() ->> 'email'::text))) = 'edit'::text));


--
-- Name: vd_shares vd_shares_insert_edit; Type: POLICY; Schema: public; Owner: postgres
--

CREATE POLICY vd_shares_insert_edit ON public.vd_shares FOR INSERT TO authenticated WITH CHECK ((public.vd_share_role(project_id, lower((auth.jwt() ->> 'email'::text))) = 'edit'::text));


--
-- Name: vd_shares vd_shares_leave; Type: POLICY; Schema: public; Owner: postgres
--

CREATE POLICY vd_shares_leave ON public.vd_shares FOR DELETE TO authenticated USING (((email IS NOT NULL) AND (lower(email) = lower((auth.jwt() ->> 'email'::text)))));


--
-- Name: vd_shares vd_shares_mine; Type: POLICY; Schema: public; Owner: postgres
--

CREATE POLICY vd_shares_mine ON public.vd_shares FOR SELECT TO authenticated USING (((email IS NOT NULL) AND (lower(email) = lower(COALESCE((auth.jwt() ->> 'email'::text), ''::text)))));


--
-- Name: vd_shares vd_shares_own; Type: POLICY; Schema: public; Owner: postgres
--

CREATE POLICY vd_shares_own ON public.vd_shares TO authenticated USING ((owner_id = auth.uid())) WITH CHECK (((owner_id = auth.uid()) AND (EXISTS ( SELECT 1
   FROM public.vd_projects p
  WHERE ((p.id = vd_shares.project_id) AND (p.user_id = auth.uid()))))));


--
-- Name: vd_shares vd_shares_select_edit; Type: POLICY; Schema: public; Owner: postgres
--

CREATE POLICY vd_shares_select_edit ON public.vd_shares FOR SELECT TO authenticated USING ((public.vd_share_role(project_id, lower((auth.jwt() ->> 'email'::text))) = 'edit'::text));


--
-- Name: vd_shares vd_shares_update_grantor; Type: POLICY; Schema: public; Owner: postgres
--

CREATE POLICY vd_shares_update_grantor ON public.vd_shares FOR UPDATE TO authenticated USING ((granted_by = auth.uid())) WITH CHECK ((granted_by = auth.uid()));


--
-- Name: vf_nodes; Type: ROW SECURITY; Schema: public; Owner: postgres
--

ALTER TABLE public.vf_nodes ENABLE ROW LEVEL SECURITY;

--
-- Name: vf_nodes vf_nodes_own_all; Type: POLICY; Schema: public; Owner: postgres
--

CREATE POLICY vf_nodes_own_all ON public.vf_nodes TO authenticated USING ((user_id = auth.uid())) WITH CHECK ((user_id = auth.uid()));


--
-- Name: vf_nodes vf_nodes_owner_purges; Type: POLICY; Schema: public; Owner: postgres
--

CREATE POLICY vf_nodes_owner_purges ON public.vf_nodes FOR DELETE TO authenticated USING (((user_id = auth.uid()) AND (deleted_at IS NOT NULL)));


--
-- Name: vf_nodes vf_nodes_shared_edit; Type: POLICY; Schema: public; Owner: postgres
--

CREATE POLICY vf_nodes_shared_edit ON public.vf_nodes FOR UPDATE TO authenticated USING ((public.vf_share_role(id, lower((auth.jwt() ->> 'email'::text))) = 'edit'::text)) WITH CHECK ((public.vf_share_role(id, lower((auth.jwt() ->> 'email'::text))) = 'edit'::text));


--
-- Name: vf_nodes vf_nodes_shared_insert; Type: POLICY; Schema: public; Owner: postgres
--

CREATE POLICY vf_nodes_shared_insert ON public.vf_nodes FOR INSERT TO authenticated WITH CHECK (((user_id = auth.uid()) AND (parent_id IS NOT NULL) AND (public.vf_share_role(parent_id, lower((auth.jwt() ->> 'email'::text))) = 'edit'::text)));


--
-- Name: vf_nodes vf_nodes_shared_read; Type: POLICY; Schema: public; Owner: postgres
--

CREATE POLICY vf_nodes_shared_read ON public.vf_nodes FOR SELECT TO authenticated USING ((public.vf_share_role(id, lower((auth.jwt() ->> 'email'::text))) IS NOT NULL));


--
-- Name: vf_shares; Type: ROW SECURITY; Schema: public; Owner: postgres
--

ALTER TABLE public.vf_shares ENABLE ROW LEVEL SECURITY;

--
-- Name: vf_shares vf_shares_by_owner; Type: POLICY; Schema: public; Owner: postgres
--

CREATE POLICY vf_shares_by_owner ON public.vf_shares TO authenticated USING ((owner_id = auth.uid())) WITH CHECK ((owner_id = auth.uid()));


--
-- Name: vf_shares vf_shares_delete_edit; Type: POLICY; Schema: public; Owner: postgres
--

CREATE POLICY vf_shares_delete_edit ON public.vf_shares FOR DELETE TO authenticated USING ((public.vf_share_role(node_id, lower((auth.jwt() ->> 'email'::text))) = 'edit'::text));


--
-- Name: vf_shares vf_shares_for_me; Type: POLICY; Schema: public; Owner: postgres
--

CREATE POLICY vf_shares_for_me ON public.vf_shares FOR SELECT TO authenticated USING ((lower(email) = lower(COALESCE((auth.jwt() ->> 'email'::text), ''::text))));


--
-- Name: vf_shares vf_shares_insert_edit; Type: POLICY; Schema: public; Owner: postgres
--

CREATE POLICY vf_shares_insert_edit ON public.vf_shares FOR INSERT TO authenticated WITH CHECK ((public.vf_share_role(node_id, lower((auth.jwt() ->> 'email'::text))) = 'edit'::text));


--
-- Name: vf_shares vf_shares_leave; Type: POLICY; Schema: public; Owner: postgres
--

CREATE POLICY vf_shares_leave ON public.vf_shares FOR DELETE TO authenticated USING (((email IS NOT NULL) AND (lower(email) = lower((auth.jwt() ->> 'email'::text)))));


--
-- Name: vf_shares vf_shares_select_edit; Type: POLICY; Schema: public; Owner: postgres
--

CREATE POLICY vf_shares_select_edit ON public.vf_shares FOR SELECT TO authenticated USING ((public.vf_share_role(node_id, lower((auth.jwt() ->> 'email'::text))) = 'edit'::text));


--
-- Name: vf_shares vf_shares_update_grantor; Type: POLICY; Schema: public; Owner: postgres
--

CREATE POLICY vf_shares_update_grantor ON public.vf_shares FOR UPDATE TO authenticated USING ((granted_by = auth.uid())) WITH CHECK ((granted_by = auth.uid()));


--
-- Name: vi_ideas; Type: ROW SECURITY; Schema: public; Owner: postgres
--

ALTER TABLE public.vi_ideas ENABLE ROW LEVEL SECURITY;

--
-- Name: vi_ideas vi_ideas_add; Type: POLICY; Schema: public; Owner: postgres
--

CREATE POLICY vi_ideas_add ON public.vi_ideas FOR INSERT TO authenticated WITH CHECK (((user_id = auth.uid()) AND (EXISTS ( SELECT 1
   FROM public.vi_projects p
  WHERE ((p.id = vi_ideas.project_id) AND ((p.user_id = auth.uid()) OR (public.vi_share_role(p.id, lower(COALESCE((auth.jwt() ->> 'email'::text), ''::text))) = 'edit'::text)))))));


--
-- Name: vi_ideas vi_ideas_drop; Type: POLICY; Schema: public; Owner: postgres
--

CREATE POLICY vi_ideas_drop ON public.vi_ideas FOR DELETE TO authenticated USING (((user_id = auth.uid()) OR (EXISTS ( SELECT 1
   FROM public.vi_projects p
  WHERE ((p.id = vi_ideas.project_id) AND (p.user_id = auth.uid()))))));


--
-- Name: vi_ideas vi_ideas_read; Type: POLICY; Schema: public; Owner: postgres
--

CREATE POLICY vi_ideas_read ON public.vi_ideas FOR SELECT TO authenticated USING (((user_id = auth.uid()) OR (EXISTS ( SELECT 1
   FROM public.vi_projects p
  WHERE ((p.id = vi_ideas.project_id) AND ((p.user_id = auth.uid()) OR (public.vi_share_role(p.id, lower(COALESCE((auth.jwt() ->> 'email'::text), ''::text))) IS NOT NULL)))))));


--
-- Name: vi_ideas vi_ideas_write; Type: POLICY; Schema: public; Owner: postgres
--

CREATE POLICY vi_ideas_write ON public.vi_ideas FOR UPDATE TO authenticated USING ((EXISTS ( SELECT 1
   FROM public.vi_projects p
  WHERE ((p.id = vi_ideas.project_id) AND ((p.user_id = auth.uid()) OR (public.vi_share_role(p.id, lower(COALESCE((auth.jwt() ->> 'email'::text), ''::text))) = 'edit'::text)))))) WITH CHECK ((EXISTS ( SELECT 1
   FROM public.vi_projects p
  WHERE ((p.id = vi_ideas.project_id) AND ((p.user_id = auth.uid()) OR (public.vi_share_role(p.id, lower(COALESCE((auth.jwt() ->> 'email'::text), ''::text))) = 'edit'::text))))));


--
-- Name: vi_projects; Type: ROW SECURITY; Schema: public; Owner: postgres
--

ALTER TABLE public.vi_projects ENABLE ROW LEVEL SECURITY;

--
-- Name: vi_projects vi_projects_own_all; Type: POLICY; Schema: public; Owner: postgres
--

CREATE POLICY vi_projects_own_all ON public.vi_projects TO authenticated USING ((user_id = auth.uid())) WITH CHECK ((user_id = auth.uid()));


--
-- Name: vi_projects vi_projects_shared_read; Type: POLICY; Schema: public; Owner: postgres
--

CREATE POLICY vi_projects_shared_read ON public.vi_projects FOR SELECT USING ((public.vi_share_role(id, lower((auth.jwt() ->> 'email'::text))) IS NOT NULL));


--
-- Name: vi_projects vi_projects_shared_write; Type: POLICY; Schema: public; Owner: postgres
--

CREATE POLICY vi_projects_shared_write ON public.vi_projects FOR UPDATE USING ((public.vi_share_role(id, lower((auth.jwt() ->> 'email'::text))) = 'edit'::text)) WITH CHECK ((public.vi_share_role(id, lower((auth.jwt() ->> 'email'::text))) = 'edit'::text));


--
-- Name: vi_shares; Type: ROW SECURITY; Schema: public; Owner: postgres
--

ALTER TABLE public.vi_shares ENABLE ROW LEVEL SECURITY;

--
-- Name: vi_shares vi_shares_delete_edit; Type: POLICY; Schema: public; Owner: postgres
--

CREATE POLICY vi_shares_delete_edit ON public.vi_shares FOR DELETE TO authenticated USING ((public.vi_share_role(project_id, lower((auth.jwt() ->> 'email'::text))) = 'edit'::text));


--
-- Name: vi_shares vi_shares_insert_edit; Type: POLICY; Schema: public; Owner: postgres
--

CREATE POLICY vi_shares_insert_edit ON public.vi_shares FOR INSERT TO authenticated WITH CHECK ((public.vi_share_role(project_id, lower((auth.jwt() ->> 'email'::text))) = 'edit'::text));


--
-- Name: vi_shares vi_shares_leave; Type: POLICY; Schema: public; Owner: postgres
--

CREATE POLICY vi_shares_leave ON public.vi_shares FOR DELETE TO authenticated USING (((email IS NOT NULL) AND (lower(email) = lower((auth.jwt() ->> 'email'::text)))));


--
-- Name: vi_shares vi_shares_mine; Type: POLICY; Schema: public; Owner: postgres
--

CREATE POLICY vi_shares_mine ON public.vi_shares FOR SELECT TO authenticated USING (((email IS NOT NULL) AND (lower(email) = lower(COALESCE((auth.jwt() ->> 'email'::text), ''::text)))));


--
-- Name: vi_shares vi_shares_own; Type: POLICY; Schema: public; Owner: postgres
--

CREATE POLICY vi_shares_own ON public.vi_shares TO authenticated USING ((owner_id = auth.uid())) WITH CHECK (((owner_id = auth.uid()) AND (EXISTS ( SELECT 1
   FROM public.vi_projects p
  WHERE ((p.id = vi_shares.project_id) AND (p.user_id = auth.uid()))))));


--
-- Name: vi_shares vi_shares_select_edit; Type: POLICY; Schema: public; Owner: postgres
--

CREATE POLICY vi_shares_select_edit ON public.vi_shares FOR SELECT TO authenticated USING ((public.vi_share_role(project_id, lower((auth.jwt() ->> 'email'::text))) = 'edit'::text));


--
-- Name: vi_shares vi_shares_update_grantor; Type: POLICY; Schema: public; Owner: postgres
--

CREATE POLICY vi_shares_update_grantor ON public.vi_shares FOR UPDATE TO authenticated USING ((granted_by = auth.uid())) WITH CHECK ((granted_by = auth.uid()));


--
-- Name: vn_notes; Type: ROW SECURITY; Schema: public; Owner: postgres
--

ALTER TABLE public.vn_notes ENABLE ROW LEVEL SECURITY;

--
-- Name: vn_notes vn_notes_own_all; Type: POLICY; Schema: public; Owner: postgres
--

CREATE POLICY vn_notes_own_all ON public.vn_notes TO authenticated USING ((user_id = auth.uid())) WITH CHECK ((user_id = auth.uid()));


--
-- Name: vn_notes vn_notes_owner_purges; Type: POLICY; Schema: public; Owner: postgres
--

CREATE POLICY vn_notes_owner_purges ON public.vn_notes FOR DELETE TO authenticated USING (((user_id = auth.uid()) AND (deleted_at IS NOT NULL)));


--
-- Name: POLICY vn_notes_owner_purges ON vn_notes; Type: COMMENT; Schema: public; Owner: postgres
--

COMMENT ON POLICY vn_notes_owner_purges ON public.vn_notes IS 'a binned note may be deleted for good, by its owner only';


--
-- Name: vn_notes vn_notes_shared_edit; Type: POLICY; Schema: public; Owner: postgres
--

CREATE POLICY vn_notes_shared_edit ON public.vn_notes FOR UPDATE TO authenticated USING ((public.vn_share_role(id, lower((auth.jwt() ->> 'email'::text))) = 'edit'::text)) WITH CHECK ((public.vn_share_role(id, lower((auth.jwt() ->> 'email'::text))) = 'edit'::text));


--
-- Name: vn_notes vn_notes_shared_read; Type: POLICY; Schema: public; Owner: postgres
--

CREATE POLICY vn_notes_shared_read ON public.vn_notes FOR SELECT TO authenticated, anon USING ((id IN ( SELECT public.vn_shared_note_ids(lower((auth.jwt() ->> 'email'::text))) AS vn_shared_note_ids)));


--
-- Name: vn_shares; Type: ROW SECURITY; Schema: public; Owner: postgres
--

ALTER TABLE public.vn_shares ENABLE ROW LEVEL SECURITY;

--
-- Name: vn_shares vn_shares_by_owner; Type: POLICY; Schema: public; Owner: postgres
--

CREATE POLICY vn_shares_by_owner ON public.vn_shares TO authenticated USING ((owner_id = auth.uid())) WITH CHECK (((owner_id = auth.uid()) AND (EXISTS ( SELECT 1
   FROM public.vn_notes n
  WHERE ((n.id = vn_shares.note_id) AND (n.user_id = auth.uid()))))));


--
-- Name: vn_shares vn_shares_delete_edit; Type: POLICY; Schema: public; Owner: postgres
--

CREATE POLICY vn_shares_delete_edit ON public.vn_shares FOR DELETE TO authenticated USING ((public.vn_share_role(note_id, lower((auth.jwt() ->> 'email'::text))) = 'edit'::text));


--
-- Name: vn_shares vn_shares_for_me; Type: POLICY; Schema: public; Owner: postgres
--

CREATE POLICY vn_shares_for_me ON public.vn_shares FOR SELECT TO authenticated USING (((email IS NOT NULL) AND (lower(email) = lower((auth.jwt() ->> 'email'::text)))));


--
-- Name: vn_shares vn_shares_insert_edit; Type: POLICY; Schema: public; Owner: postgres
--

CREATE POLICY vn_shares_insert_edit ON public.vn_shares FOR INSERT TO authenticated WITH CHECK ((public.vn_share_role(note_id, lower((auth.jwt() ->> 'email'::text))) = 'edit'::text));


--
-- Name: vn_shares vn_shares_leave; Type: POLICY; Schema: public; Owner: postgres
--

CREATE POLICY vn_shares_leave ON public.vn_shares FOR DELETE TO authenticated USING (((email IS NOT NULL) AND (lower(email) = lower((auth.jwt() ->> 'email'::text)))));


--
-- Name: vn_shares vn_shares_select_edit; Type: POLICY; Schema: public; Owner: postgres
--

CREATE POLICY vn_shares_select_edit ON public.vn_shares FOR SELECT TO authenticated USING ((public.vn_share_role(note_id, lower((auth.jwt() ->> 'email'::text))) = 'edit'::text));


--
-- Name: vn_shares vn_shares_update_grantor; Type: POLICY; Schema: public; Owner: postgres
--

CREATE POLICY vn_shares_update_grantor ON public.vn_shares FOR UPDATE TO authenticated USING ((granted_by = auth.uid())) WITH CHECK ((granted_by = auth.uid()));


--
-- Name: vp_charges; Type: ROW SECURITY; Schema: public; Owner: postgres
--

ALTER TABLE public.vp_charges ENABLE ROW LEVEL SECURITY;

--
-- Name: vp_charges vp_charges_read; Type: POLICY; Schema: public; Owner: postgres
--

CREATE POLICY vp_charges_read ON public.vp_charges FOR SELECT TO authenticated USING (public.vp_can_see_key(key_id));


--
-- Name: vp_codes; Type: ROW SECURITY; Schema: public; Owner: postgres
--

ALTER TABLE public.vp_codes ENABLE ROW LEVEL SECURITY;

--
-- Name: vp_codes vp_codes_delete; Type: POLICY; Schema: public; Owner: postgres
--

CREATE POLICY vp_codes_delete ON public.vp_codes FOR DELETE TO authenticated USING ((owner_id = ( SELECT auth.uid() AS uid)));


--
-- Name: vp_codes vp_codes_own; Type: POLICY; Schema: public; Owner: postgres
--

CREATE POLICY vp_codes_own ON public.vp_codes FOR SELECT TO authenticated USING ((owner_id = ( SELECT auth.uid() AS uid)));


--
-- Name: vp_codes vp_codes_revoke; Type: POLICY; Schema: public; Owner: postgres
--

CREATE POLICY vp_codes_revoke ON public.vp_codes FOR UPDATE TO authenticated USING ((owner_id = ( SELECT auth.uid() AS uid))) WITH CHECK ((owner_id = ( SELECT auth.uid() AS uid)));


--
-- Name: vp_keys; Type: ROW SECURITY; Schema: public; Owner: postgres
--

ALTER TABLE public.vp_keys ENABLE ROW LEVEL SECURITY;

--
-- Name: vp_keys vp_keys_delete; Type: POLICY; Schema: public; Owner: postgres
--

CREATE POLICY vp_keys_delete ON public.vp_keys FOR DELETE TO authenticated USING (((owner_id = ( SELECT auth.uid() AS uid)) OR (holder_id = ( SELECT auth.uid() AS uid))));


--
-- Name: vp_keys vp_keys_read; Type: POLICY; Schema: public; Owner: postgres
--

CREATE POLICY vp_keys_read ON public.vp_keys FOR SELECT TO authenticated USING (((holder_id = ( SELECT auth.uid() AS uid)) OR (owner_id = ( SELECT auth.uid() AS uid))));


--
-- Name: vp_keys vp_keys_revoke; Type: POLICY; Schema: public; Owner: postgres
--

CREATE POLICY vp_keys_revoke ON public.vp_keys FOR UPDATE TO authenticated USING (((holder_id = ( SELECT auth.uid() AS uid)) OR (owner_id = ( SELECT auth.uid() AS uid)))) WITH CHECK (((holder_id = ( SELECT auth.uid() AS uid)) OR (owner_id = ( SELECT auth.uid() AS uid))));


--
-- Name: vpl_ai; Type: ROW SECURITY; Schema: public; Owner: postgres
--

ALTER TABLE public.vpl_ai ENABLE ROW LEVEL SECURITY;

--
-- Name: vpl_ai vpl_ai_delete_own; Type: POLICY; Schema: public; Owner: postgres
--

CREATE POLICY vpl_ai_delete_own ON public.vpl_ai FOR DELETE TO authenticated USING ((user_id = ( SELECT auth.uid() AS uid)));


--
-- Name: vpl_ai vpl_ai_read_own; Type: POLICY; Schema: public; Owner: postgres
--

CREATE POLICY vpl_ai_read_own ON public.vpl_ai FOR SELECT TO authenticated USING ((user_id = ( SELECT auth.uid() AS uid)));


--
-- Name: vpl_ai vpl_ai_update_own; Type: POLICY; Schema: public; Owner: postgres
--

CREATE POLICY vpl_ai_update_own ON public.vpl_ai FOR UPDATE TO authenticated USING ((user_id = ( SELECT auth.uid() AS uid))) WITH CHECK ((user_id = ( SELECT auth.uid() AS uid)));


--
-- Name: vpl_ai vpl_ai_write_own; Type: POLICY; Schema: public; Owner: postgres
--

CREATE POLICY vpl_ai_write_own ON public.vpl_ai FOR INSERT TO authenticated WITH CHECK ((user_id = ( SELECT auth.uid() AS uid)));


--
-- Name: vpl_context; Type: ROW SECURITY; Schema: public; Owner: postgres
--

ALTER TABLE public.vpl_context ENABLE ROW LEVEL SECURITY;

--
-- Name: vpl_context vpl_context_own; Type: POLICY; Schema: public; Owner: postgres
--

CREATE POLICY vpl_context_own ON public.vpl_context TO authenticated USING ((user_id = ( SELECT auth.uid() AS uid))) WITH CHECK ((user_id = ( SELECT auth.uid() AS uid)));


--
-- Name: vpl_notices; Type: ROW SECURITY; Schema: public; Owner: postgres
--

ALTER TABLE public.vpl_notices ENABLE ROW LEVEL SECURITY;

--
-- Name: vpl_notices vpl_notices_owner_delete; Type: POLICY; Schema: public; Owner: postgres
--

CREATE POLICY vpl_notices_owner_delete ON public.vpl_notices FOR DELETE TO authenticated USING (public.is_team_owner());


--
-- Name: vpl_notices vpl_notices_owner_insert; Type: POLICY; Schema: public; Owner: postgres
--

CREATE POLICY vpl_notices_owner_insert ON public.vpl_notices FOR INSERT TO authenticated WITH CHECK (public.is_team_owner());


--
-- Name: vpl_notices vpl_notices_owner_update; Type: POLICY; Schema: public; Owner: postgres
--

CREATE POLICY vpl_notices_owner_update ON public.vpl_notices FOR UPDATE TO authenticated USING (public.is_team_owner()) WITH CHECK (public.is_team_owner());


--
-- Name: vpl_notices vpl_notices_read; Type: POLICY; Schema: public; Owner: postgres
--

CREATE POLICY vpl_notices_read ON public.vpl_notices FOR SELECT TO authenticated, anon USING (true);


--
-- Name: vpl_templates; Type: ROW SECURITY; Schema: public; Owner: postgres
--

ALTER TABLE public.vpl_templates ENABLE ROW LEVEL SECURITY;

--
-- Name: vpl_templates vpl_templates_change; Type: POLICY; Schema: public; Owner: postgres
--

CREATE POLICY vpl_templates_change ON public.vpl_templates FOR UPDATE TO authenticated USING ((owner_id = auth.uid())) WITH CHECK ((owner_id = auth.uid()));


--
-- Name: vpl_templates vpl_templates_drop; Type: POLICY; Schema: public; Owner: postgres
--

CREATE POLICY vpl_templates_drop ON public.vpl_templates FOR DELETE TO authenticated USING ((owner_id = auth.uid()));


--
-- Name: vpl_templates vpl_templates_make; Type: POLICY; Schema: public; Owner: postgres
--

CREATE POLICY vpl_templates_make ON public.vpl_templates FOR INSERT TO authenticated WITH CHECK ((owner_id = auth.uid()));


--
-- Name: vpl_templates vpl_templates_read; Type: POLICY; Schema: public; Owner: postgres
--

CREATE POLICY vpl_templates_read ON public.vpl_templates FOR SELECT TO authenticated USING (((owner_id = auth.uid()) OR ((visibility = 'team'::text) AND (deleted_at IS NULL) AND (EXISTS ( SELECT 1
   FROM public.team_members m
  WHERE (lower(m.member) = lower(COALESCE((auth.jwt() ->> 'email'::text), ''::text))))))));


--
-- Name: vr_log; Type: ROW SECURITY; Schema: public; Owner: postgres
--

ALTER TABLE public.vr_log ENABLE ROW LEVEL SECURITY;

--
-- Name: vr_log vr_log_read; Type: POLICY; Schema: public; Owner: postgres
--

CREATE POLICY vr_log_read ON public.vr_log FOR SELECT TO authenticated USING (((EXISTS ( SELECT 1
   FROM public.vr_projects p
  WHERE ((p.id = vr_log.project_id) AND (p.user_id = auth.uid())))) OR (public.vr_share_role(project_id, (auth.jwt() ->> 'email'::text)) = ANY (ARRAY['edit'::text, 'view'::text]))));


--
-- Name: vr_projects; Type: ROW SECURITY; Schema: public; Owner: postgres
--

ALTER TABLE public.vr_projects ENABLE ROW LEVEL SECURITY;

--
-- Name: vr_projects vr_projects_drop; Type: POLICY; Schema: public; Owner: postgres
--

CREATE POLICY vr_projects_drop ON public.vr_projects FOR DELETE TO authenticated USING ((user_id = auth.uid()));


--
-- Name: vr_projects vr_projects_make; Type: POLICY; Schema: public; Owner: postgres
--

CREATE POLICY vr_projects_make ON public.vr_projects FOR INSERT TO authenticated WITH CHECK ((user_id = auth.uid()));


--
-- Name: vr_projects vr_projects_read; Type: POLICY; Schema: public; Owner: postgres
--

CREATE POLICY vr_projects_read ON public.vr_projects FOR SELECT TO authenticated USING (((user_id = auth.uid()) OR (public.vr_share_role(id, lower(COALESCE((auth.jwt() ->> 'email'::text), ''::text))) IS NOT NULL)));


--
-- Name: vr_projects vr_projects_write; Type: POLICY; Schema: public; Owner: postgres
--

CREATE POLICY vr_projects_write ON public.vr_projects FOR UPDATE TO authenticated USING (((user_id = auth.uid()) OR (public.vr_share_role(id, lower(COALESCE((auth.jwt() ->> 'email'::text), ''::text))) = 'edit'::text))) WITH CHECK (((user_id = auth.uid()) OR (public.vr_share_role(id, lower(COALESCE((auth.jwt() ->> 'email'::text), ''::text))) = 'edit'::text)));


--
-- Name: vr_reqs; Type: ROW SECURITY; Schema: public; Owner: postgres
--

ALTER TABLE public.vr_reqs ENABLE ROW LEVEL SECURITY;

--
-- Name: vr_reqs vr_reqs_add; Type: POLICY; Schema: public; Owner: postgres
--

CREATE POLICY vr_reqs_add ON public.vr_reqs FOR INSERT TO authenticated WITH CHECK (((user_id = auth.uid()) AND (EXISTS ( SELECT 1
   FROM public.vr_projects p
  WHERE ((p.id = vr_reqs.project_id) AND ((p.user_id = auth.uid()) OR (public.vr_share_role(p.id, lower(COALESCE((auth.jwt() ->> 'email'::text), ''::text))) = 'edit'::text)))))));


--
-- Name: vr_reqs vr_reqs_drop; Type: POLICY; Schema: public; Owner: postgres
--

CREATE POLICY vr_reqs_drop ON public.vr_reqs FOR DELETE TO authenticated USING (((user_id = auth.uid()) OR (EXISTS ( SELECT 1
   FROM public.vr_projects p
  WHERE ((p.id = vr_reqs.project_id) AND (p.user_id = auth.uid()))))));


--
-- Name: vr_reqs vr_reqs_read; Type: POLICY; Schema: public; Owner: postgres
--

CREATE POLICY vr_reqs_read ON public.vr_reqs FOR SELECT TO authenticated USING (((user_id = auth.uid()) OR (EXISTS ( SELECT 1
   FROM public.vr_projects p
  WHERE ((p.id = vr_reqs.project_id) AND ((p.user_id = auth.uid()) OR (public.vr_share_role(p.id, lower(COALESCE((auth.jwt() ->> 'email'::text), ''::text))) IS NOT NULL)))))));


--
-- Name: vr_reqs vr_reqs_write; Type: POLICY; Schema: public; Owner: postgres
--

CREATE POLICY vr_reqs_write ON public.vr_reqs FOR UPDATE TO authenticated USING ((EXISTS ( SELECT 1
   FROM public.vr_projects p
  WHERE ((p.id = vr_reqs.project_id) AND ((p.user_id = auth.uid()) OR (public.vr_share_role(p.id, lower(COALESCE((auth.jwt() ->> 'email'::text), ''::text))) = 'edit'::text)))))) WITH CHECK ((EXISTS ( SELECT 1
   FROM public.vr_projects p
  WHERE ((p.id = vr_reqs.project_id) AND ((p.user_id = auth.uid()) OR (public.vr_share_role(p.id, lower(COALESCE((auth.jwt() ->> 'email'::text), ''::text))) = 'edit'::text))))));


--
-- Name: vr_shares; Type: ROW SECURITY; Schema: public; Owner: postgres
--

ALTER TABLE public.vr_shares ENABLE ROW LEVEL SECURITY;

--
-- Name: vr_shares vr_shares_delete_edit; Type: POLICY; Schema: public; Owner: postgres
--

CREATE POLICY vr_shares_delete_edit ON public.vr_shares FOR DELETE TO authenticated USING ((public.vr_share_role(project_id, lower((auth.jwt() ->> 'email'::text))) = 'edit'::text));


--
-- Name: vr_shares vr_shares_insert_edit; Type: POLICY; Schema: public; Owner: postgres
--

CREATE POLICY vr_shares_insert_edit ON public.vr_shares FOR INSERT TO authenticated WITH CHECK ((public.vr_share_role(project_id, lower((auth.jwt() ->> 'email'::text))) = 'edit'::text));


--
-- Name: vr_shares vr_shares_leave; Type: POLICY; Schema: public; Owner: postgres
--

CREATE POLICY vr_shares_leave ON public.vr_shares FOR DELETE TO authenticated USING (((email IS NOT NULL) AND (lower(email) = lower((auth.jwt() ->> 'email'::text)))));


--
-- Name: vr_shares vr_shares_mine; Type: POLICY; Schema: public; Owner: postgres
--

CREATE POLICY vr_shares_mine ON public.vr_shares FOR SELECT TO authenticated USING (((email IS NOT NULL) AND (lower(email) = lower(COALESCE((auth.jwt() ->> 'email'::text), ''::text)))));


--
-- Name: vr_shares vr_shares_own; Type: POLICY; Schema: public; Owner: postgres
--

CREATE POLICY vr_shares_own ON public.vr_shares TO authenticated USING ((owner_id = auth.uid())) WITH CHECK (((owner_id = auth.uid()) AND (EXISTS ( SELECT 1
   FROM public.vr_projects p
  WHERE ((p.id = vr_shares.project_id) AND (p.user_id = auth.uid()))))));


--
-- Name: vr_shares vr_shares_select_edit; Type: POLICY; Schema: public; Owner: postgres
--

CREATE POLICY vr_shares_select_edit ON public.vr_shares FOR SELECT TO authenticated USING ((public.vr_share_role(project_id, lower((auth.jwt() ->> 'email'::text))) = 'edit'::text));


--
-- Name: vr_shares vr_shares_update_grantor; Type: POLICY; Schema: public; Owner: postgres
--

CREATE POLICY vr_shares_update_grantor ON public.vr_shares FOR UPDATE TO authenticated USING ((granted_by = auth.uid())) WITH CHECK ((granted_by = auth.uid()));


--
-- Name: vr_terms; Type: ROW SECURITY; Schema: public; Owner: postgres
--

ALTER TABLE public.vr_terms ENABLE ROW LEVEL SECURITY;

--
-- Name: vr_terms vr_terms_add; Type: POLICY; Schema: public; Owner: postgres
--

CREATE POLICY vr_terms_add ON public.vr_terms FOR INSERT TO authenticated WITH CHECK (((user_id = auth.uid()) AND (EXISTS ( SELECT 1
   FROM public.vr_projects p
  WHERE ((p.id = vr_terms.project_id) AND ((p.user_id = auth.uid()) OR (public.vr_share_role(p.id, lower(COALESCE((auth.jwt() ->> 'email'::text), ''::text))) = 'edit'::text)))))));


--
-- Name: vr_terms vr_terms_drop; Type: POLICY; Schema: public; Owner: postgres
--

CREATE POLICY vr_terms_drop ON public.vr_terms FOR DELETE TO authenticated USING (((user_id = auth.uid()) OR (EXISTS ( SELECT 1
   FROM public.vr_projects p
  WHERE ((p.id = vr_terms.project_id) AND (p.user_id = auth.uid()))))));


--
-- Name: vr_terms vr_terms_read; Type: POLICY; Schema: public; Owner: postgres
--

CREATE POLICY vr_terms_read ON public.vr_terms FOR SELECT TO authenticated USING (((user_id = auth.uid()) OR (EXISTS ( SELECT 1
   FROM public.vr_projects p
  WHERE ((p.id = vr_terms.project_id) AND ((p.user_id = auth.uid()) OR (public.vr_share_role(p.id, lower(COALESCE((auth.jwt() ->> 'email'::text), ''::text))) IS NOT NULL)))))));


--
-- Name: vr_terms vr_terms_write; Type: POLICY; Schema: public; Owner: postgres
--

CREATE POLICY vr_terms_write ON public.vr_terms FOR UPDATE TO authenticated USING ((EXISTS ( SELECT 1
   FROM public.vr_projects p
  WHERE ((p.id = vr_terms.project_id) AND ((p.user_id = auth.uid()) OR (public.vr_share_role(p.id, lower(COALESCE((auth.jwt() ->> 'email'::text), ''::text))) = 'edit'::text)))))) WITH CHECK ((EXISTS ( SELECT 1
   FROM public.vr_projects p
  WHERE ((p.id = vr_terms.project_id) AND ((p.user_id = auth.uid()) OR (public.vr_share_role(p.id, lower(COALESCE((auth.jwt() ->> 'email'::text), ''::text))) = 'edit'::text))))));


--
-- Name: vr_themes; Type: ROW SECURITY; Schema: public; Owner: postgres
--

ALTER TABLE public.vr_themes ENABLE ROW LEVEL SECURITY;

--
-- Name: vr_themes vr_themes_add; Type: POLICY; Schema: public; Owner: postgres
--

CREATE POLICY vr_themes_add ON public.vr_themes FOR INSERT TO authenticated WITH CHECK (((user_id = auth.uid()) AND (EXISTS ( SELECT 1
   FROM public.vr_projects p
  WHERE ((p.id = vr_themes.project_id) AND ((p.user_id = auth.uid()) OR (public.vr_share_role(p.id, lower(COALESCE((auth.jwt() ->> 'email'::text), ''::text))) = 'edit'::text)))))));


--
-- Name: vr_themes vr_themes_drop; Type: POLICY; Schema: public; Owner: postgres
--

CREATE POLICY vr_themes_drop ON public.vr_themes FOR DELETE TO authenticated USING (((user_id = auth.uid()) OR (EXISTS ( SELECT 1
   FROM public.vr_projects p
  WHERE ((p.id = vr_themes.project_id) AND (p.user_id = auth.uid()))))));


--
-- Name: vr_themes vr_themes_read; Type: POLICY; Schema: public; Owner: postgres
--

CREATE POLICY vr_themes_read ON public.vr_themes FOR SELECT TO authenticated USING (((user_id = auth.uid()) OR (EXISTS ( SELECT 1
   FROM public.vr_projects p
  WHERE ((p.id = vr_themes.project_id) AND ((p.user_id = auth.uid()) OR (public.vr_share_role(p.id, lower(COALESCE((auth.jwt() ->> 'email'::text), ''::text))) IS NOT NULL)))))));


--
-- Name: vr_themes vr_themes_write; Type: POLICY; Schema: public; Owner: postgres
--

CREATE POLICY vr_themes_write ON public.vr_themes FOR UPDATE TO authenticated USING ((EXISTS ( SELECT 1
   FROM public.vr_projects p
  WHERE ((p.id = vr_themes.project_id) AND ((p.user_id = auth.uid()) OR (public.vr_share_role(p.id, lower(COALESCE((auth.jwt() ->> 'email'::text), ''::text))) = 'edit'::text)))))) WITH CHECK ((EXISTS ( SELECT 1
   FROM public.vr_projects p
  WHERE ((p.id = vr_themes.project_id) AND ((p.user_id = auth.uid()) OR (public.vr_share_role(p.id, lower(COALESCE((auth.jwt() ->> 'email'::text), ''::text))) = 'edit'::text))))));


--
-- Name: vr_vocab; Type: ROW SECURITY; Schema: public; Owner: postgres
--

ALTER TABLE public.vr_vocab ENABLE ROW LEVEL SECURITY;

--
-- Name: vr_vocab vr_vocab_add; Type: POLICY; Schema: public; Owner: postgres
--

CREATE POLICY vr_vocab_add ON public.vr_vocab FOR INSERT TO authenticated WITH CHECK (((user_id = auth.uid()) AND (EXISTS ( SELECT 1
   FROM public.vr_projects p
  WHERE ((p.id = vr_vocab.project_id) AND ((p.user_id = auth.uid()) OR (public.vr_share_role(p.id, lower(COALESCE((auth.jwt() ->> 'email'::text), ''::text))) = 'edit'::text)))))));


--
-- Name: vr_vocab vr_vocab_drop; Type: POLICY; Schema: public; Owner: postgres
--

CREATE POLICY vr_vocab_drop ON public.vr_vocab FOR DELETE TO authenticated USING (((user_id = auth.uid()) OR (EXISTS ( SELECT 1
   FROM public.vr_projects p
  WHERE ((p.id = vr_vocab.project_id) AND (p.user_id = auth.uid()))))));


--
-- Name: vr_vocab vr_vocab_read; Type: POLICY; Schema: public; Owner: postgres
--

CREATE POLICY vr_vocab_read ON public.vr_vocab FOR SELECT TO authenticated USING (((user_id = auth.uid()) OR (EXISTS ( SELECT 1
   FROM public.vr_projects p
  WHERE ((p.id = vr_vocab.project_id) AND ((p.user_id = auth.uid()) OR (public.vr_share_role(p.id, lower(COALESCE((auth.jwt() ->> 'email'::text), ''::text))) IS NOT NULL)))))));


--
-- Name: vr_vocab vr_vocab_write; Type: POLICY; Schema: public; Owner: postgres
--

CREATE POLICY vr_vocab_write ON public.vr_vocab FOR UPDATE TO authenticated USING ((EXISTS ( SELECT 1
   FROM public.vr_projects p
  WHERE ((p.id = vr_vocab.project_id) AND ((p.user_id = auth.uid()) OR (public.vr_share_role(p.id, lower(COALESCE((auth.jwt() ->> 'email'::text), ''::text))) = 'edit'::text)))))) WITH CHECK ((EXISTS ( SELECT 1
   FROM public.vr_projects p
  WHERE ((p.id = vr_vocab.project_id) AND ((p.user_id = auth.uid()) OR (public.vr_share_role(p.id, lower(COALESCE((auth.jwt() ->> 'email'::text), ''::text))) = 'edit'::text))))));


--
-- Name: vrouter_budgets; Type: ROW SECURITY; Schema: public; Owner: postgres
--

ALTER TABLE public.vrouter_budgets ENABLE ROW LEVEL SECURITY;

--
-- Name: vrouter_calls; Type: ROW SECURITY; Schema: public; Owner: postgres
--

ALTER TABLE public.vrouter_calls ENABLE ROW LEVEL SECURITY;

--
-- Name: vrouter_client_members; Type: ROW SECURITY; Schema: public; Owner: postgres
--

ALTER TABLE public.vrouter_client_members ENABLE ROW LEVEL SECURITY;

--
-- Name: vrouter_clients; Type: ROW SECURITY; Schema: public; Owner: postgres
--

ALTER TABLE public.vrouter_clients ENABLE ROW LEVEL SECURITY;

--
-- Name: vrouter_clients vrouter_clients_read; Type: POLICY; Schema: public; Owner: postgres
--

CREATE POLICY vrouter_clients_read ON public.vrouter_clients FOR SELECT TO authenticated USING (true);


--
-- Name: vrouter_client_members vrouter_members_read; Type: POLICY; Schema: public; Owner: postgres
--

CREATE POLICY vrouter_members_read ON public.vrouter_client_members FOR SELECT TO authenticated USING (true);


--
-- Name: vz_pairs; Type: ROW SECURITY; Schema: public; Owner: postgres
--

ALTER TABLE public.vz_pairs ENABLE ROW LEVEL SECURITY;

--
-- Name: vz_pairs vz_pairs_add; Type: POLICY; Schema: public; Owner: postgres
--

CREATE POLICY vz_pairs_add ON public.vz_pairs FOR INSERT TO authenticated WITH CHECK (((user_id = auth.uid()) AND (EXISTS ( SELECT 1
   FROM public.vz_projects p
  WHERE ((p.id = vz_pairs.project_id) AND ((p.user_id = auth.uid()) OR (public.vz_share_role(p.id, lower(COALESCE((auth.jwt() ->> 'email'::text), ''::text))) = 'edit'::text)))))));


--
-- Name: vz_pairs vz_pairs_drop; Type: POLICY; Schema: public; Owner: postgres
--

CREATE POLICY vz_pairs_drop ON public.vz_pairs FOR DELETE TO authenticated USING (((user_id = auth.uid()) OR (EXISTS ( SELECT 1
   FROM public.vz_projects p
  WHERE ((p.id = vz_pairs.project_id) AND (p.user_id = auth.uid()))))));


--
-- Name: vz_pairs vz_pairs_read; Type: POLICY; Schema: public; Owner: postgres
--

CREATE POLICY vz_pairs_read ON public.vz_pairs FOR SELECT TO authenticated USING (((user_id = auth.uid()) OR (EXISTS ( SELECT 1
   FROM public.vz_projects p
  WHERE ((p.id = vz_pairs.project_id) AND ((p.user_id = auth.uid()) OR (public.vz_share_role(p.id, lower(COALESCE((auth.jwt() ->> 'email'::text), ''::text))) IS NOT NULL)))))));


--
-- Name: vz_pairs vz_pairs_write; Type: POLICY; Schema: public; Owner: postgres
--

CREATE POLICY vz_pairs_write ON public.vz_pairs FOR UPDATE TO authenticated USING ((EXISTS ( SELECT 1
   FROM public.vz_projects p
  WHERE ((p.id = vz_pairs.project_id) AND ((p.user_id = auth.uid()) OR (public.vz_share_role(p.id, lower(COALESCE((auth.jwt() ->> 'email'::text), ''::text))) = 'edit'::text)))))) WITH CHECK ((EXISTS ( SELECT 1
   FROM public.vz_projects p
  WHERE ((p.id = vz_pairs.project_id) AND ((p.user_id = auth.uid()) OR (public.vz_share_role(p.id, lower(COALESCE((auth.jwt() ->> 'email'::text), ''::text))) = 'edit'::text))))));


--
-- Name: vz_projects; Type: ROW SECURITY; Schema: public; Owner: postgres
--

ALTER TABLE public.vz_projects ENABLE ROW LEVEL SECURITY;

--
-- Name: vz_projects vz_projects_drop; Type: POLICY; Schema: public; Owner: postgres
--

CREATE POLICY vz_projects_drop ON public.vz_projects FOR DELETE TO authenticated USING ((user_id = auth.uid()));


--
-- Name: vz_projects vz_projects_make; Type: POLICY; Schema: public; Owner: postgres
--

CREATE POLICY vz_projects_make ON public.vz_projects FOR INSERT TO authenticated WITH CHECK ((user_id = auth.uid()));


--
-- Name: vz_projects vz_projects_read; Type: POLICY; Schema: public; Owner: postgres
--

CREATE POLICY vz_projects_read ON public.vz_projects FOR SELECT TO authenticated USING (((user_id = auth.uid()) OR (public.vz_share_role(id, lower(COALESCE((auth.jwt() ->> 'email'::text), ''::text))) IS NOT NULL)));


--
-- Name: vz_projects vz_projects_write; Type: POLICY; Schema: public; Owner: postgres
--

CREATE POLICY vz_projects_write ON public.vz_projects FOR UPDATE TO authenticated USING (((user_id = auth.uid()) OR (public.vz_share_role(id, lower(COALESCE((auth.jwt() ->> 'email'::text), ''::text))) = 'edit'::text))) WITH CHECK (((user_id = auth.uid()) OR (public.vz_share_role(id, lower(COALESCE((auth.jwt() ->> 'email'::text), ''::text))) = 'edit'::text)));


--
-- Name: vz_shares; Type: ROW SECURITY; Schema: public; Owner: postgres
--

ALTER TABLE public.vz_shares ENABLE ROW LEVEL SECURITY;

--
-- Name: vz_shares vz_shares_delete_edit; Type: POLICY; Schema: public; Owner: postgres
--

CREATE POLICY vz_shares_delete_edit ON public.vz_shares FOR DELETE TO authenticated USING ((public.vz_share_role(project_id, lower((auth.jwt() ->> 'email'::text))) = 'edit'::text));


--
-- Name: vz_shares vz_shares_insert_edit; Type: POLICY; Schema: public; Owner: postgres
--

CREATE POLICY vz_shares_insert_edit ON public.vz_shares FOR INSERT TO authenticated WITH CHECK ((public.vz_share_role(project_id, lower((auth.jwt() ->> 'email'::text))) = 'edit'::text));


--
-- Name: vz_shares vz_shares_leave; Type: POLICY; Schema: public; Owner: postgres
--

CREATE POLICY vz_shares_leave ON public.vz_shares FOR DELETE TO authenticated USING (((email IS NOT NULL) AND (lower(email) = lower((auth.jwt() ->> 'email'::text)))));


--
-- Name: vz_shares vz_shares_mine; Type: POLICY; Schema: public; Owner: postgres
--

CREATE POLICY vz_shares_mine ON public.vz_shares FOR SELECT TO authenticated USING (((email IS NOT NULL) AND (lower(email) = lower(COALESCE((auth.jwt() ->> 'email'::text), ''::text)))));


--
-- Name: vz_shares vz_shares_own; Type: POLICY; Schema: public; Owner: postgres
--

CREATE POLICY vz_shares_own ON public.vz_shares TO authenticated USING ((owner_id = auth.uid())) WITH CHECK (((owner_id = auth.uid()) AND (EXISTS ( SELECT 1
   FROM public.vz_projects p
  WHERE ((p.id = vz_shares.project_id) AND (p.user_id = auth.uid()))))));


--
-- Name: vz_shares vz_shares_select_edit; Type: POLICY; Schema: public; Owner: postgres
--

CREATE POLICY vz_shares_select_edit ON public.vz_shares FOR SELECT TO authenticated USING ((public.vz_share_role(project_id, lower((auth.jwt() ->> 'email'::text))) = 'edit'::text));


--
-- Name: vz_shares vz_shares_update_grantor; Type: POLICY; Schema: public; Owner: postgres
--

CREATE POLICY vz_shares_update_grantor ON public.vz_shares FOR UPDATE TO authenticated USING ((granted_by = auth.uid())) WITH CHECK ((granted_by = auth.uid()));


--
-- Name: SCHEMA public; Type: ACL; Schema: -; Owner: pg_database_owner
--

REVOKE USAGE ON SCHEMA public FROM PUBLIC;
GRANT USAGE ON SCHEMA public TO postgres;
GRANT USAGE ON SCHEMA public TO anon;
GRANT USAGE ON SCHEMA public TO authenticated;
GRANT USAGE ON SCHEMA public TO service_role;


--
-- Name: FUNCTION chat_can_read(p_channel text); Type: ACL; Schema: public; Owner: postgres
--

GRANT ALL ON FUNCTION public.chat_can_read(p_channel text) TO anon;
GRANT ALL ON FUNCTION public.chat_can_read(p_channel text) TO authenticated;
GRANT ALL ON FUNCTION public.chat_can_read(p_channel text) TO service_role;


--
-- Name: FUNCTION chat_embedding_upsert(p_message_id uuid, p_channel text, p_model text, p_text text, p_embedding text); Type: ACL; Schema: public; Owner: postgres
--

GRANT ALL ON FUNCTION public.chat_embedding_upsert(p_message_id uuid, p_channel text, p_model text, p_text text, p_embedding text) TO anon;
GRANT ALL ON FUNCTION public.chat_embedding_upsert(p_message_id uuid, p_channel text, p_model text, p_text text, p_embedding text) TO authenticated;
GRANT ALL ON FUNCTION public.chat_embedding_upsert(p_message_id uuid, p_channel text, p_model text, p_text text, p_embedding text) TO service_role;


--
-- Name: FUNCTION chat_ingest_save(p_channel text, p_items jsonb); Type: ACL; Schema: public; Owner: postgres
--

GRANT ALL ON FUNCTION public.chat_ingest_save(p_channel text, p_items jsonb) TO anon;
GRANT ALL ON FUNCTION public.chat_ingest_save(p_channel text, p_items jsonb) TO authenticated;
GRANT ALL ON FUNCTION public.chat_ingest_save(p_channel text, p_items jsonb) TO service_role;


--
-- Name: FUNCTION chat_mark_read(p_channel text, p_member text); Type: ACL; Schema: public; Owner: postgres
--

GRANT ALL ON FUNCTION public.chat_mark_read(p_channel text, p_member text) TO anon;
GRANT ALL ON FUNCTION public.chat_mark_read(p_channel text, p_member text) TO authenticated;
GRANT ALL ON FUNCTION public.chat_mark_read(p_channel text, p_member text) TO service_role;


--
-- Name: FUNCTION chat_notify_app_event(); Type: ACL; Schema: public; Owner: postgres
--

REVOKE ALL ON FUNCTION public.chat_notify_app_event() FROM PUBLIC;
GRANT ALL ON FUNCTION public.chat_notify_app_event() TO anon;
GRANT ALL ON FUNCTION public.chat_notify_app_event() TO authenticated;
GRANT ALL ON FUNCTION public.chat_notify_app_event() TO service_role;


--
-- Name: FUNCTION chat_recording_read(p_channel text); Type: ACL; Schema: public; Owner: postgres
--

GRANT ALL ON FUNCTION public.chat_recording_read(p_channel text) TO anon;
GRANT ALL ON FUNCTION public.chat_recording_read(p_channel text) TO authenticated;
GRANT ALL ON FUNCTION public.chat_recording_read(p_channel text) TO service_role;


--
-- Name: FUNCTION chat_recording_state(p_channel text); Type: ACL; Schema: public; Owner: postgres
--

GRANT ALL ON FUNCTION public.chat_recording_state(p_channel text) TO anon;
GRANT ALL ON FUNCTION public.chat_recording_state(p_channel text) TO authenticated;
GRANT ALL ON FUNCTION public.chat_recording_state(p_channel text) TO service_role;


--
-- Name: FUNCTION chat_recording_toggle(p_channel text, p_on boolean); Type: ACL; Schema: public; Owner: postgres
--

GRANT ALL ON FUNCTION public.chat_recording_toggle(p_channel text, p_on boolean) TO anon;
GRANT ALL ON FUNCTION public.chat_recording_toggle(p_channel text, p_on boolean) TO authenticated;
GRANT ALL ON FUNCTION public.chat_recording_toggle(p_channel text, p_on boolean) TO service_role;


--
-- Name: FUNCTION chat_search(p_embedding public.vector, p_query text, p_channel text, p_limit integer); Type: ACL; Schema: public; Owner: postgres
--

GRANT ALL ON FUNCTION public.chat_search(p_embedding public.vector, p_query text, p_channel text, p_limit integer) TO anon;
GRANT ALL ON FUNCTION public.chat_search(p_embedding public.vector, p_query text, p_channel text, p_limit integer) TO authenticated;
GRANT ALL ON FUNCTION public.chat_search(p_embedding public.vector, p_query text, p_channel text, p_limit integer) TO service_role;


--
-- Name: FUNCTION chat_search_text(p_embedding text, p_query text, p_channel text, p_limit integer); Type: ACL; Schema: public; Owner: postgres
--

GRANT ALL ON FUNCTION public.chat_search_text(p_embedding text, p_query text, p_channel text, p_limit integer) TO anon;
GRANT ALL ON FUNCTION public.chat_search_text(p_embedding text, p_query text, p_channel text, p_limit integer) TO authenticated;
GRANT ALL ON FUNCTION public.chat_search_text(p_embedding text, p_query text, p_channel text, p_limit integer) TO service_role;


--
-- Name: FUNCTION chat_send(p_channel text, p_from text, p_to text, p_kind text, p_body text, p_reply_to uuid); Type: ACL; Schema: public; Owner: postgres
--

GRANT ALL ON FUNCTION public.chat_send(p_channel text, p_from text, p_to text, p_kind text, p_body text, p_reply_to uuid) TO anon;
GRANT ALL ON FUNCTION public.chat_send(p_channel text, p_from text, p_to text, p_kind text, p_body text, p_reply_to uuid) TO authenticated;
GRANT ALL ON FUNCTION public.chat_send(p_channel text, p_from text, p_to text, p_kind text, p_body text, p_reply_to uuid) TO service_role;


--
-- Name: FUNCTION chat_text_search(p_query text, p_channel text, p_limit integer); Type: ACL; Schema: public; Owner: postgres
--

GRANT ALL ON FUNCTION public.chat_text_search(p_query text, p_channel text, p_limit integer) TO anon;
GRANT ALL ON FUNCTION public.chat_text_search(p_query text, p_channel text, p_limit integer) TO authenticated;
GRANT ALL ON FUNCTION public.chat_text_search(p_query text, p_channel text, p_limit integer) TO service_role;


--
-- Name: FUNCTION chat_unread(p_member text); Type: ACL; Schema: public; Owner: postgres
--

GRANT ALL ON FUNCTION public.chat_unread(p_member text) TO anon;
GRANT ALL ON FUNCTION public.chat_unread(p_member text) TO authenticated;
GRANT ALL ON FUNCTION public.chat_unread(p_member text) TO service_role;


--
-- Name: FUNCTION client_config(); Type: ACL; Schema: public; Owner: postgres
--

REVOKE ALL ON FUNCTION public.client_config() FROM PUBLIC;
GRANT ALL ON FUNCTION public.client_config() TO authenticated;
GRANT ALL ON FUNCTION public.client_config() TO service_role;


--
-- Name: FUNCTION client_layer_toggle(p_on boolean); Type: ACL; Schema: public; Owner: postgres
--

REVOKE ALL ON FUNCTION public.client_layer_toggle(p_on boolean) FROM PUBLIC;
GRANT ALL ON FUNCTION public.client_layer_toggle(p_on boolean) TO authenticated;
GRANT ALL ON FUNCTION public.client_layer_toggle(p_on boolean) TO service_role;


--
-- Name: FUNCTION current_client_id(); Type: ACL; Schema: public; Owner: postgres
--

REVOKE ALL ON FUNCTION public.current_client_id() FROM PUBLIC;
GRANT ALL ON FUNCTION public.current_client_id() TO authenticated;
GRANT ALL ON FUNCTION public.current_client_id() TO service_role;


--
-- Name: FUNCTION edit_lock(p_entity text, p_id uuid, p_holder text); Type: ACL; Schema: public; Owner: postgres
--

GRANT ALL ON FUNCTION public.edit_lock(p_entity text, p_id uuid, p_holder text) TO anon;
GRANT ALL ON FUNCTION public.edit_lock(p_entity text, p_id uuid, p_holder text) TO authenticated;
GRANT ALL ON FUNCTION public.edit_lock(p_entity text, p_id uuid, p_holder text) TO service_role;


--
-- Name: FUNCTION edit_unlock(p_entity text, p_id uuid, p_holder text); Type: ACL; Schema: public; Owner: postgres
--

GRANT ALL ON FUNCTION public.edit_unlock(p_entity text, p_id uuid, p_holder text) TO anon;
GRANT ALL ON FUNCTION public.edit_unlock(p_entity text, p_id uuid, p_holder text) TO authenticated;
GRANT ALL ON FUNCTION public.edit_unlock(p_entity text, p_id uuid, p_holder text) TO service_role;


--
-- Name: FUNCTION grant_terg_domain_admin(); Type: ACL; Schema: public; Owner: postgres
--

GRANT ALL ON FUNCTION public.grant_terg_domain_admin() TO anon;
GRANT ALL ON FUNCTION public.grant_terg_domain_admin() TO authenticated;
GRANT ALL ON FUNCTION public.grant_terg_domain_admin() TO service_role;


--
-- Name: FUNCTION has_role(_user_id uuid, _role public.app_role); Type: ACL; Schema: public; Owner: postgres
--

GRANT ALL ON FUNCTION public.has_role(_user_id uuid, _role public.app_role) TO anon;
GRANT ALL ON FUNCTION public.has_role(_user_id uuid, _role public.app_role) TO authenticated;
GRANT ALL ON FUNCTION public.has_role(_user_id uuid, _role public.app_role) TO service_role;


--
-- Name: FUNCTION is_team_owner(); Type: ACL; Schema: public; Owner: postgres
--

REVOKE ALL ON FUNCTION public.is_team_owner() FROM PUBLIC;
GRANT ALL ON FUNCTION public.is_team_owner() TO anon;
GRANT ALL ON FUNCTION public.is_team_owner() TO authenticated;
GRANT ALL ON FUNCTION public.is_team_owner() TO service_role;


--
-- Name: FUNCTION rls_auto_enable(); Type: ACL; Schema: public; Owner: postgres
--

GRANT ALL ON FUNCTION public.rls_auto_enable() TO anon;
GRANT ALL ON FUNCTION public.rls_auto_enable() TO authenticated;
GRANT ALL ON FUNCTION public.rls_auto_enable() TO service_role;


--
-- Name: FUNCTION set_posts_updated_at(); Type: ACL; Schema: public; Owner: postgres
--

GRANT ALL ON FUNCTION public.set_posts_updated_at() TO anon;
GRANT ALL ON FUNCTION public.set_posts_updated_at() TO authenticated;
GRANT ALL ON FUNCTION public.set_posts_updated_at() TO service_role;


--
-- Name: FUNCTION touch_updated_at(); Type: ACL; Schema: public; Owner: postgres
--

GRANT ALL ON FUNCTION public.touch_updated_at() TO anon;
GRANT ALL ON FUNCTION public.touch_updated_at() TO authenticated;
GRANT ALL ON FUNCTION public.touch_updated_at() TO service_role;


--
-- Name: FUNCTION va_a_finished_job_is_a_record(); Type: ACL; Schema: public; Owner: postgres
--

REVOKE ALL ON FUNCTION public.va_a_finished_job_is_a_record() FROM PUBLIC;
GRANT ALL ON FUNCTION public.va_a_finished_job_is_a_record() TO anon;
GRANT ALL ON FUNCTION public.va_a_finished_job_is_a_record() TO authenticated;
GRANT ALL ON FUNCTION public.va_a_finished_job_is_a_record() TO service_role;


--
-- Name: FUNCTION va_can_edit(p_project uuid); Type: ACL; Schema: public; Owner: postgres
--

REVOKE ALL ON FUNCTION public.va_can_edit(p_project uuid) FROM PUBLIC;
GRANT ALL ON FUNCTION public.va_can_edit(p_project uuid) TO anon;
GRANT ALL ON FUNCTION public.va_can_edit(p_project uuid) TO authenticated;
GRANT ALL ON FUNCTION public.va_can_edit(p_project uuid) TO service_role;


--
-- Name: FUNCTION va_can_read(p_project uuid); Type: ACL; Schema: public; Owner: postgres
--

REVOKE ALL ON FUNCTION public.va_can_read(p_project uuid) FROM PUBLIC;
GRANT ALL ON FUNCTION public.va_can_read(p_project uuid) TO anon;
GRANT ALL ON FUNCTION public.va_can_read(p_project uuid) TO authenticated;
GRANT ALL ON FUNCTION public.va_can_read(p_project uuid) TO service_role;


--
-- Name: FUNCTION va_decisions_are_the_owners(); Type: ACL; Schema: public; Owner: postgres
--

GRANT ALL ON FUNCTION public.va_decisions_are_the_owners() TO anon;
GRANT ALL ON FUNCTION public.va_decisions_are_the_owners() TO authenticated;
GRANT ALL ON FUNCTION public.va_decisions_are_the_owners() TO service_role;


--
-- Name: FUNCTION va_is_owner(p_project uuid); Type: ACL; Schema: public; Owner: postgres
--

REVOKE ALL ON FUNCTION public.va_is_owner(p_project uuid) FROM PUBLIC;
GRANT ALL ON FUNCTION public.va_is_owner(p_project uuid) TO anon;
GRANT ALL ON FUNCTION public.va_is_owner(p_project uuid) TO authenticated;
GRANT ALL ON FUNCTION public.va_is_owner(p_project uuid) TO service_role;


--
-- Name: FUNCTION va_jobs_guard(); Type: ACL; Schema: public; Owner: postgres
--

GRANT ALL ON FUNCTION public.va_jobs_guard() TO anon;
GRANT ALL ON FUNCTION public.va_jobs_guard() TO authenticated;
GRANT ALL ON FUNCTION public.va_jobs_guard() TO service_role;


--
-- Name: FUNCTION va_path_project(object_name text); Type: ACL; Schema: public; Owner: postgres
--

GRANT ALL ON FUNCTION public.va_path_project(object_name text) TO anon;
GRANT ALL ON FUNCTION public.va_path_project(object_name text) TO authenticated;
GRANT ALL ON FUNCTION public.va_path_project(object_name text) TO service_role;


--
-- Name: FUNCTION va_read_share(p_code text); Type: ACL; Schema: public; Owner: postgres
--

REVOKE ALL ON FUNCTION public.va_read_share(p_code text) FROM PUBLIC;
GRANT ALL ON FUNCTION public.va_read_share(p_code text) TO anon;
GRANT ALL ON FUNCTION public.va_read_share(p_code text) TO authenticated;
GRANT ALL ON FUNCTION public.va_read_share(p_code text) TO service_role;


--
-- Name: FUNCTION va_share_bin(p_target uuid, p_binned boolean); Type: ACL; Schema: public; Owner: postgres
--

REVOKE ALL ON FUNCTION public.va_share_bin(p_target uuid, p_binned boolean) FROM PUBLIC;
GRANT ALL ON FUNCTION public.va_share_bin(p_target uuid, p_binned boolean) TO anon;
GRANT ALL ON FUNCTION public.va_share_bin(p_target uuid, p_binned boolean) TO authenticated;
GRANT ALL ON FUNCTION public.va_share_bin(p_target uuid, p_binned boolean) TO service_role;


--
-- Name: FUNCTION va_share_role(project uuid, viewer_email text); Type: ACL; Schema: public; Owner: postgres
--

REVOKE ALL ON FUNCTION public.va_share_role(project uuid, viewer_email text) FROM PUBLIC;
GRANT ALL ON FUNCTION public.va_share_role(project uuid, viewer_email text) TO anon;
GRANT ALL ON FUNCTION public.va_share_role(project uuid, viewer_email text) TO authenticated;
GRANT ALL ON FUNCTION public.va_share_role(project uuid, viewer_email text) TO service_role;


--
-- Name: FUNCTION vc_a_verdict_comes_from_a_run(); Type: ACL; Schema: public; Owner: postgres
--

GRANT ALL ON FUNCTION public.vc_a_verdict_comes_from_a_run() TO anon;
GRANT ALL ON FUNCTION public.vc_a_verdict_comes_from_a_run() TO authenticated;
GRANT ALL ON FUNCTION public.vc_a_verdict_comes_from_a_run() TO service_role;


--
-- Name: FUNCTION vc_can_edit(p_project uuid); Type: ACL; Schema: public; Owner: postgres
--

REVOKE ALL ON FUNCTION public.vc_can_edit(p_project uuid) FROM PUBLIC;
GRANT ALL ON FUNCTION public.vc_can_edit(p_project uuid) TO anon;
GRANT ALL ON FUNCTION public.vc_can_edit(p_project uuid) TO authenticated;
GRANT ALL ON FUNCTION public.vc_can_edit(p_project uuid) TO service_role;


--
-- Name: FUNCTION vc_can_edit_std(object_name text); Type: ACL; Schema: public; Owner: postgres
--

REVOKE ALL ON FUNCTION public.vc_can_edit_std(object_name text) FROM PUBLIC;
GRANT ALL ON FUNCTION public.vc_can_edit_std(object_name text) TO anon;
GRANT ALL ON FUNCTION public.vc_can_edit_std(object_name text) TO authenticated;
GRANT ALL ON FUNCTION public.vc_can_edit_std(object_name text) TO service_role;


--
-- Name: FUNCTION vc_can_read(p_project uuid); Type: ACL; Schema: public; Owner: postgres
--

REVOKE ALL ON FUNCTION public.vc_can_read(p_project uuid) FROM PUBLIC;
GRANT ALL ON FUNCTION public.vc_can_read(p_project uuid) TO anon;
GRANT ALL ON FUNCTION public.vc_can_read(p_project uuid) TO authenticated;
GRANT ALL ON FUNCTION public.vc_can_read(p_project uuid) TO service_role;


--
-- Name: FUNCTION vc_can_read_std(object_name text); Type: ACL; Schema: public; Owner: postgres
--

REVOKE ALL ON FUNCTION public.vc_can_read_std(object_name text) FROM PUBLIC;
GRANT ALL ON FUNCTION public.vc_can_read_std(object_name text) TO anon;
GRANT ALL ON FUNCTION public.vc_can_read_std(object_name text) TO authenticated;
GRANT ALL ON FUNCTION public.vc_can_read_std(object_name text) TO service_role;


--
-- Name: FUNCTION vc_decisions_are_the_owners(); Type: ACL; Schema: public; Owner: postgres
--

GRANT ALL ON FUNCTION public.vc_decisions_are_the_owners() TO anon;
GRANT ALL ON FUNCTION public.vc_decisions_are_the_owners() TO authenticated;
GRANT ALL ON FUNCTION public.vc_decisions_are_the_owners() TO service_role;


--
-- Name: FUNCTION vc_path_project(object_name text); Type: ACL; Schema: public; Owner: postgres
--

GRANT ALL ON FUNCTION public.vc_path_project(object_name text) TO anon;
GRANT ALL ON FUNCTION public.vc_path_project(object_name text) TO authenticated;
GRANT ALL ON FUNCTION public.vc_path_project(object_name text) TO service_role;


--
-- Name: FUNCTION vc_read_share(p_code text); Type: ACL; Schema: public; Owner: postgres
--

REVOKE ALL ON FUNCTION public.vc_read_share(p_code text) FROM PUBLIC;
GRANT ALL ON FUNCTION public.vc_read_share(p_code text) TO anon;
GRANT ALL ON FUNCTION public.vc_read_share(p_code text) TO authenticated;
GRANT ALL ON FUNCTION public.vc_read_share(p_code text) TO service_role;


--
-- Name: FUNCTION vc_share_bin(p_target uuid, p_binned boolean); Type: ACL; Schema: public; Owner: postgres
--

REVOKE ALL ON FUNCTION public.vc_share_bin(p_target uuid, p_binned boolean) FROM PUBLIC;
GRANT ALL ON FUNCTION public.vc_share_bin(p_target uuid, p_binned boolean) TO anon;
GRANT ALL ON FUNCTION public.vc_share_bin(p_target uuid, p_binned boolean) TO authenticated;
GRANT ALL ON FUNCTION public.vc_share_bin(p_target uuid, p_binned boolean) TO service_role;


--
-- Name: FUNCTION vc_share_role(project uuid, viewer_email text); Type: ACL; Schema: public; Owner: postgres
--

REVOKE ALL ON FUNCTION public.vc_share_role(project uuid, viewer_email text) FROM PUBLIC;
GRANT ALL ON FUNCTION public.vc_share_role(project uuid, viewer_email text) TO anon;
GRANT ALL ON FUNCTION public.vc_share_role(project uuid, viewer_email text) TO authenticated;
GRANT ALL ON FUNCTION public.vc_share_role(project uuid, viewer_email text) TO service_role;


--
-- Name: FUNCTION vd_can_edit(p_project uuid); Type: ACL; Schema: public; Owner: postgres
--

REVOKE ALL ON FUNCTION public.vd_can_edit(p_project uuid) FROM PUBLIC;
GRANT ALL ON FUNCTION public.vd_can_edit(p_project uuid) TO anon;
GRANT ALL ON FUNCTION public.vd_can_edit(p_project uuid) TO authenticated;
GRANT ALL ON FUNCTION public.vd_can_edit(p_project uuid) TO service_role;


--
-- Name: FUNCTION vd_can_read(p_project uuid); Type: ACL; Schema: public; Owner: postgres
--

REVOKE ALL ON FUNCTION public.vd_can_read(p_project uuid) FROM PUBLIC;
GRANT ALL ON FUNCTION public.vd_can_read(p_project uuid) TO anon;
GRANT ALL ON FUNCTION public.vd_can_read(p_project uuid) TO authenticated;
GRANT ALL ON FUNCTION public.vd_can_read(p_project uuid) TO service_role;


--
-- Name: FUNCTION vd_decisions_are_the_owners(); Type: ACL; Schema: public; Owner: postgres
--

GRANT ALL ON FUNCTION public.vd_decisions_are_the_owners() TO anon;
GRANT ALL ON FUNCTION public.vd_decisions_are_the_owners() TO authenticated;
GRANT ALL ON FUNCTION public.vd_decisions_are_the_owners() TO service_role;


--
-- Name: FUNCTION vd_path_project(object_name text); Type: ACL; Schema: public; Owner: postgres
--

GRANT ALL ON FUNCTION public.vd_path_project(object_name text) TO anon;
GRANT ALL ON FUNCTION public.vd_path_project(object_name text) TO authenticated;
GRANT ALL ON FUNCTION public.vd_path_project(object_name text) TO service_role;


--
-- Name: FUNCTION vd_read_share(p_code text); Type: ACL; Schema: public; Owner: postgres
--

REVOKE ALL ON FUNCTION public.vd_read_share(p_code text) FROM PUBLIC;
GRANT ALL ON FUNCTION public.vd_read_share(p_code text) TO anon;
GRANT ALL ON FUNCTION public.vd_read_share(p_code text) TO authenticated;
GRANT ALL ON FUNCTION public.vd_read_share(p_code text) TO service_role;


--
-- Name: FUNCTION vd_share_bin(p_target uuid, p_binned boolean); Type: ACL; Schema: public; Owner: postgres
--

REVOKE ALL ON FUNCTION public.vd_share_bin(p_target uuid, p_binned boolean) FROM PUBLIC;
GRANT ALL ON FUNCTION public.vd_share_bin(p_target uuid, p_binned boolean) TO anon;
GRANT ALL ON FUNCTION public.vd_share_bin(p_target uuid, p_binned boolean) TO authenticated;
GRANT ALL ON FUNCTION public.vd_share_bin(p_target uuid, p_binned boolean) TO service_role;


--
-- Name: FUNCTION vd_share_role(project uuid, viewer_email text); Type: ACL; Schema: public; Owner: postgres
--

REVOKE ALL ON FUNCTION public.vd_share_role(project uuid, viewer_email text) FROM PUBLIC;
GRANT ALL ON FUNCTION public.vd_share_role(project uuid, viewer_email text) TO anon;
GRANT ALL ON FUNCTION public.vd_share_role(project uuid, viewer_email text) TO authenticated;
GRANT ALL ON FUNCTION public.vd_share_role(project uuid, viewer_email text) TO service_role;


--
-- Name: FUNCTION vf_can_edit(node uuid); Type: ACL; Schema: public; Owner: postgres
--

REVOKE ALL ON FUNCTION public.vf_can_edit(node uuid) FROM PUBLIC;
GRANT ALL ON FUNCTION public.vf_can_edit(node uuid) TO anon;
GRANT ALL ON FUNCTION public.vf_can_edit(node uuid) TO authenticated;
GRANT ALL ON FUNCTION public.vf_can_edit(node uuid) TO service_role;


--
-- Name: FUNCTION vf_can_read(node uuid); Type: ACL; Schema: public; Owner: postgres
--

REVOKE ALL ON FUNCTION public.vf_can_read(node uuid) FROM PUBLIC;
GRANT ALL ON FUNCTION public.vf_can_read(node uuid) TO anon;
GRANT ALL ON FUNCTION public.vf_can_read(node uuid) TO authenticated;
GRANT ALL ON FUNCTION public.vf_can_read(node uuid) TO service_role;


--
-- Name: FUNCTION vf_code_role(p_code text); Type: ACL; Schema: public; Owner: postgres
--

REVOKE ALL ON FUNCTION public.vf_code_role(p_code text) FROM PUBLIC;
GRANT ALL ON FUNCTION public.vf_code_role(p_code text) TO anon;
GRANT ALL ON FUNCTION public.vf_code_role(p_code text) TO authenticated;
GRANT ALL ON FUNCTION public.vf_code_role(p_code text) TO service_role;


--
-- Name: FUNCTION vf_is_public(node uuid); Type: ACL; Schema: public; Owner: postgres
--

REVOKE ALL ON FUNCTION public.vf_is_public(node uuid) FROM PUBLIC;
GRANT ALL ON FUNCTION public.vf_is_public(node uuid) TO anon;
GRANT ALL ON FUNCTION public.vf_is_public(node uuid) TO authenticated;
GRANT ALL ON FUNCTION public.vf_is_public(node uuid) TO service_role;


--
-- Name: FUNCTION vf_nodes_only_owner_bins(); Type: ACL; Schema: public; Owner: postgres
--

GRANT ALL ON FUNCTION public.vf_nodes_only_owner_bins() TO anon;
GRANT ALL ON FUNCTION public.vf_nodes_only_owner_bins() TO authenticated;
GRANT ALL ON FUNCTION public.vf_nodes_only_owner_bins() TO service_role;


--
-- Name: FUNCTION vf_object_code_ok(object_name text, presented text); Type: ACL; Schema: public; Owner: postgres
--

REVOKE ALL ON FUNCTION public.vf_object_code_ok(object_name text, presented text) FROM PUBLIC;
GRANT ALL ON FUNCTION public.vf_object_code_ok(object_name text, presented text) TO anon;
GRANT ALL ON FUNCTION public.vf_object_code_ok(object_name text, presented text) TO authenticated;
GRANT ALL ON FUNCTION public.vf_object_code_ok(object_name text, presented text) TO service_role;


--
-- Name: FUNCTION vf_object_is_public(object_name text); Type: ACL; Schema: public; Owner: postgres
--

REVOKE ALL ON FUNCTION public.vf_object_is_public(object_name text) FROM PUBLIC;
GRANT ALL ON FUNCTION public.vf_object_is_public(object_name text) TO anon;
GRANT ALL ON FUNCTION public.vf_object_is_public(object_name text) TO authenticated;
GRANT ALL ON FUNCTION public.vf_object_is_public(object_name text) TO service_role;


--
-- Name: FUNCTION vf_path_node(object_name text); Type: ACL; Schema: public; Owner: postgres
--

REVOKE ALL ON FUNCTION public.vf_path_node(object_name text) FROM PUBLIC;
GRANT ALL ON FUNCTION public.vf_path_node(object_name text) TO anon;
GRANT ALL ON FUNCTION public.vf_path_node(object_name text) TO authenticated;
GRANT ALL ON FUNCTION public.vf_path_node(object_name text) TO service_role;


--
-- Name: FUNCTION vf_read_share(p_code text); Type: ACL; Schema: public; Owner: postgres
--

REVOKE ALL ON FUNCTION public.vf_read_share(p_code text) FROM PUBLIC;
GRANT ALL ON FUNCTION public.vf_read_share(p_code text) TO anon;
GRANT ALL ON FUNCTION public.vf_read_share(p_code text) TO authenticated;
GRANT ALL ON FUNCTION public.vf_read_share(p_code text) TO service_role;


--
-- Name: FUNCTION vf_share_bin(p_target uuid, p_binned boolean); Type: ACL; Schema: public; Owner: postgres
--

REVOKE ALL ON FUNCTION public.vf_share_bin(p_target uuid, p_binned boolean) FROM PUBLIC;
GRANT ALL ON FUNCTION public.vf_share_bin(p_target uuid, p_binned boolean) TO anon;
GRANT ALL ON FUNCTION public.vf_share_bin(p_target uuid, p_binned boolean) TO authenticated;
GRANT ALL ON FUNCTION public.vf_share_bin(p_target uuid, p_binned boolean) TO service_role;


--
-- Name: FUNCTION vf_share_role(node uuid, viewer_email text); Type: ACL; Schema: public; Owner: postgres
--

REVOKE ALL ON FUNCTION public.vf_share_role(node uuid, viewer_email text) FROM PUBLIC;
GRANT ALL ON FUNCTION public.vf_share_role(node uuid, viewer_email text) TO anon;
GRANT ALL ON FUNCTION public.vf_share_role(node uuid, viewer_email text) TO authenticated;
GRANT ALL ON FUNCTION public.vf_share_role(node uuid, viewer_email text) TO service_role;


--
-- Name: FUNCTION vf_shares_mint_code(); Type: ACL; Schema: public; Owner: postgres
--

GRANT ALL ON FUNCTION public.vf_shares_mint_code() TO anon;
GRANT ALL ON FUNCTION public.vf_shares_mint_code() TO authenticated;
GRANT ALL ON FUNCTION public.vf_shares_mint_code() TO service_role;


--
-- Name: FUNCTION vi_decisions_are_the_owners(); Type: ACL; Schema: public; Owner: postgres
--

GRANT ALL ON FUNCTION public.vi_decisions_are_the_owners() TO anon;
GRANT ALL ON FUNCTION public.vi_decisions_are_the_owners() TO authenticated;
GRANT ALL ON FUNCTION public.vi_decisions_are_the_owners() TO service_role;


--
-- Name: FUNCTION vi_read_share(p_code text); Type: ACL; Schema: public; Owner: postgres
--

REVOKE ALL ON FUNCTION public.vi_read_share(p_code text) FROM PUBLIC;
GRANT ALL ON FUNCTION public.vi_read_share(p_code text) TO anon;
GRANT ALL ON FUNCTION public.vi_read_share(p_code text) TO authenticated;
GRANT ALL ON FUNCTION public.vi_read_share(p_code text) TO service_role;


--
-- Name: FUNCTION vi_share_bin(p_target uuid, p_binned boolean); Type: ACL; Schema: public; Owner: postgres
--

REVOKE ALL ON FUNCTION public.vi_share_bin(p_target uuid, p_binned boolean) FROM PUBLIC;
GRANT ALL ON FUNCTION public.vi_share_bin(p_target uuid, p_binned boolean) TO anon;
GRANT ALL ON FUNCTION public.vi_share_bin(p_target uuid, p_binned boolean) TO authenticated;
GRANT ALL ON FUNCTION public.vi_share_bin(p_target uuid, p_binned boolean) TO service_role;


--
-- Name: FUNCTION vi_share_role(project uuid, viewer_email text); Type: ACL; Schema: public; Owner: postgres
--

REVOKE ALL ON FUNCTION public.vi_share_role(project uuid, viewer_email text) FROM PUBLIC;
GRANT ALL ON FUNCTION public.vi_share_role(project uuid, viewer_email text) TO anon;
GRANT ALL ON FUNCTION public.vi_share_role(project uuid, viewer_email text) TO authenticated;
GRANT ALL ON FUNCTION public.vi_share_role(project uuid, viewer_email text) TO service_role;


--
-- Name: FUNCTION vn_account_exists(who text); Type: ACL; Schema: public; Owner: postgres
--

REVOKE ALL ON FUNCTION public.vn_account_exists(who text) FROM PUBLIC;
GRANT ALL ON FUNCTION public.vn_account_exists(who text) TO anon;
GRANT ALL ON FUNCTION public.vn_account_exists(who text) TO authenticated;
GRANT ALL ON FUNCTION public.vn_account_exists(who text) TO service_role;


--
-- Name: FUNCTION vn_account_hint(who text); Type: ACL; Schema: public; Owner: postgres
--

REVOKE ALL ON FUNCTION public.vn_account_hint(who text) FROM PUBLIC;
GRANT ALL ON FUNCTION public.vn_account_hint(who text) TO anon;
GRANT ALL ON FUNCTION public.vn_account_hint(who text) TO authenticated;
GRANT ALL ON FUNCTION public.vn_account_hint(who text) TO service_role;


--
-- Name: FUNCTION vn_delete_my_account(); Type: ACL; Schema: public; Owner: postgres
--

REVOKE ALL ON FUNCTION public.vn_delete_my_account() FROM PUBLIC;
GRANT ALL ON FUNCTION public.vn_delete_my_account() TO anon;
GRANT ALL ON FUNCTION public.vn_delete_my_account() TO authenticated;
GRANT ALL ON FUNCTION public.vn_delete_my_account() TO service_role;


--
-- Name: FUNCTION vn_import_bundle(p_into uuid, p_notes jsonb); Type: ACL; Schema: public; Owner: postgres
--

REVOKE ALL ON FUNCTION public.vn_import_bundle(p_into uuid, p_notes jsonb) FROM PUBLIC;
GRANT ALL ON FUNCTION public.vn_import_bundle(p_into uuid, p_notes jsonb) TO anon;
GRANT ALL ON FUNCTION public.vn_import_bundle(p_into uuid, p_notes jsonb) TO authenticated;
GRANT ALL ON FUNCTION public.vn_import_bundle(p_into uuid, p_notes jsonb) TO service_role;


--
-- Name: FUNCTION vn_link_info(p_code text); Type: ACL; Schema: public; Owner: postgres
--

REVOKE ALL ON FUNCTION public.vn_link_info(p_code text) FROM PUBLIC;
GRANT ALL ON FUNCTION public.vn_link_info(p_code text) TO anon;
GRANT ALL ON FUNCTION public.vn_link_info(p_code text) TO authenticated;
GRANT ALL ON FUNCTION public.vn_link_info(p_code text) TO service_role;


--
-- Name: FUNCTION vn_notes_only_owner_bins(); Type: ACL; Schema: public; Owner: postgres
--

GRANT ALL ON FUNCTION public.vn_notes_only_owner_bins() TO anon;
GRANT ALL ON FUNCTION public.vn_notes_only_owner_bins() TO authenticated;
GRANT ALL ON FUNCTION public.vn_notes_only_owner_bins() TO service_role;


--
-- Name: FUNCTION vn_purge_test_accounts(); Type: ACL; Schema: public; Owner: postgres
--

REVOKE ALL ON FUNCTION public.vn_purge_test_accounts() FROM PUBLIC;
GRANT ALL ON FUNCTION public.vn_purge_test_accounts() TO anon;
GRANT ALL ON FUNCTION public.vn_purge_test_accounts() TO authenticated;
GRANT ALL ON FUNCTION public.vn_purge_test_accounts() TO service_role;


--
-- Name: FUNCTION vn_read_share(p_code text); Type: ACL; Schema: public; Owner: postgres
--

REVOKE ALL ON FUNCTION public.vn_read_share(p_code text) FROM PUBLIC;
GRANT ALL ON FUNCTION public.vn_read_share(p_code text) TO anon;
GRANT ALL ON FUNCTION public.vn_read_share(p_code text) TO authenticated;
GRANT ALL ON FUNCTION public.vn_read_share(p_code text) TO service_role;


--
-- Name: FUNCTION vn_share_bin(p_target uuid, p_binned boolean); Type: ACL; Schema: public; Owner: postgres
--

REVOKE ALL ON FUNCTION public.vn_share_bin(p_target uuid, p_binned boolean) FROM PUBLIC;
GRANT ALL ON FUNCTION public.vn_share_bin(p_target uuid, p_binned boolean) TO anon;
GRANT ALL ON FUNCTION public.vn_share_bin(p_target uuid, p_binned boolean) TO authenticated;
GRANT ALL ON FUNCTION public.vn_share_bin(p_target uuid, p_binned boolean) TO service_role;


--
-- Name: FUNCTION vn_share_role(note uuid, viewer_email text); Type: ACL; Schema: public; Owner: postgres
--

REVOKE ALL ON FUNCTION public.vn_share_role(note uuid, viewer_email text) FROM PUBLIC;
GRANT ALL ON FUNCTION public.vn_share_role(note uuid, viewer_email text) TO anon;
GRANT ALL ON FUNCTION public.vn_share_role(note uuid, viewer_email text) TO authenticated;
GRANT ALL ON FUNCTION public.vn_share_role(note uuid, viewer_email text) TO service_role;


--
-- Name: FUNCTION vn_shared_note_ids(viewer_email text); Type: ACL; Schema: public; Owner: postgres
--

REVOKE ALL ON FUNCTION public.vn_shared_note_ids(viewer_email text) FROM PUBLIC;
GRANT ALL ON FUNCTION public.vn_shared_note_ids(viewer_email text) TO anon;
GRANT ALL ON FUNCTION public.vn_shared_note_ids(viewer_email text) TO authenticated;
GRANT ALL ON FUNCTION public.vn_shared_note_ids(viewer_email text) TO service_role;


--
-- Name: FUNCTION vn_shares_guard(); Type: ACL; Schema: public; Owner: postgres
--

REVOKE ALL ON FUNCTION public.vn_shares_guard() FROM PUBLIC;
GRANT ALL ON FUNCTION public.vn_shares_guard() TO anon;
GRANT ALL ON FUNCTION public.vn_shares_guard() TO authenticated;
GRANT ALL ON FUNCTION public.vn_shares_guard() TO service_role;


--
-- Name: FUNCTION vn_shares_known_target(); Type: ACL; Schema: public; Owner: postgres
--

GRANT ALL ON FUNCTION public.vn_shares_known_target() TO anon;
GRANT ALL ON FUNCTION public.vn_shares_known_target() TO authenticated;
GRANT ALL ON FUNCTION public.vn_shares_known_target() TO service_role;


--
-- Name: FUNCTION vn_shares_mint_code(); Type: ACL; Schema: public; Owner: postgres
--

GRANT ALL ON FUNCTION public.vn_shares_mint_code() TO anon;
GRANT ALL ON FUNCTION public.vn_shares_mint_code() TO authenticated;
GRANT ALL ON FUNCTION public.vn_shares_mint_code() TO service_role;


--
-- Name: FUNCTION vn_structure_is_the_owners(); Type: ACL; Schema: public; Owner: postgres
--

GRANT ALL ON FUNCTION public.vn_structure_is_the_owners() TO anon;
GRANT ALL ON FUNCTION public.vn_structure_is_the_owners() TO authenticated;
GRANT ALL ON FUNCTION public.vn_structure_is_the_owners() TO service_role;


--
-- Name: FUNCTION vp_can_see_key(p_key uuid); Type: ACL; Schema: public; Owner: postgres
--

REVOKE ALL ON FUNCTION public.vp_can_see_key(p_key uuid) FROM PUBLIC;
GRANT ALL ON FUNCTION public.vp_can_see_key(p_key uuid) TO anon;
GRANT ALL ON FUNCTION public.vp_can_see_key(p_key uuid) TO authenticated;
GRANT ALL ON FUNCTION public.vp_can_see_key(p_key uuid) TO service_role;


--
-- Name: FUNCTION vp_codes_guard(); Type: ACL; Schema: public; Owner: postgres
--

GRANT ALL ON FUNCTION public.vp_codes_guard() TO anon;
GRANT ALL ON FUNCTION public.vp_codes_guard() TO authenticated;
GRANT ALL ON FUNCTION public.vp_codes_guard() TO service_role;


--
-- Name: FUNCTION vp_keys_guard(); Type: ACL; Schema: public; Owner: postgres
--

GRANT ALL ON FUNCTION public.vp_keys_guard() TO anon;
GRANT ALL ON FUNCTION public.vp_keys_guard() TO authenticated;
GRANT ALL ON FUNCTION public.vp_keys_guard() TO service_role;


--
-- Name: FUNCTION vp_make_codes(p_count integer, p_credits integer, p_until date, p_label text); Type: ACL; Schema: public; Owner: postgres
--

REVOKE ALL ON FUNCTION public.vp_make_codes(p_count integer, p_credits integer, p_until date, p_label text) FROM PUBLIC;
GRANT ALL ON FUNCTION public.vp_make_codes(p_count integer, p_credits integer, p_until date, p_label text) TO anon;
GRANT ALL ON FUNCTION public.vp_make_codes(p_count integer, p_credits integer, p_until date, p_label text) TO authenticated;
GRANT ALL ON FUNCTION public.vp_make_codes(p_count integer, p_credits integer, p_until date, p_label text) TO service_role;


--
-- Name: FUNCTION vp_redeem(p_code text); Type: ACL; Schema: public; Owner: postgres
--

REVOKE ALL ON FUNCTION public.vp_redeem(p_code text) FROM PUBLIC;
GRANT ALL ON FUNCTION public.vp_redeem(p_code text) TO anon;
GRANT ALL ON FUNCTION public.vp_redeem(p_code text) TO authenticated;
GRANT ALL ON FUNCTION public.vp_redeem(p_code text) TO service_role;


--
-- Name: FUNCTION vp_revoke_code(p_id uuid); Type: ACL; Schema: public; Owner: postgres
--

REVOKE ALL ON FUNCTION public.vp_revoke_code(p_id uuid) FROM PUBLIC;
GRANT ALL ON FUNCTION public.vp_revoke_code(p_id uuid) TO anon;
GRANT ALL ON FUNCTION public.vp_revoke_code(p_id uuid) TO authenticated;
GRANT ALL ON FUNCTION public.vp_revoke_code(p_id uuid) TO service_role;


--
-- Name: FUNCTION vp_revoke_key(p_id uuid); Type: ACL; Schema: public; Owner: postgres
--

REVOKE ALL ON FUNCTION public.vp_revoke_key(p_id uuid) FROM PUBLIC;
GRANT ALL ON FUNCTION public.vp_revoke_key(p_id uuid) TO anon;
GRANT ALL ON FUNCTION public.vp_revoke_key(p_id uuid) TO authenticated;
GRANT ALL ON FUNCTION public.vp_revoke_key(p_id uuid) TO service_role;


--
-- Name: FUNCTION vp_settle(p_hash text, p_status integer, p_app text, p_model text, p_in integer, p_out integer, p_ms integer); Type: ACL; Schema: public; Owner: postgres
--

REVOKE ALL ON FUNCTION public.vp_settle(p_hash text, p_status integer, p_app text, p_model text, p_in integer, p_out integer, p_ms integer) FROM PUBLIC;
GRANT ALL ON FUNCTION public.vp_settle(p_hash text, p_status integer, p_app text, p_model text, p_in integer, p_out integer, p_ms integer) TO anon;
GRANT ALL ON FUNCTION public.vp_settle(p_hash text, p_status integer, p_app text, p_model text, p_in integer, p_out integer, p_ms integer) TO authenticated;
GRANT ALL ON FUNCTION public.vp_settle(p_hash text, p_status integer, p_app text, p_model text, p_in integer, p_out integer, p_ms integer) TO service_role;


--
-- Name: FUNCTION vp_spend(p_hash text, p_app text, p_model text); Type: ACL; Schema: public; Owner: postgres
--

REVOKE ALL ON FUNCTION public.vp_spend(p_hash text, p_app text, p_model text) FROM PUBLIC;
GRANT ALL ON FUNCTION public.vp_spend(p_hash text, p_app text, p_model text) TO anon;
GRANT ALL ON FUNCTION public.vp_spend(p_hash text, p_app text, p_model text) TO authenticated;
GRANT ALL ON FUNCTION public.vp_spend(p_hash text, p_app text, p_model text) TO service_role;


--
-- Name: FUNCTION vpl_ai_touch(); Type: ACL; Schema: public; Owner: postgres
--

GRANT ALL ON FUNCTION public.vpl_ai_touch() TO anon;
GRANT ALL ON FUNCTION public.vpl_ai_touch() TO authenticated;
GRANT ALL ON FUNCTION public.vpl_ai_touch() TO service_role;


--
-- Name: FUNCTION vpl_bin_is_the_owners(); Type: ACL; Schema: public; Owner: postgres
--

GRANT ALL ON FUNCTION public.vpl_bin_is_the_owners() TO anon;
GRANT ALL ON FUNCTION public.vpl_bin_is_the_owners() TO authenticated;
GRANT ALL ON FUNCTION public.vpl_bin_is_the_owners() TO service_role;


--
-- Name: FUNCTION vpl_context_touch(); Type: ACL; Schema: public; Owner: postgres
--

GRANT ALL ON FUNCTION public.vpl_context_touch() TO anon;
GRANT ALL ON FUNCTION public.vpl_context_touch() TO authenticated;
GRANT ALL ON FUNCTION public.vpl_context_touch() TO service_role;


--
-- Name: FUNCTION vpl_delete_is_the_owners(); Type: ACL; Schema: public; Owner: postgres
--

GRANT ALL ON FUNCTION public.vpl_delete_is_the_owners() TO anon;
GRANT ALL ON FUNCTION public.vpl_delete_is_the_owners() TO authenticated;
GRANT ALL ON FUNCTION public.vpl_delete_is_the_owners() TO service_role;


--
-- Name: FUNCTION vpl_delete_my_account(); Type: ACL; Schema: public; Owner: postgres
--

REVOKE ALL ON FUNCTION public.vpl_delete_my_account() FROM PUBLIC;
GRANT ALL ON FUNCTION public.vpl_delete_my_account() TO anon;
GRANT ALL ON FUNCTION public.vpl_delete_my_account() TO authenticated;
GRANT ALL ON FUNCTION public.vpl_delete_my_account() TO service_role;


--
-- Name: FUNCTION vpl_owner_is_not_a_field(); Type: ACL; Schema: public; Owner: postgres
--

GRANT ALL ON FUNCTION public.vpl_owner_is_not_a_field() TO anon;
GRANT ALL ON FUNCTION public.vpl_owner_is_not_a_field() TO authenticated;
GRANT ALL ON FUNCTION public.vpl_owner_is_not_a_field() TO service_role;


--
-- Name: FUNCTION vpl_prefix_check(); Type: ACL; Schema: public; Owner: postgres
--

REVOKE ALL ON FUNCTION public.vpl_prefix_check() FROM PUBLIC;
GRANT ALL ON FUNCTION public.vpl_prefix_check() TO anon;
GRANT ALL ON FUNCTION public.vpl_prefix_check() TO authenticated;
GRANT ALL ON FUNCTION public.vpl_prefix_check() TO service_role;


--
-- Name: FUNCTION vpl_share_guard(); Type: ACL; Schema: public; Owner: postgres
--

REVOKE ALL ON FUNCTION public.vpl_share_guard() FROM PUBLIC;
GRANT ALL ON FUNCTION public.vpl_share_guard() TO anon;
GRANT ALL ON FUNCTION public.vpl_share_guard() TO authenticated;
GRANT ALL ON FUNCTION public.vpl_share_guard() TO service_role;


--
-- Name: FUNCTION vr_can_edit(project uuid); Type: ACL; Schema: public; Owner: postgres
--

REVOKE ALL ON FUNCTION public.vr_can_edit(project uuid) FROM PUBLIC;
GRANT ALL ON FUNCTION public.vr_can_edit(project uuid) TO anon;
GRANT ALL ON FUNCTION public.vr_can_edit(project uuid) TO authenticated;
GRANT ALL ON FUNCTION public.vr_can_edit(project uuid) TO service_role;


--
-- Name: FUNCTION vr_can_read(project uuid); Type: ACL; Schema: public; Owner: postgres
--

REVOKE ALL ON FUNCTION public.vr_can_read(project uuid) FROM PUBLIC;
GRANT ALL ON FUNCTION public.vr_can_read(project uuid) TO anon;
GRANT ALL ON FUNCTION public.vr_can_read(project uuid) TO authenticated;
GRANT ALL ON FUNCTION public.vr_can_read(project uuid) TO service_role;


--
-- Name: FUNCTION vr_decisions_are_the_owners(); Type: ACL; Schema: public; Owner: postgres
--

GRANT ALL ON FUNCTION public.vr_decisions_are_the_owners() TO anon;
GRANT ALL ON FUNCTION public.vr_decisions_are_the_owners() TO authenticated;
GRANT ALL ON FUNCTION public.vr_decisions_are_the_owners() TO service_role;


--
-- Name: FUNCTION vr_log_row_change(); Type: ACL; Schema: public; Owner: postgres
--

GRANT ALL ON FUNCTION public.vr_log_row_change() TO anon;
GRANT ALL ON FUNCTION public.vr_log_row_change() TO authenticated;
GRANT ALL ON FUNCTION public.vr_log_row_change() TO service_role;


--
-- Name: FUNCTION vr_path_project(object_name text); Type: ACL; Schema: public; Owner: postgres
--

REVOKE ALL ON FUNCTION public.vr_path_project(object_name text) FROM PUBLIC;
GRANT ALL ON FUNCTION public.vr_path_project(object_name text) TO anon;
GRANT ALL ON FUNCTION public.vr_path_project(object_name text) TO authenticated;
GRANT ALL ON FUNCTION public.vr_path_project(object_name text) TO service_role;


--
-- Name: FUNCTION vr_read_share(p_code text); Type: ACL; Schema: public; Owner: postgres
--

REVOKE ALL ON FUNCTION public.vr_read_share(p_code text) FROM PUBLIC;
GRANT ALL ON FUNCTION public.vr_read_share(p_code text) TO anon;
GRANT ALL ON FUNCTION public.vr_read_share(p_code text) TO authenticated;
GRANT ALL ON FUNCTION public.vr_read_share(p_code text) TO service_role;


--
-- Name: FUNCTION vr_ref_for(); Type: ACL; Schema: public; Owner: postgres
--

GRANT ALL ON FUNCTION public.vr_ref_for() TO anon;
GRANT ALL ON FUNCTION public.vr_ref_for() TO authenticated;
GRANT ALL ON FUNCTION public.vr_ref_for() TO service_role;


--
-- Name: FUNCTION vr_seed_vocab(); Type: ACL; Schema: public; Owner: postgres
--

GRANT ALL ON FUNCTION public.vr_seed_vocab() TO anon;
GRANT ALL ON FUNCTION public.vr_seed_vocab() TO authenticated;
GRANT ALL ON FUNCTION public.vr_seed_vocab() TO service_role;


--
-- Name: FUNCTION vr_share_bin(p_target uuid, p_binned boolean); Type: ACL; Schema: public; Owner: postgres
--

REVOKE ALL ON FUNCTION public.vr_share_bin(p_target uuid, p_binned boolean) FROM PUBLIC;
GRANT ALL ON FUNCTION public.vr_share_bin(p_target uuid, p_binned boolean) TO anon;
GRANT ALL ON FUNCTION public.vr_share_bin(p_target uuid, p_binned boolean) TO authenticated;
GRANT ALL ON FUNCTION public.vr_share_bin(p_target uuid, p_binned boolean) TO service_role;


--
-- Name: FUNCTION vr_share_role(project uuid, viewer_email text); Type: ACL; Schema: public; Owner: postgres
--

REVOKE ALL ON FUNCTION public.vr_share_role(project uuid, viewer_email text) FROM PUBLIC;
GRANT ALL ON FUNCTION public.vr_share_role(project uuid, viewer_email text) TO anon;
GRANT ALL ON FUNCTION public.vr_share_role(project uuid, viewer_email text) TO authenticated;
GRANT ALL ON FUNCTION public.vr_share_role(project uuid, viewer_email text) TO service_role;


--
-- Name: FUNCTION vr_themes_two_levels(); Type: ACL; Schema: public; Owner: postgres
--

GRANT ALL ON FUNCTION public.vr_themes_two_levels() TO anon;
GRANT ALL ON FUNCTION public.vr_themes_two_levels() TO authenticated;
GRANT ALL ON FUNCTION public.vr_themes_two_levels() TO service_role;


--
-- Name: FUNCTION vz_decisions_are_the_owners(); Type: ACL; Schema: public; Owner: postgres
--

GRANT ALL ON FUNCTION public.vz_decisions_are_the_owners() TO anon;
GRANT ALL ON FUNCTION public.vz_decisions_are_the_owners() TO authenticated;
GRANT ALL ON FUNCTION public.vz_decisions_are_the_owners() TO service_role;


--
-- Name: FUNCTION vz_read_public(p_code text, p_key text); Type: ACL; Schema: public; Owner: postgres
--

REVOKE ALL ON FUNCTION public.vz_read_public(p_code text, p_key text) FROM PUBLIC;
GRANT ALL ON FUNCTION public.vz_read_public(p_code text, p_key text) TO anon;
GRANT ALL ON FUNCTION public.vz_read_public(p_code text, p_key text) TO authenticated;
GRANT ALL ON FUNCTION public.vz_read_public(p_code text, p_key text) TO service_role;


--
-- Name: FUNCTION vz_read_share(p_code text); Type: ACL; Schema: public; Owner: postgres
--

REVOKE ALL ON FUNCTION public.vz_read_share(p_code text) FROM PUBLIC;
GRANT ALL ON FUNCTION public.vz_read_share(p_code text) TO anon;
GRANT ALL ON FUNCTION public.vz_read_share(p_code text) TO authenticated;
GRANT ALL ON FUNCTION public.vz_read_share(p_code text) TO service_role;


--
-- Name: FUNCTION vz_share_bin(p_target uuid, p_binned boolean); Type: ACL; Schema: public; Owner: postgres
--

REVOKE ALL ON FUNCTION public.vz_share_bin(p_target uuid, p_binned boolean) FROM PUBLIC;
GRANT ALL ON FUNCTION public.vz_share_bin(p_target uuid, p_binned boolean) TO anon;
GRANT ALL ON FUNCTION public.vz_share_bin(p_target uuid, p_binned boolean) TO authenticated;
GRANT ALL ON FUNCTION public.vz_share_bin(p_target uuid, p_binned boolean) TO service_role;


--
-- Name: FUNCTION vz_share_role(project uuid, viewer_email text); Type: ACL; Schema: public; Owner: postgres
--

REVOKE ALL ON FUNCTION public.vz_share_role(project uuid, viewer_email text) FROM PUBLIC;
GRANT ALL ON FUNCTION public.vz_share_role(project uuid, viewer_email text) TO anon;
GRANT ALL ON FUNCTION public.vz_share_role(project uuid, viewer_email text) TO authenticated;
GRANT ALL ON FUNCTION public.vz_share_role(project uuid, viewer_email text) TO service_role;


--
-- Name: TABLE chat_channels; Type: ACL; Schema: public; Owner: postgres
--

GRANT SELECT,INSERT,REFERENCES,DELETE,TRIGGER,TRUNCATE,UPDATE ON TABLE public.chat_channels TO anon;
GRANT SELECT,INSERT,REFERENCES,DELETE,TRIGGER,TRUNCATE,UPDATE ON TABLE public.chat_channels TO authenticated;
GRANT SELECT,INSERT,REFERENCES,DELETE,TRIGGER,TRUNCATE,UPDATE ON TABLE public.chat_channels TO service_role;


--
-- Name: TABLE chat_embeddings; Type: ACL; Schema: public; Owner: postgres
--

GRANT SELECT,INSERT,REFERENCES,DELETE,TRIGGER,TRUNCATE,UPDATE ON TABLE public.chat_embeddings TO anon;
GRANT SELECT,INSERT,REFERENCES,DELETE,TRIGGER,TRUNCATE,UPDATE ON TABLE public.chat_embeddings TO authenticated;
GRANT SELECT,INSERT,REFERENCES,DELETE,TRIGGER,TRUNCATE,UPDATE ON TABLE public.chat_embeddings TO service_role;


--
-- Name: TABLE chat_messages; Type: ACL; Schema: public; Owner: postgres
--

GRANT SELECT,INSERT,REFERENCES,DELETE,TRIGGER,TRUNCATE,UPDATE ON TABLE public.chat_messages TO anon;
GRANT SELECT,INSERT,REFERENCES,DELETE,TRIGGER,TRUNCATE,UPDATE ON TABLE public.chat_messages TO authenticated;
GRANT SELECT,INSERT,REFERENCES,DELETE,TRIGGER,TRUNCATE,UPDATE ON TABLE public.chat_messages TO service_role;


--
-- Name: TABLE chat_envelope; Type: ACL; Schema: public; Owner: postgres
--

GRANT SELECT,INSERT,REFERENCES,DELETE,TRIGGER,TRUNCATE,UPDATE ON TABLE public.chat_envelope TO anon;
GRANT SELECT,INSERT,REFERENCES,DELETE,TRIGGER,TRUNCATE,UPDATE ON TABLE public.chat_envelope TO authenticated;
GRANT SELECT,INSERT,REFERENCES,DELETE,TRIGGER,TRUNCATE,UPDATE ON TABLE public.chat_envelope TO service_role;


--
-- Name: TABLE chat_members; Type: ACL; Schema: public; Owner: postgres
--

GRANT SELECT,INSERT,REFERENCES,DELETE,TRIGGER,TRUNCATE,UPDATE ON TABLE public.chat_members TO anon;
GRANT SELECT,INSERT,REFERENCES,DELETE,TRIGGER,TRUNCATE,UPDATE ON TABLE public.chat_members TO authenticated;
GRANT SELECT,INSERT,REFERENCES,DELETE,TRIGGER,TRUNCATE,UPDATE ON TABLE public.chat_members TO service_role;


--
-- Name: TABLE chat_minutes; Type: ACL; Schema: public; Owner: postgres
--

GRANT SELECT,INSERT,REFERENCES,DELETE,TRIGGER,TRUNCATE,UPDATE ON TABLE public.chat_minutes TO anon;
GRANT SELECT,INSERT,REFERENCES,DELETE,TRIGGER,TRUNCATE,UPDATE ON TABLE public.chat_minutes TO authenticated;
GRANT SELECT,INSERT,REFERENCES,DELETE,TRIGGER,TRUNCATE,UPDATE ON TABLE public.chat_minutes TO service_role;


--
-- Name: TABLE chat_reads; Type: ACL; Schema: public; Owner: postgres
--

GRANT SELECT,INSERT,REFERENCES,DELETE,TRIGGER,TRUNCATE,UPDATE ON TABLE public.chat_reads TO anon;
GRANT SELECT,INSERT,REFERENCES,DELETE,TRIGGER,TRUNCATE,UPDATE ON TABLE public.chat_reads TO authenticated;
GRANT SELECT,INSERT,REFERENCES,DELETE,TRIGGER,TRUNCATE,UPDATE ON TABLE public.chat_reads TO service_role;


--
-- Name: TABLE chat_recording; Type: ACL; Schema: public; Owner: postgres
--

GRANT SELECT,INSERT,REFERENCES,DELETE,TRIGGER,TRUNCATE,UPDATE ON TABLE public.chat_recording TO anon;
GRANT SELECT,INSERT,REFERENCES,DELETE,TRIGGER,TRUNCATE,UPDATE ON TABLE public.chat_recording TO authenticated;
GRANT SELECT,INSERT,REFERENCES,DELETE,TRIGGER,TRUNCATE,UPDATE ON TABLE public.chat_recording TO service_role;


--
-- Name: TABLE chat_recording_spans; Type: ACL; Schema: public; Owner: postgres
--

GRANT SELECT,INSERT,REFERENCES,DELETE,TRIGGER,TRUNCATE,UPDATE ON TABLE public.chat_recording_spans TO anon;
GRANT SELECT,INSERT,REFERENCES,DELETE,TRIGGER,TRUNCATE,UPDATE ON TABLE public.chat_recording_spans TO authenticated;
GRANT SELECT,INSERT,REFERENCES,DELETE,TRIGGER,TRUNCATE,UPDATE ON TABLE public.chat_recording_spans TO service_role;


--
-- Name: TABLE chat_room_projects; Type: ACL; Schema: public; Owner: postgres
--

GRANT SELECT,INSERT,REFERENCES,DELETE,TRIGGER,TRUNCATE,UPDATE ON TABLE public.chat_room_projects TO anon;
GRANT SELECT,INSERT,REFERENCES,DELETE,TRIGGER,TRUNCATE,UPDATE ON TABLE public.chat_room_projects TO authenticated;
GRANT SELECT,INSERT,REFERENCES,DELETE,TRIGGER,TRUNCATE,UPDATE ON TABLE public.chat_room_projects TO service_role;


--
-- Name: TABLE client_layers; Type: ACL; Schema: public; Owner: postgres
--

GRANT SELECT,INSERT,REFERENCES,DELETE,TRIGGER,TRUNCATE,UPDATE ON TABLE public.client_layers TO anon;
GRANT SELECT,INSERT,REFERENCES,DELETE,TRIGGER,TRUNCATE,UPDATE ON TABLE public.client_layers TO authenticated;
GRANT SELECT,INSERT,REFERENCES,DELETE,TRIGGER,TRUNCATE,UPDATE ON TABLE public.client_layers TO service_role;


--
-- Name: TABLE client_members; Type: ACL; Schema: public; Owner: postgres
--

GRANT SELECT,INSERT,REFERENCES,DELETE,TRIGGER,TRUNCATE,UPDATE ON TABLE public.client_members TO anon;
GRANT SELECT,INSERT,REFERENCES,DELETE,TRIGGER,TRUNCATE,UPDATE ON TABLE public.client_members TO authenticated;
GRANT SELECT,INSERT,REFERENCES,DELETE,TRIGGER,TRUNCATE,UPDATE ON TABLE public.client_members TO service_role;


--
-- Name: TABLE client_settings; Type: ACL; Schema: public; Owner: postgres
--

GRANT SELECT,INSERT,REFERENCES,DELETE,TRIGGER,TRUNCATE,UPDATE ON TABLE public.client_settings TO anon;
GRANT SELECT,INSERT,REFERENCES,DELETE,TRIGGER,TRUNCATE,UPDATE ON TABLE public.client_settings TO authenticated;
GRANT SELECT,INSERT,REFERENCES,DELETE,TRIGGER,TRUNCATE,UPDATE ON TABLE public.client_settings TO service_role;


--
-- Name: TABLE clients; Type: ACL; Schema: public; Owner: postgres
--

GRANT SELECT,INSERT,REFERENCES,DELETE,TRIGGER,TRUNCATE,UPDATE ON TABLE public.clients TO anon;
GRANT SELECT,INSERT,REFERENCES,DELETE,TRIGGER,TRUNCATE,UPDATE ON TABLE public.clients TO authenticated;
GRANT SELECT,INSERT,REFERENCES,DELETE,TRIGGER,TRUNCATE,UPDATE ON TABLE public.clients TO service_role;


--
-- Name: TABLE edit_locks; Type: ACL; Schema: public; Owner: postgres
--

GRANT SELECT,INSERT,REFERENCES,DELETE,TRIGGER,TRUNCATE,UPDATE ON TABLE public.edit_locks TO anon;
GRANT SELECT,INSERT,REFERENCES,DELETE,TRIGGER,TRUNCATE,UPDATE ON TABLE public.edit_locks TO authenticated;
GRANT SELECT,INSERT,REFERENCES,DELETE,TRIGGER,TRUNCATE,UPDATE ON TABLE public.edit_locks TO service_role;


--
-- Name: TABLE factory_versions; Type: ACL; Schema: public; Owner: postgres
--

GRANT SELECT,INSERT,REFERENCES,DELETE,TRIGGER,TRUNCATE,UPDATE ON TABLE public.factory_versions TO anon;
GRANT SELECT,INSERT,REFERENCES,DELETE,TRIGGER,TRUNCATE,UPDATE ON TABLE public.factory_versions TO authenticated;
GRANT SELECT,INSERT,REFERENCES,DELETE,TRIGGER,TRUNCATE,UPDATE ON TABLE public.factory_versions TO service_role;


--
-- Name: TABLE posts; Type: ACL; Schema: public; Owner: postgres
--

GRANT SELECT,INSERT,REFERENCES,DELETE,TRIGGER,TRUNCATE,UPDATE ON TABLE public.posts TO anon;
GRANT SELECT,INSERT,REFERENCES,DELETE,TRIGGER,TRUNCATE,UPDATE ON TABLE public.posts TO authenticated;
GRANT SELECT,INSERT,REFERENCES,DELETE,TRIGGER,TRUNCATE,UPDATE ON TABLE public.posts TO service_role;


--
-- Name: TABLE seele_chunks; Type: ACL; Schema: public; Owner: postgres
--

GRANT SELECT,INSERT,REFERENCES,DELETE,TRIGGER,TRUNCATE,UPDATE ON TABLE public.seele_chunks TO anon;
GRANT SELECT,INSERT,REFERENCES,DELETE,TRIGGER,TRUNCATE,UPDATE ON TABLE public.seele_chunks TO authenticated;
GRANT SELECT,INSERT,REFERENCES,DELETE,TRIGGER,TRUNCATE,UPDATE ON TABLE public.seele_chunks TO service_role;


--
-- Name: TABLE seele_edges; Type: ACL; Schema: public; Owner: postgres
--

GRANT SELECT,INSERT,REFERENCES,DELETE,TRIGGER,TRUNCATE,UPDATE ON TABLE public.seele_edges TO anon;
GRANT SELECT,INSERT,REFERENCES,DELETE,TRIGGER,TRUNCATE,UPDATE ON TABLE public.seele_edges TO authenticated;
GRANT SELECT,INSERT,REFERENCES,DELETE,TRIGGER,TRUNCATE,UPDATE ON TABLE public.seele_edges TO service_role;


--
-- Name: TABLE seele_parked; Type: ACL; Schema: public; Owner: postgres
--

GRANT SELECT,INSERT,REFERENCES,DELETE,TRIGGER,TRUNCATE,UPDATE ON TABLE public.seele_parked TO anon;
GRANT SELECT,INSERT,REFERENCES,DELETE,TRIGGER,TRUNCATE,UPDATE ON TABLE public.seele_parked TO authenticated;
GRANT SELECT,INSERT,REFERENCES,DELETE,TRIGGER,TRUNCATE,UPDATE ON TABLE public.seele_parked TO service_role;


--
-- Name: TABLE team_members; Type: ACL; Schema: public; Owner: postgres
--

GRANT SELECT,INSERT,REFERENCES,DELETE,TRIGGER,TRUNCATE,UPDATE ON TABLE public.team_members TO anon;
GRANT SELECT,INSERT,REFERENCES,DELETE,TRIGGER,TRUNCATE,UPDATE ON TABLE public.team_members TO authenticated;
GRANT SELECT,INSERT,REFERENCES,DELETE,TRIGGER,TRUNCATE,UPDATE ON TABLE public.team_members TO service_role;


--
-- Name: TABLE user_roles; Type: ACL; Schema: public; Owner: postgres
--

GRANT SELECT,INSERT,REFERENCES,DELETE,TRIGGER,TRUNCATE,UPDATE ON TABLE public.user_roles TO anon;
GRANT SELECT,INSERT,REFERENCES,DELETE,TRIGGER,TRUNCATE,UPDATE ON TABLE public.user_roles TO authenticated;
GRANT SELECT,INSERT,REFERENCES,DELETE,TRIGGER,TRUNCATE,UPDATE ON TABLE public.user_roles TO service_role;


--
-- Name: TABLE user_settings; Type: ACL; Schema: public; Owner: postgres
--

GRANT SELECT,INSERT,REFERENCES,DELETE,TRIGGER,TRUNCATE,UPDATE ON TABLE public.user_settings TO anon;
GRANT SELECT,INSERT,REFERENCES,DELETE,TRIGGER,TRUNCATE,UPDATE ON TABLE public.user_settings TO authenticated;
GRANT SELECT,INSERT,REFERENCES,DELETE,TRIGGER,TRUNCATE,UPDATE ON TABLE public.user_settings TO service_role;


--
-- Name: TABLE va_artifacts; Type: ACL; Schema: public; Owner: postgres
--

GRANT SELECT,INSERT,REFERENCES,DELETE,TRIGGER,TRUNCATE,UPDATE ON TABLE public.va_artifacts TO anon;
GRANT SELECT,INSERT,REFERENCES,DELETE,TRIGGER,TRUNCATE,UPDATE ON TABLE public.va_artifacts TO authenticated;
GRANT SELECT,INSERT,REFERENCES,DELETE,TRIGGER,TRUNCATE,UPDATE ON TABLE public.va_artifacts TO service_role;


--
-- Name: TABLE va_jobs; Type: ACL; Schema: public; Owner: postgres
--

GRANT SELECT,INSERT,REFERENCES,DELETE,TRIGGER,TRUNCATE,UPDATE ON TABLE public.va_jobs TO anon;
GRANT SELECT,INSERT,REFERENCES,DELETE,TRIGGER,TRUNCATE,UPDATE ON TABLE public.va_jobs TO authenticated;
GRANT SELECT,INSERT,REFERENCES,DELETE,TRIGGER,TRUNCATE,UPDATE ON TABLE public.va_jobs TO service_role;


--
-- Name: TABLE va_outputs; Type: ACL; Schema: public; Owner: postgres
--

GRANT SELECT,INSERT,REFERENCES,DELETE,TRIGGER,TRUNCATE,UPDATE ON TABLE public.va_outputs TO anon;
GRANT SELECT,INSERT,REFERENCES,DELETE,TRIGGER,TRUNCATE,UPDATE ON TABLE public.va_outputs TO authenticated;
GRANT SELECT,INSERT,REFERENCES,DELETE,TRIGGER,TRUNCATE,UPDATE ON TABLE public.va_outputs TO service_role;


--
-- Name: TABLE va_projects; Type: ACL; Schema: public; Owner: postgres
--

GRANT SELECT,INSERT,REFERENCES,DELETE,TRIGGER,TRUNCATE,UPDATE ON TABLE public.va_projects TO anon;
GRANT SELECT,INSERT,REFERENCES,DELETE,TRIGGER,TRUNCATE,UPDATE ON TABLE public.va_projects TO authenticated;
GRANT SELECT,INSERT,REFERENCES,DELETE,TRIGGER,TRUNCATE,UPDATE ON TABLE public.va_projects TO service_role;


--
-- Name: TABLE va_runs; Type: ACL; Schema: public; Owner: postgres
--

GRANT SELECT,INSERT,REFERENCES,DELETE,TRIGGER,TRUNCATE,UPDATE ON TABLE public.va_runs TO anon;
GRANT SELECT,INSERT,REFERENCES,DELETE,TRIGGER,TRUNCATE,UPDATE ON TABLE public.va_runs TO authenticated;
GRANT SELECT,INSERT,REFERENCES,DELETE,TRIGGER,TRUNCATE,UPDATE ON TABLE public.va_runs TO service_role;


--
-- Name: TABLE va_shares; Type: ACL; Schema: public; Owner: postgres
--

GRANT SELECT,INSERT,REFERENCES,DELETE,TRIGGER,TRUNCATE,UPDATE ON TABLE public.va_shares TO anon;
GRANT SELECT,INSERT,REFERENCES,DELETE,TRIGGER,TRUNCATE,UPDATE ON TABLE public.va_shares TO authenticated;
GRANT SELECT,INSERT,REFERENCES,DELETE,TRIGGER,TRUNCATE,UPDATE ON TABLE public.va_shares TO service_role;


--
-- Name: TABLE va_templates; Type: ACL; Schema: public; Owner: postgres
--

GRANT SELECT,INSERT,REFERENCES,DELETE,TRIGGER,TRUNCATE,UPDATE ON TABLE public.va_templates TO anon;
GRANT SELECT,INSERT,REFERENCES,DELETE,TRIGGER,TRUNCATE,UPDATE ON TABLE public.va_templates TO authenticated;
GRANT SELECT,INSERT,REFERENCES,DELETE,TRIGGER,TRUNCATE,UPDATE ON TABLE public.va_templates TO service_role;


--
-- Name: TABLE vc_artifacts; Type: ACL; Schema: public; Owner: postgres
--

GRANT SELECT,INSERT,REFERENCES,DELETE,TRIGGER,TRUNCATE,UPDATE ON TABLE public.vc_artifacts TO anon;
GRANT SELECT,INSERT,REFERENCES,DELETE,TRIGGER,TRUNCATE,UPDATE ON TABLE public.vc_artifacts TO authenticated;
GRANT SELECT,INSERT,REFERENCES,DELETE,TRIGGER,TRUNCATE,UPDATE ON TABLE public.vc_artifacts TO service_role;


--
-- Name: TABLE vc_outputs; Type: ACL; Schema: public; Owner: postgres
--

GRANT SELECT,INSERT,REFERENCES,DELETE,TRIGGER,TRUNCATE,UPDATE ON TABLE public.vc_outputs TO anon;
GRANT SELECT,INSERT,REFERENCES,DELETE,TRIGGER,TRUNCATE,UPDATE ON TABLE public.vc_outputs TO authenticated;
GRANT SELECT,INSERT,REFERENCES,DELETE,TRIGGER,TRUNCATE,UPDATE ON TABLE public.vc_outputs TO service_role;


--
-- Name: TABLE vc_projects; Type: ACL; Schema: public; Owner: postgres
--

GRANT SELECT,INSERT,REFERENCES,DELETE,TRIGGER,TRUNCATE,UPDATE ON TABLE public.vc_projects TO anon;
GRANT SELECT,INSERT,REFERENCES,DELETE,TRIGGER,TRUNCATE,UPDATE ON TABLE public.vc_projects TO authenticated;
GRANT SELECT,INSERT,REFERENCES,DELETE,TRIGGER,TRUNCATE,UPDATE ON TABLE public.vc_projects TO service_role;


--
-- Name: TABLE vc_runs; Type: ACL; Schema: public; Owner: postgres
--

GRANT SELECT,INSERT,REFERENCES,DELETE,TRIGGER,TRUNCATE,UPDATE ON TABLE public.vc_runs TO anon;
GRANT SELECT,INSERT,REFERENCES,DELETE,TRIGGER,TRUNCATE,UPDATE ON TABLE public.vc_runs TO authenticated;
GRANT SELECT,INSERT,REFERENCES,DELETE,TRIGGER,TRUNCATE,UPDATE ON TABLE public.vc_runs TO service_role;


--
-- Name: TABLE vc_shares; Type: ACL; Schema: public; Owner: postgres
--

GRANT SELECT,INSERT,REFERENCES,DELETE,TRIGGER,TRUNCATE,UPDATE ON TABLE public.vc_shares TO anon;
GRANT SELECT,INSERT,REFERENCES,DELETE,TRIGGER,TRUNCATE,UPDATE ON TABLE public.vc_shares TO authenticated;
GRANT SELECT,INSERT,REFERENCES,DELETE,TRIGGER,TRUNCATE,UPDATE ON TABLE public.vc_shares TO service_role;


--
-- Name: TABLE vc_standards; Type: ACL; Schema: public; Owner: postgres
--

GRANT SELECT,INSERT,REFERENCES,DELETE,TRIGGER,TRUNCATE,UPDATE ON TABLE public.vc_standards TO anon;
GRANT SELECT,INSERT,REFERENCES,DELETE,TRIGGER,TRUNCATE,UPDATE ON TABLE public.vc_standards TO authenticated;
GRANT SELECT,INSERT,REFERENCES,DELETE,TRIGGER,TRUNCATE,UPDATE ON TABLE public.vc_standards TO service_role;


--
-- Name: TABLE vc_targets; Type: ACL; Schema: public; Owner: postgres
--

GRANT SELECT,INSERT,REFERENCES,DELETE,TRIGGER,TRUNCATE,UPDATE ON TABLE public.vc_targets TO anon;
GRANT SELECT,INSERT,REFERENCES,DELETE,TRIGGER,TRUNCATE,UPDATE ON TABLE public.vc_targets TO authenticated;
GRANT SELECT,INSERT,REFERENCES,DELETE,TRIGGER,TRUNCATE,UPDATE ON TABLE public.vc_targets TO service_role;


--
-- Name: TABLE vd_artifacts; Type: ACL; Schema: public; Owner: postgres
--

GRANT SELECT,INSERT,REFERENCES,DELETE,TRIGGER,TRUNCATE,UPDATE ON TABLE public.vd_artifacts TO anon;
GRANT SELECT,INSERT,REFERENCES,DELETE,TRIGGER,TRUNCATE,UPDATE ON TABLE public.vd_artifacts TO authenticated;
GRANT SELECT,INSERT,REFERENCES,DELETE,TRIGGER,TRUNCATE,UPDATE ON TABLE public.vd_artifacts TO service_role;


--
-- Name: TABLE vd_outputs; Type: ACL; Schema: public; Owner: postgres
--

GRANT SELECT,INSERT,REFERENCES,DELETE,TRIGGER,TRUNCATE,UPDATE ON TABLE public.vd_outputs TO anon;
GRANT SELECT,INSERT,REFERENCES,DELETE,TRIGGER,TRUNCATE,UPDATE ON TABLE public.vd_outputs TO authenticated;
GRANT SELECT,INSERT,REFERENCES,DELETE,TRIGGER,TRUNCATE,UPDATE ON TABLE public.vd_outputs TO service_role;


--
-- Name: TABLE vd_projects; Type: ACL; Schema: public; Owner: postgres
--

GRANT SELECT,INSERT,REFERENCES,DELETE,TRIGGER,TRUNCATE,UPDATE ON TABLE public.vd_projects TO anon;
GRANT SELECT,INSERT,REFERENCES,DELETE,TRIGGER,TRUNCATE,UPDATE ON TABLE public.vd_projects TO authenticated;
GRANT SELECT,INSERT,REFERENCES,DELETE,TRIGGER,TRUNCATE,UPDATE ON TABLE public.vd_projects TO service_role;


--
-- Name: TABLE vd_runs; Type: ACL; Schema: public; Owner: postgres
--

GRANT SELECT,INSERT,REFERENCES,DELETE,TRIGGER,TRUNCATE,UPDATE ON TABLE public.vd_runs TO anon;
GRANT SELECT,INSERT,REFERENCES,DELETE,TRIGGER,TRUNCATE,UPDATE ON TABLE public.vd_runs TO authenticated;
GRANT SELECT,INSERT,REFERENCES,DELETE,TRIGGER,TRUNCATE,UPDATE ON TABLE public.vd_runs TO service_role;


--
-- Name: TABLE vd_shares; Type: ACL; Schema: public; Owner: postgres
--

GRANT SELECT,INSERT,REFERENCES,DELETE,TRIGGER,TRUNCATE,UPDATE ON TABLE public.vd_shares TO anon;
GRANT SELECT,INSERT,REFERENCES,DELETE,TRIGGER,TRUNCATE,UPDATE ON TABLE public.vd_shares TO authenticated;
GRANT SELECT,INSERT,REFERENCES,DELETE,TRIGGER,TRUNCATE,UPDATE ON TABLE public.vd_shares TO service_role;


--
-- Name: TABLE vf_nodes; Type: ACL; Schema: public; Owner: postgres
--

GRANT SELECT,INSERT,REFERENCES,DELETE,TRIGGER,TRUNCATE,UPDATE ON TABLE public.vf_nodes TO anon;
GRANT SELECT,INSERT,REFERENCES,DELETE,TRIGGER,TRUNCATE,UPDATE ON TABLE public.vf_nodes TO authenticated;
GRANT SELECT,INSERT,REFERENCES,DELETE,TRIGGER,TRUNCATE,UPDATE ON TABLE public.vf_nodes TO service_role;


--
-- Name: TABLE vf_shares; Type: ACL; Schema: public; Owner: postgres
--

GRANT SELECT,INSERT,REFERENCES,DELETE,TRIGGER,TRUNCATE,UPDATE ON TABLE public.vf_shares TO anon;
GRANT SELECT,INSERT,REFERENCES,DELETE,TRIGGER,TRUNCATE,UPDATE ON TABLE public.vf_shares TO authenticated;
GRANT SELECT,INSERT,REFERENCES,DELETE,TRIGGER,TRUNCATE,UPDATE ON TABLE public.vf_shares TO service_role;


--
-- Name: TABLE vi_ideas; Type: ACL; Schema: public; Owner: postgres
--

GRANT SELECT,INSERT,REFERENCES,DELETE,TRIGGER,TRUNCATE,UPDATE ON TABLE public.vi_ideas TO anon;
GRANT SELECT,INSERT,REFERENCES,DELETE,TRIGGER,TRUNCATE,UPDATE ON TABLE public.vi_ideas TO authenticated;
GRANT SELECT,INSERT,REFERENCES,DELETE,TRIGGER,TRUNCATE,UPDATE ON TABLE public.vi_ideas TO service_role;


--
-- Name: TABLE vi_projects; Type: ACL; Schema: public; Owner: postgres
--

GRANT SELECT,INSERT,REFERENCES,DELETE,TRIGGER,TRUNCATE,UPDATE ON TABLE public.vi_projects TO anon;
GRANT SELECT,INSERT,REFERENCES,DELETE,TRIGGER,TRUNCATE,UPDATE ON TABLE public.vi_projects TO authenticated;
GRANT SELECT,INSERT,REFERENCES,DELETE,TRIGGER,TRUNCATE,UPDATE ON TABLE public.vi_projects TO service_role;


--
-- Name: TABLE vi_shares; Type: ACL; Schema: public; Owner: postgres
--

GRANT SELECT,INSERT,REFERENCES,DELETE,TRIGGER,TRUNCATE,UPDATE ON TABLE public.vi_shares TO anon;
GRANT SELECT,INSERT,REFERENCES,DELETE,TRIGGER,TRUNCATE,UPDATE ON TABLE public.vi_shares TO authenticated;
GRANT SELECT,INSERT,REFERENCES,DELETE,TRIGGER,TRUNCATE,UPDATE ON TABLE public.vi_shares TO service_role;


--
-- Name: TABLE vn_notes; Type: ACL; Schema: public; Owner: postgres
--

GRANT SELECT,INSERT,REFERENCES,DELETE,TRIGGER,TRUNCATE,UPDATE ON TABLE public.vn_notes TO anon;
GRANT SELECT,INSERT,REFERENCES,DELETE,TRIGGER,TRUNCATE,UPDATE ON TABLE public.vn_notes TO authenticated;
GRANT SELECT,INSERT,REFERENCES,DELETE,TRIGGER,TRUNCATE,UPDATE ON TABLE public.vn_notes TO service_role;


--
-- Name: COLUMN vn_notes.title; Type: ACL; Schema: public; Owner: postgres
--

GRANT UPDATE(title) ON TABLE public.vn_notes TO authenticated;


--
-- Name: COLUMN vn_notes.body; Type: ACL; Schema: public; Owner: postgres
--

GRANT UPDATE(body) ON TABLE public.vn_notes TO authenticated;


--
-- Name: COLUMN vn_notes.tags; Type: ACL; Schema: public; Owner: postgres
--

GRANT UPDATE(tags) ON TABLE public.vn_notes TO authenticated;


--
-- Name: COLUMN vn_notes.parent_id; Type: ACL; Schema: public; Owner: postgres
--

GRANT UPDATE(parent_id) ON TABLE public.vn_notes TO authenticated;


--
-- Name: COLUMN vn_notes.deleted_at; Type: ACL; Schema: public; Owner: postgres
--

GRANT UPDATE(deleted_at) ON TABLE public.vn_notes TO authenticated;


--
-- Name: COLUMN vn_notes."position"; Type: ACL; Schema: public; Owner: postgres
--

GRANT UPDATE("position") ON TABLE public.vn_notes TO authenticated;


--
-- Name: TABLE vn_shares; Type: ACL; Schema: public; Owner: postgres
--

GRANT SELECT,INSERT,REFERENCES,DELETE,TRIGGER,TRUNCATE,UPDATE ON TABLE public.vn_shares TO anon;
GRANT SELECT,INSERT,REFERENCES,DELETE,TRIGGER,TRUNCATE,UPDATE ON TABLE public.vn_shares TO authenticated;
GRANT SELECT,INSERT,REFERENCES,DELETE,TRIGGER,TRUNCATE,UPDATE ON TABLE public.vn_shares TO service_role;


--
-- Name: TABLE vp_charges; Type: ACL; Schema: public; Owner: postgres
--

GRANT SELECT,INSERT,REFERENCES,DELETE,TRIGGER,TRUNCATE,UPDATE ON TABLE public.vp_charges TO anon;
GRANT SELECT,INSERT,REFERENCES,DELETE,TRIGGER,TRUNCATE,UPDATE ON TABLE public.vp_charges TO authenticated;
GRANT SELECT,INSERT,REFERENCES,DELETE,TRIGGER,TRUNCATE,UPDATE ON TABLE public.vp_charges TO service_role;


--
-- Name: TABLE vp_codes; Type: ACL; Schema: public; Owner: postgres
--

GRANT SELECT,INSERT,REFERENCES,DELETE,TRIGGER,TRUNCATE,UPDATE ON TABLE public.vp_codes TO anon;
GRANT SELECT,INSERT,REFERENCES,DELETE,TRIGGER,TRUNCATE,UPDATE ON TABLE public.vp_codes TO authenticated;
GRANT SELECT,INSERT,REFERENCES,DELETE,TRIGGER,TRUNCATE,UPDATE ON TABLE public.vp_codes TO service_role;


--
-- Name: TABLE vp_keys; Type: ACL; Schema: public; Owner: postgres
--

GRANT SELECT,INSERT,REFERENCES,DELETE,TRIGGER,TRUNCATE,UPDATE ON TABLE public.vp_keys TO anon;
GRANT SELECT,INSERT,REFERENCES,DELETE,TRIGGER,TRUNCATE,UPDATE ON TABLE public.vp_keys TO authenticated;
GRANT SELECT,INSERT,REFERENCES,DELETE,TRIGGER,TRUNCATE,UPDATE ON TABLE public.vp_keys TO service_role;


--
-- Name: COLUMN vp_keys.id; Type: ACL; Schema: public; Owner: postgres
--

GRANT SELECT(id) ON TABLE public.vp_keys TO authenticated;


--
-- Name: COLUMN vp_keys.code_id; Type: ACL; Schema: public; Owner: postgres
--

GRANT SELECT(code_id) ON TABLE public.vp_keys TO authenticated;


--
-- Name: COLUMN vp_keys.holder_id; Type: ACL; Schema: public; Owner: postgres
--

GRANT SELECT(holder_id) ON TABLE public.vp_keys TO authenticated;


--
-- Name: COLUMN vp_keys.label; Type: ACL; Schema: public; Owner: postgres
--

GRANT SELECT(label) ON TABLE public.vp_keys TO authenticated;


--
-- Name: COLUMN vp_keys.credits_left; Type: ACL; Schema: public; Owner: postgres
--

GRANT SELECT(credits_left) ON TABLE public.vp_keys TO authenticated;


--
-- Name: COLUMN vp_keys.valid_until; Type: ACL; Schema: public; Owner: postgres
--

GRANT SELECT(valid_until) ON TABLE public.vp_keys TO authenticated;


--
-- Name: COLUMN vp_keys.calls; Type: ACL; Schema: public; Owner: postgres
--

GRANT SELECT(calls) ON TABLE public.vp_keys TO authenticated;


--
-- Name: COLUMN vp_keys.revoked; Type: ACL; Schema: public; Owner: postgres
--

GRANT SELECT(revoked) ON TABLE public.vp_keys TO authenticated;


--
-- Name: COLUMN vp_keys.created_at; Type: ACL; Schema: public; Owner: postgres
--

GRANT SELECT(created_at) ON TABLE public.vp_keys TO authenticated;


--
-- Name: COLUMN vp_keys.last_used_at; Type: ACL; Schema: public; Owner: postgres
--

GRANT SELECT(last_used_at) ON TABLE public.vp_keys TO authenticated;


--
-- Name: TABLE vpl_ai; Type: ACL; Schema: public; Owner: postgres
--

GRANT SELECT,INSERT,REFERENCES,DELETE,TRIGGER,TRUNCATE,UPDATE ON TABLE public.vpl_ai TO anon;
GRANT SELECT,INSERT,REFERENCES,DELETE,TRIGGER,TRUNCATE,UPDATE ON TABLE public.vpl_ai TO authenticated;
GRANT SELECT,INSERT,REFERENCES,DELETE,TRIGGER,TRUNCATE,UPDATE ON TABLE public.vpl_ai TO service_role;


--
-- Name: TABLE vpl_context; Type: ACL; Schema: public; Owner: postgres
--

GRANT SELECT,INSERT,REFERENCES,DELETE,TRIGGER,TRUNCATE,UPDATE ON TABLE public.vpl_context TO anon;
GRANT SELECT,INSERT,REFERENCES,DELETE,TRIGGER,TRUNCATE,UPDATE ON TABLE public.vpl_context TO authenticated;
GRANT SELECT,INSERT,REFERENCES,DELETE,TRIGGER,TRUNCATE,UPDATE ON TABLE public.vpl_context TO service_role;


--
-- Name: TABLE vpl_notices; Type: ACL; Schema: public; Owner: postgres
--

GRANT SELECT,INSERT,REFERENCES,DELETE,TRIGGER,TRUNCATE,UPDATE ON TABLE public.vpl_notices TO anon;
GRANT SELECT,INSERT,REFERENCES,DELETE,TRIGGER,TRUNCATE,UPDATE ON TABLE public.vpl_notices TO authenticated;
GRANT SELECT,INSERT,REFERENCES,DELETE,TRIGGER,TRUNCATE,UPDATE ON TABLE public.vpl_notices TO service_role;


--
-- Name: TABLE vpl_templates; Type: ACL; Schema: public; Owner: postgres
--

GRANT SELECT,INSERT,REFERENCES,DELETE,TRIGGER,TRUNCATE,UPDATE ON TABLE public.vpl_templates TO anon;
GRANT SELECT,INSERT,REFERENCES,DELETE,TRIGGER,TRUNCATE,UPDATE ON TABLE public.vpl_templates TO authenticated;
GRANT SELECT,INSERT,REFERENCES,DELETE,TRIGGER,TRUNCATE,UPDATE ON TABLE public.vpl_templates TO service_role;


--
-- Name: TABLE vr_log; Type: ACL; Schema: public; Owner: postgres
--

GRANT SELECT,INSERT,REFERENCES,DELETE,TRIGGER,TRUNCATE,UPDATE ON TABLE public.vr_log TO anon;
GRANT SELECT,INSERT,REFERENCES,DELETE,TRIGGER,TRUNCATE,UPDATE ON TABLE public.vr_log TO authenticated;
GRANT SELECT,INSERT,REFERENCES,DELETE,TRIGGER,TRUNCATE,UPDATE ON TABLE public.vr_log TO service_role;


--
-- Name: SEQUENCE vr_log_id_seq; Type: ACL; Schema: public; Owner: postgres
--

GRANT ALL ON SEQUENCE public.vr_log_id_seq TO anon;
GRANT ALL ON SEQUENCE public.vr_log_id_seq TO authenticated;
GRANT ALL ON SEQUENCE public.vr_log_id_seq TO service_role;


--
-- Name: TABLE vr_projects; Type: ACL; Schema: public; Owner: postgres
--

GRANT SELECT,INSERT,REFERENCES,DELETE,TRIGGER,TRUNCATE,UPDATE ON TABLE public.vr_projects TO anon;
GRANT SELECT,INSERT,REFERENCES,DELETE,TRIGGER,TRUNCATE,UPDATE ON TABLE public.vr_projects TO authenticated;
GRANT SELECT,INSERT,REFERENCES,DELETE,TRIGGER,TRUNCATE,UPDATE ON TABLE public.vr_projects TO service_role;


--
-- Name: TABLE vr_reqs; Type: ACL; Schema: public; Owner: postgres
--

GRANT SELECT,INSERT,REFERENCES,DELETE,TRIGGER,TRUNCATE,UPDATE ON TABLE public.vr_reqs TO anon;
GRANT SELECT,INSERT,REFERENCES,DELETE,TRIGGER,TRUNCATE,UPDATE ON TABLE public.vr_reqs TO authenticated;
GRANT SELECT,INSERT,REFERENCES,DELETE,TRIGGER,TRUNCATE,UPDATE ON TABLE public.vr_reqs TO service_role;


--
-- Name: TABLE vr_shares; Type: ACL; Schema: public; Owner: postgres
--

GRANT SELECT,INSERT,REFERENCES,DELETE,TRIGGER,TRUNCATE,UPDATE ON TABLE public.vr_shares TO anon;
GRANT SELECT,INSERT,REFERENCES,DELETE,TRIGGER,TRUNCATE,UPDATE ON TABLE public.vr_shares TO authenticated;
GRANT SELECT,INSERT,REFERENCES,DELETE,TRIGGER,TRUNCATE,UPDATE ON TABLE public.vr_shares TO service_role;


--
-- Name: TABLE vr_terms; Type: ACL; Schema: public; Owner: postgres
--

GRANT SELECT,INSERT,REFERENCES,DELETE,TRIGGER,TRUNCATE,UPDATE ON TABLE public.vr_terms TO anon;
GRANT SELECT,INSERT,REFERENCES,DELETE,TRIGGER,TRUNCATE,UPDATE ON TABLE public.vr_terms TO authenticated;
GRANT SELECT,INSERT,REFERENCES,DELETE,TRIGGER,TRUNCATE,UPDATE ON TABLE public.vr_terms TO service_role;


--
-- Name: TABLE vr_themes; Type: ACL; Schema: public; Owner: postgres
--

GRANT SELECT,INSERT,REFERENCES,DELETE,TRIGGER,TRUNCATE,UPDATE ON TABLE public.vr_themes TO anon;
GRANT SELECT,INSERT,REFERENCES,DELETE,TRIGGER,TRUNCATE,UPDATE ON TABLE public.vr_themes TO authenticated;
GRANT SELECT,INSERT,REFERENCES,DELETE,TRIGGER,TRUNCATE,UPDATE ON TABLE public.vr_themes TO service_role;


--
-- Name: TABLE vr_vocab; Type: ACL; Schema: public; Owner: postgres
--

GRANT SELECT,INSERT,REFERENCES,DELETE,TRIGGER,TRUNCATE,UPDATE ON TABLE public.vr_vocab TO anon;
GRANT SELECT,INSERT,REFERENCES,DELETE,TRIGGER,TRUNCATE,UPDATE ON TABLE public.vr_vocab TO authenticated;
GRANT SELECT,INSERT,REFERENCES,DELETE,TRIGGER,TRUNCATE,UPDATE ON TABLE public.vr_vocab TO service_role;


--
-- Name: TABLE vrouter_budgets; Type: ACL; Schema: public; Owner: postgres
--

GRANT SELECT,INSERT,REFERENCES,DELETE,TRIGGER,TRUNCATE,UPDATE ON TABLE public.vrouter_budgets TO anon;
GRANT SELECT,INSERT,REFERENCES,DELETE,TRIGGER,TRUNCATE,UPDATE ON TABLE public.vrouter_budgets TO authenticated;
GRANT SELECT,INSERT,REFERENCES,DELETE,TRIGGER,TRUNCATE,UPDATE ON TABLE public.vrouter_budgets TO service_role;


--
-- Name: TABLE vrouter_calls; Type: ACL; Schema: public; Owner: postgres
--

GRANT SELECT,INSERT,REFERENCES,DELETE,TRIGGER,TRUNCATE,UPDATE ON TABLE public.vrouter_calls TO anon;
GRANT SELECT,INSERT,REFERENCES,DELETE,TRIGGER,TRUNCATE,UPDATE ON TABLE public.vrouter_calls TO authenticated;
GRANT SELECT,INSERT,REFERENCES,DELETE,TRIGGER,TRUNCATE,UPDATE ON TABLE public.vrouter_calls TO service_role;


--
-- Name: TABLE vrouter_client_members; Type: ACL; Schema: public; Owner: postgres
--

GRANT SELECT,INSERT,REFERENCES,DELETE,TRIGGER,TRUNCATE,UPDATE ON TABLE public.vrouter_client_members TO anon;
GRANT SELECT,INSERT,REFERENCES,DELETE,TRIGGER,TRUNCATE,UPDATE ON TABLE public.vrouter_client_members TO authenticated;
GRANT SELECT,INSERT,REFERENCES,DELETE,TRIGGER,TRUNCATE,UPDATE ON TABLE public.vrouter_client_members TO service_role;


--
-- Name: TABLE vrouter_clients; Type: ACL; Schema: public; Owner: postgres
--

GRANT SELECT,INSERT,REFERENCES,DELETE,TRIGGER,TRUNCATE,UPDATE ON TABLE public.vrouter_clients TO anon;
GRANT SELECT,INSERT,REFERENCES,DELETE,TRIGGER,TRUNCATE,UPDATE ON TABLE public.vrouter_clients TO authenticated;
GRANT SELECT,INSERT,REFERENCES,DELETE,TRIGGER,TRUNCATE,UPDATE ON TABLE public.vrouter_clients TO service_role;


--
-- Name: TABLE vz_pairs; Type: ACL; Schema: public; Owner: postgres
--

GRANT SELECT,INSERT,REFERENCES,DELETE,TRIGGER,TRUNCATE,UPDATE ON TABLE public.vz_pairs TO anon;
GRANT SELECT,INSERT,REFERENCES,DELETE,TRIGGER,TRUNCATE,UPDATE ON TABLE public.vz_pairs TO authenticated;
GRANT SELECT,INSERT,REFERENCES,DELETE,TRIGGER,TRUNCATE,UPDATE ON TABLE public.vz_pairs TO service_role;


--
-- Name: TABLE vz_projects; Type: ACL; Schema: public; Owner: postgres
--

GRANT SELECT,INSERT,REFERENCES,DELETE,TRIGGER,TRUNCATE,UPDATE ON TABLE public.vz_projects TO anon;
GRANT SELECT,INSERT,REFERENCES,DELETE,TRIGGER,TRUNCATE,UPDATE ON TABLE public.vz_projects TO authenticated;
GRANT SELECT,INSERT,REFERENCES,DELETE,TRIGGER,TRUNCATE,UPDATE ON TABLE public.vz_projects TO service_role;


--
-- Name: TABLE vz_shares; Type: ACL; Schema: public; Owner: postgres
--

GRANT SELECT,INSERT,REFERENCES,DELETE,TRIGGER,TRUNCATE,UPDATE ON TABLE public.vz_shares TO anon;
GRANT SELECT,INSERT,REFERENCES,DELETE,TRIGGER,TRUNCATE,UPDATE ON TABLE public.vz_shares TO authenticated;
GRANT SELECT,INSERT,REFERENCES,DELETE,TRIGGER,TRUNCATE,UPDATE ON TABLE public.vz_shares TO service_role;


--
-- Name: DEFAULT PRIVILEGES FOR SEQUENCES; Type: DEFAULT ACL; Schema: public; Owner: postgres
--

ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA public GRANT ALL ON SEQUENCES TO postgres;
ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA public GRANT ALL ON SEQUENCES TO anon;
ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA public GRANT ALL ON SEQUENCES TO authenticated;
ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA public GRANT ALL ON SEQUENCES TO service_role;


--
-- Name: DEFAULT PRIVILEGES FOR FUNCTIONS; Type: DEFAULT ACL; Schema: public; Owner: postgres
--

ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA public GRANT ALL ON FUNCTIONS TO postgres;
ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA public GRANT ALL ON FUNCTIONS TO anon;
ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA public GRANT ALL ON FUNCTIONS TO authenticated;
ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA public GRANT ALL ON FUNCTIONS TO service_role;


--
-- Name: DEFAULT PRIVILEGES FOR TABLES; Type: DEFAULT ACL; Schema: public; Owner: postgres
--

ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA public GRANT SELECT,INSERT,REFERENCES,DELETE,TRIGGER,TRUNCATE,UPDATE ON TABLES TO postgres;
ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA public GRANT SELECT,INSERT,REFERENCES,DELETE,TRIGGER,TRUNCATE,UPDATE ON TABLES TO anon;
ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA public GRANT SELECT,INSERT,REFERENCES,DELETE,TRIGGER,TRUNCATE,UPDATE ON TABLES TO authenticated;
ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA public GRANT SELECT,INSERT,REFERENCES,DELETE,TRIGGER,TRUNCATE,UPDATE ON TABLES TO service_role;


--
-- PostgreSQL database dump complete
--


