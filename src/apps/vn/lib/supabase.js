/* lib/supabase.js — one client, one wrapper.
 *
 * The database is the API (§5). This file exists only to hold the client and
 * to give the rest of the app a small, honest vocabulary: list, get, create,
 * update, remove. No query builder escapes this module.
 */

const cfg = window.__VPL_CONFIG__;
if (!cfg || !cfg.url || !cfg.anon) {
  throw new Error('missing config.local.js — copy config.example.js and fill it in');
}

/* The client is ours and local: vendor/api.js, staged from
 * packages/shell/api.js. It used to be @supabase/supabase-js from a CDN — 48 KB
 * of realtime, edge functions and query-builder surface this suite never calls,
 * in eight apps, eight separate caches. The replacement is 7 KB and speaks the
 * same few things. See the top of that file for what it does and does not do. */
import { createClient } from '../vendor/api.js';

let _client = null;

async function client() {
  if (_client) return _client;
  _client = createClient(cfg.url, cfg.anon, {
    auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: true },
  });
  return _client;
}

/* ── auth ─────────────────────────────────────────────────────────── */

export async function session() {
  const db = await client();
  const { data, error } = await db.auth.getSession();
  if (error) throw error;
  return data.session ?? null;
}

/** The session's token, for the parts of the shell that speak REST directly
 *  (the model settings' "keep the key on my account"). Null when nobody is
 *  signed in — the caller decides what that means. */
export async function currentToken() {
  const db = await client();
  const { data } = await db.auth.getSession();
  return data?.session?.access_token || null;
}

/* The stored session keeps the user object it was created with, so a name or a
 * password changed a minute ago is not in it. When a screen has just changed
 * something about the person, it has to ask the server who they are now — that is
 * what this is for, and why `who` prefers it to the cached copy. */
export async function currentUser() {
  const db = await client();
  const { data, error } = await db.auth.getUser();
  if (error) return null;
  return data.user ?? null;
}

export async function onAuthChange(fn) {
  const db = await client();
  const { data } = db.auth.onAuthStateChange((_event, s) => fn(s));
  return () => data.subscription.unsubscribe();
}

export async function signIn(email, password) {
  const db = await client();
  const { data, error } = await db.auth.signInWithPassword({ email, password });
  if (error) throw error;
  return data.session;
}

export async function signUp(email, password) {
  const db = await client();
  const { data, error } = await db.auth.signUp({
    email,
    password,
    // the link in the mail must come back here, not to the project's Site URL
    options: { emailRedirectTo: location.origin + location.pathname },
  });
  if (error) throw error;

  // With confirmations off, signUp already returns a session. With them on it
  // returns a user and no session, and the account is unusable until the link
  // in the mail is clicked — say so instead of failing at the next call.
  if (!data?.session) return { needsConfirm: true, user: data?.user || null };

  await signIn(email, password);
  return { needsConfirm: false, user: data.user };
}

export async function signInWithGoogle() {
  const db = await client();
  const { error } = await db.auth.signInWithOAuth({
    provider: 'google',
    options: { redirectTo: location.origin + location.pathname },
  });
  if (error) throw error;
}

export async function signOut() {
  const db = await client();
  const { error } = await db.auth.signOut();
  if (error) throw error;
}

/* ── notes (§4.1, one table) ──────────────────────────────────────── */

/* position orders siblings in the tree and must be part of every read, or
 * the returned row has no such key and the tree sorts on undefined. */
const FIELDS = 'id,user_id,title,body,tags,parent_id,position,is_public,deleted_at,created_at,updated_at';

/* R8: newest first. Title and a hint of body, not the whole body.
 * Deleted notes are returned too — the app separates them, so one request
 * feeds both the list and the recycle bin. */
/* The tree, not the notes. `body` is deliberately absent: it was here, and it
 * meant opening vn fetched every note in full — 1363 KB on an account holding a
 * megabyte of markdown, before the first click. `preview` is the first 200
 * characters, which is all the row and the filter ever wanted; the pane asks for
 * the one body it is about to show (getNote). The tree's weight now grows with
 * the number of notes, not with their size. */
/* PostgREST answers at most 1000 rows unless asked for a range, and it says
 * nothing when it stops. An account that grows past a thousand notes therefore
 * loses the rest of its tree in silence — the notes are in the database, the app
 * simply never asks for them. Found by importing 143 documents into an account
 * that already held a thousand rows: the import worked, the tree showed a
 * thousand, and nothing anywhere said a word.
 *
 * So the list asks page by page until a short page says it has reached the end.
 * The setting in config.toml is now 10000, which moves the ceiling; this loop
 * does not depend on where the ceiling is, which is the point. */
const PAGE = 1000;

const NOTE_FIELDS = 'id,user_id,title,preview,parent_id,position,deleted_at,created_at,updated_at';

/* One query per page, and only the drawer being opened.
 *
 * The bin used to arrive with the tree. On an account holding a folder of
 * documents that is most of the rows — 600 of 1814 when this was measured — and
 * every sign-in paid for notes the screen was not showing. The bin is a place you
 * go to, not a thing you see on the way in: its rows are fetched when it is
 * opened, and the number on the button is a count, which is a header and not a
 * body.
 *
 * `deleted_at is null` is in the query rather than applied here: the point is to
 * not send the rows at all. */
