-- add to mine for the dictionary too: vz entries are the first things people
-- published, and the copy says so in the title so the original stays the author's.
create or replace function public.vpl_directory_copy(p_app text, p_id uuid)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  new_id uuid;
  me uuid := auth.uid();
begin
  if me is null then
    raise exception 'sign in first';
  end if;

  if p_app = 'vn' then
    insert into public.vn_notes (user_id, title, body, is_public)
    select me, coalesce(n.title, '') || ' (copy)', n.body, false
      from public.vn_notes n
     where n.id = p_id and n.is_public and n.deleted_at is null
    returning id into new_id;
    if new_id is null then raise exception 'no such public note'; end if;
    return new_id;

  elsif p_app = 'vz' then
    insert into public.vz_projects (user_id, title, note, hide_values, published)
    select me, coalesce(p.title, '') || ' (copy)', p.note, p.hide_values, false
      from public.vz_projects p
     where p.id = p_id and p.published and p.deleted_at is null
    returning id into new_id;
    if new_id is null then raise exception 'no such public entry'; end if;
    return new_id;
  end if;

  raise exception 'this kind cannot be copied yet: %', p_app;
end;
$$;

revoke all on function public.vpl_directory_copy(text, uuid) from public;
grant execute on function public.vpl_directory_copy(text, uuid) to authenticated;
