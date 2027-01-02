-- vpl_owners — who may open the admin app (admin.terg.hr).
--
-- The admin app is a normal page (the code is public); what is private is the
-- data behind it. An owner is a row here; everybody else signs in and reads
-- "not an owner". Kernel functions below are security definer so the check
-- does not depend on the caller's own row-level rights.

create table if not exists public.vpl_owners (
  email text primary key,
  note text not null default '',
  created_at timestamptz not null default now()
);

insert into public.vpl_owners (email, note) values
  ('vladimir.ergovic@gmail.com', 'host'),
  ('lab@vpl.local', 'lab'),
  ('particle1@vpl.local', 'agent')
on conflict (email) do nothing;

create or replace function public.vpl_is_owner()
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1 from public.vpl_owners o
     where lower(o.email) = lower(coalesce(auth.jwt() ->> 'email', ''))
  );
$$;

grant execute on function public.vpl_is_owner() to authenticated, anon;

alter table public.vpl_owners enable row level security;

drop policy if exists vpl_owners_read on public.vpl_owners;
create policy vpl_owners_read on public.vpl_owners
  for select to authenticated
  using (lower(email) = lower(coalesce(auth.jwt() ->> 'email', '')) or public.vpl_is_owner());

drop policy if exists vpl_owners_write on public.vpl_owners;
create policy vpl_owners_write on public.vpl_owners
  for all to authenticated
  using (public.vpl_is_owner()) with check (public.vpl_is_owner());

/* the owner's view of the platform: one call, one shape — counts per table,
 * accounts with their plan and file usage */
create or replace function public.vpl_admin_overview()
returns jsonb
language plpgsql
security definer
set search_path = public, auth
as $$
declare
  out jsonb;
begin
  if not public.vpl_is_owner() then
    raise exception 'not an owner' using errcode = 'insufficient_privilege';
  end if;

  select jsonb_build_object(
    'accounts', (select count(*) from auth.users),
    'google', (select count(*) from auth.users where coalesce(raw_app_meta_data->>'provider','') like '%google%'),
    'owners', (select count(*) from public.vpl_owners),
    'rows', (
      select jsonb_object_agg(t, n) from (
        select 'vn_notes' t, count(*) n from vn_notes where deleted_at is null
        union all select 'vr_projects', count(*) from vr_projects where deleted_at is null
        union all select 'vi_projects', count(*) from vi_projects where deleted_at is null
        union all select 'vd_projects', count(*) from vd_projects where deleted_at is null
        union all select 'vc_projects', count(*) from vc_projects where deleted_at is null
        union all select 'vz_projects', count(*) from vz_projects where deleted_at is null
        union all select 'vf_nodes', count(*) from vf_nodes where deleted_at is null
        union all select 'chat_messages', count(*) from chat_messages
      ) s),
    'users', coalesce((
      select jsonb_agg(jsonb_build_object(
        'email', u.email,
        'created', u.created_at,
        'seen', u.last_sign_in_at,
        'google', coalesce(u.raw_app_meta_data->>'provider','') like '%google%',
        'plan', coalesce(s.plan, 'free'),
        'owner', exists (select 1 from public.vpl_owners o where lower(o.email) = lower(u.email)),
        'quota', public.vpl_quota(u.id)
      ) order by u.created_at desc)
      from auth.users u
      left join public.user_settings s on s.user_id = u.id
    ), '[]'::jsonb)
  ) into out;
  return out;
end;
$$;

grant execute on function public.vpl_admin_overview() to authenticated;
