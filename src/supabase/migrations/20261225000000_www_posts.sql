-- The marketing site's own two tables, so www.terg.hr is not a guest in somebody
-- else's database.
--
-- The site was written in an editor that ships its own Supabase project, and its
-- articles and editor roles lived there: a second database, with a second set of
-- keys, reachable only through that editor's portal. This moves the two tables
-- it actually uses into this project, where every other application already
-- lives, so one account and one database is finally literally true.
--
-- Re-runnable, because a migration somebody may run twice is a migration that
-- says what it means: every policy is dropped before it is written, every object
-- is created only if it is missing, and the two published articles are inserted
-- only when their slug is not already here.

-- ── roles ──────────────────────────────────────────────────────────────────
do $$ begin
  create type public.app_role as enum ('admin', 'editor', 'user');
exception when duplicate_object then null;
end $$;

create table if not exists public.user_roles (
  id uuid primary key default gen_random_uuid(),
  user_id uuid references auth.users(id) on delete cascade not null,
  role public.app_role not null,
  created_at timestamptz not null default now(),
  unique (user_id, role)
);

grant select on public.user_roles to authenticated;
grant all on public.user_roles to service_role;

alter table public.user_roles enable row level security;

drop policy if exists "Users can read their own roles" on public.user_roles;
create policy "Users can read their own roles"
on public.user_roles for select to authenticated
using (auth.uid() = user_id);

create or replace function public.has_role(_user_id uuid, _role public.app_role)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1 from public.user_roles
    where user_id = _user_id and role = _role
  )
$$;

grant execute on function public.has_role(uuid, public.app_role)
  to anon, authenticated, service_role;

-- An address at this project's own domain is the whole authorisation story: the
-- person who can read the mailbox is the person who may write here. Lovable's
-- version of this trigger did the same; it is kept because it is the only thing
-- standing between a stranger with a sign-up form and the editor.
create or replace function public.grant_terg_domain_admin()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if new.email is not null
     and new.email_confirmed_at is not null
     and lower(new.email) like '%@terg.hr' then
    insert into public.user_roles (user_id, role)
    values (new.id, 'admin')
    on conflict (user_id, role) do nothing;
  end if;
  return new;
end;
$$;

drop trigger if exists on_auth_user_terg_domain_admin on auth.users;
create trigger on_auth_user_terg_domain_admin
after insert or update of email_confirmed_at, email on auth.users
for each row execute function public.grant_terg_domain_admin();

