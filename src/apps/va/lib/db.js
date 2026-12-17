/* vpl · va — this app's database surface: a job, its inputs, its runs, its
 * outputs, its shares, the queue of hand-offs to an agent and the person's own
 * templates. The suite's part (client, auth, sharing) is vendor/db.js, staged
 * from packages/shell/db.js. Nothing here knows about the screen. */

import {
  client, pages, session, signIn, signUp, signInWithGoogle, signOut,
  currentToken, watchAuth, setAccount, sharesKit, storedId,
} from '../vendor/db.js';
export {
  storedId, session, signIn, signUp, signInWithGoogle, signOut,
  currentToken, watchAuth, setAccount,
};

const P = 'id,user_id,title,brief,template,deleted_at,created_at,updated_at';
const A = 'id,project_id,user_id,kind,title,text,file_path,file_name,file_size,file_mime,pos,deleted_at,created_at,updated_at';
const R = 'id,project_id,user_id,template,model,notes,prompt,status,error,took_ms,created_at';
const O = 'id,project_id,run_id,user_id,kind,title,body,pos,created_at,updated_at';
const J = 'id,project_id,user_id,template,task,note,path,status,report,files,error,created_at,started_at,done_at';
const T = 'id,owner_id,name,about,needs,task,shape,system,deleted_at,created_at,updated_at';

/* ── jobs ─────────────────────────────────────────────────────────── */
/* A job in the bin is still a job: same row, same words, deleted_at set. The
 * rail asks for the live ones, the bin asks for the other side. */
export async function listProjects({ bin = false } = {}) {
  const db = await client();
  return pages(
    () => {
      const q = db.from('va_projects').select(P);
      return bin ? q.not('deleted_at', 'is', null) : q.is('deleted_at', null);
    },
    [['deleted_at', { ascending: false }], ['updated_at', { ascending: false }], ['id', { ascending: true }]],
  );
}

export async function binProject(id) {
  return updateProject(id, { deleted_at: new Date().toISOString() });
}

export async function restoreProject(id) {
  return updateProject(id, { deleted_at: null });
}

/* "empty the bin" is the only call that removes a job without a name being read
 * out loud, and it is behind a question that says how many jobs it takes. */
export async function emptyProjectBin() {
  const db = await client();
  const { error } = await db.from('va_projects').delete().not('deleted_at', 'is', null);
  if (error) throw error;
}

/* ── what to make: the person's own templates ───────────────────────
 * One row is one template: a name, a task (the prompt), a shape (what the
 * answer should look like) and a system line. The four built-in ones live in
 * the app (`templates.js`), because they travel with the code and work for
 * anybody; these are rows, because they are the person's. */
export async function listTemplates() {
  const db = await client();
  const s = await session();
  if (!s) return [];
  return pages(
    () => db.from('va_templates').select(T).eq('owner_id', s.user.id),
    [['created_at', { ascending: true }], ['id', { ascending: true }]],
  );
}

export async function addTemplate({ name, about, needs, task, shape, system }) {
  const db = await client();
  const s = await session();
  const { data, error } = await db.from('va_templates').insert({
    owner_id: s.user.id,
    name: String(name || '').trim().slice(0, 60),
    about: String(about || '').trim().slice(0, 200),
    needs: String(needs || '').trim().slice(0, 200),
    task: String(task || '').trim().slice(0, 20000),
    shape: String(shape || '').trim().slice(0, 20000),
    system: String(system || '').trim().slice(0, 4000),
  }).select(T).single();
  if (error) throw error;
  return data;
}

/* Deleting is a date, not a lost row: a job that was written with this
 * template still names it and still generates with it. */
export async function removeTemplate(id) {
  const db = await client();
  const { error } = await db.from('va_templates')
    .update({ deleted_at: new Date().toISOString() }).eq('id', id);
  if (error) throw error;
}

export async function createProject(title = 'untitled job', template = 'context') {
  const db = await client();
  const s = await session();
  const { data, error } = await db.from('va_projects')
    .insert({ user_id: s.user.id, title, template }).select(P).single();
  if (error) throw error;
  return data;
}

export async function updateProject(id, patch) {
  const db = await client();
  const { data, error } = await db.from('va_projects')
    .update(patch).eq('id', id).select(P).single();
  if (error) throw error;
  return data;
}

export async function deleteProject(id) {
  const db = await client();
  const { error } = await db.from('va_projects').delete().eq('id', id);
  if (error) throw error;
}

