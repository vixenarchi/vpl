/* An import is one question, so it is one call.
 *
 * The `/bundle` route used to write a tree note by note: a lookup, a create and an
 * update per file. For the documentation bundle a person actually has — 131 notes
 * in 12 folders — that is about 145 calls from a Worker that the free plan allows
 * fifty of, and each call is a round trip. The import could not be both correct
 * and quick that way.
 *
 * So the loop moves to where the rows are. One function takes the whole bundle as
 * jsonb and writes it inside one transaction: a container is created when a path
 * needs it, a note is updated when its words changed, and a note in the bin blocks
 * its branch instead of being resurrected — the same three rules the JavaScript
 * had, asked once.
 *
 * `security invoker`: this runs as the person who called it. Every select, insert
 * and update below is answered by row level security exactly as it would be from
 * the page, so a token that may not write a note cannot import into it. The
 * function holds no privilege of its own and must never be given one.
 *
 * The contract, unchanged from `_tree.js`:
 *   a directory → a note with children;  a `.md` file → a note, titled with the
 *   file name minus its extension;  the path only places a note, it is not stored.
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
  title       text;
  body        text;
  created     int := 0;
  updated     int := 0;
  unchanged   int := 0;
  binned      int := 0;
  /* path → id, so a folder named once is not asked for again for each child */
  known       text[] := '{}';
  ids         uuid[] := '{}';
  at          int;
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

    title := segments[array_length(segments, 1)];
    if lower(title) not like '%.md' then
      continue;  -- only markdown travels; anything else is not a note
    end if;
    title := regexp_replace(title, '\.md$', '', 'i');

    body := coalesce(item->>'body', '');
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

      insert into public.vn_notes (title, body, parent_id)
      values (seg, '', parent)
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
       and lower(n.title) = lower(title)
     order by (n.user_id = me) desc
     limit 1;

    if found.id is not null then
      if found.deleted_at is not null then
        binned := binned + 1;   -- an import is not a way to undo a deletion
        continue;
      end if;
      if coalesce(found.body, '') = body then
        unchanged := unchanged + 1;
        continue;
      end if;
      update public.vn_notes set body = body where id = found.id;
      updated := updated + 1;
      continue;
    end if;

    insert into public.vn_notes (title, body, parent_id) values (title, body, parent);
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
