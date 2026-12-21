-- TEAM-02: edit implies the right to invite (Vladimir, 2026-12-21).
--
-- A grant of edit on a note carries the right to create further grants
-- (view/edit) on that note, record who made each grant, and remove only the
-- grants that person made. The owner still sees and manages every grant, and
-- the owner's own grants survive a grantee's revocation. A viewer cannot pass
-- anything on. Refusals carry the code `insufficient_share_right` and never
-- include object content.
alter table public.vn_shares
  add column if not exists granted_by uuid default auth.uid() references auth.users(id) on delete set null,
  add column if not exists granted_at timestamptz default now(),
  add column if not exists granted_by_email text;
update public.vn_shares
   set granted_by = coalesce(granted_by, owner_id),
       granted_at = coalesce(granted_at, created_at),
       granted_by_email = coalesce(granted_by_email,
         (select lower(u.email) from auth.users u where u.id = coalesce(granted_by, owner_id)))
 where granted_by is null or granted_at is null or granted_by_email is null;
alter table public.vn_shares alter column granted_by set not null;
alter table public.vn_shares alter column granted_at set not null;

create or replace function public.vn_shares_guard()
returns trigger language plpgsql security definer set search_path = public, auth as $$
declare
  actor uuid := auth.uid();
  actor_email text := lower(coalesce(auth.jwt() ->> 'email', ''));
  owner_uid uuid;
  owner_email text;
  my_role text;
begin
  if actor is null then
    raise exception 'insufficient_share_right' using errcode = 'P0001';
  end if;

  if tg_op = 'INSERT' then
    select n.user_id into owner_uid from public.vn_notes n where n.id = new.note_id;
    if owner_uid is null then
      raise exception 'insufficient_share_right' using errcode = 'P0001';
    end if;
    if actor <> owner_uid then
      my_role := public.vn_share_role(new.note_id, actor_email);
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
    new.owner_id := owner_uid;
    new.granted_by := actor;
    new.granted_at := now();
    select lower(u.email) into new.granted_by_email from auth.users u where u.id = actor;
    return new;
  end if;

  if tg_op = 'UPDATE' then
    select n.user_id into owner_uid from public.vn_notes n where n.id = new.note_id;
    if actor <> owner_uid and old.granted_by <> actor then
      /* the recipient leaving (vn_share_bin) may only move binned_at on the grant
       * addressed to them; nothing else moves. */
      if lower(coalesce(old.email, '')) = actor_email
         and new.note_id = old.note_id
         and new.owner_id = old.owner_id
         and new.granted_by is not distinct from old.granted_by
         and new.email is not distinct from old.email
         and new.code is not distinct from old.code
         and new.role is not distinct from old.role
         and new.pending is not distinct from old.pending then
        return new;
      end if;
      raise exception 'insufficient_share_right' using errcode = 'P0001';
    end if;
    if actor <> owner_uid and old.granted_by = actor then
      if new.note_id <> old.note_id or new.owner_id <> old.owner_id
         or new.granted_by <> old.granted_by or new.email is distinct from old.email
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
    select n.user_id into owner_uid from public.vn_notes n where n.id = old.note_id;
    if actor <> owner_uid and old.granted_by <> actor
       and lower(coalesce(old.email, '')) <> actor_email then
      raise exception 'insufficient_share_right' using errcode = 'P0001';
    end if;
    return old;
  end if;
  return new;
end $$;

drop trigger if exists vn_shares_guard on public.vn_shares;
create trigger vn_shares_guard
  before insert or update or delete on public.vn_shares
  for each row execute function public.vn_shares_guard();

revoke all on function public.vn_shares_guard() from public, anon;
grant execute on function public.vn_shares_guard() to authenticated;

/* select: an edit-grantee sees the grants on the note so the dialog can show
 * who granted whom and remove only their own. */
drop policy if exists vn_shares_select_edit on public.vn_shares;
create policy vn_shares_select_edit on public.vn_shares
  for select to authenticated
  using (public.vn_share_role(note_id, lower(auth.jwt() ->> 'email')) = 'edit');

/* insert: an edit-grantee may add a grant; the trigger fixes owner_id, records
 * the grantor and refuses viewer/outsiders/owner target. */
drop policy if exists vn_shares_insert_edit on public.vn_shares;
create policy vn_shares_insert_edit on public.vn_shares
  for insert to authenticated
  with check (public.vn_share_role(note_id, lower(auth.jwt() ->> 'email')) = 'edit');

/* update: only the grantor (trigger checks exactly which fields may move). */
drop policy if exists vn_shares_update_grantor on public.vn_shares;
create policy vn_shares_update_grantor on public.vn_shares
  for update to authenticated
  using (granted_by = auth.uid())
  with check (granted_by = auth.uid());

/* delete: an edit-grantee may reach the row so the trigger can answer
 * `insufficient_share_right` for somebody else's grant; allowed rows are
 * filtered by the trigger. The leave policy stays for a grantee's own grant. */
drop policy if exists vn_shares_delete_edit on public.vn_shares;
create policy vn_shares_delete_edit on public.vn_shares
  for delete to authenticated
  using (public.vn_share_role(note_id, lower(auth.jwt() ->> 'email')) = 'edit');

comment on column public.vn_shares.granted_by is
  'The account that made this grant (owner or edit-grantee): TEAM-02.';
