/* vpl · vf — a link is a key, not a badge.
 *
 * `vf_share_role` decided who may read a node, and it treated a public code as
 * a grant held by everybody: its where-clause was
 *
 *     s.code is not null or lower(s.email) = lower(viewer_email)
 *
 * A code is not a grant to a person. It is a secret handed to whoever you send
 * it to, and the way in for the holder is `vf_read_share(code)` — a function
 * given the code, which returns that subtree and nothing else. The policy on
 * the table has no code to show, so the honest answer it can compute is "is
 * this person's address on a grant". Anything else makes every public link
 * appear in every signed-in person's rail.
 *
 * Measured before the fix: a second account, signed in normally, listed three
 * rows it had never been given — a folder whose public link somebody else had
 * made, and two files inside it. The owner had shared a link; the app showed
 * the files to a stranger as a folder in their own tree.
 *
 * So this is the same sentence vd already says: an address covers where it was
 * granted, a code covers nothing until it is presented.
 */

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
   where s.email is not null
     and viewer_email is not null
     and lower(s.email) = lower(viewer_email)
   order by up.depth
   limit 1;
$$;

comment on function public.vf_share_role(uuid, text) is
  'Nearest address grant covering this node or an ancestor: view, edit, or null. A code is not a grant to a person — it is presented to vf_read_share.';

revoke all on function public.vf_share_role(uuid, text) from public;
grant execute on function public.vf_share_role(uuid, text) to anon, authenticated;

/* `vf_can_read` is what the storage policy asks. Left calling vf_share_role so
 * it inherits the fix above — but a visitor holding a link has no address on
 * any grant, and the whole point of vf is that such a person reaches the
 * bytes. That case is not "may this *person* read it", it is "was this path
 * named by a code someone presented", and it is answered by asking the code
 * directly rather than by widening the grant. */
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

revoke all on function public.vf_can_read(uuid) from public;
grant execute on function public.vf_can_read(uuid) to authenticated;
