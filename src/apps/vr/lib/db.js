/* vpl · vr — this app's database surface: a document, its rows, its words and
 * its shares. The suite's part (client, auth, sharing) is vendor/db.js, staged
 * from packages/shell/db.js. Nothing here knows about the screen. */

import {
  client, pages, session, signIn, signUp, signInWithGoogle, signOut,
  currentToken, watchAuth, onAuthChange, setAccount, sharesKit, storedId,
} from '../vendor/db.js';
export {
  storedId, session, signIn, signUp, signInWithGoogle, signOut,
  currentToken, watchAuth, onAuthChange, setAccount,
};

const P = 'id,user_id,title,brief,assumptions,scope,created_at,updated_at,deleted_at';
const R = 'id,project_id,user_id,ref,kind,strength,theme,theme_id,category,title,statement,detail,'
        + 'asis,tobe,horizon,source,verification,metric,target,conditions,clause,status,pos,'
        + 'file_path,file_name,file_size,file_mime,deleted_at,created_at,updated_at';
const T = 'id,project_id,term,meaning,created_at';

/* ── documents ────────────────────────────────────────────────────── */
export async function listProjects({ bin = false } = {}) {
  const db = await client();
  return pages(
    () => {
      const q = db.from('vr_projects').select(P);
      return bin ? q.not('deleted_at', 'is', null) : q.is('deleted_at', null);
    },
    [['deleted_at', { ascending: false }], ['updated_at', { ascending: false }], ['id', { ascending: true }]],
  );
}

/* a document is the container: the rows inside it are only readable through it,
 * so losing the document is the biggest loss this app can cause. ✕ bins it. */
export async function binProject(id) {
  return updateProject(id, { deleted_at: new Date().toISOString() });
}

export async function restoreProject(id) {
  return updateProject(id, { deleted_at: null });
}

export async function createProject(title = 'untitled spec') {
  const db = await client();
  const s = await session();
  const { data, error } = await db.from('vr_projects')
    .insert({ user_id: s.user.id, title }).select(P).single();
  if (error) throw error;
  return data;
}

export async function updateProject(id, patch) {
  const db = await client();
  const { data, error } = await db.from('vr_projects')
    .update(patch).eq('id', id).select(P).single();
  if (error) throw error;
  return data;
}

/* A shared document can become yours. Reading is allowed by the share, writing
 * is allowed because the copy is inserted under your own id — the original's
 * owner keeps their document, and you get one where the names, the strengths
 * and the order are yours to change. */
/* ── one attachment per row ────────────────────────────────────────── */
/* Two megabytes, and the bucket enforces it too: a limit that only exists in
 * the screen is a suggestion. */
export const BUCKET = 'vr-files';
export const MAX_FILE = 2 * 1024 * 1024;

function safeName(name) {
  return String(name || 'file').normalize('NFKD').replace(/[^\w.\-]+/g, '_').slice(-60) || 'file';
}

export async function uploadFile(projectId, reqId, file) {
  const db = await client();
  const s = await session();
  if (!s?.user) throw new Error('sign in first — a file needs an owner');
  if (!file) throw new Error('no file chosen');
  if (file.size > MAX_FILE) throw new Error('2 MB is the limit — a scan or a photo is enough');
  const path = `${projectId}/${reqId}/${Date.now()}-${safeName(file.name)}`;
  const { error } = await db.storage.from(BUCKET)
    .upload(path, file, { upsert: false, contentType: file.type || 'application/octet-stream' });
  if (error) throw error;
  return path;
}

/* A private bucket means the screen has to ask for a link every time. An hour
 * is longer than anybody looks at a proof. */
export async function signFile(path, seconds = 3600) {
  const db = await client();
  if (!path) throw new Error('nothing attached');
  const { data, error } = await db.storage.from(BUCKET).createSignedUrl(path, seconds);
  if (error) throw error;
  return data.signedUrl;
}

export async function removeFile(path) {
  if (!path) return;
  const db = await client();
  const { error } = await db.storage.from(BUCKET).remove([path]);
  if (error) throw error;
}