export async function listNotes({ bin = false } = {}) {
  const db = await client();
  const all = [];

  for (let from = 0; ; from += PAGE) {
    let q = db.from('vn_notes').select(NOTE_FIELDS);
    q = bin ? q.not('deleted_at', 'is', null) : q.is('deleted_at', null);
    const { data, error } = await q
      /* updated_at is what the rail sorts by; created_at keeps sibling order
       * stable inside it; id makes the order total so a page boundary cannot
       * repeat or skip a row when a timestamp is shared (an import does that) */
      .order('updated_at', { ascending: false })
      .order('id', { ascending: true })
      .range(from, from + PAGE - 1);
    if (error) throw error;
    all.push(...data);
    if (data.length < PAGE) return all;
  }
}

/* How many notes are in the bin, without their titles, bodies or anything else.
 * A `head` request answers in Content-Range, so this is a few hundred bytes
 * however much is in there. */
export async function countTrash() {
  const db = await client();
  const { count, error } = await db.from('vn_notes')
    .select('id', { count: 'exact', head: true })
    .not('deleted_at', 'is', null);
  if (error) throw error;
  return count || 0;
}

export async function getNote(id) {
  const db = await client();
  const { data, error } = await db.from('vn_notes').select(FIELDS).eq('id', id).single();
  if (error) throw error;
  return data;
}

export async function createNote(patch = {}) {
  const db = await client();
  const s = await session();
  if (!s?.user) throw new Error('not signed in');

  /* The user_id default was removed in v1's fix migration because
   * auth.uid() is NULL before confirmation, which turned a policy check into
   * an unknown and failed confusingly. Send it explicitly. */
  const row = { user_id: s.user.id, title: '', body: '', ...patch };
  const { data, error } = await db.from('vn_notes').insert(row).select(FIELDS).single();
  if (error) throw error;
  return data;
}

export async function updateNote(id, patch) {
  const db = await client();
  const { data, error } = await db
    .from('vn_notes').update(patch).eq('id', id).select(FIELDS).single();
  if (error) throw error;
  return data;
}

/* Several notes in one trip — binning or restoring a folder and everything
 * underneath it. `updateNote` answers with one row; this answers with all of
 * them, so the caller can keep the list it already had in step. */
export async function updateNotes(ids, patch) {
  if (!ids.length) return [];
  const db = await client();
  const { data, error } = await db.from('vn_notes').update(patch).in('id', ids).select(FIELDS);
  if (error) throw error;
  return data || [];
}

export async function deleteNote(id) {
  const db = await client();
  const { error } = await db.from('vn_notes').delete().eq('id', id);
  if (error) throw error;
}

/* Delete for good — only what is already in the bin. The database enforces
 * that (`notes_owner_purges` requires deleted_at is not null): this is the
 * second, deliberate act, never the first. */
export async function purgeNote(id) {
  const db = await client();
  const { error } = await db.from('vn_notes').delete().eq('id', id);
  if (error) throw error;
}

/* The whole bin, in one trip. Postgres takes the ids; the app passes what it
 * already knows is binned, so nothing live can be caught by a stale list. */
export async function purgeNotes(ids) {
  if (!ids.length) return;
  const db = await client();
  const { error } = await db.from('vn_notes').delete().in('id', ids);
  if (error) throw error;
}

/* ── a folder of markdown, in and out ───────────────────────────────
 * One call each way. The rules live in the database (`vn_import_bundle`), because
 * a folder of documentation is a hundred and thirty notes and a call per note is
 * a minute of waiting; the zip is read and written in the browser
 * (`lib/zip.js`), because the edge has no CPU to unpack one.
 *
 * What a bundle is never decides here: a directory is a container note, a `.md`
 * is a note, a binned container blocks its branch, and an import does not undo a
 * deletion. Same contract as `src/tools/vpl-bundle.mjs`.
 */
export async function importBundle(intoId, notes) {
  const db = await client();
  const { data, error } = await db.rpc('vn_import_bundle', { p_into: intoId || null, p_notes: notes });
  if (error) throw error;
  return data;
}

/* Everything under a note (or the whole top level), shaped the way a zip needs
 * it. Binned notes are not exported: a bin is not part of the document. */
export async function exportBundle(rootId = null) {
  const db = await client();
  const { data, error } = await db
    .from('vn_notes')
    .select('id,title,body,parent_id,position')
    .is('deleted_at', null)
    .order('position', { ascending: true });
  if (error) throw error;

  const children = new Map();
  for (const n of data) {
    const k = n.parent_id || 'root';
    if (!children.has(k)) children.set(k, []);
    children.get(k).push(n);
  }
  const build = (parentId) =>
    (children.get(parentId) || []).map((n) => ({ id: n.id, title: n.title, body: n.body || '', children: build(n.id) }));

  /* Exporting *from* a note gives that note's contents, never the note itself:
   * otherwise a folder named `sub`, imported below `sub`, grows a `sub/sub` on
   * every round trip. */
  const tree = rootId ? build(rootId) : build('root');
  const root = rootId ? data.find((n) => n.id === rootId) : null;
  return { root, tree };
}

