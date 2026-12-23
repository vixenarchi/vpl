-- INGEST / CHAT vector search: pgvector 0.8.2 is available on the project.
create extension if not exists vector;
create extension if not exists pg_trgm;

create table if not exists public.chat_embeddings (
  id uuid primary key default gen_random_uuid(),
  message_id uuid not null references public.chat_messages(id) on delete cascade,
  channel text not null,
  firm_id text not null default 'personal',
  model text not null,
  chunk_no integer not null default 0,
  text text not null,
  embedding vector(384) not null,
  created_at timestamptz not null default now(),
  unique (message_id, model, chunk_no)
);
create index if not exists chat_embeddings_vec_hnsw
  on public.chat_embeddings using hnsw (embedding vector_cosine_ops);
create index if not exists chat_embeddings_text_trgm
  on public.chat_embeddings using gin (text gin_trgm_ops);
create index if not exists chat_embeddings_channel_idx on public.chat_embeddings(channel);

alter table public.chat_embeddings enable row level security;
drop policy if exists chat_embeddings_team on public.chat_embeddings;
create policy chat_embeddings_team on public.chat_embeddings
  for all to authenticated using (true) with check (true);
grant select, insert, update, delete on public.chat_embeddings to authenticated;

create or replace function public.chat_search(
  p_embedding vector(384), p_query text default '', p_channel text default null, p_limit integer default 10)
returns table(message_id uuid, channel text, at timestamptz, from_member text, body text, score double precision)
language sql stable security definer set search_path = public as $$
  select m.id, m.channel, m.at, m.from_member, m.body,
         (1 - (e.embedding <=> p_embedding))::double precision as score
    from public.chat_embeddings e
    join public.chat_messages m on m.id = e.message_id
   where (p_channel is null or m.channel = p_channel)
     and e.model = 'all-MiniLM-L6-v2'
   order by e.embedding <=> p_embedding
   limit greatest(1, least(coalesce(p_limit, 10), 50));
$$;
grant execute on function public.chat_search(vector, text, text, integer) to authenticated;

create or replace function public.chat_text_search(p_query text, p_channel text default null, p_limit integer default 10)
returns table(message_id uuid, channel text, at timestamptz, from_member text, body text, score double precision)
language sql stable security definer set search_path = public as $$
  select m.id, m.channel, m.at, m.from_member, m.body,
         similarity(m.body, coalesce(p_query,''))::double precision as score
    from public.chat_messages m
   where (p_channel is null or m.channel = p_channel)
     and m.body ilike '%' || coalesce(p_query,'') || '%'
   order by similarity(m.body, coalesce(p_query,'')) desc, m.at desc
   limit greatest(1, least(coalesce(p_limit, 10), 50));
$$;
grant execute on function public.chat_text_search(text, text, integer) to authenticated;
