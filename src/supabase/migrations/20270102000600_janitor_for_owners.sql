-- janitor callable by an owner from the admin app (the function itself refuses
-- anyone else); service_role keeps its own grant.
create or replace function public.vpl_janitor(p_days integer default 7, p_initial boolean default false)
returns jsonb
language plpgsql
security definer
set search_path = public, auth
as $$
declare
  keep uuid[];
  t text;
  n bigint;
  cut timestamptz := now() - make_interval(days => greatest(coalesce(p_days, 7), 1));
  report jsonb := '{}'::jsonb;
  has_created boolean;
begin
  if auth.uid() is not null and not public.vpl_is_owner() then
    raise exception 'not an owner' using errcode = 'insufficient_privilege';
  end if;

  select coalesce(array_agg(u.id), array[]::uuid[]) into keep
    from auth.users u
   where lower(u.email) = any (array[
           'vladimir.ergovic@gmail.com', 'lab@vpl.local', 'particle1@vpl.local',
           'vpl-agent@terg.hr', 'terg.tester@gmail.com'])
      or coalesce(u.raw_app_meta_data->>'provider', '') like '%google%';

  /* every table that carries a user_id is swept; one without created_at can
   * only go in the first sweep */
  for t in
    select c.table_name
      from information_schema.columns c
     where c.table_schema = 'public' and c.column_name = 'user_id'
     order by c.table_name
  loop
    select exists (
      select 1 from information_schema.columns
       where table_schema = 'public' and table_name = t and column_name = 'created_at'
    ) into has_created;

    if p_initial then
      execute format('delete from public.%I where user_id <> all($1)', t) using keep;
    elsif has_created then
      execute format('delete from public.%I where user_id <> all($1) and created_at < $2', t)
        using keep, cut;
    else
      continue;
    end if;
    get diagnostics n = row_count;
    if n > 0 then report := report || jsonb_build_object(t, n); end if;
  end loop;

  /* the accounts themselves, in the first sweep only */
  if p_initial then
    delete from auth.users where id <> all(keep);
    report := report || jsonb_build_object('auth.users', 'swept');
  end if;

  return report;
end;
$$;


grant execute on function public.vpl_janitor(integer, boolean) to authenticated;
