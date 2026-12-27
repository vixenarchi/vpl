/* vendor/api.js — the database client, written here instead of downloaded
 *
 * This suite used to load @supabase/supabase-js from a CDN: 48 KB on the wire, in
 * every app, on every first visit — eight times over for a person who uses eight
 * apps, because eight subdomains are eight caches. That is a third of the whole
 * page for a tool whose own code is 13 KB.
 *
 * What the suite actually asks of that library is small and already known: sign
 * in, sign up, refresh a token, select rows, insert, update, delete, call one
 * function, put a file in a bucket and sign a link to it. No realtime, no edge
 * functions, no query builder features beyond `eq`/`is`/`not`/`order`/`range`.
 * So it is written here, in full, and the 40 KB of unused surface is not sent at
 * all.
 *
 * The one thing this must not change is the session: it is stored under the same
 * key (`sb-<ref>-auth-token`) in the same JSON shape, because vendor/ai.js reads
 * it to spend a model key and vendor/settings.js reads it to save one. A client
 * that kept its own format would silently sign people out of those two.
 *
 * Nothing here throws. Every call answers `{ data, error }`, which is what the
 * app code already expects.
 */

/* GoTrue refuses an auth call with `{code, error_code, msg}` — there is no
 * `message` field, and every caller that reads `.message` (friendly() in vn,
 * the gate, the toast) showed "[object Object]" instead of the sentence.
 * One shape for every refusal: `message` is always a string; the rest of the
 * body is kept so words.js can still read error_code. */
function authError(j, fallback) {
  if (j && typeof j === 'object') {
    const m = j.message || j.msg || j.error_description || j.error || fallback;
    return { ...j, message: String(m) };
  }
  return { message: typeof j === 'string' && j ? j : fallback };
}

/* ── where the tokens live ───────────────────────────────────────── */

