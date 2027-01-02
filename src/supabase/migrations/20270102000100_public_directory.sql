-- The public directory — one list of what the suite's people published.
--
-- Three shapes existed: vn_notes.is_public (bool, anon read policy already),
-- vz_projects.published + publish_code, and a visibility check on
-- vc_standards / va_templates / vpl_templates that knows only private and team.
-- A directory must not special-case them, so 'public' joins the check, and one
-- view puts the public rows side by side. Reading the view needs no account;
-- writing never happens through it (a copy is the only way in).

alter table public.vc_standards drop constraint if exists vc_standards_visibility_check;
alter table public.vc_standards add constraint vc_standards_visibility_check
  check (visibility in ('private', 'team', 'public'));

alter table public.va_templates drop constraint if exists va_templates_visibility_check;
alter table public.va_templates add constraint va_templates_visibility_check
  check (visibility in ('private', 'team', 'public'));

alter table public.vpl_templates drop constraint if exists vpl_templates_visibility_check;
alter table public.vpl_templates add constraint vpl_templates_visibility_check
  check (visibility in ('private', 'team', 'public'));

create or replace view public.vpl_directory as
  select 'vn'::text as app,
         n.id,
         coalesce(nullif(n.title, ''), 'untitled') as title,
         left(coalesce(n.body, ''), 200) as preview,
         u.email as owner,
         coalesce(n.updated_at, n.created_at) as listed_at
    from public.vn_notes n
    left join auth.users u on u.id = n.user_id
   where n.is_public and n.deleted_at is null
  union all
  select 'vz'::text,
         p.id,
         coalesce(nullif(p.title, ''), 'untitled'),
         left(coalesce(p.note, ''), 200),
         u.email,
         coalesce(p.updated_at, p.created_at)
    from public.vz_projects p
    left join auth.users u on u.id = p.user_id
   where p.published and p.deleted_at is null;

grant select on public.vpl_directory to anon, authenticated;

-- add to mine — a copy, never a grant. Only notes for now (the other apps get
-- their own copy branches the day their part of the directory is published).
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
    if new_id is null then
      raise exception 'no such public note';
    end if;
    return new_id;
  end if;
  raise exception 'this kind cannot be copied yet: %', p_app;
end;
$$;

revoke all on function public.vpl_directory_copy(text, uuid) from public;
grant execute on function public.vpl_directory_copy(text, uuid) to authenticated;