/* ── sharing (one grant table, §4.1 of the spec) ─────────────────────
 * A grant names a note and either a public `code` or an `email` + role.
 * It covers that note and everything under it, so one link shares a whole
 * chapter. The database generates the code; the client never chooses one.
 */

const SHARE_FIELDS = 'id,note_id,owner_id,code,email,role,pending,created_at';

/* Everything this viewer may see: grants it owns, grants addressed to it, and
 * any public code (a public link has to resolve without an account). The app
 * sorts the three apart; the database decides which ones exist here. */
export async function listShares() {
  const db = await client();
  const { data, error } = await db.from('vn_shares')
    .select(SHARE_FIELDS)
    .order('created_at', { ascending: true });
  if (error) throw error;
  return data;
}

/* A code is handed to a function, never used as a filter on a table: a filter
 * on a table means the table can be read, and a table of codes is a list of
 * everybody's public links. `vn_link_info` answers with the one root this code
 * opens (or nothing). No account needed, and nothing to enumerate. */
export async function getShareByCode(code) {
  const db = await client();
  const { data, error } = await db.rpc('vn_link_info', { p_code: code });
  if (error) throw error;
  const row = Array.isArray(data) ? data[0] : data;
  return row ?? null;
}

/* The rows behind a link: a security definer function handed the code, so a
 * reader needs no account and no note ever appears in someone else's list. */
export async function readShare(code) {
  const db = await client();
  const { data, error } = await db.rpc('vn_read_share', { p_code: code });
  if (error) throw error;
  return data || [];
}

/* code is left out on purpose so the column default generates it */
export async function addPublicLink(noteId) {
  const db = await client();
  const { data, error } = await db.from('vn_shares')
    .insert({ note_id: noteId })
    .select(SHARE_FIELDS).single();
  if (error) throw error;
  return data;
}

/* A grant for an address with no account is stored as waiting: it grants
 * nothing until it is allowed, and only then must the account exist. */
export async function addEmailShare(noteId, email, role, pending = false) {
  const db = await client();
  const { data, error } = await db.from('vn_shares')
    .insert({ note_id: noteId, email: email.trim().toLowerCase(), role, pending })
    .select(SHARE_FIELDS).single();
  if (error) throw error;
  return data;
}

/* Turns a waiting invitation into a real grant. The database refuses it if the
 * address still has no account, so this cannot be used to guess one. */
export async function allowShare(id) {
  const db = await client();
  const { data, error } = await db.from('vn_shares')
    .update({ pending: false })
    .eq('id', id)
    .select(SHARE_FIELDS).single();
  if (error) throw error;
  return data;
}

export async function setShareRole(id, role) {
  const db = await client();
  const { data, error } = await db.from('vn_shares')
    .update({ role }).eq('id', id).select(SHARE_FIELDS).single();
  if (error) throw error;
  return data;
}

/* A delete that RLS refuses returns no error and no rows: PostgREST matches
 * nothing and calls that success. Left alone, the app would say "removed" while
 * the row was still there — the same silent shape as a truncated list. So the
 * deleted row is asked for, and its absence is the only proof it went. */
export async function removeShare(id) {
  const db = await client();
  const { data, error } = await db.from('vn_shares').delete().eq('id', id).select('id');
  if (error) throw error;
  if (!data || data.length === 0) throw new Error('that share is not yours to remove');
}

/* Is this address registered? Sharing is only allowed with an existing account,
 * so the dialog can explain instead of silently storing a grant nobody can use. */
export async function accountExists(email) {
  const db = await client();
  const { data, error } = await db.rpc('vn_account_exists', { who: email });
  if (error) throw error;
  return data === true;
}

/* Name and age of the account behind an address, if there is one. Used only to
 * show the owner what they are about to trust. */
export async function accountHint(email) {
  const db = await client();
  const { data, error } = await db.rpc('vn_account_hint', { who: email });
  if (error) throw error;
  const row = Array.isArray(data) ? data[0] : data;
  if (!row) return null;
  return { name: row.name || '', made: row.made };
}

/* Removes the account, its notes and every grant it handed out. Runs in the
 * database as the table owner, keyed on the caller's JWT, so it can only ever
 * delete the caller's own rows. */
export async function deleteAccount() {
  const db = await client();
  const { error } = await db.rpc('vn_delete_my_account');
  if (error) throw error;
}

/* A new password for the account you are already signed into. Nothing is
 * emailed and nothing is confirmed: you are the person holding the session. */
export async function setPassword(password) {
  const db = await client();
  const { data, error } = await db.auth.updateUser({ password });
  if (error) throw error;
  return data.user;
}

/* Optional name, used only to greet you. Google already fills it in. */
export async function setName(name) {
  const db = await client();
  const { data, error } = await db.auth.updateUser({ data: { full_name: name } });
  if (error) throw error;
  return data.user;
}
