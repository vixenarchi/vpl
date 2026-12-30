export { teamList } from '../vendor/db.js';
/* vpl · vc — this app's database surface: the desk (job, inputs, runs,
 * outputs, shares) comes from the suite's kits in vendor/db.js; what is vc's
 * own is the library of standards and the batch of targets. Nothing here
 * knows about the screen. */

import {
  client, pages, session, signIn, signUp, signInWithGoogle, signOut,
  currentToken, watchAuth, setAccount, sharesKit, deskKit, storedId,
} from '../vendor/db.js';
export {
  storedId, session, signIn, signUp, signInWithGoogle, signOut,
  currentToken, watchAuth, setAccount,
};

const P = 'id,user_id,title,brief,template,deleted_at,created_at,updated_at';
const A = 'id,project_id,user_id,kind,title,text,file_path,file_name,file_size,file_mime,pos,from_standard,target_id,deleted_at,created_at,updated_at';
const T = 'id,project_id,user_id,name,status,error,n_pass,n_fail,n_unknown,pos,deleted_at,created_at,updated_at';
const ST = 'id,user_id,title,kind,source_url,text,file_path,file_name,file_size,file_mime,chars,deleted_at,created_at,updated_at,visibility';
const R = 'id,project_id,user_id,template,model,notes,prompt,status,error,took_ms,created_at';
const O = 'id,project_id,run_id,user_id,kind,title,body,pos,target_id,created_at,updated_at';

/* ── the desk ─────────────────────────────────────────────────────── */
const desk = deskKit({
  prefix: 'vc',
  select: { P, A, R, O },
  title: 'untitled check',
  template: 'offer',
  targets: true,
});
export const {
  listTeam, listProjects, binProject, restoreProject, emptyProjectBin, createProject, updateProject, deleteProject, binShare,
  listArtifacts, addArtifact, updateArtifact, binArtifact, restoreArtifact, deleteArtifact, emptyBin,
  fileLimit, uploadFile, fileUrl,
  startRun, finishRun, listRuns,
  listOutputs, addOutput, updateOutput, deleteOutput,
  copyToMe,
} = desk;

/* The library writes into the same bucket the desk uses (`<prefix>-files`). */
const BUCKET = 'vc-files';
const MAX_FILE = 10 * 1024 * 1024;

/* ── the library ──────────────────────────────────────────────────── */
/* A drawer, not a catalogue: the person's own laws, standards, policies, terms
 * and job ads, private, reused across their checks. Nothing here is shared and
 * nothing is pointed at — "add to this check" copies the text. */
export async function listStandards({ bin = false } = {}) {
  const db = await client();
  return pages(
    () => {
      const q = db.from('vc_standards').select(ST);
      return bin ? q.not('deleted_at', 'is', null) : q.is('deleted_at', null);
    },
    [['updated_at', { ascending: false }], ['id', { ascending: true }]],
  );
}

export async function addStandard(row) {
  const db = await client();
  const s = await session();
  const { data, error } = await db.from('vc_standards').insert({
    user_id: s.user.id,
    title: String(row.title || '').slice(0, 200),
    kind: row.kind || 'law',
    source_url: row.source_url ? String(row.source_url).slice(0, 2000) : null,
    text: row.text || '',
    file_path: row.file_path || null,
    file_name: row.file_name || null,
    file_size: row.file_size ?? null,
    file_mime: row.file_mime || null,
    visibility: row.visibility === 'team' ? 'team' : 'private',
  }).select(ST).single();
  if (error) throw error;
  return data;
}

export async function updateStandard(id, patch) {
  const db = await client();
  const { data, error } = await db.from('vc_standards')
    .update(patch).eq('id', id).select(ST).single();
  if (error) throw error;
  return data;
}

/* ✕ puts it in the bin, like every other ✕ in the suite: a 200-page law is the
 * last thing that should vanish because a finger slipped. */
export async function binStandard(id) {
  return updateStandard(id, { deleted_at: new Date().toISOString() });
}

export async function restoreStandard(id) {
  return updateStandard(id, { deleted_at: null });
}

/* A standard's own file. The path begins with the standard's id, which is what
 * the storage policy asks about — a standard is not a project, so it has its own
 * question (20261212000000_vc_standard_files.sql). */
export async function uploadStandardFile(standardId, file) {
  const db = await client();
  if (file.size > MAX_FILE) throw new Error('larger than 10 MB — keep the part you are held to');
  const safe = String(file.name || 'file').replace(/[^\w.\-]+/g, '-').slice(-80);
  const path = `${standardId}/${crypto.randomUUID()}-${safe}`;
  const { error } = await db.storage.from(BUCKET).upload(path, file, {
    cacheControl: '3600', upsert: false, contentType: file.type || 'application/octet-stream',
  });
  if (error) throw error;
  return { path, name: file.name, size: file.size, mime: file.type };
}

