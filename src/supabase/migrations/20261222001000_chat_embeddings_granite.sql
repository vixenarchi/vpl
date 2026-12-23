-- The local Ollama embedding model is granite-embedding (384 dims), not all-MiniLM.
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
   order by e.embedding <=> p_embedding
   limit greatest(1, least(coalesce(p_limit, 10), 50));
$$;
grant execute on function public.chat_search(vector, text, text, integer) to authenticated;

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
   order by e.embedding <=> p_embedding::vector
   limit greatest(1, least(coalesce(p_limit, 10), 50));
$$;
grant execute on function public.chat_search_text(text, text, text, integer) to authenticated;
