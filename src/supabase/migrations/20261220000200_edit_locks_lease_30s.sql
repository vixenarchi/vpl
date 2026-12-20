-- shorter edit-lock lease: a closed tab loses its claim within 30 s, heartbeat is 10 s
create or replace function public.edit_lock(p_entity text, p_id uuid, p_holder text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare r public.edit_locks;
begin
  if auth.uid() is null then return jsonb_build_object('locked', true, 'reason', 'sign in'); end if;
  insert into public.edit_locks(entity, entity_id, holder, until)
  values (p_entity, p_id, p_holder, now() + interval '30 seconds')
  on conflict (entity, entity_id) do nothing;
  select * into r from public.edit_locks where entity = p_entity and entity_id = p_id;
  if r.holder <> p_holder and r.until > now() then
    return jsonb_build_object('locked', true, 'holder', r.holder, 'until', r.until);
  end if;
  update public.edit_locks set holder = p_holder, until = now() + interval '30 seconds'
    where entity = p_entity and entity_id = p_id;
  return jsonb_build_object('locked', false, 'holder', p_holder);
end $$;
