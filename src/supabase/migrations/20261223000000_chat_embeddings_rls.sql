-- VEC-01: embeddings live behind the same channel boundary as chat messages.
-- Direct table access is read-only and scoped by chat_can_read(channel);
-- writes remain through chat_embedding_upsert (security definer).

drop policy if exists chat_embeddings_team on public.chat_embeddings;
drop policy if exists chat_embeddings_read on public.chat_embeddings;
create policy chat_embeddings_read on public.chat_embeddings
  for select to authenticated
  using (public.chat_can_read(channel));

revoke insert, update, delete on public.chat_embeddings from authenticated;
grant select on public.chat_embeddings to authenticated;

create or replace function public.chat_search(
  p_embedding vector(384), p_query text default '', p_channel text default null, p_limit integer default 10)
returns table(message_id uuid, channel text, at timestamptz, from_member text, body text, score double precision)
language sql stable security definer set search_path = public as $$
  select m.id, m.channel, m.at, m.from_member, m.body,
         (1 - (e.embedding <=> p_embedding))::double precision as score
    from public.chat_embeddings e
    join public.chat_messages m on m.id = e.message_id
   where (p_channel is null or m.channel = p_channel)
     and e.model = 'granite-embedding'
     and public.chat_can_read(m.channel)
   order by e.embedding <=> p_embedding
   limit greatest(1, least(coalesce(p_limit, 10), 50));
$$;
grant execute on function public.chat_search(vector, text, text, integer) to authenticated;
