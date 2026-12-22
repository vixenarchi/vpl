-- INGEST-01: write only the approved, parsed rows. One project per room.
create or replace function public.chat_ingest_save(p_channel text, p_items jsonb)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  actor text := coalesce(auth.jwt()->>'email', '');
  project uuid;
  n int := 0;
  it jsonb;
  made jsonb := '[]'::jsonb;
  r public.vr_reqs;
begin
  if auth.uid() is null then raise exception 'sign in first'; end if;
  if not exists (select 1 from public.chat_members where channel = p_channel and member = actor) then
    raise exception 'not a member of this channel';
  end if;
  select project_id into project from public.chat_room_projects where channel = p_channel;
  if project is null then raise exception 'no project for this room'; end if;
  for it in select * from jsonb_array_elements(coalesce(p_items, '[]'::jsonb)) loop
    if coalesce(it->>'kind', 'requirement') <> 'requirement' then continue; end if;
    if length(trim(coalesce(it->>'statement', ''))) < 4 then continue; end if;
    n := n + 1;
    insert into public.vr_reqs(project_id, user_id, ref, kind, title, statement, detail, status, source, pos)
    values (project,
            (select user_id from public.vr_projects where id = project),
            'ING-' || to_char(now(), 'YYYYMMDD-HH24MISS') || '-' || lpad(n::text, 2, '0'),
            'requirement', left(trim(it->>'statement'), 80), trim(it->>'statement'),
            'Parsed from chat attachment; quote: "' || coalesce(it->>'quote','') ||
            '"; location: ' || coalesce(it->>'location','') || '; source: ' || coalesce(it->>'source',''),
            'draft', 'chat-ingest:' || p_channel, n)
    returning * into r;
    made := made || jsonb_build_array(jsonb_build_object('id', r.id, 'ref', r.ref, 'statement', r.statement));
  end loop;
  return jsonb_build_object('project_id', project, 'rows', made);
end $$;
grant execute on function public.chat_ingest_save(text, jsonb) to authenticated;
