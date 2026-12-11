/* The import function, corrected where calling it found the truth.
 *
 * 1. `vn_notes.user_id` has carried no default since v1 removed it on purpose — a
 *    row belongs to the person who made it, and an insert that does not say so is
 *    refused by policy. Both inserts now name the caller.
 * 2. The folder walk used a loop variable that was never declared.
 * 3. `title` and `body` were both a variable and a column, so PostgreSQL refused
 *    to guess (42702). The variables are `v_title` and `v_body` now; the columns
 *    keep their names.
 *
 * Replaces the function rather than editing the file that was already applied:
 * a migration that has run is history, and history is corrected by the next one.
 */

create or replace function public.vn_import_bundle(p_into uuid, p_notes jsonb)
returns jsonb
language plpgsql
security invoker
set search_path = public
as $$
declare
  me          uuid := auth.uid();
  made_dirs   int := 0;
  item        jsonb;
  segments    text[];
  seg         text;
  parent      uuid;
  found       record;
  walked      text;
  v_title     text;
  v_body      text;
  created     int := 0;
  updated     int := 0;
  unchanged   int := 0;
  binned      int := 0;
  /* path → id, so a folder named once is not asked for again for each child */
  known       text[] := '{}';
  ids         uuid[] := '{}';
  at          int;
  i           int;
  root_ok     boolean := true;
begin
  if me is null then
    raise exception 'an import runs as a person' using errcode = '42501';
  end if;

  if p_notes is null or jsonb_typeof(p_notes) <> 'array' or jsonb_array_length(p_notes) = 0 then
    raise exception 'nothing to import: send an array of {path, body}' using errcode = '22023';
  end if;

  /* the note the bundle goes into must be one this person can see and is not in
   * the bin — importing into a binned container would hide the whole result */
  if p_into is not null then
    select id into parent from public.vn_notes where id = p_into and deleted_at is null;
    if parent is null then
      raise exception 'no note to import into' using errcode = 'P0002';
    end if;
  else
    parent := null;
  end if;

  /* parents before children: a shallow path can never need a folder that a deeper
   * one would have created first, so sorting by depth makes `known` enough */
  for item in
    select value
      from jsonb_array_elements(p_notes) as t(value)
     order by array_length(string_to_array(replace(coalesce(t.value->>'path', ''), '\', '/'), '/'), 1)
  loop
    segments := array_remove(string_to_array(replace(coalesce(item->>'path', ''), '\', '/'), '/'), '');
    if array_length(segments, 1) is null then
      continue;
    end if;

    v_title := segments[array_length(segments, 1)];
    if lower(v_title) not like '%.md' then
      continue;  -- only markdown travels; anything else is not a note
    end if;
    v_title := regexp_replace(v_title, '\.md$', '', 'i');

    v_body := coalesce(item->>'body', '');
    parent := case when p_into is null then null else p_into end;
    walked := '';

    /* walk the folders of this path, creating what is missing */
    for i in 1 .. greatest(array_length(segments, 1) - 1, 0) loop
      seg := segments[i];
      walked := case when walked = '' then seg else walked || '/' || seg end;

      at := array_position(known, walked);
      if at is not null then
        if ids[at] is null then
          root_ok := false;  -- this branch was blocked by a binned folder
          exit;
        end if;
        parent := ids[at];
        continue;
      end if;

      /* the owner's own notes first, so a shared note of the same name cannot
       * swallow the import */
      select n.id, n.deleted_at into found
        from public.vn_notes n
       where n.parent_id is not distinct from parent
         and lower(n.title) = lower(seg)
       order by (n.user_id = me) desc
       limit 1;

      if found.id is not null then
        if found.deleted_at is not null then
          root_ok := false;
          known := known || walked;
          ids := ids || null::uuid;
          exit;
        end if;
        parent := found.id;
        known := known || walked;
        ids := ids || found.id;
        continue;
      end if;

      /* user_id carries no default in this suite: a row belongs to the person
       * who made it, and an insert that forgets to say so is refused by policy */
      insert into public.vn_notes (title, body, parent_id, user_id)
      values (seg, '', parent, me)
      returning id into parent;

      made_dirs := made_dirs + 1;
      known := known || walked;
      ids := ids || parent;
    end loop;

    if not root_ok then
      binned := binned + 1;
      root_ok := true;
      continue;
    end if;

    select n.id, n.body, n.deleted_at into found
      from public.vn_notes n
     where n.parent_id is not distinct from parent
       and lower(n.title) = lower(v_title)
     order by (n.user_id = me) desc
     limit 1;

    if found.id is not null then
      if found.deleted_at is not null then
        binned := binned + 1;   -- an import is not a way to undo a deletion
        continue;
      end if;
      if coalesce(found.body, '') = v_body then
        unchanged := unchanged + 1;
        continue;
      end if;
      update public.vn_notes n set body = v_body where n.id = found.id;
      updated := updated + 1;
      continue;
    end if;

    insert into public.vn_notes (title, body, parent_id, user_id)
    values (v_title, v_body, parent, me);
    created := created + 1;
  end loop;

  return jsonb_build_object(
    'created', created, 'updated', updated, 'unchanged', unchanged,
    'binned', binned, 'dirs', made_dirs
  );
end;
$$;

revoke all on function public.vn_import_bundle(uuid, jsonb) from public;
grant execute on function public.vn_import_bundle(uuid, jsonb) to authenticated;


revoke all on function public.vn_import_bundle(uuid, jsonb) from public;
grant execute on function public.vn_import_bundle(uuid, jsonb) to authenticated;
