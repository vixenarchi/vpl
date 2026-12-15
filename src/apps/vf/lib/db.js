/* vpl · vf — the whole database surface of this app, in one file.
 *
 * The shape is vn's: a tree in one table, a bin made of `deleted_at`, shares
 * that walk up the parent chain. This file is the part that is different —
 * files, which means a bucket, a signed URL, and bytes that have to be removed
 * when they are no longer named by any row.
 *
 * The rule the whole app turns on: **a row is the only thing that may name a
 * file.** The path's first segment is the row's own id, so deleting the row
 * orphans the bytes and nobody can ever find them again — which is why
 * `purgeNode` removes the object *before* the row.
 */

const cfg = () => window.__VPL_CONFIG__ || {};
let _client = null;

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

async function pages(build, order = []) {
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

async function client() {
  if (_client) return _client;
  const c = cfg();
  if (!c.url || !c.anon) throw new Error('no configuration: copy config.example.js to config.local.js');
  if (!window.supabase?.createClient) {
    await new Promise((res, rej) => {
      const s = document.createElement('script');
      s.src = c.lib || 'https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2/dist/umd/supabase.js';
      s.onload = res; s.onerror = () => rej(new Error('could not load the database client'));
      document.head.append(s);
    });
  }
  _client = window.supabase.createClient(c.url, c.anon);
  return _client;
}

/* ── who is signed in ─────────────────────────────────────────────────── */
export async function session() {
  const db = await client();
  const { data } = await db.auth.getSession();
  return data.session || null;
}

export async function currentUser() {
  const s = await session();
  return s?.user || null;
}

export async function signIn(email, password) {
  const db = await client();
  const { data, error } = await db.auth.signInWithPassword({ email, password });
  if (error) throw error;
  return data.session;
}

export async function signUp(email, password) {
  const db = await client();
  const { data, error } = await db.auth.signUp({ email, password });
  if (error) throw error;
  return data.session;
}

export async function signInWithGoogle() {
  const db = await client();
  const { error } = await db.auth.signInWithOAuth({
    provider: 'google',
    options: { redirectTo: location.origin + location.pathname },
  });
  if (error) throw error;
}

/* Signing out must leave nothing that could sign anybody back in. supabase-js
 * writes sb-<ref>-auth-token plus .0/.1 for a large session; a leftover chunk is
 * what makes "log out" a suggestion rather than an event. */
export async function signOut() {
  const db = await client();
  try { await db.auth.signOut({ scope: 'local' }); } catch { /* already gone */ }
  const ref = String(cfg().url || '').replace(/^https?:\/\//, '').split('.')[0];
  try {
    for (const k of Object.keys(localStorage)) {
      if (k === `sb-${ref}-auth-token` || k.startsWith(`sb-${ref}-auth-token.`)) localStorage.removeItem(k);
    }
  } catch { /* private mode */ }
}

/** The live token, from the client that owns the session. Storage can lag;
 *  this cannot, and it is what the account key and the settings test ask for. */
export async function currentToken() {
  const db = await client();
  const { data } = await db.auth.getSession();
  return data.session?.access_token || null;
}

/* ── the tree ─────────────────────────────────────────────────────────── */
const FIELDS = 'id,user_id,parent_id,position,kind,title,file_path,file_name,file_size,file_mime,deleted_at,created_at,updated_at';

/* Everything this person may read: their own, and whatever was shared with them
 * by address. A public code is not a grant — it is read through readShare() by
 * somebody who may not even have an account. */
export async function listNodes() {
  const db = await client();
  return pages(
    () => db.from('vf_nodes').select(FIELDS),
    [['position', { ascending: true }], ['created_at', { ascending: true }], ['id', { ascending: true }]],
  );
}

export async function getNode(id) {
  const db = await client();
  const { data, error } = await db.from('vf_nodes').select(FIELDS).eq('id', id).maybeSingle();
  if (error) throw error;
  return data || null;
}

export async function createNode(patch = {}) {
  const db = await client();
  const row = { kind: 'dir', title: '', parent_id: null, position: 0, ...patch };
  const { data, error } = await db.from('vf_nodes').insert(row).select(FIELDS).single();
  if (error) throw error;
  return data;
}

/* The order here is forced by the storage policy, and it is worth writing down
 * because it looks backwards: **the row goes in first, the bytes second.**
 *
 * The policy decides who may upload by asking `vf_can_edit(<first path
 * segment>)`, and that segment is the row's own id — so before the row exists,
 * the honest answer is no and the upload is refused. The row therefore carries
 * the path it is *about* to have, which is why the id is chosen here instead of
 * by the database: one value, decided once, used for both.
 *
 * If the upload then fails, the row is removed again — a file row naming bytes
 * that were never written is a download that 404s, and the person would have no
 * way to tell that from a lost file. */
export function newNodeId() { return crypto.randomUUID(); }

export async function createFileNode({ id, parent_id, title, name, size, mime }) {
  const db = await client();
  const path = `${id}/${crypto.randomUUID()}-${safePathName(name || title)}`;
  const { data, error } = await db.from('vf_nodes').insert({
    id, kind: 'file', parent_id: parent_id || null,
    title: title || name || 'file',
    file_path: path, file_name: name || title, file_size: size, file_mime: mime || null,
  }).select(FIELDS).single();
  if (error) throw error;
  return { node: data, path };
}

export async function updateNode(id, patch) {
  const db = await client();
  const { data, error } = await db.from('vf_nodes').update(patch).eq('id', id).select(FIELDS).single();
  if (error) throw error;
  return data;
}

export async function binNode(id) {
  const db = await client();
  const { error } = await db.from('vf_nodes').update({ deleted_at: new Date().toISOString() }).eq('id', id);
  if (error) throw error;
}

export async function restoreNode(id) {
  const db = await client();
  const { error } = await db.from('vf_nodes').update({ deleted_at: null }).eq('id', id);
  if (error) throw error;
}

/* ── the bucket ────────────────────────────────────────────────────────
 * Private, 10 MB per object. A download is a short signed URL — which means the
 * page never proxies a byte, and the browser can open a PDF on its own.
 */
const BUCKET = 'vf-files';
const MAX_FILE = 10 * 1024 * 1024;

export function fileLimit() { return MAX_FILE; }

/* The name a person typed is kept in the row; the path is the sanitised one.
 * Bucket keys allow a narrow alphabet, and a Croatian `ž` is not in it — so the
 * path loses the accents and `file_name` keeps them, which is what a download
 * shows. */
function safePathName(name) {
  return String(name || 'file')
    .normalize('NFKD').replace(/[\u0300-\u036f]/g, '')   // ž → z, then...
    .replace(/[^\w.\-]+/g, '-')
    .replace(/-+/g, '-')
    .replace(/^[-.]+/, '')
    .slice(-80) || 'file';
}

/* Writes the bytes at a path the row already names. The row must exist — the
 * policy asks about its id — which is why this is called after createFileNode. */
export async function uploadBytes(path, file) {
  const db = await client();
  if (file.size > MAX_FILE) throw new Error('larger than 10 MB — this one has to live somewhere else');
  const { error } = await db.storage.from(BUCKET).upload(path, file, {
    cacheControl: '3600', upsert: false,
    contentType: file.type || 'application/octet-stream',
  });
  if (error) throw error;
  return path;
}

/* `download` names the file the browser will save. Without it the browser shows
 * the sanitised path, which is how a `županija.pdf` arrives as `zupanija.pdf`
 * — the accents are in the row, and this is what puts them back. */
export async function fileUrl(path, downloadName) {
  const db = await client();
  const opts = downloadName ? { download: downloadName } : undefined;
  const { data, error } = await db.storage.from(BUCKET).createSignedUrl(path, 3600, opts);
  if (error) throw error;
  return data.signedUrl;
}

export async function removeBytes(path) {
  if (!path) return;
  const db = await client();
  const { error } = await db.storage.from(BUCKET).remove([path]);
  if (error) throw error;
}

/* Delete for good: the bytes first, then the row. The other order leaves an
 * object in the bucket that no row names, which is invisible and permanent —
 * and this app lives inside a 1 GB quota shared by every app in the suite. */
export async function purgeNode(node) {
  const db = await client();
  if (node?.file_path) await removeBytes(node.file_path);
  const { error } = await db.from('vf_nodes').delete().eq('id', node.id);
  if (error) throw error;
}

/* ── sharing ──────────────────────────────────────────────────────────
 * A grant names a folder and covers everything below it: vf_share_role walks
 * up the parent chain, so one link on "literatura" is every paper inside. The
 * same table also holds a grant addressed to one person, with a role that says
 * whether they may add to the folder or only read it.
 */
export async function listShares() {
  const db = await client();
  return pages(
    () => db.from('vf_shares').select('id,node_id,owner_id,code,email,role,created_at'),
    [['created_at', { ascending: true }], ['id', { ascending: true }]],
  );
}

export async function sharesFor(nodeId) {
  const db = await client();
  const { data, error } = await db.from('vf_shares')
    .select('id,node_id,owner_id,code,email,role,created_at')
    .eq('node_id', nodeId);
  if (error) throw error;
  return data || [];
}

/* A public link is minted by the database, never by the client: a client-chosen
 * token can be guessed or repeated. */
export async function makeLink(nodeId) {
  const db = await client();
  const { data, error } = await db.from('vf_shares')
    .insert({ node_id: nodeId, role: 'view' })
    .select('id,node_id,code,email,role')
    .single();
  if (error) throw error;
  return data;
}

export async function dropLink(nodeId) {
  const db = await client();
  const { error } = await db.from('vf_shares').delete().eq('node_id', nodeId).is('code', 'not', null);
  if (error) throw error;
}

/* Re-sharing to the same address changes the role rather than stacking grants
 * that disagree with each other. The unique index is on (node_id, lower(email)),
 * and PostgREST's `onConflict` takes column *names* — an expression index cannot
 * be named there, so this is an insert that falls back to an update. Two round
 * trips, and the second one only when the first says "already shared". */
export async function grantTo(nodeId, email, role = 'view') {
  const db = await client();
  const who = String(email || '').trim().toLowerCase();
  if (!who) throw new Error('an address, please');

  const existing = await db.from('vf_shares')
    .select('id').eq('node_id', nodeId).eq('email', who).maybeSingle();
  if (existing.data?.id) {
    const { data, error } = await db.from('vf_shares')
      .update({ role }).eq('id', existing.data.id)
      .select('id,node_id,code,email,role').single();
    if (error) throw error;
    return data;
  }

  const { data, error } = await db.from('vf_shares')
    .insert({ node_id: nodeId, email: who, role })
    .select('id,node_id,code,email,role')
    .single();
  if (error) throw error;
  return data;
}

export async function revokeShare(id) {
  const db = await client();
  const { error } = await db.from('vf_shares').delete().eq('id', id);
  if (error) throw error;
}

/* ── the public reader ────────────────────────────────────────────────
 * Handed the code and nothing else: no account, no list, no guessing. The rows
 * come back already scoped to the granted subtree, so this is the only thing an
 * unauthenticated visitor can be given.
 */
export async function readShare(code) {
  const db = await client();
  const { data, error } = await db.rpc('vf_read_share', { p_code: code });
  if (error) throw error;
  return data || [];
}

export async function codeRole(code) {
  const db = await client();
  const { data, error } = await db.rpc('vf_code_role', { p_code: code });
  if (error) throw error;
  return data || null;
}

/* A visitor with a link signs the URL with their own (anonymous) token. That
 * works only because the storage policy asks the node, and a node covered by a
 * code grant answers yes — which is the one place vf departs from vd. */
/* A signed url for somebody who has no account and no session: the code is
 * their credential, and it has to travel on the request itself. The storage
 * client has no way to add a header to this call, so it is made directly.
 *
 * The bucket policy reads `x-vf-code` and compares it with the share row on
 * the node (or a folder above it). Existing the code somewhere is not enough —
 * that is what made every public link enumerable with the anon key alone. */
export async function publicFileUrl(path, downloadName, code) {
  const c = cfg();
  const q = new URLSearchParams({ expiresIn: '3600' });
  if (downloadName) q.set('download', downloadName);
  const res = await fetch(`${c.url}/storage/v1/object/sign/${BUCKET}/${path}?${q}`, {
    method: 'POST',
    headers: {
      apikey: c.anon,
      Authorization: 'Bearer ' + c.anon,
      'content-type': 'application/json',
      ...(code ? { 'x-vf-code': code } : {}),
    },
    body: JSON.stringify({ expiresIn: 3600 }),
  });
  const text = await res.text();
  if (!res.ok) {
    let why = text;
    try { why = JSON.parse(text)?.message || text; } catch { /* plain text */ }
    throw new Error(String(why).slice(0, 140));
  }
  const data = JSON.parse(text);
  /* the endpoint answers with a path, not a whole address */
  const signed = data.signedURL || data.signedUrl || '';
  if (!signed) throw new Error('the storage endpoint signed nothing');
  return signed.startsWith('http') ? signed : `${c.url}/storage/v1${signed}`;
}

/* Somebody with no account yet: the grant waits, and the dialog says so. This
 * asks the suite's existing answer rather than growing a second one — vf_ owns
 * tables and functions, it does not own the account registry. */
export async function accountExists(email) {
  const db = await client();
  const { data, error } = await db.rpc('vn_account_exists', { who: email });
  if (error) throw error;
  return data === true;
}

/* ── the account itself ──────────────────────────────────────────────
 * The person is the suite's, not this app's: a name and a password are auth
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

export async function onAuthChange(fn) {
  const db = await client();
  db.auth.onAuthStateChange((event, session) => fn(event, session));
}

/* ── leaving ────────────────────────────────────────────────────────
 * A file or folder somebody shared with you cannot be renamed or binned by you —
 * it is theirs. But the grant addressed to your own address is yours to give
 * back, or it would sit in your tree for ever with no way out but deleting the
 * account.
 *
 * A grant covers the node it names and everything under it, so the row to remove
 * is always the one the grant names — never an inherited child. `ids` is checked
 * in order and the first one that has a grant of mine is the one that goes, so a
 * caller may pass a chain; the app passes the single row it put the button on.
 *
 * `select('id')` is not decoration: PostgREST answers a delete RLS refuses with
 * no error and no rows, so without asking for the deleted row back the app would
 * report a removal that did not happen.
 */
export async function leaveShare(ids) {
  const db = await client();
  const s = await session();
  const mine = (s?.user?.email || '').toLowerCase();
  if (!mine) throw new Error('not signed in');
  for (const id of ids) {
    const { data, error } = await db.from('vf_shares')
      .delete().eq('node_id', id).eq('email', mine).select('id');
    if (error) throw error;
    if (data && data.length) return data[0].id;
  }
  throw new Error('that is not yours to remove');
}
