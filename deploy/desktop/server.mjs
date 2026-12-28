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

const LOCAL_USER = { id: '00000000-0000-4000-8000-000000000001', aud: 'authenticated', role: 'authenticated',
  email: 'local@vpl.local', email_confirmed_at: new Date().toISOString(), app_metadata: { provider: 'email' },
  user_metadata: {} };

// a token the app's own client accepts; the server does not verify it (apiKeys are off, RLS is bypassed
// for this single local user). Real auth comes when a real account exists.
function fakeJwt() {
  const b = (o) => Buffer.from(JSON.stringify(o)).toString('base64url');
  const exp = Math.floor(Date.now() / 1000) + 3600;
  const h = b({ alg: 'HS256', typ: 'JWT' });
  const pl = b({ sub: LOCAL_USER.id, email: LOCAL_USER.email, role: 'authenticated', aud: 'authenticated', exp });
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
  if (url.pathname === '/auth/v1/token') {
    return send(200, { access_token: fakeJwt(), token_type: 'bearer', expires_in: 3600, expires_at: Math.floor(Date.now() / 1000) + 3600,
      refresh_token: 'local', user: LOCAL_USER });
  }
  if (url.pathname === '/auth/v1/signup') return send(200, { access_token: fakeJwt(), token_type: 'bearer', expires_in: 3600,
    refresh_token: 'local', user: LOCAL_USER });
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

const appFetch = (request) => app.fetch(request, { peerAddress: '127.0.0.1' });
for (const [name, port] of Object.entries(APPS)) {
  http.createServer(handlerFor(name, port)).listen(port, '0.0.0.0',
    () => console.log(`http://127.0.0.1:${port} — ${name}`));
}