export async function deleteStandard(id) {
  const db = await client();
  const { error } = await db.from('vc_standards').delete().eq('id', id);
  if (error) throw error;
}

/* ── the batch: a queue of independent targets ─────────────────────── */
/* status is a queue position. Nothing here runs on its own: `running` is only
 * true while a person is watching, and a reload turns it back into `queued`. */
export async function listTargets(projectId, { bin = false } = {}) {
  const db = await client();
  return pages(
    () => {
      const q = db.from('vc_targets').select(T).eq('project_id', projectId);
      return bin ? q.not('deleted_at', 'is', null) : q.is('deleted_at', null);
    },
    [['pos', { ascending: true }], ['created_at', { ascending: true }], ['id', { ascending: true }]],
  );
}

export async function addTarget(projectId, name = '') {
  const db = await client();
  const s = await session();
  const { data, error } = await db.from('vc_targets').insert({
    user_id: s.user.id, project_id: projectId,
    name: String(name || '').slice(0, 200), status: 'queued',
    pos: Date.now() % 1000000,
  }).select(T).single();
  if (error) throw error;
  return data;
}

export async function updateTarget(id, patch) {
  const db = await client();
  const { data, error } = await db.from('vc_targets')
    .update(patch).eq('id', id).select(T).single();
  if (error) throw error;
  return data;
}

export async function binTarget(id) {
  return updateTarget(id, { deleted_at: new Date().toISOString() });
}

export async function restoreTarget(id) {
  return updateTarget(id, { deleted_at: null });
}

export async function deleteTarget(id) {
  const db = await client();
  const { error } = await db.from('vc_targets').delete().eq('id', id);
  if (error) throw error;
}

/* A queue that was interrupted: the row that was running is not running any
 * more — nobody is watching it — so it goes back to the queue, in its place. */
export async function requeueRunning(projectId) {
  const db = await client();
  const { error } = await db.from('vc_targets')
    .update({ status: 'queued' })
    .eq('project_id', projectId).eq('status', 'running');
  if (error) throw error;
}

/* ── shared with me: the grants addressed to my address ───────────── */
/* The rail already marks a shared job with the word `shared`; this is the
 * same fact said once at the top, with who granted it. Only live grants are
 * listed: one put in my bin is mine to keep quiet, one still pending is not
 * mine at all. */
export async function listMyGrants() {
  const db = await client();
  const s = await session();
  const email = (s?.user?.email || '').toLowerCase();
  if (!email) return [];
  return pages(
    () => db.from('vc_shares')
      .select('id,project_id,owner_id,email,role,pending,binned_at,granted_by_email')
      .eq('email', email),
    [['created_at', { ascending: true }], ['id', { ascending: true }]],
  );
}

/* ── sharing: a link or a person ──────────────────────────────────── */
/* The rules are the suite's (vendor/db.js): a link or a person, an addressee
 * leaves their own grant. Only the table and its functions are this app's. */
const shares = sharesKit({ table: 'vc_shares', readRpc: 'vc_read_share', roleRpc: 'vc_share_role', empty: null });
export const { listShares, makeLink, revokeShare, shareWith, readShare, roleOn, leaveShare } = shares;

/* ── what to make: the person's own templates (vpl_templates, app 'vc') ── */
const TPL = 'id,label,about,needs,out,kind,system,task,shape,visibility,owner_id,deleted_at,created_at';

export async function listTemplates() {
  const db = await client();
  const s = await session();
  if (!s) return [];
  const { data, error } = await db.from('vpl_templates')
    .select(TPL).eq('app', 'vc').is('deleted_at', null)
    .order('created_at', { ascending: true });
  if (error) throw error;
  return data || [];
}

export async function addTemplate({ label, about, needs, task, shape, system, visibility }) {
  const db = await client();
  const s = await session();
  const { data, error } = await db.from('vpl_templates').insert({
    app: 'vc', owner_id: s.user.id,
    label: String(label || '').trim().slice(0, 80),
    about: String(about || '').trim().slice(0, 200),
    needs: String(needs || '').trim().slice(0, 200),
    task: String(task || '').trim().slice(0, 20000),
    shape: String(shape || '').trim().slice(0, 20000),
    system: String(system || '').trim().slice(0, 4000),
    visibility: visibility === 'team' ? 'team' : 'private',
  }).select(TPL).single();
  if (error) throw error;
  return data;
}

export async function removeTemplate(id) {
  const db = await client();
  const { error } = await db.from('vpl_templates')
    .update({ deleted_at: new Date().toISOString() }).eq('id', id);
  if (error) throw error;
}
