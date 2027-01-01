-- One door for the MCP endpoint: the caller presents the sha256 of its token,
-- names a tool and passes an argument; the function does the rest as the
-- owner of that token. Everything is scoped by user_id, so a token can read
-- what its owner can read and nothing else.

create or replace function public.vpl_mcp_call(p_hash text, p_tool text, p_arg jsonb default '{}'::jsonb)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  uid uuid;
  q text;
begin
  uid := public.vpl_mcp_token_user(p_hash);
  if uid is null then
    return jsonb_build_object('error', 'bad or revoked token');
  end if;

  if p_tool = 'whoami' then
    return jsonb_build_object(
      'user_id', uid,
      'email', (select email from auth.users where id = uid),
      'app', 'vpl');

  elsif p_tool = 'notes_list' then
    return coalesce((
      select jsonb_agg(jsonb_build_object('id', id, 'title', title, 'updated_at', updated_at) order by updated_at desc)
      from (select id, title, updated_at from vn_notes
             where user_id = uid and deleted_at is null
             order by updated_at desc limit 30) s), '[]'::jsonb);

  elsif p_tool = 'notes_search' then
    q := coalesce(p_arg->>'q', '');
    return coalesce((
      select jsonb_agg(jsonb_build_object('id', id, 'title', title))
      from (select id, title from vn_notes
             where user_id = uid and deleted_at is null
               and (title ilike '%' || q || '%' or body ilike '%' || q || '%')
             order by updated_at desc limit 30) s), '[]'::jsonb);

  elsif p_tool = 'notes_read' then
    return coalesce((
      select jsonb_build_object('id', id, 'title', title, 'body', body, 'updated_at', updated_at)
      from vn_notes
      where user_id = uid and deleted_at is null and id::text = coalesce(p_arg->>'id', '')), 
      jsonb_build_object('error', 'no such note'));

  elsif p_tool = 'notes_write' then
    insert into vn_notes (user_id, title, body)
    values (uid, coalesce(p_arg->>'title', 'untitled'), coalesce(p_arg->>'body', ''))
    returning jsonb_build_object('id', id, 'title', title) into q;
    return q::jsonb;

  else
    return jsonb_build_object('error', 'unknown tool: ' || coalesce(p_tool, ''));
  end if;
end;
$$;

revoke all on function public.vpl_mcp_call(text, text, jsonb) from public;
grant execute on function public.vpl_mcp_call(text, text, jsonb) to anon, authenticated;
