-- VEC-01 security: a search returns only channels the actor may read.
create or replace function public.chat_can_read(p_channel text)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (
    select 1
      from public.chat_members cm
      join public.team_members tm on tm.member = cm.member
     where cm.channel = p_channel
       and cm.member = coalesce(auth.jwt()->>'email','')
       and (tm.role <> 'agent'
            or p_channel = 'team'
            or p_channel = case cm.member
                 when 'lab@vpl.local' then 'lab'
                 when 'swarmlab@vpl.local' then 'lab'
                 when 'eva-agent@vpl.local' then 'host'
                 when 'particle1@vpl.local' then 'particle1'
                 when 'erp@terg.hr' then 'erp'
                 else split_part(cm.member,'@',1) end)
  );
$$;
grant execute on function public.chat_can_read(text) to authenticated;

create or replace function public.chat_search_text(
  p_embedding text, p_query text default '', p_channel text default null, p_limit integer default 10)
returns table(message_id uuid, channel text, at timestamptz, from_member text, body text, score double precision)
language sql stable security definer set search_path = public as $$
  select m.id, m.channel, m.at, m.from_member, m.body,
         (1 - (e.embedding <=> p_embedding::vector))::double precision as score
    from public.chat_embeddings e
    join public.chat_messages m on m.id = e.message_id
   where (p_channel is null or m.channel = p_channel)
     and e.model = 'granite-embedding'
     and public.chat_can_read(m.channel)
   order by e.embedding <=> p_embedding::vector
   limit greatest(1, least(coalesce(p_limit, 10), 50));
$$;
grant execute on function public.chat_search_text(text, text, text, integer) to authenticated;

create or replace function public.chat_text_search(p_query text, p_channel text default null, p_limit integer default 10)
returns table(message_id uuid, channel text, at timestamptz, from_member text, body text, score double precision)
language sql stable security definer set search_path = public as $$
  select m.id, m.channel, m.at, m.from_member, m.body,
         similarity(m.body, coalesce(p_query,''))::double precision as score
    from public.chat_messages m
   where (p_channel is null or m.channel = p_channel)
     and public.chat_can_read(m.channel)
     and m.body ilike '%' || coalesce(p_query,'') || '%'
   order by similarity(m.body, coalesce(p_query,'')) desc, m.at desc
   limit greatest(1, least(coalesce(p_limit, 10), 50));
$$;
grant execute on function public.chat_text_search(text, text, integer) to authenticated;
