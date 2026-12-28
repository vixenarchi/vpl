// PGlite + Supabase Lite — lokalni "desktop" backend + vn app na istom portu.
//   /rest/v1/*  /auth/v1/*  /storage/v1/*  -> @supabase/lite (PGlite baza)
//   ostalo (/, /app.js, /vendor/...)       -> src/apps/vn (statično, kao ./src/serve)
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { App } from '@supabase/lite';
import { createPgliteConnection } from '@supabase/lite/pglite';
import { vector } from '@electric-sql/pglite-pgvector';

const APPS = { vn: 54322, vi: 54323, vr: 54324, vz: 54325, vd: 54326, vc: 54327, vp: 54328, va: 54329, vf: 54330 };
const BASE = process.env.VPL_APPS || path.resolve(path.dirname(new URL(import.meta.url).pathname), '../../src/apps');
const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css',
  '.json': 'application/json', '.svg': 'image/svg+xml', '.png': 'image/png', '.ico': 'image/x-icon' };

const connection = await createPgliteConnection({ url: './data', pgliteOptions: { extensions: { vector } } });
const app = new App({ connection, auth: { enabled: true }, options: { server: { apiKeys: false } } });
console.log('pglite + lite ok');

await connection.exec(`
  create table if not exists public.local_users (
    id uuid primary key default gen_random_uuid(),
    email text unique not null,
    pass text not null,
    created_at timestamptz not null default now()
  );
  alter table public.local_users enable row level security;`).catch(()=>{});
