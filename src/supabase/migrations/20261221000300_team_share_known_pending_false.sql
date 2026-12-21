-- TEAM-02 follow-up: an ordinary share call for an existing account must be a
-- real grant, not a waiting invitation. Five share tables (vr, vz, vd, vc, va)
-- default `pending` to true; a REST insert that names an existing account
-- without passing pending was therefore stored as pending and the edit-grantee
-- could not pass it on. When the address exists in auth.users, the guard
-- clears pending; unknown addresses still follow the old invitation path for
-- owners and are refused for edit-grantees.
create or replace function public.vpl_share_guard()
returns trigger language plpgsql security definer set search_path = public, auth as $$
declare
  actor uuid := auth.uid();
  actor_email text := lower(coalesce(auth.jwt() ->> 'email', ''));
  obj_table text := tg_argv[0];
  id_col text := tg_argv[1];
  role_fn text := tg_argv[2];
  has_pending boolean := coalesce(tg_argv[3], '0') = '1';
  obj_id uuid;
  owner_uid uuid;
  owner_email text;
  my_role text;
  target_exists boolean;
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
        if new.role not in ('view', 'edit') then
          raise exception 'invalid_level' using errcode = 'P0001';
        end if;
      end if;
    end if;
    if new.email is not null then
      select exists (select 1 from auth.users u where lower(u.email) = lower(btrim(new.email))) into target_exists;
      if target_exists then
        if has_pending then new.pending := false; end if;
      elsif actor <> owner_uid then
        raise exception 'insufficient_share_right' using errcode = 'P0001';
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
  hp text;
begin
  for r in select * from (values
    ('vi_shares','project_id','vi_projects','vi_share_role','1'),
    ('vr_shares','project_id','vr_projects','vr_share_role','1'),
    ('vz_shares','project_id','vz_projects','vz_share_role','1'),
    ('vd_shares','project_id','vd_projects','vd_share_role','1'),
    ('vc_shares','project_id','vc_projects','vc_share_role','1'),
    ('va_shares','project_id','va_projects','va_share_role','1'),
    ('vf_shares','node_id','vf_nodes','vf_share_role','0')
  ) as x(t, idcol, obj_table, role_fn, hp)
  loop
    t := r.t; idcol := r.idcol; obj_table := r.obj_table; role_fn := r.role_fn; hp := r.hp;
    execute format('drop trigger if exists %I on public.%I', t || '_guard', t);
    execute format('create trigger %I before insert or update or delete on public.%I for each row execute function public.vpl_share_guard(%L, %L, %L, %L)',
      t || '_guard', t, obj_table, idcol, role_fn, hp);
  end loop;
end $$;