/* ── inputs ───────────────────────────────────────────────────────── */
/* An input that was removed is in the bin, with its text — and a file's path
 * stays valid, so a restore does not need the bucket again. */
export async function listArtifacts(projectId, { bin = false } = {}) {
  const db = await client();
  return pages(
    () => {
      const q = db.from('va_artifacts').select(A).eq('project_id', projectId);
      return bin ? q.not('deleted_at', 'is', null) : q.is('deleted_at', null);
    },
    [['pos', { ascending: true }], ['created_at', { ascending: true }], ['id', { ascending: true }]],
  );
}

export async function addArtifact(projectId, row) {
  const db = await client();
  const s = await session();
  const { data, error } = await db.from('va_artifacts').insert({
    user_id: s.user.id, project_id: projectId,
    kind: row.kind || 'text',
    title: String(row.title || '').slice(0, 200),
    text: row.text || '',
    file_path: row.file_path || null,
    file_name: row.file_name || null,
    file_size: row.file_size ?? null,
    file_mime: row.file_mime || null,
    pos: row.pos ?? Date.now() % 1000000,
  }).select(A).single();
  if (error) throw error;
  return data;
}

export async function updateArtifact(id, patch) {
  const db = await client();
  const { data, error } = await db.from('va_artifacts')
    .update(patch).eq('id', id).select(A).single();
  if (error) throw error;
  return data;
}

/* ✕ removes it from the job, not from the world: the text and the file stay. */
export async function binArtifact(id) {
  return updateArtifact(id, { deleted_at: new Date().toISOString() });
}

export async function restoreArtifact(id) {
  return updateArtifact(id, { deleted_at: null });
}

export async function deleteArtifact(id) {
  const db = await client();
  const { error } = await db.from('va_artifacts').delete().eq('id', id);
  if (error) throw error;
}

export async function emptyBin(projectId) {
  const db = await client();
  const { error } = await db.from('va_artifacts').delete()
    .eq('project_id', projectId).not('deleted_at', 'is', null);
  if (error) throw error;
}

/* Files live in a private bucket and the path begins with the job's id, which
 * is what the storage policy asks about. A download is a short signed URL. */
const BUCKET = 'va-files';
const MAX_FILE = 10 * 1024 * 1024;

export function fileLimit() { return MAX_FILE; }

export async function uploadFile(projectId, file) {
  const db = await client();
  if (file.size > MAX_FILE) throw new Error('larger than 10 MB — that one has to live somewhere else');
  const safe = String(file.name || 'file').replace(/[^\w.\-]+/g, '-').slice(-80);
  const path = `${projectId}/${crypto.randomUUID()}-${safe}`;
  const { error } = await db.storage.from(BUCKET).upload(path, file, {
    cacheControl: '3600', upsert: false, contentType: file.type || 'application/octet-stream',
  });
  if (error) throw error;
  return { path, name: file.name, size: file.size, mime: file.type };
}

export async function fileUrl(path) {
  const db = await client();
  const { data, error } = await db.storage.from(BUCKET).createSignedUrl(path, 3600);
  if (error) throw error;
  return data.signedUrl;
}

/* ── the transformation ───────────────────────────────────────────── */
export async function startRun(projectId, { template, model, notes, prompt }) {
  const db = await client();
  const s = await session();
  const { data, error } = await db.from('va_runs').insert({
    user_id: s.user.id, project_id: projectId,
    template, model, notes, prompt, status: 'running',
  }).select(R).single();
  if (error) throw error;
  return data;
}

export async function finishRun(id, patch) {
  const db = await client();
  const { data, error } = await db.from('va_runs')
    .update(patch).eq('id', id).select(R).single();
  if (error) throw error;
  return data;
}

export async function listRuns(projectId, limit = 12) {
  const db = await client();
  const { data, error } = await db.from('va_runs').select(R)
    .eq('project_id', projectId).order('created_at', { ascending: false }).limit(limit);
  if (error) throw error;
  return data;
}

/* ── outputs ──────────────────────────────────────────────────────── */
export async function listOutputs(projectId) {
  const db = await client();
  return pages(
    () => db.from('va_outputs').select(O).eq('project_id', projectId),
    [['created_at', { ascending: false }], ['id', { ascending: true }]],
  );
}

