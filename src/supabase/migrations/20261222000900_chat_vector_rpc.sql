create or replace function public.chat_embedding_upsert(
  p_message_id uuid, p_channel text, p_model text, p_text text, p_embedding text)
returns void language plpgsql security definer set search_path = public as $$
begin
  insert into public.chat_embeddings(message_id, channel, model, text, embedding)
  values (p_message_id, p_channel, p_model, p_text, p_embedding::vector)
  on conflict (message_id, model, chunk_no) do update
    set text = excluded.text, embedding = excluded.embedding, created_at = now();
end $$;
grant execute on function public.chat_embedding_upsert(uuid, text, text, text, text) to authenticated;

create or replace function public.chat_search_text(
  p_embedding text, p_query text default '', p_channel text default null, p_limit integer default 10)
returns table(message_id uuid, channel text, at timestamptz, from_member text, body text, score double precision)
language sql stable security definer set search_path = public as $$
  select m.id, m.channel, m.at, m.from_member, m.body,
         (1 - (e.embedding <=> p_embedding::vector))::double precision as score
    from public.chat_embeddings e
    join public.chat_messages m on m.id = e.message_id
   where (p_channel is null or m.channel = p_channel)
     and e.model = 'all-MiniLM-L6-v2'
   order by e.embedding <=> p_embedding::vector
   limit greatest(1, least(coalesce(p_limit, 10), 50));
$$;
grant execute on function public.chat_search_text(text, text, text, integer) to authenticated;