export async function copyToMe(src, rows = [], terms = [], themes = [], vocab = []) {
  const db = await client();
  const s = await session();
  const { data: p, error } = await db.from('vr_projects').insert({
    user_id: s.user.id,
    title: `${src.title} (copy)`.slice(0, 120),
    brief: src.brief || '', assumptions: src.assumptions || '', scope: src.scope || '',
  }).select(P).single();
  if (error) throw error;
  const keep = ['ref', 'kind', 'strength', 'theme', 'category', 'title', 'statement', 'detail',
    'asis', 'tobe', 'horizon', 'source', 'verification', 'metric', 'target', 'conditions',
    'clause', 'status', 'pos'];
  /* the tree comes with the document: same names, same shape, new ids */
  const map = new Map();
  for (const t of (themes || []).slice().sort((a, b) => (a.parent_id ? 1 : 0) - (b.parent_id ? 1 : 0))) {
    const { data: nt, error: e0 } = await db.from('vr_themes')
      .insert({ user_id: s.user.id, project_id: p.id, name: t.name, parent_id: map.get(t.parent_id) || null })
      .select(TH).single();
    if (e0) throw e0;
    map.set(t.id, nt.id);
  }
  if (vocab && vocab.length) {
    /* the new document arrives with the default words; the source's words win */
    await db.from('vr_vocab').delete().eq('project_id', p.id);
    const { error: e1 } = await db.from('vr_vocab').insert(vocab.map((v) => ({
      user_id: s.user.id, project_id: p.id, axis: v.axis, value: v.value, color: v.color, pos: v.pos,
    })));
    if (e1) throw e1;
  }
  const made = [];               // new id, by ref, so a file can follow its row
  for (let i = 0; i < rows.length; i += 40) {
    const chunk = rows.slice(i, i + 40).map((r) => {
      const out = { user_id: s.user.id, project_id: p.id };
      for (const k of keep) out[k] = r[k] ?? '';
      out.theme_id = map.get(r.theme_id) || null;
      return out;
    });
    const { data, error: e2 } = await db.from('vr_reqs').insert(chunk).select('id,ref');
    if (e2) throw e2;
    made.push(...(data || []));
  }

  /* the proof comes with the document: sign the source file, download it, put
   * it in the copy's own folder. A blocked download must not lose the copy, so
   * this is best-effort and quiet. */
  const byRef = new Map(made.map((m) => [m.ref, m.id]));
  for (const r of rows) {
    if (!r.file_path) continue;
    const to = byRef.get(r.ref);
    if (!to) continue;
    try {
      const url = await signFile(r.file_path);
      const res = await fetch(url);
      if (!res.ok) continue;
      const blob = await res.blob();
      if (blob.size > MAX_FILE) continue;
      const path = `${p.id}/${to}/${Date.now()}-${safeName(r.file_name)}`;
      const up = await db.storage.from(BUCKET)
        .upload(path, blob, { contentType: r.file_mime || blob.type || 'application/octet-stream' });
      if (up.error) continue;
      await db.from('vr_reqs').update({
        file_path: path, file_name: r.file_name, file_size: blob.size, file_mime: r.file_mime || blob.type,
      }).eq('id', to);
    } catch { /* a copy without its proof is still a copy */ }
  }
  if (terms.length) {
    const { error: e3 } = await db.from('vr_terms').insert(terms.map((t) => ({
      user_id: s.user.id, project_id: p.id, term: t.term, meaning: t.meaning || '',
    })));
    if (e3) throw e3;
  }
  return p;
}

export async function deleteProject(id) {
  const db = await client();
  const { error } = await db.from('vr_projects').delete().eq('id', id);
  if (error) throw error;
}

/* ── the tree: a theme, and a subtheme under it ───────────────────── */
const TH = 'id,project_id,parent_id,name,pos,created_at';

export async function listThemes(projectId) {
  const db = await client();
  return pages(
    () => db.from('vr_themes').select(TH).eq('project_id', projectId),
    [['pos', { ascending: true }], ['name', { ascending: true }], ['id', { ascending: true }]],
  );
}

export async function addTheme(projectId, name, parentId = null) {
  const db = await client();
  const s = await session();
  const { data, error } = await db.from('vr_themes')
    .insert({ user_id: s.user.id, project_id: projectId, name, parent_id: parentId })
    .select(TH).single();
  if (error) throw error;
  return data;
}

export async function renameTheme(id, name) {
  const db = await client();
  const { data, error } = await db.from('vr_themes').update({ name }).eq('id', id).select(TH).single();
  if (error) throw error;
  return data;
}

export async function deleteTheme(id) {
  const db = await client();
  const { error } = await db.from('vr_themes').delete().eq('id', id);
  if (error) throw error;
}

/* ── the document's words: importance, status, kind ───────────────── */
const V = 'id,project_id,axis,value,color,pos';

