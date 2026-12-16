create or replace function public._bench_old_policy(email text)
returns integer language sql stable security definer set search_path = public as $$
  select count(*)::int from public.vn_notes n
   where n.deleted_at is null
     and public.vn_share_role(n.id, email) is not null;
$$;
grant execute on function public._bench_old_policy(text) to service_role;
