/* vpl · vf — a code has to be presented, not merely exist.
 *
 * The policy before this one let `anon` select any object whose path had a code
 * anywhere above it. That is not the same as "the caller holds the code", and
 * the difference is the whole feature: measured with nothing but the public
 * anon key — which is in the source of every page — anyone could list the
 * bucket, see which folders had been linked, and mint signed urls for them
 * without ever being given a code. A link you can find is not a link.
 *
 * Storage policies can read the request's own headers, so the code travels as
 * `x-vf-code` on the sign request and is checked here against the node's own
 * share row. A request without the header is refused exactly like a request
 * with the wrong one — the policy does not say which of the two failed.
 */

create or replace function public.vf_object_code_ok(object_name text, presented text)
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
       and presented is not null
       and presented <> ''
       and s.code = presented
  );
$$;

comment on function public.vf_object_code_ok(text, text) is
  'True only when the code presented on this request is the one minted on this object or a folder above it.';

revoke all on function public.vf_object_code_ok(text, text) from public;
grant execute on function public.vf_object_code_ok(text, text) to authenticated, anon;

drop policy if exists vf_files_read on storage.objects;
create policy vf_files_read on storage.objects for select to authenticated, anon
  using (
    bucket_id = 'vf-files'
    and (
      /* yours, or granted to your address */
      public.vf_can_read(public.vf_path_node(name))
      /* or you brought the code with you */
      or public.vf_object_code_ok(
        name,
        coalesce(
          (current_setting('request.headers', true)::jsonb ->> 'x-vf-code'),
          ''
        )
      )
    )
  );