export async function listVocab(projectId) {
  const db = await client();
  return pages(
    () => db.from('vr_vocab').select(V).eq('project_id', projectId),
    [['axis', { ascending: true }], ['pos', { ascending: true }], ['id', { ascending: true }]],
  );
}

export async function addVocab(projectId, axis, value, color = 'grey') {
  const db = await client();
  const s = await session();
  const { data: have } = await db.from('vr_vocab').select(V)
    .eq('project_id', projectId).eq('axis', axis).order('pos', { ascending: false }).limit(1);
  const pos = (have && have[0] ? have[0].pos : 0) + 1;
  const { data, error } = await db.from('vr_vocab')
    .insert({ user_id: s.user.id, project_id: projectId, axis, value, color, pos })
    .select(V).single();
  if (error) throw error;
  return data;
}

/* ── rows ─────────────────────────────────────────────────────────── */
/* A deleted requirement keeps its words and its name in the bin: refs are never
 * reused, so a row that comes back is still R12, not a new R12. */
export async function listReqs(projectId, { bin = false } = {}) {
  const db = await client();
  return pages(
    () => {
      const q = db.from('vr_reqs').select(R).eq('project_id', projectId);
      return bin ? q.not('deleted_at', 'is', null) : q.is('deleted_at', null);
    },
    [['pos', { ascending: true }], ['created_at', { ascending: true }], ['id', { ascending: true }]],
  );
}

export async function binReq(id) {
  return updateReq(id, { deleted_at: new Date().toISOString() });
}

export async function restoreReq(id) {
  return updateReq(id, { deleted_at: null });
}

export async function emptyBin(projectId) {
  const db = await client();
  const { error } = await db.from('vr_reqs').delete()
    .eq('project_id', projectId).not('deleted_at', 'is', null);
  if (error) throw error;
}

/* VR-001, VR-002… computed here so a batch of pasted rows gets names in one
 * statement; the trigger fills the same shape in for a single row. */
export function nextRef(reqs, offset = 0) {
  const top = reqs.reduce((n, r) => {
    const m = /\d+/.exec(r.ref || '');
    return m ? Math.max(n, Number(m[0])) : n;
  }, 0);
  return 'VR-' + String(top + offset).padStart(3, '0');
}

export async function addReq(projectId, row = {}) {
  const db = await client();
  const s = await session();
  const { data, error } = await db.from('vr_reqs')
    .insert({ user_id: s.user.id, project_id: projectId, ...row })
    .select(R).single();
  if (error) throw error;
  return data;
}

export async function addReqs(projectId, rows) {
  if (!rows.length) return [];
  const db = await client();
  const s = await session();
  const { data, error } = await db.from('vr_reqs')
    .insert(rows.map((r) => ({ user_id: s.user.id, project_id: projectId, ...r })))
    .select(R);
  if (error) throw error;
  return data;
}

export async function updateReq(id, patch) {
  const db = await client();
  const { data, error } = await db.from('vr_reqs')
    .update(patch).eq('id', id).select(R).single();
  if (error) throw error;
  return data;
}

export async function deleteReq(id) {
  const db = await client();
  const { error } = await db.from('vr_reqs').delete().eq('id', id);
  if (error) throw error;
}

/* ── the words a document assumes ─────────────────────────────────── */
export async function listTerms(projectId) {
  const db = await client();
  return pages(
    () => db.from('vr_terms').select(T).eq('project_id', projectId),
    [['term', { ascending: true }], ['id', { ascending: true }]],
  );
}

export async function addTerm(projectId, term, meaning = '') {
  const db = await client();
  const s = await session();
  const { data, error } = await db.from('vr_terms')
    .insert({ user_id: s.user.id, project_id: projectId, term, meaning })
    .select(T).single();
  if (error) throw error;
  return data;
}

export async function updateTerm(id, patch) {
  const db = await client();
  const { data, error } = await db.from('vr_terms').update(patch).eq('id', id).select(T).single();
  if (error) throw error;
  return data;
}

export async function deleteTerm(id) {
  const db = await client();
  const { error } = await db.from('vr_terms').delete().eq('id', id);
  if (error) throw error;
}

/* ── sharing: one document, a link or a person ────────────────────── */
/* The rules are the suite's (vendor/db.js): a link or a person, an addressee
 * leaves their own grant. Only the table and its functions are this app's. */
const shares = sharesKit({ table: 'vr_shares', readRpc: 'vr_read_share', roleRpc: 'vr_share_role', empty: null });
export const { listShares, makeLink, revokeShare, shareWith, readShare, roleOn, leaveShare } = shares;