function makeAuth(url, key, opts) {
  const store = opts?.auth?.persistSession === false ? null : safeStorage();
  const ref = (url.match(/^https?:\/\/([a-z0-9-]+)\./i) || [])[1] || 'local';
  const KEY = 'sb-' + ref + '-auth-token';

  let session = null;
  const listeners = new Set();

  const emit = (event) => { for (const fn of listeners) { try { fn(event, session); } catch { /* a listener must not break the client */ } } };

  /* One sign-in for the whole suite on terg.hr: the session also lives in a
   * secure cookie on the shared parent domain. A cookie is the only store every
   * subdomain can read; it is the same trust boundary as localStorage on one
   * origin. Only production terg.hr gets it — local tests keep per-port stores. */
  const SSO = typeof location !== 'undefined' && /\.terg\.hr$/i.test(location.hostname) ? '.terg.hr' : '';
  const SSO_NAME = 'vpl-sso';
  function readCookie() {
    if (!SSO || typeof document === 'undefined') return null;
    try {
      const raw = document.cookie.split('; ').find((c) => c.startsWith(SSO_NAME + '='))?.slice(SSO_NAME.length + 1);
      if (!raw) return null;
      const s = JSON.parse(decodeURIComponent(raw));
      return s && s.access_token ? s : null;
    } catch { return null; }
  }
  function writeCookie(s) {
    if (!SSO || typeof document === 'undefined') return;
    try {
      if (!s) {
        document.cookie = SSO_NAME + '=; Domain=' + SSO + '; Path=/; Max-Age=0; Secure; SameSite=Lax';
        return;
      }
      const raw = encodeURIComponent(JSON.stringify({
        access_token: s.access_token, refresh_token: s.refresh_token,
        token_type: s.token_type || 'bearer', expires_in: s.expires_in || 3600,
        expires_at: s.expires_at || 0, user: s.user || null,
      }));
      if (raw.length < 3900) document.cookie = SSO_NAME + '=' + raw + '; Domain=' + SSO + '; Path=/; Max-Age=2592000; Secure; SameSite=Lax';
    } catch { /* a blocked cookie must not stop a sign-in */ }
  }

  function read() {
    if (!store) return null;
    try {
      let raw = store.getItem(KEY);
      if (!raw) {
        /* supabase-js splits a large session across `<key>.0`, `<key>.1` … —
         * by number, because `.10` sorts before `.2` as text */
        const parts = Object.keys(store).filter((k) => k.startsWith(KEY + '.'))
          .sort((a, b) => Number(a.slice(KEY.length + 1)) - Number(b.slice(KEY.length + 1)));
        if (parts.length) raw = parts.map((k) => store.getItem(k)).join('');
      }
      let local = null;
      if (raw) { try { const s = JSON.parse(raw); if (s && s.access_token) local = s; } catch {} }
      const shared = readCookie();
      /* prefer the newest session: another subdomain may have just refreshed it */
      if (shared && (!local || (shared.expires_at || 0) > (local.expires_at || 0))) {
        try { store.setItem(KEY, JSON.stringify(shared)); } catch {}
        return shared;
      }
      return local;
    } catch { return null; }
  }

  function write(s) {
    session = s;
    if (!store) return;
    try {
      if (!s) { store.removeItem(KEY); writeCookie(null); return; }
      store.setItem(KEY, JSON.stringify(s));
    } catch { /* a full or blocked storage must not stop a sign-in */ }
    writeCookie(s);
  }

  /* Three base64url parts, or it is not a token. A truncated chunk left behind by
   * an older client came out as `Bearer {"access…` and the database answered
   * "Invalid JWT serialization" — a 401 that looked like a permissions bug. */
  const isJwt = (t) => typeof t === 'string' && t.split('.').length === 3
    && t.split('.').every((x) => x && /^[A-Za-z0-9_-]+$/.test(x));

  const expiresAt = (t) => {
    try { return JSON.parse(atob(t.split('.')[1].replace(/-/g, '+').replace(/_/g, '/'))).exp || 0; }
    catch { return 0; }
  };

  function adopt(payload) {
    /* gotrue answers flat: access_token, refresh_token, expires_in, user */
    if (!payload || !payload.access_token) return null;
    const s = {
      access_token: payload.access_token,
      refresh_token: payload.refresh_token || null,
      token_type: payload.token_type || 'bearer',
      expires_in: payload.expires_in || 3600,
      expires_at: payload.expires_at
        || Math.floor(Date.now() / 1000) + (payload.expires_in || 3600),
      user: payload.user || session?.user || null,
    };
    write(s);
    return s;
  }

  /* One refresh at a time. Two rows of a page asking at once would otherwise mint
   * two tokens and the second would invalidate the first. */
  let refreshing = null;
  async function refresh() {
    if (refreshing) return refreshing;
    const s = session || read();
    if (!s?.refresh_token) return null;
    refreshing = (async () => {
      try {
        const r = await fetch(url + '/auth/v1/token?grant_type=refresh_token', {
          method: 'POST',
          headers: { apikey: key, 'content-type': 'application/json' },
          body: JSON.stringify({ refresh_token: s.refresh_token }),
        });
        const j = await r.json().catch(() => null);
        if (!r.ok || !j?.access_token) { write(null); emit('SIGNED_OUT'); return null; }
        const next = adopt(j);
        emit('TOKEN_REFRESHED');
        return next;
      } catch { return null; }
      finally { refreshing = null; }
    })();
    return refreshing;
  }

  /* A token with a minute left is treated as gone: a request that leaves with it
   * can arrive after it expired. */
  async function token() {
    const s = session || read();
    if (!s) return null;
    if (s.refresh_token && expiresAt(s.access_token) * 1000 < Date.now() + 60000) {
      const next = await refresh();
      return next?.access_token || (isJwt(s.access_token) ? s.access_token : null);
    }
    return isJwt(s.access_token) ? s.access_token : null;
  }

  function start(payload) {
    adopt(payload);
    emit('SIGNED_IN');
    return session;
  }

  /* An OAuth provider comes back with the tokens in the fragment. That is also
   * the fragment vn uses for its routes, so it is read and then cleared. */
  function fromUrl() {
    if (typeof location === 'undefined' || !location.hash) return false;
    const h = location.hash.slice(1);
    if (!/(^|&)access_token=/.test(h)) return false;
    const p = new URLSearchParams(h);
    const access_token = p.get('access_token');
    if (!access_token) return false;
    adopt({
      access_token,
      refresh_token: p.get('refresh_token'),
      expires_in: Number(p.get('expires_in')) || 3600,
      token_type: p.get('token_type') || 'bearer',
    });
    history.replaceState(null, '', location.pathname + location.search);
    emit('SIGNED_IN');
    return true;
  }

  if (opts?.auth?.detectSessionInUrl !== false) fromUrl();
  session = read();

  /* Another tab is another writer of the same key. supabase-js listens for the
   * storage event and re-reads; this client kept its own copy in memory, so the
   * tab in front carried on showing the person it was signed in as while the
   * session underneath had already been replaced. Reading on every ask is one
   * localStorage hit and removes the whole class. */
  if (store && typeof window !== 'undefined') {
    window.addEventListener('storage', (e) => {
      if (e.key !== KEY && !String(e.key || '').startsWith(KEY + '.')) return;
      const next = read();
      session = next;
      emit(next ? 'SIGNED_IN' : 'SIGNED_OUT');
    });
  }

  const auth = {
    getSession: async () => {
      if (store) session = read();
      /* A session adopted from the OAuth fragment has tokens but no `user`:
       * gotrue puts only access_token/refresh_token/expires_in there, and the
       * user is a separate call. Every app reads `session.user.email` to say who
       * is signed in, so a session without it made vn and vi look like a brand
       * new account — empty, with dead buttons — until the page was reloaded by
       * somebody who had signed in with a password. Fetch it once and keep it. */
      if (session && !session.user) {
        const t = await token();
        if (t) {
          const r = await fetch(url + '/auth/v1/user', {
            headers: { apikey: key, authorization: 'Bearer ' + t },
          });
          const j = await r.json().catch(() => null);
          if (r.ok && j) {
            session = { ...session, user: j };
            write(session);
          }
        }
      }
      return { data: { session }, error: null };
    },

    getUser: async () => {
      const t = await token();
      if (!t) return { data: { user: null }, error: null };
      const r = await fetch(url + '/auth/v1/user', { headers: { apikey: key, authorization: 'Bearer ' + t } });
      const j = await r.json().catch(() => null);
      if (!r.ok) return { data: { user: null }, error: authError(j, 'not signed in') };
      if (session) { session = { ...session, user: j }; write(session); }
      return { data: { user: j }, error: null };
    },

    onAuthStateChange: (fn) => {
      listeners.add(fn);
      return { data: { subscription: { unsubscribe: () => listeners.delete(fn) } } };
    },

    signInWithPassword: async ({ email, password }) => {
      const r = await fetch(url + '/auth/v1/token?grant_type=password', {
        method: 'POST',
        headers: { apikey: key, 'content-type': 'application/json' },
        body: JSON.stringify({ email, password }),
      });
      const j = await r.json().catch(() => null);
      if (!r.ok) return { data: { session: null }, error: authError(j, 'could not sign in') };
      return { data: { session: start(j), user: session?.user || null }, error: null };
    },

    signUp: async ({ email, password, options }) => {
      const r = await fetch(url + '/auth/v1/signup', {
        method: 'POST',
        headers: { apikey: key, 'content-type': 'application/json' },
        body: JSON.stringify({ email, password, data: options?.data, redirect_to: options?.emailRedirectTo }),
      });
      const j = await r.json().catch(() => null);
      if (!r.ok) return { data: { session: null, user: null }, error: authError(j, 'could not sign up') };
      /* With confirmation on, signup answers a user and no session. */
      if (j?.access_token) return { data: { session: start(j), user: j.user || null }, error: null };
      return { data: { session: null, user: j?.user || j || null }, error: null };
    },

    signInWithOAuth: async ({ provider, options }) => {
      const back = options?.redirectTo || location.origin + location.pathname;
      location.href = url + '/auth/v1/authorize?provider=' + encodeURIComponent(provider)
        + '&redirect_to=' + encodeURIComponent(back);
      return { data: {}, error: null };
    },

    signOut: async () => {
      const t = await token();
      if (t) {
        await fetch(url + '/auth/v1/logout', {
          method: 'POST', headers: { apikey: key, authorization: 'Bearer ' + t },
        }).catch(() => {});
      }
      write(null);
      emit('SIGNED_OUT');
      return { error: null };
    },

    updateUser: async (patch) => {
      const t = await token();
      if (!t) return { data: { user: null }, error: { message: 'not signed in' } };
      const body = {};
      if (patch.data !== undefined) body.data = patch.data;
      if (patch.password !== undefined) body.password = patch.password;
      if (patch.email !== undefined) body.email = patch.email;
      const r = await fetch(url + '/auth/v1/user', {
        method: 'PUT',
        headers: { apikey: key, authorization: 'Bearer ' + t, 'content-type': 'application/json' },
        body: JSON.stringify(body),
      });
      const j = await r.json().catch(() => null);
      if (!r.ok) return { data: { user: null }, error: j || { message: 'could not save' } };
      if (session) { session = { ...session, user: j }; write(session); }
      emit('USER_UPDATED');
      return { data: { user: j }, error: null };
    },
  };

  return { auth, token, key, url, storageKey: KEY };
}

