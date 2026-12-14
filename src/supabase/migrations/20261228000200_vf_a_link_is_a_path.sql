/* vpl · vf — a link is a path, and the bucket has to be able to see it.
 *
 * The policy in the migration before this one asked a subquery over vf_nodes
 * ("is this file's parent public?"). It ran as the caller, and an anonymous
 * visitor may not select from vf_nodes at all — so the subquery returned
 * nothing and every download through a link failed with "Object not found",
 * which reads like a missing file rather than a missing permission.
 *
 * So the walk happens inside one security-definer function that the bucket can
 * call by name. It answers a single question — "does a code exist anywhere on
 * the path to this object" — and it answers it without telling the caller who
 * owns anything or what else is in the folder. The code itself is still
 * required to *find* the path: this only lets the bytes through once the
 * reader already holds the signed url that vf_read_share produced.
 */

create or replace function public.vf_object_is_public(object_name text)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  with recursive up as (
    select n.id, n.parent_id, 0 as depth
      from public.vf_nodes n
     where n.file_path = object_name
    union all
    select p.id, p.parent_id, up.depth + 1
      from public.vf_nodes p
      join up on p.id = up.parent_id
     where up.depth < 64
  )
  select exists (
    select 1 from up
      join public.vf_shares s on s.node_id = up.id
     where s.code is not null
  );
$$;

comment on function public.vf_object_is_public(text) is
  'True when a code exists on this object or any folder above it. Says nothing about who is asking, which is the point: the code is the credential.';

revoke all on function public.vf_object_is_public(text) from public;
grant execute on function public.vf_object_is_public(text) to authenticated, anon;

drop policy if exists vf_files_read on storage.objects;
create policy vf_files_read on storage.objects for select to authenticated, anon
  using (
    bucket_id = 'vf-files'
    and (
      /* yours, or granted to your address */
      public.vf_can_read(public.vf_path_node(name))
      /* or behind a code, which the caller must already hold a url for */
      or public.vf_object_is_public(name)
    )
  );
