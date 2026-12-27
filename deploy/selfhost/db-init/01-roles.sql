create extension if not exists vector;
create schema if not exists extensions;
create extension if not exists pgcrypto with schema extensions;
-- Roles the suite's RLS speaks to, and the two auth helpers its policies call.
-- Runs once, on the empty database, before gotrue starts.
do $$ begin
  if not exists (select 1 from pg_roles where rolname = 'anon') then create role anon nologin noinherit; end if;
  if not exists (select 1 from pg_roles where rolname = 'authenticated') then create role authenticated nologin noinherit; end if;
  if not exists (select 1 from pg_roles where rolname = 'service_role') then create role service_role nologin noinherit bypassrls; end if;
  if not exists (select 1 from pg_roles where rolname = 'authenticator') then create role authenticator nologin noinherit; end if;
end $$;

create schema if not exists auth;

-- PostgREST sets request.jwt.claims (json) on every call; older gotrue and
-- tests set request.jwt.claim.sub/role. Both shapes are read.
create or replace function auth.uid() returns uuid language sql stable as $$
  select nullif(coalesce(
    current_setting('request.jwt.claim.sub', true),
    (nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'sub')
  ), '')::uuid;
$$;

create or replace function auth.jwt() returns jsonb language sql stable as $$
  select coalesce(nullif(current_setting('request.jwt.claims', true), '')::jsonb,
                  jsonb_build_object('sub', current_setting('request.jwt.claim.sub', true),
                                     'role', current_setting('request.jwt.claim.role', true)));
$$;

grant usage on schema auth to anon, authenticated, service_role, authenticator;