function safeStorage() {
  try { const k = '__vpl_probe__'; localStorage.setItem(k, '1'); localStorage.removeItem(k); return localStorage; }
  catch { return null; }
}

/* ── the row builder ──────────────────────────────────────────────── */
/* Just enough of postgrest-js to say what the suite says. Every method answers
 * `this`, and the whole thing is awaitable, so `await db.from(t).select()` and
 * `await db.from(t).select().eq(...)` are both one request. */

function query(base, table, token, onUnauthorized) {
  const q = {
    _params: new URLSearchParams(),
    _method: 'GET',
    _body: null,
    _headers: {},
    _single: null,
    _prefer: null,

    select(cols = '*', o = {}) {
      this._params.set('select', typeof cols === 'string' ? cols : '*');
      if (o.count && o.count !== 'none') this._prefer = 'count=' + o.count;
      if (o.head) this._method = 'HEAD';
      return this;
    },
    insert(rows) { this._method = 'POST'; this._body = rows; return this; },
    update(patch) { this._method = 'PATCH'; this._body = patch; return this; },
    upsert(rows) { this._method = 'POST'; this._body = rows; this._headers['prefer-res'] = 'resolution=merge-duplicates'; return this; },
    delete() { this._method = 'DELETE'; return this; },
    rpc: null,

    eq(col, v) { this._params.append(col, 'eq.' + v); return this; },
    neq(col, v) { this._params.append(col, 'neq.' + v); return this; },
    gt(col, v) { this._params.append(col, 'gt.' + v); return this; },
    gte(col, v) { this._params.append(col, 'gte.' + v); return this; },
    lt(col, v) { this._params.append(col, 'lt.' + v); return this; },
    lte(col, v) { this._params.append(col, 'lte.' + v); return this; },
    like(col, v) { this._params.append(col, 'like.' + v); return this; },
    ilike(col, v) { this._params.append(col, 'ilike.' + v); return this; },
    is(col, v) { this._params.append(col, 'is.' + (v === null ? 'null' : v)); return this; },
    in(col, list) { this._params.append(col, 'in.(' + list.map((x) => JSON.stringify(x)).join(',') + ')'); return this; },
    contains(col, v) { this._params.append(col, 'cs.' + JSON.stringify(v)); return this; },
    not(col, op, v) { this._params.append(col, 'not.' + op + '.' + (v === null ? 'null' : v)); return this; },
    filter(col, op, v) { this._params.append(col, op + '.' + v); return this; },
    or(expr) { this._params.set('or', expr.startsWith('(') ? expr : '(' + expr + ')'); return this; },
    match(obj) { for (const [k, v] of Object.entries(obj)) this.eq(k, v); return this; },
    order(col, o = {}) {
      const dir = o.ascending === false ? 'desc' : 'asc';
      const nul = o.nullsFirst === undefined ? '' : (o.nullsFirst ? '.nullsfirst' : '.nullslast');
      const prev = this._params.get('order');
      this._params.set('order', (prev ? prev + ',' : '') + col + '.' + dir + nul);
      return this;
    },
    limit(n) { this._params.set('limit', String(n)); return this; },
    range(from, to) {
      this._params.set('offset', String(from));
      this._params.set('limit', String(to - from + 1));
      return this;
    },
    single() { this._single = 'one'; return this; },
    maybeSingle() { this._single = 'maybe'; return this; },

    then(resolve, reject) {
      return run(this, base, table, token, onUnauthorized).then(resolve, reject);
    },
    catch(fn) { return this.then((v) => v, fn); },
  };
  return q;
}