export async function addOutput(projectId, { run_id, kind, title, body }) {
  const db = await client();
  const s = await session();
  const { data, error } = await db.from('va_outputs').insert({
    user_id: s.user.id, project_id: projectId, run_id: run_id || null,
    kind: kind || 'doc', title: String(title || '').slice(0, 200), body: body || '',
    pos: 0,
  }).select(O).single();
  if (error) throw error;
  return data;
}

export async function updateOutput(id, patch) {
  const db = await client();
  const { data, error } = await db.from('va_outputs')
    .update(patch).eq('id', id).select(O).single();
  if (error) throw error;
  return data;
}

export async function deleteOutput(id) {
  const db = await client();
  const { error } = await db.from('va_outputs').delete().eq('id', id);
  if (error) throw error;
}

/* ── the queue ──────────────────────────────────────────────────────── */
/* A job is a row and a folder. The desk writes both; an agent watches the
 * table, reads the folder, and writes its answer back into the same two. */

export async function listJobs(projectId, limit = 6) {
  const sb = await client();
  const { data, error } = await sb.from('va_jobs').select(J)
    .eq('project_id', projectId).order('created_at', { ascending: false }).limit(limit);
  if (error) throw error;
  return data || [];
}

export async function addJob(projectId, row) {
  const sb = await client();
  const { data, error } = await sb.from('va_jobs')
    .insert({ project_id: projectId, ...row }).select(J).single();
  if (error) throw error;
  return data;
}

export async function updateJob(id, patch) {
  const sb = await client();
  const { data, error } = await sb.from('va_jobs').update(patch).eq('id', id).select(J).single();
  if (error) throw error;
  return data;
}

export async function deleteJob(id) {
  const sb = await client();
  const { error } = await sb.from('va_jobs').delete().eq('id', id);
  if (error) throw error;
}

/* The folder, not the row: task.md and the texts of the pile, under
 * <project>/jobs/<job>/. Upload is idempotent so a retried hand-off cannot
 * leave two versions of the same instruction. */
export async function jobPut(path, text) {
  const sb = await client();
  const { error } = await sb.storage.from(BUCKET).upload(path, new Blob([text], { type: 'text/markdown' }),
    { upsert: true, contentType: 'text/markdown; charset=utf-8' });
  if (error) throw error;
}

export async function jobText(path) {
  const sb = await client();
  const { data, error } = await sb.storage.from(BUCKET).download(path);
  if (error) throw error;
  return data.text();
}

/* ── sharing: a link or a person ──────────────────────────────────── */
/* The rules are the suite's (vendor/db.js): a link or a person, an addressee
 * leaves their own grant. Only the table and its functions are this app's. */
const shares = sharesKit({ table: 'va_shares', readRpc: 'va_read_share', roleRpc: 'va_share_role', empty: null });
export const { listShares, makeLink, revokeShare, shareWith, readShare, roleOn, leaveShare } = shares;

/* A shared job can become yours: the same inputs and outputs, new ids, no
 * files (a path belongs to the job it was uploaded into), no shares. */
export async function copyToMe(src, artifacts, outputs) {
  const db = await client();
  const s = await session();
  const { data: p, error } = await db.from('va_projects').insert({
    user_id: s.user.id,
    title: `${src.title} (copy)`.slice(0, 120),
    brief: src.brief || '',
    template: src.template || 'context',
  }).select(P).single();
  if (error) throw error;

  const arts = (artifacts || []).map((a, i) => ({
    user_id: s.user.id, project_id: p.id, kind: a.kind, title: a.title,
    text: a.text,
    file_name: a.file_name || null,
    file_size: a.file_size ?? null,
    file_mime: a.file_mime || null,
    pos: a.pos ?? i,
  }));
  for (let i = 0; i < arts.length; i += 25) {
    const { error: e } = await db.from('va_artifacts').insert(arts.slice(i, i + 25));
    if (e) throw e;
  }

  /* A copy keeps each version's own timestamp. Without it every row of the copy
   * is created in the same statement, all with the same now(), and "the newest
   * document" stops being a fact — the desk would open whichever came back
   * first. */
  const outs = (outputs || []).map((o) => ({
    user_id: s.user.id, project_id: p.id, kind: o.kind, title: o.title, body: o.body,
    ...(o.created_at ? { created_at: o.created_at } : {}),
  }));
  for (let i = 0; i < outs.length; i += 25) {
    const { error: e } = await db.from('va_outputs').insert(outs.slice(i, i + 25));
    if (e) throw e;
  }
  return p;
}
