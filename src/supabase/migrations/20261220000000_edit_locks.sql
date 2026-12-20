-- One short lease per open editor: a second screen sees that somebody is
-- writing and cannot overwrite the row; releasing the lease (or its 60 s
-- expiry) lets the other screen refresh to the saved text.
create table if not exists public.edit_locks (
  entity text not null,
  entity_id uuid not null,
  holder text not null,
  until timestamptz not null,
  primary key (entity, entity_id)
);
alter table public.edit_locks enable row level security;
drop policy if exists edit_locks_signed_in on public.edit_locks;
create policy edit_locks_signed_in on public.edit_locks
  for all to authenticated using (true) with check (true);

create or replace function public.edit_lock(p_entity text, p_id uuid, p_holder text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare r public.edit_locks;
begin
  if auth.uid() is null then return jsonb_build_object('locked', true, 'reason', 'sign in'); end if;
  insert into public.edit_locks(entity, entity_id, holder, until)
  values (p_entity, p_id, p_holder, now() + interval '60 seconds')
  on conflict (entity, entity_id) do nothing;
  select * into r from public.edit_locks where entity = p_entity and entity_id = p_id;
  if r.holder <> p_holder and r.until > now() then
    return jsonb_build_object('locked', true, 'holder', r.holder, 'until', r.until);
  end if;
  update public.edit_locks set holder = p_holder, until = now() + interval '60 seconds'
    where entity = p_entity and entity_id = p_id;
  return jsonb_build_object('locked', false, 'holder', p_holder);
end $$;

create or replace function public.edit_unlock(p_entity text, p_id uuid, p_holder text)
returns void language sql security definer set search_path = public as $$
  delete from public.edit_locks where entity = p_entity and entity_id = p_id and holder = p_holder;
$$;

grant execute on function public.edit_lock(text, uuid, text) to authenticated;
grant execute on function public.edit_unlock(text, uuid, text) to authenticated;
