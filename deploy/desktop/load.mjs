// PGlite PoC: create a database from our schema (the dump the VM made) and smoke-test it.
import { PGlite } from '@electric-sql/pglite';
import { vector } from '@electric-sql/pglite-pgvector';
import fs from 'node:fs';

const db = new PGlite({ dataDir: './data', extensions: { vector } });
await db.waitReady;

const boot = `
do $$ begin
  create role anon nologin;
exception when duplicate_object then null; end $$;
do $$ begin
  create role authenticated nologin;
exception when duplicate_object then null; end $$;
do $$ begin
  create role service_role nologin bypassrls;
exception when duplicate_object then null; end $$;

create schema if not exists auth;
create table if not exists auth.users (
  id uuid primary key default gen_random_uuid(),
  email text unique,
  raw_app_meta_data jsonb default '{}'::jsonb,
  raw_user_meta_data jsonb default '{}'::jsonb,
  created_at timestamptz default now()
);

create or replace function auth.jwt() returns jsonb language sql stable as $$
  select coalesce(nullif(current_setting('request.jwt.claim', true), ''),
                  current_setting('request.jwt.claims', true), '{}')::jsonb $$;

create or replace function auth.uid() returns uuid language sql stable as $$
  select nullif(auth.jwt() ->> 'sub', '')::uuid $$;

create or replace function auth.role() returns text language sql stable as $$
  select coalesce(auth.jwt() ->> 'role', 'anon') $$;
`;
await db.exec(boot);
await db.exec('create extension if not exists vector;'); console.log('vector ext ok');
console.log('boot ok (roles + auth schema)');

let schema = fs.readFileSync(new URL('../db/vpl_schema.sql', import.meta.url).pathname, 'utf8');
schema = schema.replaceAll('extensions.gen_random_uuid()', 'gen_random_uuid()');
try {
  await db.exec(schema);
  console.log('schema loaded');
} catch (e) {
  console.error('schema error:', String(e).slice(0, 600));
  process.exitCode = 1;
}

const t = await db.query(`select count(*)::int as n from information_schema.tables where table_schema='public'`);
console.log('public tables:', t.rows[0].n);
const p = await db.query(`select count(*)::int as n from pg_policies where schemaname='public'`);
console.log('policies:', p.rows[0].n);
await db.close();
