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
