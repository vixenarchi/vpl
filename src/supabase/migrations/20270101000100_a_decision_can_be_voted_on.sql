-- VOTE-01 — a decision can be voted on.
--
-- One row per person per decision: (kind, target, user_id) is the key, so a
-- second press replaces the first and pressing again takes the vote back.
-- `kind` names what is being voted on ('vd_output', 'vc_output' …), `target`
-- is that row's id.

create table if not exists public.vpl_votes (
  id uuid primary key default gen_random_uuid(),
  kind text not null,
  target uuid not null,
  user_id uuid not null default auth.uid(),
  value smallint not null check (value in (-1, 1)),
  created_at timestamptz not null default now(),
  unique (kind, target, user_id)
);

create index if not exists vpl_votes_target_idx on public.vpl_votes (kind, target);

alter table public.vpl_votes enable row level security;

drop policy if exists vpl_votes_team on public.vpl_votes;
create policy vpl_votes_team on public.vpl_votes
  for all to authenticated using (true) with check (true);

grant select, insert, delete on public.vpl_votes to authenticated;
