/* vpl · shell — the data layer every app shares.
 *
 * Each app used to carry its own copy of this: the client, pages(), the whole
 * auth block and the whole shares surface, five times over, and a fix in one
 * was a fix in one. This is the one copy. What belongs to an app — table
 * names, columns, buckets — arrives as a config; what belongs to the suite
 * stays here.
 *
 * Staged into each app's vendor/ by ./src/tools/stage.sh like the rest of the
 * shell: copied, never imported across app folders, so an app keeps working
 * when the rest of the repo is gone.
 */

import { createClient, storedId } from './api.js';
export { storedId };

let _client = null;

function cfg() {
  const c = window.__VPL_CONFIG__;
  if (!c) throw new Error('missing config.local.js');
  return c;
}

/* ── pages ──────────────────────────────────────────────────────────
 * PostgREST answers at most `api.max_rows` rows and says nothing when it stops.
 * An account that outgrows that ceiling loses the tail of every list in
 * silence — rows are in the database, the app simply never asks. vn found this
 * by importing a folder of documents: 1194 notes, a tree of a thousand, and no
 * error anywhere.
 *
 * `build()` must return a fresh query for one page (a Supabase builder is
 * consumed by the first await). `order` is applied inside, because a page of a
 * sort with ties repeats or skips rows — an import creates exactly that, and
 * `id` as the last tie-break makes the order total.
 */
const PAGE = 1000;

export async function pages(build, order = []) {
  const all = [];
  for (let from = 0; ; from += PAGE) {
    let q = build().range(from, from + PAGE - 1);
    for (const [col, opts] of order) q = q.order(col, opts);
    const { data, error } = await q;
    if (error) throw error;
    all.push(...(data || []));
    if (!data || data.length < PAGE) return all;
  }
}

/* The client is ours and local — vendor/api.js, staged from
 * packages/shell/api.js — instead of 48 KB of @supabase/supabase-js from a CDN.
 * That library brought realtime, edge functions and a query builder surface this
 * app never calls; the replacement is 7 KB and speaks the same few things. */
export async function client() {
  if (_client) return _client;
  const c = cfg();
  if (!c.url || !c.anon) throw new Error('no configuration: copy config.example.js to config.local.js');
  _client = createClient(c.url, c.anon, {
    auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: true },
  });
  return _client;
}

/* ── auth ─────────────────────────────────────────────────────────── */
export async function session() {
  const db = await client();
  const { data } = await db.auth.getSession();
  return data.session ?? null;
}

export async function signIn(email, password) {
  const db = await client();
  const { error } = await db.auth.signInWithPassword({ email, password });
  if (error) throw error;
}

export async function signUp(email, password) {
  const db = await client();
  const { data, error } = await db.auth.signUp({
    email, password, options: { emailRedirectTo: location.origin + location.pathname },
  });
  if (error) throw error;
  if (!data.session) throw new Error('confirm your address first');
}

export async function signInWithGoogle() {
  const db = await client();
  const { error } = await db.auth.signInWithOAuth({
    provider: 'google',
    options: { redirectTo: location.origin + location.pathname },
  });
  if (error) throw error;
}

/* Signing out must leave nothing behind that could sign anybody back in: the
 * client drops its session, and every chunk of it still in storage goes too.
 * supabase-js writes sb-<ref>-auth-token plus .0/.1 for a large session, and a
 * leftover chunk is what makes "log out" a suggestion rather than an event. */
