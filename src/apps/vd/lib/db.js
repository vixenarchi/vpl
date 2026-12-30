export { teamList } from '../vendor/db.js';
/* vpl · vd — this app's database surface: a job, its inputs, its runs, its
 * outputs and its shares. The shapes are the suite's (vendor/db.js, staged
 * from packages/shell/db.js); what is vd's is the prefix and the columns. */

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


/* ── what to make: the person's own templates (vpl_templates, app 'vd') ──
 * The three built-ins stay in templates.js; these are rows, so a person can
 * write one and share it with the team (the policy reads team_members). */
const TPL = 'id,label,about,needs,out,kind,system,task,shape,visibility,owner_id,deleted_at,created_at';

export async function listTemplates() {
  const db = await client();
  const s = await session();
  if (!s) return [];
  const { data, error } = await db.from('vpl_templates')
    .select(TPL).eq('app', 'vd').is('deleted_at', null)
    .order('created_at', { ascending: true });
  if (error) throw error;
  return data || [];
}

export async function addTemplate({ label, about, needs, task, shape, system, visibility }) {
  const db = await client();
  const s = await session();
  const { data, error } = await db.from('vpl_templates').insert({
    app: 'vd', owner_id: s.user.id,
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

/* ── the desk ─────────────────────────────────────────────────────── */
const desk = deskKit({
  prefix: 'vd',
  select: { P, A, R, O },
  title: 'untitled job',
  template: 'offer',
});
export const {
  listTeam, listProjects, binProject, restoreProject, emptyProjectBin, createProject, updateProject, deleteProject, binShare,
  listArtifacts, addArtifact, updateArtifact, binArtifact, restoreArtifact, deleteArtifact, emptyBin,
  fileLimit, uploadFile, fileUrl,
  startRun, finishRun, listRuns,
  listOutputs, addOutput, updateOutput, deleteOutput,
  copyToMe,
} = desk;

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
    () => db.from('vd_shares')
      .select('id,project_id,owner_id,email,role,pending,binned_at,granted_by_email')
      .eq('email', email),
    [['created_at', { ascending: true }], ['id', { ascending: true }]],
  );
}

/* ── sharing: a link or a person ──────────────────────────────────── */
/* The rules are the suite's (vendor/db.js): a link or a person, an addressee
 * leaves their own grant. Only the table and its functions are this app's. */
const shares = sharesKit({ table: 'vd_shares', readRpc: 'vd_read_share', roleRpc: 'vd_share_role', empty: null });
export const { listShares, makeLink, revokeShare, shareWith, readShare, roleOn, leaveShare } = shares;