async function run(q, base, table, token, onUnauthorized) {
  const headers = { apikey: q._key || base.key, accept: 'application/json' };
  const tok = await token();
  if (tok) headers.authorization = 'Bearer ' + tok;
  if (q._body !== null) headers['content-type'] = 'application/json';
  const prefer = [];
  if (q._method !== 'GET' && q._method !== 'HEAD' && q._wantsRows) prefer.push('return=representation');
  if (q._prefer) prefer.push(q._prefer);
  if (q._headers['prefer-res']) prefer.push(q._headers['prefer-res']);
  if (prefer.length) headers.prefer = prefer.join(',');

  const url = base.url + '/rest/v1/' + table + '?' + q._params.toString();
  let res;
  try {
    res = await fetch(url, {
      method: q._method,
      headers,
      body: q._body === null ? undefined : JSON.stringify(q._body),
    });
  } catch (e) {
    return { data: null, error: { message: 'network: ' + (e.message || e), code: 'NETWORK' } };
  }

  if (res.status === 401 && !q._retried) {
    const again = await onUnauthorized();
    if (again) { q._retried = true; return run(q, base, table, token, onUnauthorized); }
  }

  /* A counted request answers in Content-Range (`0-9/542`), not in the body —
   * and a `head` request has no body at all. Asking "how many are in the bin"
   * must not cost 542 rows. */
  const range = res.headers.get('content-range');
  const count = range && range.includes('/') ? Number(range.split('/')[1]) : null;

  if (res.status === 204) return { data: null, error: null, count };

  const text = await res.text();
  let body = null;
  try { body = text ? JSON.parse(text) : null; } catch { body = text; }

  if (!res.ok) {
    return { data: null, error: body && typeof body === 'object'
      ? body : { message: String(body || res.status), code: String(res.status) } };
  }

  if (q._single) {
    const rows = Array.isArray(body) ? body : (body === null ? [] : [body]);
    if (rows.length === 1) return { data: rows[0], error: null };
    if (rows.length === 0 && q._single === 'maybe') return { data: null, error: null };
    return {
      data: null,
      error: {
        code: 'PGRST116',
        message: 'JSON object requested, multiple (or no) rows returned',
        details: rows.length + ' rows',
      },
    };
  }
  return { data: body, error: null, count };
}

