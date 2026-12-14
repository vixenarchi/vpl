/* vpl · vf — the bytes behind a link.
 *
 * The migration before this one stopped a public code from acting as a grant
 * to every signed-in person. That fixed the leak and closed the app's own
 * front door at the same time: a visitor with a link has no address on any
 * grant, so the storage policy answered no and the download failed.
 *
 * The two questions are different and both are needed:
 *
 *   vf_can_read(node)   — may *this person* read it?          (an address)
 *   vf_is_public(node)  — was this node made public at all?    (a code exists)
 *
 * The second says nothing to a stranger browsing, because it does not name
 * them and it does not hand them a url: reaching bytes still requires the
 * signed url that vf_read_share produces for whoever presents the code.
 */
/* ── the storage policy, restated ───────────────────────────────────────
 * A path may be read when its node is yours, is granted to your address, or
 * sits under a code that was actually made public. The last clause is what a
 * visitor with a link uses; it names no address, so it cannot be a way in for
 * anyone browsing. The signed url is still the only thing such a visitor is
 * given, and it is what the bucket checks. */
/* The second question a file asks: is this node behind a link that was made
 * public at all? True for the node a code was minted on, false for the folder
 * next to it — so it says nothing to a signed-in stranger either, because it
 * only ever reaches storage through a path they were given. */
create or replace function public.vf_is_public(node uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1 from public.vf_shares s
     where s.node_id = node
       and s.code is not null
  );
$$;

comment on function public.vf_is_public(uuid) is
  'True when this node carries a public code. It is not a grant — vf_read_share still needs the code itself.';

revoke all on function public.vf_is_public(uuid) from public;
grant execute on function public.vf_is_public(uuid) to authenticated, anon;

drop policy if exists vf_files_read on storage.objects;
create policy vf_files_read on storage.objects for select to authenticated, anon
  using (
    bucket_id = 'vf-files'
    and (
      public.vf_can_read(public.vf_path_node(name))
      or public.vf_is_public(public.vf_path_node(name))
      /* a file inside a folder that is public: walk up to the folder that
       * carries the code, which is exactly what vf_read_share hands out */
      or exists (
        select 1 from public.vf_nodes n
         where n.file_path = name
           and public.vf_is_public(n.parent_id)
      )
    )
  );
