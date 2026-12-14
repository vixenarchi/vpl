-- vpl · vf — the bucket, and the one decision that is not copied from vd.
--
-- vd deliberately does not sign a file for a guest: `vd_read_share` returns the
-- file's *name* and never its path, so a reader with a link learns that a paper
-- exists and cannot have it. vf is the opposite: a link to shared literature is
-- useless if the literature cannot be downloaded, so a code grant has to reach
-- the bytes.
--
-- The path's first segment is the node's own id, and the policy asks
-- `vf_can_read(<that node>)`, which walks up to the nearest grant — a code on a
-- folder therefore covers every file in it. That is the whole mechanism.

insert into storage.buckets (id, name, public, file_size_limit)
values ('vf-files', 'vf-files', false, 10485760)
on conflict (id) do update set file_size_limit = excluded.file_size_limit, public = false;

create or replace function public.vf_path_node(object_name text)
returns uuid
language plpgsql stable
set search_path = public
as $$
begin
  return (split_part(object_name, '/', 1))::uuid;
exception when others then
  return null;
end;
$$;

revoke all on function public.vf_path_node(text) from public;

/* Read is granted to anon as well as authenticated: a public link is the whole
 * point of this app, and the signed URL it produces is the only thing an
 * unauthenticated visitor can be given. A path asks about its node, the node
 * asks its grants, and a node with no code grant answers no. */
drop policy if exists vf_files_read on storage.objects;
create policy vf_files_read on storage.objects for select to authenticated, anon
  using (bucket_id = 'vf-files' and public.vf_can_read(public.vf_path_node(name)));

drop policy if exists vf_files_add on storage.objects;
create policy vf_files_add on storage.objects for insert to authenticated
  with check (bucket_id = 'vf-files' and public.vf_can_edit(public.vf_path_node(name)));

drop policy if exists vf_files_write on storage.objects;
create policy vf_files_write on storage.objects for update to authenticated
  using (bucket_id = 'vf-files' and public.vf_can_edit(public.vf_path_node(name)));

drop policy if exists vf_files_drop on storage.objects;
create policy vf_files_drop on storage.objects for delete to authenticated
  using (bucket_id = 'vf-files' and public.vf_can_edit(public.vf_path_node(name)));

/* ── what a link hands back ───────────────────────────────────────────── */
-- The subtree below the granted node, with the four columns a download needs.
-- Handed the code, so no account and no listing: the same shape as
-- vn_read_share, plus `kind` and the file columns.
create or replace function public.vf_read_share(p_code text)
returns table (
  id uuid,
  parent_id uuid,
  kind text,
  title text,
  file_path text,
  file_name text,
  file_size bigint,
  file_mime text,
  "position" integer,
  updated_at timestamptz
)
language sql
stable
security definer
set search_path = public
as $$
  with recursive tree as (
    select n.id, n.parent_id, n.kind, n.title,
           n.file_path, n.file_name, n.file_size, n.file_mime,
           n."position", n.updated_at, 0 as depth
      from public.vf_nodes n
      join public.vf_shares s on s.node_id = n.id
     where s.code = p_code
       and s.code is not null
       and n.deleted_at is null
    union all
    select c.id, c.parent_id, c.kind, c.title,
           c.file_path, c.file_name, c.file_size, c.file_mime,
           c."position", c.updated_at, t.depth + 1
      from public.vf_nodes c
      join tree t on c.parent_id = t.id
     where c.deleted_at is null
       and t.depth < 64
  )
  select t.id, t.parent_id, t.kind, t.title,
         t.file_path, t.file_name, t.file_size, t.file_mime,
         t."position", t.updated_at
    from tree t
   order by t.depth, t."position", t.id;
$$;

comment on function public.vf_read_share(text) is
  'The subtree behind one public code, files included. Handed the code, so no account and no listing.';

revoke all on function public.vf_read_share(text) from public;
grant execute on function public.vf_read_share(text) to anon, authenticated;

/* The role behind a link, so the reader knows whether to offer an upload. */
create or replace function public.vf_code_role(p_code text)
returns text
language sql
stable
security definer
set search_path = public
as $$
  select s.role from public.vf_shares s
   where s.code = p_code and s.code is not null
   limit 1;
$$;

revoke all on function public.vf_code_role(text) from public;
grant execute on function public.vf_code_role(text) to anon, authenticated;