export async function signOut() {
  const db = await client();
  try { await db.auth.signOut({ scope: 'local' }); } catch { /* already gone */ }
  const c = cfg();
  const ref = String(c.url || '').replace(/^https?:\/\//, '').split('.')[0];
  try {
    for (const k of Object.keys(localStorage)) {
      if (k === `sb-${ref}-auth-token` || k.startsWith(`sb-${ref}-auth-token.`)) localStorage.removeItem(k);
    }
  } catch { /* private mode */ }
}

/** The live token, from the client that owns the session. Storage can lag; this
 *  cannot, and it is what the account key and the settings test ask for. */
export async function currentToken() {
  const db = await client();
  const { data } = await db.auth.getSession();
  return data?.session?.access_token || null;
}

/** One callback per change of person: (event, userId). */
export async function watchAuth(cb) {
  const db = await client();
  db.auth.onAuthStateChange((event, session) => {
    cb(event, session?.user?.id || null);
  });
}

/** The older shape two apps asked for: one callback per change, given the
 *  session itself. Same event, same client. */
export async function onAuthChange(cb) {
  const db = await client();
  db.auth.onAuthStateChange((_event, session) => cb(session));
}

/* ── the account itself ──────────────────────────────────────────────
 * The person is the suite's, not an app's: a name and a password are auth
 * calls against the same user, so they work from any app that is signed in. */
export async function setAccount(patch) {
  const db = await client();
  const body = {};
  if (patch.name !== undefined) body.data = { full_name: patch.name };
  if (patch.password !== undefined) body.password = patch.password;
  const { data, error } = await db.auth.updateUser(body);
  if (error) throw error;
  return data.user;
}

/* ── sharing: one table, one read function, one role function ─────── */
/* 20 characters from 12 random bytes — a link is a capability, not a guess. */
export function newCode() {
  const bytes = crypto.getRandomValues(new Uint8Array(12));
  return [...bytes].map((b) => b.toString(36).padStart(2, '0')).join('').slice(0, 20);
}

const SHARE_COLS = 'id,project_id,owner_id,code,email,role,pending,created_at';

/**
 * `sharesKit({ table, readRpc, roleRpc, empty })` returns the app's share
 * surface bound to its own table and functions. `empty` is what a missing link
 * reads as: `null` where the read function returns jsonb, `[]` where it
 * returns rows (vi).
 */
export function sharesKit({ table, readRpc, roleRpc, empty = null }) {
  async function listShares(projectId) {
    const db = await client();
    return pages(
      () => db.from(table).select(SHARE_COLS).eq('project_id', projectId),
      [['created_at', { ascending: true }], ['id', { ascending: true }]],
    );
  }

  async function makeLink(projectId) {
    const db = await client();
    const s = await session();
    const { data, error } = await db.from(table)
      .insert({ project_id: projectId, owner_id: s.user.id, code: newCode(), pending: false })
      .select(SHARE_COLS).single();
    if (error) throw error;
    return data;
  }

  async function revokeShare(id) {
    const db = await client();
    const { error } = await db.from(table).delete().eq('id', id);
    if (error) throw error;
  }

  async function shareWith(projectId, email, role = 'view') {
    const db = await client();
    const s = await session();
    const addr = String(email || '').trim().toLowerCase();
    if (!addr || !addr.includes('@')) throw new Error('that is not an address');
    // the unique index on email is partial and case-folded, so PostgREST cannot
    // upsert on it: ask first, then change the role or add the row
    const { data: had } = await db.from(table).select(SHARE_COLS)
      .eq('project_id', projectId).eq('email', addr).maybeSingle();
    if (had) {
      const { data, error } = await db.from(table)
        .update({ role, pending: false }).eq('id', had.id).select(SHARE_COLS).single();
      if (error) throw error;
      return data;
    }
    const { data, error } = await db.from(table)
      .insert({ project_id: projectId, owner_id: s.user.id, email: addr, role, pending: false })
      .select(SHARE_COLS).single();
    if (error) throw error;
    return data;
  }

  async function readShare(code) {
    const db = await client();
    const { data, error } = await db.rpc(readRpc, { p_code: code });
    if (error) throw error;
    return data || empty;
  }

  async function roleOn(project) {
    const s = await session();
    if (!s || !project) return null;
    if (project.user_id === s.user.id) return 'owner';
    const db = await client();
    const { data, error } = await db.rpc(roleRpc, {
      project: project.id, viewer_email: (s.user.email || '').toLowerCase(),
    });
    if (error) return null;
    return data || null;
  }

  /* ── leaving ──────────────────────────────────────────────────────
   * A project somebody shared with you cannot be renamed or binned by you — it
   * is theirs. But the grant addressed to your own address is yours to give
   * back, or it would sit in your rail for ever with no way out but deleting
   * the account. Owner deletes their grants; an addressee deletes the one
   * addressed to them. See the `*_shares_leave` policies.
   *
   * `select('id')` is not decoration: PostgREST answers a delete RLS refuses
   * with no error and no rows, so without asking for the deleted row back the
   * app would report a removal that did not happen. */
  async function leaveShare(projectId) {
    const db = await client();
    const s = await session();
    const mine = (s?.user?.email || '').toLowerCase();
    if (!mine) throw new Error('not signed in');
    const { data, error } = await db.from(table)
      .delete().eq('project_id', projectId).eq('email', mine).select('id');
    if (error) throw error;
    if (!data || !data.length) throw new Error('that is not yours to remove');
  }

  return { listShares, makeLink, revokeShare, shareWith, readShare, roleOn, leaveShare };
}
