-- Quotas — how much a person may put in the platform, by plan.
--
-- A plan is three numbers (files, one file, everything) and the plan is a row.
-- vf_nodes is what counts today (file_size is the size of the stored file).
-- The owner plan is for our own accounts (vpl_owners in the same wave), so the
-- janitor and the tests never hit a ceiling.

create table if not exists public.vpl_plans (
  name text primary key,
  max_files integer not null,
  max_file_bytes bigint not null,
  max_total_bytes bigint not null,
  note text not null default ''
);

insert into public.vpl_plans (name, max_files, max_file_bytes, max_total_bytes, note) values
  ('free',  50,    5::bigint * 1024 * 1024,   100::bigint * 1024 * 1024,  'a person trying it out'),
  ('team',  500,   20::bigint * 1024 * 1024,  1024::bigint * 1024 * 1024, 'a project team'),
  ('owner', 50000, 100::bigint * 1024 * 1024, 20480::bigint * 1024 * 1024, 'our own accounts')
on conflict (name) do nothing;

alter table public.user_settings
  add column if not exists plan text not null default 'free';

alter table public.user_settings drop constraint if exists user_settings_plan_fkey;
alter table public.user_settings
  add constraint user_settings_plan_fkey foreign key (plan) references public.vpl_plans(name);

/* how much a person uses and what the plan allows — one call for the admin
 * screen and for the app's own "you are at 80%" line */
create or replace function public.vpl_quota(p_user uuid default auth.uid())
returns jsonb
language sql
security definer
set search_path = public
as $$
  select jsonb_build_object(
    'user_id', p_user,
    'plan', coalesce(s.plan, 'free'),
    'max_files', pl.max_files,
    'max_file_bytes', pl.max_file_bytes,
    'max_total_bytes', pl.max_total_bytes,
    'files', coalesce(u.files, 0),
    'used_bytes', coalesce(u.bytes, 0),
    'ok', coalesce(u.files, 0) <= pl.max_files and coalesce(u.bytes, 0) <= pl.max_total_bytes)
  from (select 1) one
  left join public.user_settings s on s.user_id = p_user
  left join public.vpl_plans pl on pl.name = coalesce(s.plan, 'free')
  left join (
    select user_id, count(*)::int as files, coalesce(sum(file_size), 0)::bigint as bytes
      from public.vf_nodes
     where deleted_at is null and file_path is not null
     group by user_id
  ) u on u.user_id = p_user;
$$;

/* may this person add a file of p_bytes right now? */
create or replace function public.vpl_quota_ok(p_user uuid, p_bytes bigint)
returns boolean
language sql
security definer
set search_path = public
as $$
  select coalesce((vpl_quota(p_user) ->> 'ok')::boolean, true)
     and coalesce((vpl_quota(p_user) ->> 'max_file_bytes')::bigint, 0) >= coalesce(p_bytes, 0)
     and coalesce((vpl_quota(p_user) ->> 'used_bytes')::bigint, 0) + coalesce(p_bytes, 0)
         <= coalesce((vpl_quota(p_user) ->> 'max_total_bytes')::bigint, 0);
$$;

grant execute on function public.vpl_quota(uuid) to authenticated, service_role;
grant execute on function public.vpl_quota_ok(uuid, bigint) to authenticated, service_role;
