export { teamList } from '../vendor/db.js';
/* vpl · va — this app's database surface: the desk (job, inputs, runs,
 * outputs, shares) comes from the suite's kits in vendor/db.js; what is va's
 * own is the templates and the queue of hand-offs to an agent. Nothing here
 * knows about the screen. */

import {
  client, pages, session, signIn, signUp, signInWithGoogle, signOut,
  currentToken, watchAuth, setAccount, sharesKit, deskKit, storedId, locksKit,
} from '../vendor/db.js';
export {
  storedId, session, signIn, signUp, signInWithGoogle, signOut,
  currentToken, watchAuth, setAccount, locksKit,
};

const P = 'id,user_id,title,brief,template,deleted_at,created_at,updated_at';
const A = 'id,project_id,user_id,kind,title,text,file_path,file_name,file_size,file_mime,pos,deleted_at,created_at,updated_at';
const R = 'id,project_id,user_id,template,model,notes,prompt,status,error,took_ms,created_at';
const O = 'id,project_id,run_id,user_id,kind,title,body,pos,created_at,updated_at';
const J = 'id,project_id,user_id,template,task,note,path,status,report,files,error,created_at,started_at,done_at';
const T = 'id,owner_id,name,about,needs,task,shape,system,visibility,deleted_at,created_at,updated_at';

/* ── the desk ─────────────────────────────────────────────────────── */
const desk = deskKit({
  prefix: 'va',
  select: { P, A, R, O },
  title: 'untitled job',
  template: 'context',
});
export const {
  listTeam, listProjects, binProject, restoreProject, emptyProjectBin, createProject, updateProject, deleteProject, binShare,
  listArtifacts, addArtifact, updateArtifact, binArtifact, restoreArtifact, deleteArtifact, emptyBin,
  fileLimit, uploadFile, fileUrl,
  startRun, finishRun, listRuns,
  listOutputs, addOutput, updateOutput, deleteOutput,
  copyToMe,
} = desk;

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
    /* mine and the ones the team shared: a shared template is usable by
     * anyone whose address is in team_members (the RLS policy says so) */
    () => db.from('va_templates').select(T).or(`owner_id.eq.${s.user.id},visibility.eq.team`),
    [['created_at', { ascending: true }], ['id', { ascending: true }]],
  );
}

export async function addTemplate({ name, about, needs, task, shape, system, visibility }) {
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
    visibility: visibility === 'team' ? 'team' : 'private',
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

/* The queue writes into the same bucket the desk uses (`<prefix>-files`). */
const BUCKET = 'va-files';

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
    () => db.from('va_shares')
      .select('id,project_id,owner_id,email,role,pending,binned_at,granted_by_email')
      .eq('email', email),
    [['created_at', { ascending: true }], ['id', { ascending: true }]],
  );
}

/* ── sharing: a link or a person ──────────────────────────────────── */
/* The rules are the suite's (vendor/db.js): a link or a person, an addressee
 * leaves their own grant. Only the table and its functions are this app's. */
const shares = sharesKit({ table: 'va_shares', readRpc: 'va_read_share', roleRpc: 'va_share_role', empty: null });
export const { listShares, makeLink, revokeShare, shareWith, readShare, roleOn, leaveShare } = shares;
