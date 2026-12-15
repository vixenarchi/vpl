-- vpl · vd and vc — the same order, kept for the same reason
--
-- `va_read_share` was leaving `created_at` out of its outputs while still
-- ordering by it, so a copy made from a public link had every version on one
-- instant and "the newest document" was decided by storage order. vd and vc
-- carry the same function shape and the same omission, so they carry the same
-- bug — the copy of a shared job or a shared check opens whichever version the
-- database hands back first.
--
-- vc orders ascending, which means its bug points the other way: the *oldest*
-- version looks newest. Both are fixed here, and neither changes what the reader
-- may see — only that the timestamps travel with the rows.
--
-- Re-runnable.

create or replace function public.vd_read_share(p_code text)
returns jsonb
language plpgsql stable security definer
set search_path = public
as $$
declare
  p public.vd_projects;
begin
  select * into p from public.vd_projects q
    join public.vd_shares s on s.project_id = q.id
   where s.code = p_code and s.code is not null;
  if p.id is null then return null; end if;

  return jsonb_build_object(
    'project', jsonb_build_object(
      'id', p.id, 'title', p.title, 'brief', p.brief, 'template', p.template,
      'created_at', p.created_at, 'updated_at', p.updated_at),
    'artifacts', coalesce((select jsonb_agg(
        jsonb_build_object('id', a.id, 'kind', a.kind, 'title', a.title, 'text', a.text,
                           'file_name', a.file_name, 'file_size', a.file_size, 'pos', a.pos)
        order by a.pos, a.created_at) from public.vd_artifacts a
        where a.project_id = p.id and a.deleted_at is null), '[]'::jsonb),
    'outputs', coalesce((select jsonb_agg(
        jsonb_build_object('id', o.id, 'kind', o.kind, 'title', o.title, 'body', o.body,
                           'pos', o.pos, 'created_at', o.created_at)
        order by o.created_at desc) from public.vd_outputs o
        where o.project_id = p.id and o.deleted_at is null), '[]'::jsonb)
  );
end;
$$;

revoke all on function public.vd_read_share(text) from public;
grant execute on function public.vd_read_share(text) to anon, authenticated;
comment on function public.vd_read_share(text) is
  'What one code opens. Outputs carry created_at so a copy can keep the order the reader saw.';

create or replace function public.vc_read_share(p_code text)
returns jsonb
language plpgsql stable security definer
set search_path = public
as $$
declare
  p public.vc_projects;
begin
  select * into p from public.vc_projects q
    join public.vc_shares s on s.project_id = q.id
   where s.code = p_code and s.code is not null;
  if p.id is null then return null; end if;

  return jsonb_build_object(
    'project', jsonb_build_object(
      'id', p.id, 'title', p.title, 'brief', p.brief, 'template', p.template,
      'created_at', p.created_at, 'updated_at', p.updated_at),
    'targets', coalesce((
      select jsonb_agg(jsonb_build_object(
          'id', t.id, 'name', t.name, 'status', t.status,
          'n_pass', t.n_pass, 'n_fail', t.n_fail, 'n_unknown', t.n_unknown, 'pos', t.pos)
        order by t.pos, t.created_at)
        from public.vc_targets t
       where t.project_id = p.id and t.deleted_at is null
    ), '[]'::jsonb),
    'artifacts', coalesce((
      select jsonb_agg(jsonb_build_object(
          'id', a.id, 'kind', a.kind, 'title', a.title, 'text', a.text,
          'file_name', a.file_name, 'file_size', a.file_size,
          'pos', a.pos, 'target_id', a.target_id)
        order by a.pos, a.created_at)
        from public.vc_artifacts a
       where a.project_id = p.id and a.deleted_at is null
         and (a.target_id is null or exists (
           select 1 from public.vc_targets t where t.id = a.target_id and t.deleted_at is null))
    ), '[]'::jsonb),
    'outputs', coalesce((
      select jsonb_agg(jsonb_build_object(
          'id', o.id, 'kind', o.kind, 'title', o.title, 'body', o.body,
          'pos', o.pos, 'target_id', o.target_id, 'created_at', o.created_at)
        order by o.created_at)
        from public.vc_outputs o
       where o.project_id = p.id and o.deleted_at is null
         and (o.target_id is null or exists (
           select 1 from public.vc_targets t where t.id = o.target_id and t.deleted_at is null))
    ), '[]'::jsonb)
  );
end;
$$;

revoke all on function public.vc_read_share(text) from public;
grant execute on function public.vc_read_share(text) to anon, authenticated;
comment on function public.vc_read_share(text) is
  'What one code opens. Outputs carry created_at so a copy can keep the order the reader saw.';
