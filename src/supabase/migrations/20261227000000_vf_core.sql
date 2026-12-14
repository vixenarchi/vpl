-- vpl · vf — files.
--
-- A tree of folders whose leaves are bytes instead of prose. The shape is vn's
-- (parent_id, position, deleted_at) because the tree, the drag, the bin and the
-- sharing are all already solved there; the one new decision is `kind`, since a
-- folder in vn is only a note that happens to have children and an empty folder
-- would then look like a file.
--
-- What this app deliberately is not: no preview, no versions, no tags, no
-- description, no per-file metadata beyond what a download needs. A name, a
-- size, a type, and where it hangs in the tree.

create table if not exists public.vf_nodes (
  id          uuid primary key default gen_random_uuid(),
  user_id     uuid not null default auth.uid() references auth.users(id) on delete cascade,

  parent_id   uuid references public.vf_nodes(id) on delete set null,
  "position"  integer not null default 0,

  -- 'dir' holds children and no bytes; 'file' holds bytes and no children.
  kind        text not null default 'file' check (kind in ('dir', 'file')),
  title       text not null default '',

  -- the four columns a download needs, and nothing else
  file_path   text,
  file_name   text,
  file_size   bigint,
  file_mime   text,

  deleted_at  timestamptz,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now(),

  -- a folder has no bytes and a file has bytes: the row cannot be both, and
  -- cannot be a file with nothing in the bucket behind it
  constraint vf_nodes_kind_matches_bytes check (
    (kind = 'dir'  and file_path is null and file_name is null)
    or (kind = 'file' and file_path is not null)
  ),
  -- only a file carries a size and a type
  constraint vf_nodes_bytes_only_for_files check (
    kind = 'file' or (file_size is null and file_mime is null)
  )
);

create index if not exists vf_nodes_parent_idx on public.vf_nodes (parent_id);
create index if not exists vf_nodes_user_idx   on public.vf_nodes (user_id);
create index if not exists vf_nodes_live_idx
  on public.vf_nodes (user_id) where deleted_at is null;

drop trigger if exists vf_nodes_touch on public.vf_nodes;
create trigger vf_nodes_touch before update on public.vf_nodes
  for each row execute function public.touch_updated_at();

comment on column public.vf_nodes.kind is
  'dir = a folder, no bytes. file = bytes in the bucket, no children.';
comment on column public.vf_nodes.file_path is
  'Bucket path. Its first segment is this row''s id, which is what the storage policy asks about.';
comment on column public.vf_nodes.file_name is
  'The name as the person typed it, accents and spaces intact. file_path is the sanitised one.';

/* ── shares: one link covering a folder, or a grant to one address ────── */
-- Identical to vn_shares on purpose: the same function shape reads it, and a
-- person who has learned one app's share dialog has learned all of them.
create table if not exists public.vf_shares (
  id          uuid primary key default gen_random_uuid(),
  node_id     uuid not null references public.vf_nodes(id) on delete cascade,
  owner_id    uuid not null default auth.uid() references auth.users(id) on delete cascade,

  code        text unique,
  email       text,
  role        text not null default 'view' check (role in ('view', 'edit')),

  created_at  timestamptz not null default now(),

  constraint vf_shares_one_target check ((code is null) <> (email is null))
);

alter table public.vf_shares
  alter column code set default substring(replace(gen_random_uuid()::text, '-', '') from 1 for 16);

create index if not exists vf_shares_node_idx  on public.vf_shares (node_id);
create index if not exists vf_shares_email_idx
  on public.vf_shares (lower(email)) where email is not null;
create unique index if not exists vf_shares_node_email_key
  on public.vf_shares (node_id, lower(email)) where email is not null;

comment on column public.vf_shares.code is
  'Public link token. Read-only for anyone, signed in or not, and it covers the whole subtree below the node.';
comment on column public.vf_shares.email is
  'Lowercased address of the one account this grant is for.';
comment on column public.vf_shares.role is
  'view = read and download. edit = also add, rename and remove inside.';

/* ── "may this viewer touch this node?" ──────────────────────────────── */
-- Walks up the parent chain and returns the nearest grant's role. Bounded
-- depth so a cycle in parent_id cannot hang a query. SECURITY DEFINER because
-- it has to see grants and ancestors the caller cannot read; it returns only a
-- role, never a row.
create or replace function public.vf_share_role(node uuid, viewer_email text)
returns text
language sql
stable
security definer
set search_path = public
as $$
  with recursive up as (
    select n.id, n.parent_id, 0 as depth
      from public.vf_nodes n
     where n.id = node
    union all
    select p.id, p.parent_id, up.depth + 1
      from public.vf_nodes p
      join up on p.id = up.parent_id
     where up.depth < 64
  )
  select s.role
    from up
    join public.vf_shares s on s.node_id = up.id
   where s.code is not null
      or (viewer_email is not null and lower(s.email) = lower(viewer_email))
   order by up.depth
   limit 1;
