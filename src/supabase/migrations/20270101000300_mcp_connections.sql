-- MCP connections — a person's own AI client can be given a token that speaks
-- for them, and only they see or revoke it.
--
-- The token is shown once (vplmcp_…); the database keeps its sha256. Every
-- look is scoped by user_id, so a token can do what its owner can do and
-- nothing else.

create table if not exists public.vpl_mcp_tokens (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid(),
  name text not null default 'my client',
  token_hash text not null unique,
  created_at timestamptz not null default now(),
  last_used_at timestamptz,
  revoked_at timestamptz
);

create index if not exists vpl_mcp_tokens_user_idx on public.vpl_mcp_tokens (user_id);

alter table public.vpl_mcp_tokens enable row level security;

drop policy if exists vpl_mcp_tokens_own on public.vpl_mcp_tokens;
create policy vpl_mcp_tokens_own on public.vpl_mcp_tokens
  for all to authenticated using (user_id = auth.uid()) with check (user_id = auth.uid());

grant select, insert, update, delete on public.vpl_mcp_tokens to authenticated;

-- The door (api.terg.hr/mcp) has no session: it presents a sha256 hash and gets
-- the owner back (or nothing). Runs as the definer, so it must be small and
-- read-only apart from the last_used stamp.
create or replace function public.vpl_mcp_token_user(p_hash text)
returns uuid
language sql
security definer
set search_path = public
as $$
  update public.vpl_mcp_tokens
     set last_used_at = now()
   where token_hash = p_hash and revoked_at is null
  returning user_id;
$$;

revoke all on function public.vpl_mcp_token_user(text) from public;
grant execute on function public.vpl_mcp_token_user(text) to anon, authenticated;
