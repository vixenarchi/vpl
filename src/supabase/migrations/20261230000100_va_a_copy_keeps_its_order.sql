-- vpl · va — a copy keeps its order, which means the payload has to carry it
--
-- `copyToMe` has said this since the copy was written:
--
--   A copy keeps each version's own timestamp. Without it every row of the copy
--   is created in the same statement, all with the same now(), and "the newest
--   document" stops being a fact — the desk would open whichever came back first.
--
-- That comment was true of the intent and false of the code. A later rewrite of
-- `va_read_share` (20261210000400) dropped `created_at` from the outputs while
-- still ordering by it, so the payload arrived without timestamps, the copy fell
-- back to now() for every row, and all versions in a copy landed on one instant.
-- "The newest document" then depended on which row Postgres happened to hand
-- back — heap order, which for a plain insert happens to be insertion order, so
-- it looked right.
--
-- Nothing noticed until listOutputs grew a total order. Adding `id` as the
-- tie-break for pagination is correct; on a column that is random it also made
-- the tie visible, and the desk started opening the wrong version in a copy
-- about one run in three. The pagination did not cause the bug, it exposed it.
--
-- So the payload carries the timestamp again, and the copy's ordering stops
-- being an accident of storage. Re-runnable.

create or replace function public.va_read_share(p_code text)
returns jsonb
language plpgsql stable security definer
set search_path = public
as $$
declare
  p public.va_projects;
begin
  select * into p from public.va_projects q
    join public.va_shares s on s.project_id = q.id
   where s.code = p_code and s.code is not null;
  if p.id is null then return null; end if;

  return jsonb_build_object(
    'project', jsonb_build_object(
      'id', p.id, 'title', p.title, 'brief', p.brief, 'template', p.template,
      'created_at', p.created_at, 'updated_at', p.updated_at),
    'artifacts', coalesce((select jsonb_agg(
        jsonb_build_object('id', a.id, 'kind', a.kind, 'title', a.title, 'text', a.text,
                           'file_name', a.file_name, 'file_size', a.file_size, 'pos', a.pos)
        order by a.pos, a.created_at) from public.va_artifacts a
        where a.project_id = p.id and a.deleted_at is null), '[]'::jsonb),
    'outputs', coalesce((select jsonb_agg(
        jsonb_build_object('id', o.id, 'kind', o.kind, 'title', o.title, 'body', o.body,
                           'pos', o.pos, 'created_at', o.created_at)
        order by o.created_at desc) from public.va_outputs o
        where o.project_id = p.id and o.deleted_at is null), '[]'::jsonb)
  );
end;
$$;

comment on function public.va_read_share(text) is
  'What one code opens. Outputs carry created_at so a copy can keep the order the reader saw — without it every version in a copy is created in one statement and "newest" stops being a fact.';

revoke all on function public.va_read_share(text) from public;
grant execute on function public.va_read_share(text) to anon, authenticated;