-- ── posts ──────────────────────────────────────────────────────────────────
create table if not exists public.posts (
  id uuid primary key default gen_random_uuid(),
  slug text not null unique,
  title text not null,
  summary text not null default '',
  category text not null default 'Articles',
  author_name text not null default 'TERG',
  author_id uuid,
  status text not null default 'draft',
  published_at timestamptz,
  external_url text,
  cover_image_url text,
  blocks jsonb not null default '[]'::jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

grant select on public.posts to anon;
grant select, insert, update, delete on public.posts to authenticated;
grant all on public.posts to service_role;

alter table public.posts enable row level security;

drop policy if exists "Anyone can read published posts" on public.posts;
create policy "Anyone can read published posts"
on public.posts for select to anon, authenticated
using (status = 'published');

drop policy if exists "Editors and admins can read all posts" on public.posts;
create policy "Editors and admins can read all posts"
on public.posts for select to authenticated
using (
  public.has_role(auth.uid(), 'admin')
  or public.has_role(auth.uid(), 'editor')
);

drop policy if exists "Editors and admins can insert posts" on public.posts;
create policy "Editors and admins can insert posts"
on public.posts for insert to authenticated
with check (
  public.has_role(auth.uid(), 'admin')
  or public.has_role(auth.uid(), 'editor')
);

drop policy if exists "Editors and admins can update posts" on public.posts;
create policy "Editors and admins can update posts"
on public.posts for update to authenticated
using (
  public.has_role(auth.uid(), 'admin')
  or public.has_role(auth.uid(), 'editor')
)
with check (
  public.has_role(auth.uid(), 'admin')
  or public.has_role(auth.uid(), 'editor')
);

drop policy if exists "Editors and admins can delete posts" on public.posts;
create policy "Editors and admins can delete posts"
on public.posts for delete to authenticated
using (
  public.has_role(auth.uid(), 'admin')
  or public.has_role(auth.uid(), 'editor')
);

create or replace function public.set_posts_updated_at()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  new.updated_at := now();
  if new.status not in ('draft', 'published') then
    raise exception 'Invalid post status: %', new.status;
  end if;
  if new.status = 'published' and new.published_at is null then
    new.published_at := now();
  end if;
  return new;
end;
$$;

drop trigger if exists posts_before_write on public.posts;
create trigger posts_before_write
before insert or update on public.posts
for each row execute function public.set_posts_updated_at();

-- ── figures ────────────────────────────────────────────────────────────────
-- The bucket has to exist before a policy can name it; a policy on a bucket
-- nobody can find is a policy that does nothing.
insert into storage.buckets (id, name, public)
values ('article-figures', 'article-figures', true)
on conflict (id) do update set public = true;

drop policy if exists "Public can view article figures" on storage.objects;
create policy "Public can view article figures"
on storage.objects for select to public
using (bucket_id = 'article-figures');

drop policy if exists "Editors and admins can upload article figures" on storage.objects;
create policy "Editors and admins can upload article figures"
on storage.objects for insert to authenticated
with check (
  bucket_id = 'article-figures'
  and (public.has_role(auth.uid(), 'admin') or public.has_role(auth.uid(), 'editor'))
);

drop policy if exists "Editors and admins can update article figures" on storage.objects;
create policy "Editors and admins can update article figures"
on storage.objects for update to authenticated
using (
  bucket_id = 'article-figures'
  and (public.has_role(auth.uid(), 'admin') or public.has_role(auth.uid(), 'editor'))
);

drop policy if exists "Editors and admins can delete article figures" on storage.objects;
create policy "Editors and admins can delete article figures"
on storage.objects for delete to authenticated
using (
  bucket_id = 'article-figures'
  and (public.has_role(auth.uid(), 'admin') or public.has_role(auth.uid(), 'editor'))
);

-- ── what was already published ─────────────────────────────────────────────
-- Two articles, carried over from the other database so the site does not go
-- quiet the moment it points here. Change them here from now on; the copy in the
-- editor's project is no longer read by anything.
insert into public.posts (slug, title, summary, category, author_name, status, published_at, external_url, blocks)
values
(
  'why-terg-exists',
  'Why Terg exists',
  'A project in two streams, and a rule about what a tool owes you: the tool owes you leaving.',
  'Articles',
  'Vixen · TERG',
  'published',
  '2026-11-28T10:00:00Z',
  'https://vn.terg.hr/#/s/b017d36e641c48da',
  '[
    {"id":"b1","type":"paragraph","text":"A project in two streams, and a rule about what a tool owes you."},
    {"id":"b2","type":"heading","level":2,"text":"The tool owes you leaving"},
    {"id":"b3","type":"paragraph","text":"Every application here answers one question and then gets out of the way. Notes, ideas, requirements, a dictionary, documents, compliance, keys, architecture — none of them is a platform, and none of them wants to be the place you live."},
    {"id":"b4","type":"heading","level":2,"text":"Zero architecture"},
    {"id":"b5","type":"paragraph","text":"One repository, one database, no server of ours to keep warm. Cloudflare serves the pages; Supabase holds the rows. Nothing is installed, so leaving is also one page."},
    {"id":"b6","type":"heading","level":2,"text":"What is refused"},
    {"id":"b7","type":"paragraph","text":"No analytics, no beacon, no third-party script, no cookie banner. A page that needs a script to render is slower than the product it is selling."},
    {"id":"b8","type":"table","label":"Table 1","caption":"Core commitments across the Vixen suite (Apache-2.0)","headers":["Commitment","Implementation","What it guarantees"],"rows":[["No framework","Plain ES modules, no bundler","Readable source with zero build lock-in"],["No build step","Files are the deployment","Inspect, fork, and run in three commands"],["No third-party","No analytics, beacon, or font CDN","No trackers and no cookie banner"],["Apache-2.0","Open source at github.com/vixenarchi/vpl","Read it, fork it, run it, sell what you build"]],"alignments":["left","left","left"]},
    {"id":"b9","type":"heading","level":2,"text":"The address"},
    {"id":"b10","type":"paragraph","text":"One address, read by a person: req@terg.hr. Written in vn and shared with a link."}
  ]'::jsonb
),
(
  'projekt-terg-vixen-arrived-in-a-week',
  'Projekt Terg has started, and Vixen arrived in a week',
  'Terg exists as a project in two streams: Vixen (eight daily helpers sharing one account and one look) and Eva-B (an open-source autonomous core system for small businesses and solo proprietors).',
  'From the build',
  'TERG',
  'published',
  '2026-11-27T12:00:00Z',
  'https://github.com/vixenarchi/vpl',
  '[
    {"id":"p1","type":"paragraph","text":"Terg exists as a project in two streams. The first stream, Vixen, is a set of small tools that share one account and one look: notes, ideas, requirements, a dictionary, documents, compliance, keys and codes, architecture. The second stream is Eva-B: an open source autonomous core system for small businesses and solo proprietors."},
    {"id":"p2","type":"paragraph","text":"What is unusual is the time. A week ago there was a specification and a pair of hands; today they are live, tested, and readable — written in the open at github.com/vixenarchi/vpl. They are not natural. They have no face, no body, and they are one hundred per cent artificial."},
    {"id":"p3","type":"table","label":"Table 1","caption":"The eight Vixen applications live under terg.hr","headers":["Code","Tool","Group","Address"],"rows":[["vn","Notes","Write","vn.terg.hr"],["vi","Ideas","Think","vi.terg.hr"],["vd","Documents","Run the work","vd.terg.hr"],["vc","Compliance","Run the work","vc.terg.hr"],["vp","Keys & codes","Build","vp.terg.hr"],["va","Architecture","Build","va.terg.hr"]],"alignments":["left","left","left","left"]},
    {"id":"p4","type":"quote","text":"Every number in a sketch is somebody''s, and every tool owes you leaving.","attribution":"TERG · Vixen"}
  ]'::jsonb
)
on conflict (slug) do nothing;
