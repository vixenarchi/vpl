-- TEAM-02 on every sharing app (vi, vr, vz, vd, vc, va, vf).
-- Same rule as vn: edit implies the right to invite, each grant records its
-- grantor, the owner sees every grant, viewers cannot pass anything on, a
-- grantor removes only grants they made, and leave (binned_at on one's own
-- addressed grant) still works. Refusals return insufficient_share_right with
-- no object content.

create or replace function public.vpl_share_guard()
returns trigger language plpgsql security definer set search_path = public, auth as $$
declare
  actor uuid := auth.uid();
  actor_email text := lower(coalesce(auth.jwt() ->> 'email', ''));
  obj_table text := tg_argv[0];
  id_col text := tg_argv[1];
  role_fn text := tg_argv[2];
  obj_id uuid;
  owner_uid uuid;
  owner_email text;
  my_role text;
begin
  if actor is null then
    raise exception 'insufficient_share_right' using errcode = 'P0001';
  end if;

  if tg_op = 'INSERT' then
    obj_id := (to_jsonb(new) ->> id_col)::uuid;
    execute format('select user_id from public.%I where id = $1', obj_table) into owner_uid using obj_id;
    if owner_uid is null then
      raise exception 'insufficient_share_right' using errcode = 'P0001';
    end if;
    if actor <> owner_uid then
      execute format('select public.%I($1, $2)', role_fn) into my_role using obj_id, actor_email;
      if my_role is distinct from 'edit' then
        raise exception 'insufficient_share_right' using errcode = 'P0001';
      end if;
      if new.email is not null then
        select lower(u.email) into owner_email from auth.users u where u.id = owner_uid;
        if lower(btrim(new.email)) = coalesce(owner_email, '')
           or lower(btrim(new.email)) = actor_email then
          raise exception 'insufficient_share_right' using errcode = 'P0001';
        end if;
        if not exists (select 1 from auth.users u where lower(u.email) = lower(btrim(new.email))) then
          raise exception 'insufficient_share_right' using errcode = 'P0001';
        end if;
        if new.role not in ('view', 'edit') then
          raise exception 'invalid_level' using errcode = 'P0001';
        end if;
      end if;
    end if;
    new.owner_id := owner_uid;
    new.granted_by := actor;
    new.granted_at := now();
    select lower(u.email) into new.granted_by_email from auth.users u where u.id = actor;
    return new;
  end if;

  if tg_op = 'UPDATE' then
    obj_id := (to_jsonb(new) ->> id_col)::uuid;
    execute format('select user_id from public.%I where id = $1', obj_table) into owner_uid using obj_id;
    if actor <> owner_uid and coalesce((to_jsonb(old) ->> 'granted_by')::uuid, '00000000-0000-0000-0000-000000000000'::uuid) <> actor then
      if lower(coalesce(old.email, '')) = actor_email
         and (to_jsonb(new) - 'binned_at') = (to_jsonb(old) - 'binned_at') then
        return new;
      end if;
      raise exception 'insufficient_share_right' using errcode = 'P0001';
    end if;
    if actor <> owner_uid and (to_jsonb(old) ->> 'granted_by')::uuid = actor then
      if (to_jsonb(new) ->> id_col) is distinct from (to_jsonb(old) ->> id_col)
         or new.owner_id <> old.owner_id
         or new.granted_by is distinct from old.granted_by
         or new.email is distinct from old.email
         or new.code is distinct from old.code then
        raise exception 'insufficient_share_right' using errcode = 'P0001';
      end if;
    end if;
    new.owner_id := old.owner_id;
    new.granted_by := old.granted_by;
    new.granted_at := old.granted_at;
    new.granted_by_email := old.granted_by_email;
    return new;
  end if;

  if tg_op = 'DELETE' then
    obj_id := (to_jsonb(old) ->> id_col)::uuid;
    execute format('select user_id from public.%I where id = $1', obj_table) into owner_uid using obj_id;
    if actor <> owner_uid
       and coalesce((to_jsonb(old) ->> 'granted_by')::uuid, '00000000-0000-0000-0000-000000000000'::uuid) <> actor
       and lower(coalesce(old.email, '')) <> actor_email then
      raise exception 'insufficient_share_right' using errcode = 'P0001';
    end if;
    return old;
  end if;
  return new;
end $$;

revoke all on function public.vpl_share_guard() from public, anon;
grant execute on function public.vpl_share_guard() to authenticated;

do $$
declare
  r record;
  t text;
  idcol text;
  obj_table text;
  role_fn text;
begin
  for r in select * from (values
    ('vi_shares','project_id','vi_projects','vi_share_role'),
    ('vr_shares','project_id','vr_projects','vr_share_role'),
    ('vz_shares','project_id','vz_projects','vz_share_role'),
    ('vd_shares','project_id','vd_projects','vd_share_role'),
    ('vc_shares','project_id','vc_projects','vc_share_role'),
    ('va_shares','project_id','va_projects','va_share_role'),
    ('vf_shares','node_id','vf_nodes','vf_share_role')
  ) as x(t, idcol, obj_table, role_fn)
  loop
    t := r.t; idcol := r.idcol; obj_table := r.obj_table; role_fn := r.role_fn;
    if to_regclass('public.' || t) is null then
      raise notice 'skip % (table missing)', t; continue;
    end if;
    execute format('alter table public.%I add column if not exists granted_by uuid default auth.uid() references auth.users(id) on delete set null', t);
    execute format('alter table public.%I add column if not exists granted_at timestamptz default now()', t);
    execute format('alter table public.%I add column if not exists granted_by_email text', t);
    execute format($f$
      update public.%I s set
        granted_by = coalesce(s.granted_by, s.owner_id),
        granted_at = coalesce(s.granted_at, s.created_at),
        granted_by_email = coalesce(s.granted_by_email,
          (select lower(u.email) from auth.users u where u.id = coalesce(s.granted_by, s.owner_id)))
      where s.granted_by is null or s.granted_at is null or s.granted_by_email is null
    $f$, t);
    execute format('alter table public.%I alter column granted_by set not null', t);
    execute format('alter table public.%I alter column granted_at set not null', t);

    execute format('drop trigger if exists %I on public.%I', t || '_guard', t);
    execute format('create trigger %I before insert or update or delete on public.%I for each row execute function public.vpl_share_guard(%L, %L, %L)',
      t || '_guard', t, obj_table, idcol, role_fn);

    execute format('drop policy if exists %I on public.%I', t || '_select_edit', t);
    execute format($f$ create policy %I on public.%I for select to authenticated
      using (public.%I(%I, lower(auth.jwt() ->> 'email')) = 'edit') $f$, t || '_select_edit', t, role_fn, idcol);

    execute format('drop policy if exists %I on public.%I', t || '_insert_edit', t);
    execute format($f$ create policy %I on public.%I for insert to authenticated
      with check (public.%I(%I, lower(auth.jwt() ->> 'email')) = 'edit') $f$, t || '_insert_edit', t, role_fn, idcol);

    execute format('drop policy if exists %I on public.%I', t || '_update_grantor', t);
    execute format($f$ create policy %I on public.%I for update to authenticated
      using (granted_by = auth.uid()) with check (granted_by = auth.uid()) $f$, t || '_update_grantor', t);

    execute format('drop policy if exists %I on public.%I', t || '_delete_edit', t);
    execute format($f$ create policy %I on public.%I for delete to authenticated
      using (public.%I(%I, lower(auth.jwt() ->> 'email')) = 'edit') $f$, t || '_delete_edit', t, role_fn, idcol);
  end loop;
end $$;
