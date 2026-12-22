-- INGEST-01: every accepted row names the source hash.
create or replace function public.chat_ingest_save(p_channel text, p_items jsonb)
returns jsonb language plpgsql security definer set search_path = public as $$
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
grant execute on function public.chat_ingest_save(text, jsonb) to authenticated;