$$;

comment on function public.vf_share_role(uuid, text) is
  'Nearest grant covering this node or one of its ancestors: view, edit, or null. A code covers the subtree; an address covers only where it was granted.';

revoke all on function public.vf_share_role(uuid, text) from public;
grant execute on function public.vf_share_role(uuid, text) to anon, authenticated;

/* The where-clause a policy needs: "may this person read this node at all?" */
create or replace function public.vf_can_read(node uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1 from public.vf_nodes n
     where n.id = node
       and (n.user_id = auth.uid()
            or public.vf_share_role(n.id, lower(coalesce(auth.jwt() ->> 'email', ''))) is not null)
  );
$$;

create or replace function public.vf_can_edit(node uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1 from public.vf_nodes n
     where n.id = node
       and (n.user_id = auth.uid()
            or public.vf_share_role(n.id, lower(coalesce(auth.jwt() ->> 'email', ''))) = 'edit')
  );
$$;

revoke all on function public.vf_can_read(uuid) from public, anon;
revoke all on function public.vf_can_edit(uuid) from public, anon;
grant execute on function public.vf_can_read(uuid) to authenticated, anon;
grant execute on function public.vf_can_edit(uuid) to authenticated;

/* ── policies: the same four the neighbours share ─────────────────────── */
alter table public.vf_nodes enable row level security;
alter table public.vf_shares enable row level security;

drop policy if exists vf_nodes_own_all on public.vf_nodes;
create policy vf_nodes_own_all on public.vf_nodes
  for all to authenticated
  using (user_id = auth.uid())
  with check (user_id = auth.uid());

drop policy if exists vf_nodes_shared_read on public.vf_nodes;
create policy vf_nodes_shared_read on public.vf_nodes
  for select to authenticated
  using (public.vf_share_role(id, lower(auth.jwt() ->> 'email')) is not null);

drop policy if exists vf_nodes_shared_edit on public.vf_nodes;
create policy vf_nodes_shared_edit on public.vf_nodes
  for update to authenticated
  using (public.vf_share_role(id, lower(auth.jwt() ->> 'email')) = 'edit')
  with check (public.vf_share_role(id, lower(auth.jwt() ->> 'email')) = 'edit');

/* A shared editor may add a row inside a folder shared with them — the row's
 * own parent is the grant, and its owner is the person adding it. */
drop policy if exists vf_nodes_shared_insert on public.vf_nodes;
create policy vf_nodes_shared_insert on public.vf_nodes
  for insert to authenticated
  with check (
    user_id = auth.uid()
    and parent_id is not null
    and public.vf_share_role(parent_id, lower(auth.jwt() ->> 'email')) = 'edit'
  );

drop policy if exists vf_nodes_owner_purges on public.vf_nodes;
create policy vf_nodes_owner_purges on public.vf_nodes
  for delete to authenticated
  using (user_id = auth.uid() and deleted_at is not null);

drop policy if exists vf_shares_by_owner on public.vf_shares;
create policy vf_shares_by_owner on public.vf_shares
  for all to authenticated
  using (owner_id = auth.uid())
  with check (owner_id = auth.uid());

drop policy if exists vf_shares_for_me on public.vf_shares;
create policy vf_shares_for_me on public.vf_shares
  for select to authenticated
  using (lower(email) = lower(coalesce(auth.jwt() ->> 'email', '')));

/* The bin is the owner's decision alone: an editor may not throw away what
 * somebody else put in the folder. Same trigger shape as vn. */
create or replace function public.vf_nodes_only_owner_bins()
returns trigger
language plpgsql
as $$
begin
  if new.deleted_at is distinct from old.deleted_at
     and auth.uid() is not null
     and auth.uid() <> old.user_id then
    raise exception 'only the owner may delete or restore this'
      using errcode = '42501';
  end if;
  return new;
end $$;

drop trigger if exists vf_nodes_only_owner_bins on public.vf_nodes;
create trigger vf_nodes_only_owner_bins before update on public.vf_nodes
  for each row execute function public.vf_nodes_only_owner_bins();

grant select, insert, update, delete on table public.vf_nodes  to authenticated;
grant select, insert, update, delete on table public.vf_shares to authenticated;
