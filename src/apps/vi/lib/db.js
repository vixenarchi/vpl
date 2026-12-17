/* vpl · vi — this app's database surface: a funnel and its sticky notes,
 * owner-only through RLS. The suite's part (client, auth, sharing) is
 * vendor/db.js, staged from packages/shell/db.js. Nothing here knows about the
 * screen. */

import {
  client, pages, session, signIn, signUp, signInWithGoogle, signOut,
  currentToken, watchAuth, onAuthChange, setAccount, sharesKit, storedId,
} from '../vendor/db.js';
export {
  storedId, session, signIn, signUp, signInWithGoogle, signOut,
  currentToken, watchAuth, onAuthChange, setAccount,
};

const P = 'id,user_id,title,context,exploration,simulation,chosen_id,created_at,updated_at,deleted_at';
const I = 'id,project_id,text,stage,color,reason,exploration,explored_at,position,created_at,updated_at,deleted_at';

/* ── projects: one row is one funnel ──────────────────────────────── */
export async function listProjects({ bin = false } = {}) {
  const db = await client();
  return pages(
    () => {
      const q = db.from('vi_projects').select(P);
      return bin ? q.not('deleted_at', 'is', null) : q.is('deleted_at', null);
    },
    [['deleted_at', { ascending: false }], ['updated_at', { ascending: false }], ['id', { ascending: true }]],
  );
}

/* a funnel is the biggest thing a person can lose here: ✕ bins it, and the
 * rail keeps the way back until somebody says "for good" */
export async function binProject(id) {
  return updateProject(id, { deleted_at: new Date().toISOString() });
}

export async function restoreProject(id) {
  return updateProject(id, { deleted_at: null });
}

export async function createProject(title = 'untitled funnel') {
  const db = await client();
  const s = await session();
  const { data, error } = await db.from('vi_projects')
    .insert({ user_id: s.user.id, title }).select(P).single();
  if (error) throw error;
  return data;
}

export async function updateProject(id, patch) {
  const db = await client();
  const { data, error } = await db.from('vi_projects')
    .update(patch).eq('id', id).select(P).single();
  if (error) throw error;
  return data;
}

export async function deleteProject(id) {
  const db = await client();
  const { error } = await db.from('vi_projects').delete().eq('id', id);
  if (error) throw error;
}

/* ── ideas: one row is one sticky note ────────────────────────────── */
/* A note that was deleted is not gone: it is in the bin, with its words, and it
 * only leaves when somebody says "for good". `bin: true` reads that drawer. */
export async function listIdeas(projectId, { bin = false } = {}) {
  const db = await client();
  return pages(
    () => {
      const q = db.from('vi_ideas').select(I).eq('project_id', projectId);
      return bin ? q.not('deleted_at', 'is', null) : q.is('deleted_at', null);
    },
    [['position', { ascending: true }], ['created_at', { ascending: true }], ['id', { ascending: true }]],
  );
}

export async function addIdea(projectId, text, color = 'butter') {
  const db = await client();
  const s = await session();
  const { data, error } = await db.from('vi_ideas')
    .insert({ user_id: s.user.id, project_id: projectId, text, color })
    .select(I).single();
  if (error) throw error;
  return data;
}

export async function addIdeas(projectId, list, colorFor = () => 'butter') {
  const db = await client();
  const s = await session();
  const rows = list.map((text, i) => ({
    user_id: s.user.id, project_id: projectId, text, color: colorFor(i),
  }));
  const { data, error } = await db.from('vi_ideas').insert(rows).select(I);
  if (error) throw error;
  return data;
}

export async function updateIdea(id, patch) {
  const db = await client();
  const { data, error } = await db.from('vi_ideas')
    .update(patch).eq('id', id).select(I).single();
  if (error) throw error;
  return data;
}

/* The bin is a timestamp, not a second table. */
export async function binIdea(id) {
  return updateIdea(id, { deleted_at: new Date().toISOString() });
}

export async function restoreIdea(id) {
  return updateIdea(id, { deleted_at: null });
}

/* Deleting for good is the only place a note is removed by anything but its id. */
export async function deleteIdea(id) {
  const db = await client();
  const { error } = await db.from('vi_ideas').delete().eq('id', id);
  if (error) throw error;
}

export async function emptyBin(projectId) {
  const db = await client();
  const { error } = await db.from('vi_ideas').delete()
    .eq('project_id', projectId).not('deleted_at', 'is', null);
  if (error) throw error;
}

/* A funnel someone shared can become yours. Every row is inserted under your
 * own id, so the stages, the reasons and the choice are yours to change — the
 * owner's funnel is not touched, and this is not an import but a copy. */
export async function copyToMe(project, ideas) {
  const db = await client();
  const s = await session();
  const title = (project.title || 'untitled funnel').trim() || 'untitled funnel';
  const made = await createProject(title);

  const patch = {};
  for (const k of ['context', 'exploration', 'simulation']) {
    if (project[k]) patch[k] = project[k];
  }
  if (Object.keys(patch).length) await updateProject(made.id, patch);

  if (!ideas.length) return made;

  const rows = ideas.map((i, n) => ({
    user_id: s.user.id,
    project_id: made.id,
    text: i.text,
    stage: i.stage || 'ideation',
    color: i.color || 'butter',
    reason: i.reason || '',
    exploration: i.exploration || '',
    position: n,
  }));
  const { data, error } = await db.from('vi_ideas').insert(rows).select(I);
  if (error) throw error;

  /* the choice travels with the copy, but it points at the copy's own row */
  const at = ideas.findIndex((i) => i.id === project.chosen_id);
  if (at >= 0 && data[at]) await updateProject(made.id, { chosen_id: data[at].id });
  return made;
}

/* ── sharing: a link or a person ──────────────────────────────────── */
/* The rules are the suite's (vendor/db.js): a link or a person, an addressee
 * leaves their own grant. Only the table and its functions are this app's. */
const shares = sharesKit({ table: 'vi_shares', readRpc: 'vi_read_share', roleRpc: 'vi_share_role', empty: [] });
export const { listShares, makeLink, revokeShare, shareWith, readShare, roleOn, leaveShare } = shares;