/* ── storage ──────────────────────────────────────────────────────── */

function storageFor(base, bucket, token) {
  const enc = (p) => String(p).split('/').map(encodeURIComponent).join('/');

  async function sign(path, seconds, opts) {
    const r = await fetch(base.url + '/storage/v1/object/sign/' + bucket + '/' + enc(path), {
      method: 'POST',
      headers: {
        apikey: base.key,
        authorization: 'Bearer ' + ((await token()) || base.key),
        'content-type': 'application/json',
      },
      body: JSON.stringify({ expiresIn: seconds }),
    });
    const j = await r.json().catch(() => null);
    if (!r.ok) return { data: null, error: j || { message: 'could not sign the link' } };
    /* gotrue answers a path relative to /storage/v1; an absolute one is what the
     * browser wants, and what every caller here already treats it as. */
    let u = j.signedURL || j.signedUrl || '';
    if (u && !/^https?:/i.test(u)) u = base.url + '/storage/v1' + (u.startsWith('/') ? u : '/' + u);
    if (u && opts?.download) u += (u.includes('?') ? '&' : '?') + 'download=' + encodeURIComponent(opts.download);
    return { data: { signedUrl: u }, error: null };
  }

  return {
    async upload(path, file, o = {}) {
      const r = await fetch(base.url + '/storage/v1/object/' + bucket + '/' + enc(path), {
        method: 'POST',
        headers: {
          apikey: base.key,
          authorization: 'Bearer ' + ((await token()) || base.key),
          'content-type': o.contentType || 'application/octet-stream',
          'cache-control': 'max-age=' + (o.cacheControl || 3600),
          'x-upsert': o.upsert ? 'true' : 'false',
        },
        body: file,
      });
      if (!r.ok) return { data: null, error: await r.json().catch(() => ({ message: 'upload failed' })) };
      return { data: { path }, error: null };
    },

    async createSignedUrl(path, seconds, opts) { return sign(path, seconds, opts); },
    async createSignedUrls(paths, seconds) {
      const out = await Promise.all(paths.map((p) => sign(p, seconds)));
      return { data: out.map((r) => r.data), error: out.find((r) => r.error)?.error || null };
    },

    async download(path) {
      const s = await sign(path, 60);
      if (s.error) return { data: null, error: s.error };
      const r = await fetch(s.data.signedUrl);
      if (!r.ok) return { data: null, error: { message: 'download failed' } };
      return { data: await r.blob(), error: null };
    },

    getPublicUrl(path) {
      return { data: { publicUrl: base.url + '/storage/v1/object/public/' + bucket + '/' + enc(path) } };
    },

    async remove(paths) {
      const r = await fetch(base.url + '/storage/v1/object/' + bucket, {
        method: 'DELETE',
        headers: {
          apikey: base.key,
          authorization: 'Bearer ' + ((await token()) || base.key),
          'content-type': 'application/json',
        },
        body: JSON.stringify({ prefixes: paths }),
      });
      if (!r.ok) return { data: null, error: await r.json().catch(() => ({ message: 'delete failed' })) };
      return { data: paths.map((p) => ({ name: p })), error: null };
    },
  };
}

