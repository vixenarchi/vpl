-- vpl · vf — the two shared registries that every app has to join.
--
-- Neither of these is new machinery: the prefix guard lists the names an app is
-- allowed to own, and `vpl_delete_my_account` is the one place that knows every
-- table a person's account owns. An app that skips either one is visible as a
-- gap the next day, so they are filled in here rather than later.

create or replace function public.vpl_prefix_check()
returns table (kind text, name text)
language sql stable security definer
set search_path = public, pg_catalog
as $$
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

revoke all on function public.vpl_prefix_check() from public, anon;
grant execute on function public.vpl_prefix_check() to authenticated;

/* ── the account, gone ─────────────────────────────────────────────────── */
-- Same body as before with vf appended. The bucket objects go first: a row that
-- is deleted cannot tell us its path afterwards, so the bytes would be orphaned
-- in storage with nothing left pointing at them.
create or replace function public.vpl_delete_my_account()
returns void
language plpgsql security definer
set search_path = public, auth
as $$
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

revoke all on function public.vpl_delete_my_account() from public, anon;
grant execute on function public.vpl_delete_my_account() to authenticated;
