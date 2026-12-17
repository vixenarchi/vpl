/* vpl · vz — this app's database surface: a project, its keys, its shares and
 * its public address. The suite's part (client, auth, sharing) is vendor/db.js,
 * staged from packages/shell/db.js. Nothing here knows about the screen. */

import {
  client, pages, session, signIn, signUp, signInWithGoogle, signOut,
  currentToken, onAuthChange, setAccount, sharesKit, storedId, newCode,
} from '../vendor/db.js';
export {
  storedId, session, signIn, signUp, signInWithGoogle, signOut,
  currentToken, onAuthChange, setAccount,
};

const P = 'id,user_id,title,note,hide_values,published,publish_code,created_at,updated_at,deleted_at';
const K = 'id,project_id,key,value,deleted_at,created_at,updated_at';

/* ── projects ─────────────────────────────────────────────────────── */
export async function listProjects({ bin = false } = {}) {
  const db = await client();
  return pages(
    () => {
      const q = db.from('vz_projects').select(P);
      return bin ? q.not('deleted_at', 'is', null) : q.is('deleted_at', null);
    },
    [['deleted_at', { ascending: false }], ['updated_at', { ascending: false }], ['id', { ascending: true }]],
  );
}

/* a dictionary is the container; ✕ bins it. Publishing is separate: a binned
 * project stops answering at its public address, because the read function only
 * serves live rows. */
export async function binProject(id) {
  return updateProject(id, { deleted_at: new Date().toISOString() });
}

export async function restoreProject(id) {
  return updateProject(id, { deleted_at: null });
}

export async function createProject(title = 'untitled') {
  const db = await client();
  const s = await session();
  const { data, error } = await db.from('vz_projects')
    .insert({ user_id: s.user.id, title }).select(P).single();
  if (error) throw error;
  return data;
}

export async function updateProject(id, patch) {
  const db = await client();
  const { data, error } = await db.from('vz_projects')
    .update(patch).eq('id', id).select(P).single();
  if (error) throw error;
  return data;
}

export async function deleteProject(id) {
  const db = await client();
  const { error } = await db.from('vz_projects').delete().eq('id', id);
  if (error) throw error;
}

/* Publishing is a promise, not a share: the project answers at /p/<code> and
 * anybody may read it. The code is made once, so a URL that was handed out
 * keeps working when the switch is turned off and on again. */
export async function setPublished(project, on) {
  const patch = on
    ? { published: true, publish_code: project.publish_code || newCode() }
    : { published: false };
  return updateProject(project.id, patch);
}

export async function setHideValues(project, hide) {
  return updateProject(project.id, { hide_values: !!hide });
}

/* ── keys ─────────────────────────────────────────────────────────── */
export async function listPairs(projectId, { bin = false } = {}) {
  const db = await client();
  return pages(
    () => {
      const q = db.from('vz_pairs').select(K).eq('project_id', projectId);
      return bin ? q.not('deleted_at', 'is', null) : q.is('deleted_at', null);
    },
    [['key', { ascending: true }], ['id', { ascending: true }]],
  );
}

/* A key is a name that ignores case, so "DB_HOST" and "db_host" are one row.
 * The caller has the project's keys in hand and checks there first; this is
 * the write either way. */
export async function addPair(projectId, key, value = '') {
  const db = await client();
  const s = await session();
  const { data, error } = await db.from('vz_pairs')
    .insert({ user_id: s.user.id, project_id: projectId, key, value })
    .select(K).single();
  if (error) throw error;
  return data;
}

export async function addPairs(projectId, rows) {
  if (!rows.length) return [];
  const db = await client();
  const s = await session();
  const { data, error } = await db.from('vz_pairs')
    .insert(rows.map((r) => ({ user_id: s.user.id, project_id: projectId, key: r.key, value: r.value })))
    .select(K);
  if (error) throw error;
  return data;
}

export async function updatePair(id, patch) {
  const db = await client();
  const { data, error } = await db.from('vz_pairs')
    .update(patch).eq('id', id).select(K).single();
  if (error) throw error;
  return data;
}

/* The bin is a timestamp, not a second table: a marked row keeps its key so a
 * restore never collides with a living one. */
export async function binPair(id) {
  return updatePair(id, { deleted_at: new Date().toISOString() });
}

export async function restorePair(id) {
  return updatePair(id, { deleted_at: null });
}

export async function purgePair(id) {
  const db = await client();
  const { error } = await db.from('vz_pairs').delete().eq('id', id);
  if (error) throw error;
}

export async function emptyBin(projectId) {
  const db = await client();
  const { error } = await db.from('vz_pairs').delete()
    .eq('project_id', projectId).not('deleted_at', 'is', null);
  if (error) throw error;
}

/* ── sharing: a link or a person ──────────────────────────────────── */
/* The rules are the suite's (vendor/db.js): a link or a person, an addressee
 * leaves their own grant. Only the table and its functions are this app's. */
const shares = sharesKit({ table: 'vz_shares', readRpc: 'vz_read_share', roleRpc: 'vz_share_role', empty: null });
export const { listShares, makeLink, revokeShare, shareWith, readShare, roleOn, leaveShare } = shares;

export async function readPublic(code) {
  const db = await client();
  const { data, error } = await db.rpc('vz_read_public', { p_code: code });
  if (error) throw error;
  return data || null;
}

/* A shared dictionary can become yours: same keys, same values, new project,
 * fresh ids. The bin stays home and so do the shares — a copy starts private. */
export async function copyToMe(src, pairs) {
  const db = await client();
  const s = await session();
  const { data: p, error } = await db.from('vz_projects').insert({
    user_id: s.user.id,
    title: `${src.title} (copy)`.slice(0, 120),
    note: src.note || '',
    hide_values: src.hide_values !== false,
  }).select(P).single();
  if (error) throw error;

  const rows = (pairs || []).map((r) => ({ user_id: s.user.id, project_id: p.id, key: r.key, value: r.value }));
  for (let i = 0; i < rows.length; i += 50) {
    const { error: e } = await db.from('vz_pairs').insert(rows.slice(i, i + 50));
    if (e) throw e;
  }
  return p;
}