const hashPass = (pw) => crypto.createHash('sha256').update(String(pw)).digest('hex');
const lit = (v) => "'" + String(v).replace(/'/g, "''") + "'";
const findUser = async (email) => {
  const r = await connection.exec(`select id, email, pass from public.local_users where lower(email)=lower(${lit(email)})`);
  return r.rows[0] || null;
};
const mkUser = async (email, pw) => {
  const r = await connection.exec(`insert into public.local_users(email, pass) values (${lit(email)}, ${lit(hashPass(pw))}) returning id, email`);
  const u = r.rows[0];
  await connection.exec(`insert into auth.users(id,email) values ('${u.id}','${u.email.replace(/'/g,"''")}') on conflict do nothing`).catch(()=>{});
  return u;
};

const LOCAL_USER = { id: '00000000-0000-4000-8000-000000000001', aud: 'authenticated', role: 'authenticated',
  email: 'local@vpl.local', email_confirmed_at: new Date().toISOString(), app_metadata: { provider: 'email' },
  user_metadata: {} };

// a token the app's own client accepts; the server does not verify it (apiKeys are off, RLS is bypassed
// for this single local user). Real auth comes when a real account exists.
function fakeJwt(user = LOCAL_USER) {
  const b = (o) => Buffer.from(JSON.stringify(o)).toString('base64url');
  const exp = Math.floor(Date.now() / 1000) + 3600;
  const h = b({ alg: 'HS256', typ: 'JWT' });
  const pl = b({ sub: user.id, email: user.email, role: 'authenticated', aud: 'authenticated', exp });
  const sig = crypto.createHmac('sha256', 'unsafe-secret-change-me').update(h + '.' + pl).digest('base64url');
  return h + '.' + pl + '.' + sig;
}

const authStub = (req, res, url) => {
  const send = (code, o) => { res.writeHead(code, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(o)); };
  if (url.pathname === '/auth/v1/settings') return send(200, { external: { google: true }, disable_signup: false, mailer_autoconfirm: true });
  if (url.pathname === '/auth/v1/authorize') {
    // local desktop: no Google round trip — hand the app a session in the fragment
    const back = url.searchParams.get('redirect_to') || ('http://127.0.0.1:' + (url.port || '54322') + '/');
    const p = new URLSearchParams({ access_token: fakeJwt(), refresh_token: 'local', expires_in: '3600', token_type: 'bearer' });
    res.writeHead(302, { Location: back + '#' + p.toString() });
    return res.end();
  }
  if (url.pathname === '/auth/v1/token' || url.pathname === '/auth/v1/signup') {
    const chunks = []; req.on('data', (c) => chunks.push(c));
    return req.on('end', async () => {
      try {
        const { email = '', password = '' } = JSON.parse(Buffer.concat(chunks).toString() || '{}');
        if (!email || String(password).length < 6) return send(400, { code: 400, error_code: 'weak_password', msg: 'a password of 6+ characters is needed.' });
        let u = await findUser(email);
        if (url.pathname.endsWith('/signup')) {
          if (u) return send(400, { code: 422, error_code: 'user_already_exists', msg: 'that address already has an account - sign in instead' });
          u = await mkUser(email, password);
        } else {
          if (!u) u = await mkUser(email, password);            // local desktop: first sign-in creates the account
          else if (u.pass !== hashPass(password)) return send(400, { error: 'invalid_grant', error_code: 'invalid_credentials', msg: 'Invalid login credentials' });
        }
        const user = { id: u.id, aud: 'authenticated', role: 'authenticated', email: u.email, app_metadata: { provider: 'email' }, user_metadata: {} };
        return send(200, { access_token: fakeJwt(u), token_type: 'bearer', expires_in: 3600, expires_at: Math.floor(Date.now() / 1000) + 3600, refresh_token: 'local', user });
      } catch (e) { console.error('authjson', e.message, chunks.length); return send(400, { msg: 'bad json' }); }
    });
  }
  if (url.pathname === '/auth/v1/user') return send(200, LOCAL_USER);
  if (url.pathname === '/auth/v1/logout') return send(204, {});
  return send(404, { error: 'not_implemented' });
};

function handlerFor(app, port) {
  const ROOT = path.join(BASE, app);
  return async (req, res) => {
    const url = new URL(req.url, 'http://localhost');
    try {
      if (url.pathname.startsWith('/auth/v1/')) return authStub(req, res, url);
      if (url.pathname.startsWith('/storage/v1/')) return (await storageRoute(req, res, url));
      if (url.pathname.startsWith('/rest/v1/') || url.pathname.startsWith('/storage/v1/')) {
        const chunks = []; for await (const c of req) chunks.push(c);
        const body = chunks.length ? Buffer.concat(chunks) : undefined;
        const request = new Request(url, { method: req.method, headers: req.headers,
          body: body && req.method !== 'GET' && req.method !== 'HEAD' ? body : undefined });
        const r = await appFetch(request);
        res.writeHead(r.status, Object.fromEntries(r.headers.entries()));
        return res.end(Buffer.from(await r.arrayBuffer()));
      }
      let pth = url.pathname === '/' ? '/index.html' : url.pathname;
      if (pth === '/config.local.js') {
        res.writeHead(200, { 'Content-Type': 'text/javascript' });
        return res.end(`window.__VPL_CONFIG__ = { url: 'http://127.0.0.1:${port}', anon: 'local-anon' };\n`);
      }
      const file = path.join(ROOT, pth);
      if (!file.startsWith(ROOT) || !fs.existsSync(file) || !fs.statSync(file).isFile()) {
        res.writeHead(404); return res.end('not found');
      }
      res.writeHead(200, { 'Content-Type': MIME[path.extname(file)] || 'application/octet-stream' });
      return res.end(fs.readFileSync(file));
    } catch (e) {
      console.error('ERR', String(e).slice(0, 300));
      res.writeHead(500); res.end(String(e));
    }
  };
}

const STORAGE_DIR = path.resolve(process.cwd(), 'storage');
const safePath = (bucket, rel) => {
  const p = path.normalize(path.join(STORAGE_DIR, bucket, rel));
  if (!p.startsWith(STORAGE_DIR)) return null;
  return p;
};
async function storageRoute(req, res, url) {
  const m = url.pathname.match(/^\/storage\/v1\/object\/(?:sign\/|public\/)?([^/]+)\/(.*)$/);
  if (req.method === 'POST' && /^\/storage\/v1\/object\/sign\//.test(url.pathname)) {
    const [, bucket, rel] = url.pathname.match(/^\/storage\/v1\/object\/sign\/([^/]+)\/(.*)$/);
    res.writeHead(200, { 'Content-Type': 'application/json' });
    return res.end(JSON.stringify({ signedURL: '/object/sign/' + bucket + '/' + rel + '?token=local' }));
  }
  if (req.method === 'DELETE') {
    const m2 = url.pathname.match(/^\/storage\/v1\/object\/([^/]+)$/);
    if (m2) {
      let b = ''; for await (const c of req) b += c;
      const { prefixes = [] } = JSON.parse(b || '{}');
      for (const rel of prefixes) { const f = safePath(m2[1], rel); if (f && fs.existsSync(f)) fs.rmSync(f, { force: true }); }
      res.writeHead(200, { 'Content-Type': 'application/json' });
      return res.end(JSON.stringify([]));
    }
  }
  if (!m) return false;
  const [, bucket, rel] = m;
  const f = safePath(decodeURIComponent(bucket), decodeURIComponent(rel));
  if (!f) { res.writeHead(400); res.end('bad path'); return true; }
  if (req.method === 'POST' || req.method === 'PUT') {
    const chunks = []; for await (const c of req) chunks.push(c);
    fs.mkdirSync(path.dirname(f), { recursive: true });
    fs.writeFileSync(f, Buffer.concat(chunks));
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ Key: bucket + '/' + rel }));
    return true;
  }
  if (req.method === 'GET' || req.method === 'HEAD') {
    if (!fs.existsSync(f)) { res.writeHead(404); res.end('not found'); return true; }
    res.writeHead(200); res.end(fs.readFileSync(f)); return true;
  }
  res.writeHead(405); res.end(); return true;
}

const appFetch = (request) => app.fetch(request, { peerAddress: '127.0.0.1' });
for (const [name, port] of Object.entries(APPS)) {
  http.createServer(handlerFor(name, port)).listen(port, '0.0.0.0',
    () => console.log(`http://127.0.0.1:${port} — ${name}`));
}