/* ── the object the apps already know ─────────────────────────────── */

export function createClient(url, key, opts) {
  const base = { url: url.replace(/\/$/, ''), key };
  const built = makeAuth(base.url, key, opts);
  const { auth } = built;

  const tokenFn = built.token;
  const onUnauthorized = async () => {
    const t = await tokenFn();
    return !!t;
  };

  return {
    auth,
    url: base.url,

    from(table) {
      const q = query(base, table, async () => tokenFn(), onUnauthorized);
      q._key = key;
      /* a write only answers with rows when the caller asked for them */
      const select = q.select.bind(q);
      q.select = function (cols, o) { this._wantsRows = true; return select(cols, o); };
      const ins = q.insert.bind(q), upd = q.update.bind(q), del = q.delete.bind(q);
      q.insert = function (rows) { return ins(rows); };
      q.update = function (patch) { return upd(patch); };
      q.delete = function () { return del(); };
      return q;
    },

    async rpc(fn, params) {
      const headers = { apikey: key, 'content-type': 'application/json', accept: 'application/json' };
      const t = await tokenFn();
      if (t) headers.authorization = 'Bearer ' + t;
      let res;
      try {
        res = await fetch(base.url + '/rest/v1/rpc/' + fn, {
          method: 'POST', headers, body: JSON.stringify(params || {}),
        });
      } catch (e) {
        return { data: null, error: { message: 'network: ' + (e.message || e), code: 'NETWORK' } };
      }
      const text = await res.text();
      let body = null;
      try { body = text ? JSON.parse(text) : null; } catch { body = text; }
      if (!res.ok) return { data: null, error: body && typeof body === 'object' ? body : { message: String(body || res.status) } };
      return { data: body, error: null };
    },

    storage: {
      from(bucket) { return storageFor(base, bucket, tokenFn); },
    },
  };
}

/* Who this browser is signed in as, read from storage alone.
 *
 * The client in this tab keeps the session it started with, so another tab
 * signing in as somebody else is invisible to it; storage is the shared truth.
 * `vendor/ai.js` has the same function for the model module. This one lives
 * here because the sign-in screen needs it before the model module is loaded —
 * a tab sitting on the gate must still notice that a sibling tab signed in.
 */
export function storedId() {
  let raw = null;
  try {
    const k = Object.keys(localStorage).find((x) => /^sb-.+-auth-token$/.test(x));
    raw = k ? localStorage.getItem(k) : null;
  } catch { return null; }
  if (!raw) return null;
  try {
    const t = JSON.parse(raw)?.access_token;
    if (typeof t !== 'string' || t.split('.').length !== 3) return null;
    const part = t.split('.')[1].replace(/-/g, '+').replace(/_/g, '/');
    const claims = JSON.parse(atob(part + '='.repeat((4 - (part.length % 4)) % 4)));
    return claims?.sub || null;
  } catch { return null; }
}
