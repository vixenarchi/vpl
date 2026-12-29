/* vpl · shell — the data layer every app shares.
 *
 * Each app used to carry its own copy of this: the client, pages(), the whole
 * auth block and the whole shares surface, five times over, and a fix in one
 * was a fix in one. This is the one copy. What belongs to an app — table
 * names, columns, buckets — arrives as a config; what belongs to the suite
 * stays here.
 *
 * Staged into each app's vendor/ by ./src/tools/stage.sh like the rest of the
 * shell: copied, never imported across app folders, so an app keeps working
 * when the rest of the repo is gone.
 */

import { createClient, storedId } from './api.js';
export { storedId };

let _client = null;

function cfg() {
  const c = window.__VPL_CONFIG__;
  if (!c) throw new Error('missing config.local.js');
  return c;
}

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

export async function pages(build, order = []) {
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

/* The client is ours and local — vendor/api.js, staged from
 * packages/shell/api.js — instead of 48 KB of @supabase/supabase-js from a CDN.
 * That library brought realtime, edge functions and a query builder surface this
 * app never calls; the replacement is 7 KB and speaks the same few things. */
/* SHARE-01: the team (member + role) as every app reads it. Read-only from
 * the settings tab; the admin page is where a role changes. */
export async function teamList() {
  const db = await client();
  const { data, error } = await db.from('team_members').select('member,name,role');
  if (error) throw error;
  return data || [];
}

export async function client() {
  if (_client) return _client;
  const c = cfg();
  if (!c.url || !c.anon) throw new Error('no configuration: copy config.example.js to config.local.js');
  _client = createClient(c.url, c.anon, {
    auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: true },
  });
  return _client;
}

/* ── auth ─────────────────────────────────────────────────────────── */
export async function session() {
  const db = await client();
  const { data } = await db.auth.getSession();
  return data.session ?? null;
}

export async function signIn(email, password) {
  const db = await client();
  const { error } = await db.auth.signInWithPassword({ email, password });
  if (error) throw error;
}

export async function signUp(email, password) {
  const db = await client();
  const { data, error } = await db.auth.signUp({
    email, password, options: { emailRedirectTo: location.origin + location.pathname },
  });
  if (error) throw error;
  if (!data.session) throw new Error('confirm your address first');
}

export async function signInWithGoogle() {
  const db = await client();
  const { error } = await db.auth.signInWithOAuth({
    provider: 'google',
    options: { redirectTo: location.origin + location.pathname },
  });
  if (error) throw error;
}

/* Signing out must leave nothing behind that could sign anybody back in: the
 * client drops its session, and every chunk of it still in storage goes too.
 * supabase-js writes sb-<ref>-auth-token plus .0/.1 for a large session, and a
 * leftover chunk is what makes "log out" a suggestion rather than an event. */
export async function signOut() {
  const db = await client();
  try { await db.auth.signOut({ scope: 'local' }); } catch { /* already gone */ }
  const c = cfg();
  const ref = String(c.url || '').replace(/^https?:\/\//, '').split('.')[0];
  try {
    for (const k of Object.keys(localStorage)) {
      if (k === `sb-${ref}-auth-token` || k.startsWith(`sb-${ref}-auth-token.`)) localStorage.removeItem(k);
    }
  } catch { /* private mode */ }
}

/** The live token, from the client that owns the session. Storage can lag; this
 *  cannot, and it is what the account key and the settings test ask for. */
export async function currentToken() {
  const db = await client();
  const { data } = await db.auth.getSession();
  return data?.session?.access_token || null;
}

/** One callback per change of person: (event, userId). */
export async function watchAuth(cb) {
  const db = await client();
  db.auth.onAuthStateChange((event, session) => {
    cb(event, session?.user?.id || null);
  });
}

/** The older shape two apps asked for: one callback per change, given the
 *  session itself. Same event, same client. */
export async function onAuthChange(cb) {
  const db = await client();
  db.auth.onAuthStateChange((_event, session) => cb(session));
}

/* ── the account itself ──────────────────────────────────────────────
 * The person is the suite's, not an app's: a name and a password are auth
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

/* ── sharing: one table, one read function, one role function ─────── */
/* 20 characters from 12 random bytes — a link is a capability, not a guess. */
export function newCode() {
  const bytes = crypto.getRandomValues(new Uint8Array(12));
  return [...bytes].map((b) => b.toString(36).padStart(2, '0')).join('').slice(0, 20);
}

const SHARE_COLS = 'id,project_id,owner_id,code,email,role,pending,binned_at,created_at,granted_by,granted_by_email,granted_at';

/**
 * `sharesKit({ table, readRpc, roleRpc, empty })` returns the app's share
 * surface bound to its own table and functions. `empty` is what a missing link
 * reads as: `null` where the read function returns jsonb, `[]` where it
 * returns rows (vi).
 */
export function sharesKit({ table, readRpc, roleRpc, empty = null }) {
  async function listShares(projectId) {
    const db = await client();
    return pages(
      () => db.from(table).select(SHARE_COLS).eq('project_id', projectId),
      [['created_at', { ascending: true }], ['id', { ascending: true }]],
    );
  }

  /* one project holds at most one live code: a new link retires every earlier
   * link code at the storage layer, so even a direct makeLink call cannot leave
   * an old URL alive beside the new one */
  async function retireLinks(projectId) {
    const db = await client();
    const { error } = await db.from(table).delete()
      .eq('project_id', projectId).not('code', 'is', null);
    if (error) throw error;
  }

  async function makeLink(projectId) {
    const db = await client();
    const s = await session();
    await retireLinks(projectId);
    const { data, error } = await db.from(table)
      .insert({ project_id: projectId, owner_id: s.user.id, code: newCode(), pending: false })
      .select(SHARE_COLS).single();
    if (error) throw error;
    return data;
  }

  async function revokeShare(id) {
    const db = await client();
    const { error } = await db.from(table).delete().eq('id', id);
    if (error) throw error;
  }

  async function shareWith(projectId, email, role = 'view') {
    const db = await client();
    const s = await session();
    const addr = String(email || '').trim().toLowerCase();
    if (!addr || !addr.includes('@')) throw new Error('that is not an address');
    // the unique index on email is partial and case-folded, so PostgREST cannot
    // upsert on it: ask first, then change the role or add the row
    const { data: had } = await db.from(table).select(SHARE_COLS)
      .eq('project_id', projectId).eq('email', addr).maybeSingle();
    if (had) {
      const { data, error } = await db.from(table)
        .update({ role, pending: false }).eq('id', had.id).select(SHARE_COLS).single();
      if (error) throw error;
      return data;
    }
    const { data, error } = await db.from(table)
      .insert({ project_id: projectId, owner_id: s.user.id, email: addr, role, pending: false })
      .select(SHARE_COLS).single();
    if (error) throw error;
    return data;
  }

  async function readShare(code) {
    const db = await client();
    const { data, error } = await db.rpc(readRpc, { p_code: code });
    if (error) throw error;
    return data || empty;
  }

  async function roleOn(project) {
    const s = await session();
    if (!s || !project) return null;
    if (project.user_id === s.user.id) return 'owner';
    const db = await client();
    const { data, error } = await db.rpc(roleRpc, {
      project: project.id, viewer_email: (s.user.email || '').toLowerCase(),
    });
    if (error) return null;
    return data || null;
  }

  /* ── leaving ──────────────────────────────────────────────────────
   * A project somebody shared with you cannot be renamed or binned by you — it
   * is theirs. But the grant addressed to your own address is yours to give
   * back, or it would sit in your rail for ever with no way out but deleting
   * the account. Owner deletes their grants; an addressee deletes the one
   * addressed to them. See the `*_shares_leave` policies.
   *
   * `select('id')` is not decoration: PostgREST answers a delete RLS refuses
   * with no error and no rows, so without asking for the deleted row back the
   * app would report a removal that did not happen. */
  async function leaveShare(projectId) {
    const db = await client();
    const s = await session();
    const mine = (s?.user?.email || '').toLowerCase();
    if (!mine) throw new Error('not signed in');
    const { data, error } = await db.from(table)
      .delete().eq('project_id', projectId).eq('email', mine).select('id');
    if (error) throw error;
    if (!data || !data.length) throw new Error('that is not yours to remove');
  }

  return { listShares, makeLink, revokeShare, shareWith, readShare, roleOn, leaveShare };
}

/* ── a rail of containers ──────────────────────────────────────────── */
/* vi, vz and vr each open with a list of things to work on — a funnel, a
 * dictionary, a spec — and each carried its own list, bin, restore, create,
 * update and delete. The shape is the same; what differs is the table, the
 * columns and the word for an untitled row.
 *
 * A row in the bin is still a row: same words, `deleted_at` set. The rail asks
 * for the live ones, the bin asks for the other side. */
export function projectsKit({ prefix, select, title = 'untitled' }) {
  const T = `${prefix}_projects`;
  const SH = `${prefix}_shares`;

  /* Two kinds of row live in the bin: my own job with `deleted_at` set, and a
   * job somebody shared with me whose grant I put aside (`binned_at` on the
   * share row). The thing itself is never touched in the second case — it is
   * theirs — so the two lists are split here, where the grant is known, and
   * the rail draws restore/delete for both. */
  async function listProjects({ bin = false } = {}) {
    const db = await client();
    const s = await session();
    const me = s?.user?.id || null;
    const mine = (s?.user?.email || '').toLowerCase();
    let grants = [];
    if (mine) {
      const { data, error } = await db.from(SH)
        .select('id,project_id,email,role,binned_at,pending').eq('email', mine);
      if (error) throw error;
      grants = (data || []).filter((g) => !g.pending && String(g.email || '').toLowerCase() === mine);
    }
    const byProject = new Map(grants.map((g) => [g.project_id, g]));
    const rows = await pages(
      () => db.from(T).select(select),
      [['updated_at', { ascending: false }], ['id', { ascending: true }]],
    );
    const live = [];
    const gone = [];
    for (const p of rows) {
      if (p.user_id === me) {
        if (p.deleted_at) gone.push({ ...p, _gone: p.deleted_at });
        else live.push(p);
      } else {
        const g = byProject.get(p.id);
        if (!g || p.deleted_at) continue;
        if (g.binned_at) gone.push({ ...p, binned_at: g.binned_at, _gone: g.binned_at });
        else live.push(p);
      }
    }
    gone.sort((a, b) => new Date(b._gone || 0) - new Date(a._gone || 0));
    return (bin ? gone : live).map(({ _gone, ...p }) => p);
  }

  /* Put a shared row in my bin, or take it back out. Only the row addressed to
   * my own address changes, and only its `binned_at` (see the migration): the
   * owner's job is untouched. Deleting the grant is `leaveShare` in the bin. */
  async function binShare(id, binned = true) {
    const db = await client();
    const { data, error } = await db.rpc(`${prefix}_share_bin`, { p_target: id, p_binned: !!binned });
    if (error) throw error;
    const rows = Array.isArray(data) ? data : (data ? [data] : []);
    if (!rows.length) throw new Error('that is not yours to remove');
    return rows[0];
  }

  async function binProject(id) {
    return updateProject(id, { deleted_at: new Date().toISOString() });
  }

  async function restoreProject(id) {
    return updateProject(id, { deleted_at: null });
  }

  async function createProject(name = title) {
    const db = await client();
    const s = await session();
    const { data, error } = await db.from(T)
      .insert({ user_id: s.user.id, title: name }).select(select).single();
    if (error) throw error;
    return data;
  }

  async function updateProject(id, patch, at) {
    const db = await client();
    let q = db.from(T).update(patch).eq('id', id);
    if (at) q = q.eq('updated_at', at);
    const { data, error } = await q.select(select).single();
    if (error) {
      if (at && error.code === 'PGRST116') {
        const e = new Error('this changed somewhere else — reloaded the saved copy'); e.code = 'STALE'; throw e;
      }
      throw error;
    }
    return data;
  }

  async function deleteProject(id) {
    const db = await client();
    const { error } = await db.from(T).delete().eq('id', id);
    if (error) throw error;
  }

  return { listProjects, binProject, restoreProject, createProject, updateProject, deleteProject, binShare };
}

/* ── the desk: a job, its inputs, its runs, its outputs ───────────── */
/* vd, vc and va are the same desk with different table names: a job in a
 * rail, inputs under it, a run that reads them, an output per version, a
 * private bucket for files. `prefix` names the four tables and the bucket
 * (`<prefix>_projects`, `<prefix>_artifacts`, `<prefix>_runs`,
 * `<prefix>_outputs`, `<prefix>-files`); `select` carries the column lists;
 * `targets` is vc's: every input, run and output belongs to one target, and
 * null is "the check itself". */
export function deskKit({ prefix, select, title = 'untitled job', template = 'offer', targets = false }) {
  const T = {
    projects: `${prefix}_projects`,
    artifacts: `${prefix}_artifacts`,
    runs: `${prefix}_runs`,
    outputs: `${prefix}_outputs`,
  };
  const BUCKET = `${prefix}-files`;
  const MAX_FILE = 10 * 1024 * 1024;

  /* A job in the bin is still a job: same row, same words, deleted_at set. The
   * rail asks for the live ones, the bin asks for the other side. The rail's
   * own verbs are the ones every app with a project table has (projectsKit);
   * what is the desk's is the template a job starts with. */
  const rail = projectsKit({ prefix, select: select.P, title });
  const { listProjects, binProject, restoreProject, updateProject, deleteProject, binShare } = rail;

  /* "empty the bin" is the only call that removes a job without a name being
   * read out loud, and it is behind a question that says how many jobs it
   * takes. Binned shared jobs go by their grants, not by their rows. */
  async function emptyProjectBin() {
    const db = await client();
    const s = await session();
    const mine = (s?.user?.email || '').toLowerCase();
    const { error } = await db.from(T.projects).delete().not('deleted_at', 'is', null);
    if (error) throw error;
    if (mine) {
      const { error: e2 } = await db.from(`${prefix}_shares`)
        .delete().eq('email', mine).not('binned_at', 'is', null);
      if (e2) throw e2;
    }
  }

  async function createProject(name = title, tpl = template) {
    const db = await client();
    const s = await session();
    const { data, error } = await db.from(T.projects)
      .insert({ user_id: s.user.id, title: name, template: tpl }).select(select.P).single();
    if (error) throw error;
    return data;
  }

  /* An input that was removed is in the bin, with its text — and a file's path
   * stays valid, so a restore does not need the bucket again. */
  async function listArtifacts(projectId, { bin = false, targetId = null } = {}) {
    const db = await client();
    return pages(
      () => {
        const q = db.from(T.artifacts).select(select.A).eq('project_id', projectId);
        const b = bin ? q.not('deleted_at', 'is', null) : q.is('deleted_at', null);
        /* null is the check itself: the rules, and the evidence of a check
         * without targets. A target id is that candidate's own pile. */
        if (!targets) return b;
        return targetId ? b.eq('target_id', targetId) : b.is('target_id', null);
      },
      [['pos', { ascending: true }], ['created_at', { ascending: true }], ['id', { ascending: true }]],
    );
  }

  async function addArtifact(projectId, row) {
    const db = await client();
    const s = await session();
    const { data, error } = await db.from(T.artifacts).insert({
      user_id: s.user.id, project_id: projectId,
      kind: row.kind || 'text',
      title: String(row.title || '').slice(0, 200),
      text: row.text || '',
      file_path: row.file_path || null,
      file_name: row.file_name || null,
      file_size: row.file_size ?? null,
      file_mime: row.file_mime || null,
      ...(targets ? { from_standard: row.from_standard || null, target_id: row.target_id || null } : {}),
      pos: row.pos ?? Date.now() % 1000000,
    }).select(select.A).single();
    if (error) throw error;
    return data;
  }

  async function updateArtifact(id, patch, at) {
    const db = await client();
    let q = db.from(T.artifacts).update(patch).eq('id', id);
    if (at) q = q.eq('updated_at', at);
    const { data, error } = await q.select(select.A).single();
    if (error) {
      if (at && error.code === 'PGRST116') {
        const e = new Error('this changed somewhere else — reloaded the saved copy'); e.code = 'STALE'; throw e;
      }
      throw error;
    }
    return data;
  }

  /* ✕ removes it from the job, not from the world: the text and the file stay. */
  async function binArtifact(id) {
    return updateArtifact(id, { deleted_at: new Date().toISOString() });
  }

  async function restoreArtifact(id) {
    return updateArtifact(id, { deleted_at: null });
  }

  async function deleteArtifact(id) {
    const db = await client();
    const { error } = await db.from(T.artifacts).delete().eq('id', id);
    if (error) throw error;
  }

  async function emptyBin(projectId) {
    const db = await client();
    const { error } = await db.from(T.artifacts).delete()
      .eq('project_id', projectId).not('deleted_at', 'is', null);
    if (error) throw error;
  }

  /* Files live in a private bucket and the path begins with the job's id, which
   * is what the storage policy asks about. A download is a short signed URL. */
  function fileLimit() { return MAX_FILE; }

  async function uploadFile(projectId, file) {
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

  async function fileUrl(path) {
    const db = await client();
    const { data, error } = await db.storage.from(BUCKET).createSignedUrl(path, 3600);
    if (error) throw error;
    return data.signedUrl;
  }

  async function startRun(projectId, { template: tpl, model, notes, prompt, targetId }) {
    const db = await client();
    const s = await session();
    const { data, error } = await db.from(T.runs).insert({
      user_id: s.user.id, project_id: projectId,
      ...(targets ? { target_id: targetId || null } : {}),
      template: tpl, model, notes, prompt, status: 'running',
    }).select(select.R).single();
    if (error) throw error;
    return data;
  }

  async function finishRun(id, patch) {
    const db = await client();
    const { data, error } = await db.from(T.runs)
      .update(patch).eq('id', id).select(select.R).single();
    if (error) throw error;
    return data;
  }

  async function listRuns(projectId, limit = 12) {
    const db = await client();
    const { data, error } = await db.from(T.runs).select(select.R)
      .eq('project_id', projectId).order('created_at', { ascending: false }).limit(limit);
    if (error) throw error;
    return data;
  }

  async function listOutputs(projectId, { targetId = null } = {}) {
    const db = await client();
    return pages(
      () => {
        const q = db.from(T.outputs).select(select.O).eq('project_id', projectId);
        if (!targets) return q;
        return targetId ? q.eq('target_id', targetId) : q.is('target_id', null);
      },
      [['created_at', { ascending: false }], ['id', { ascending: true }]],
    );
  }

  async function addOutput(projectId, { run_id, kind, title: outTitle, body, target_id }) {
    const db = await client();
    const s = await session();
    const { data, error } = await db.from(T.outputs).insert({
      user_id: s.user.id, project_id: projectId, run_id: run_id || null,
      kind: kind || 'doc', title: String(outTitle || '').slice(0, 200), body: body || '',
      ...(targets ? { target_id: target_id || null } : {}),
      pos: 0,
    }).select(select.O).single();
    if (error) throw error;
    return data;
  }

  async function updateOutput(id, patch) {
    const db = await client();
    const { data, error } = await db.from(T.outputs)
      .update(patch).eq('id', id).select(select.O).single();
    if (error) throw error;
    return data;
  }

  async function deleteOutput(id) {
    const db = await client();
    const { error } = await db.from(T.outputs).delete().eq('id', id);
    if (error) throw error;
  }

  /* A shared job can become yours: the same inputs and outputs, new ids, no
   * files (a path belongs to the job it was uploaded into), no shares. */
  async function copyToMe(src, artifacts, outputs) {
    const db = await client();
    const s = await session();
    const { data: p, error } = await db.from(T.projects).insert({
      user_id: s.user.id,
      title: `${src.title} (copy)`.slice(0, 120),
      brief: src.brief || '',
      template: src.template || template,
    }).select(select.P).single();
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
      const { error: e } = await db.from(T.artifacts).insert(arts.slice(i, i + 25));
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
      const { error: e } = await db.from(T.outputs).insert(outs.slice(i, i + 25));
      if (e) throw e;
    }
    return p;
  }

  /* the team is the same list in every app: the admin page edits it, the
   * settings tab only reads it (RLS allows select to anon and signed-in). */
  async function listTeam() {
    const db = await client();
    const { data, error } = await db.from('team_members').select('member,name,role');
    if (error) throw error;
    return data || [];
  }

  return {
    listTeam, listProjects, binProject, restoreProject, emptyProjectBin, createProject, updateProject, deleteProject, binShare,
    listArtifacts, addArtifact, updateArtifact, binArtifact, restoreArtifact, deleteArtifact, emptyBin,
    fileLimit, uploadFile, fileUrl,
    startRun, finishRun, listRuns,
    listOutputs, addOutput, updateOutput, deleteOutput,
    copyToMe,
  };
}

/* ── one short lease per open editor ──────────────────────────────── */
/* A second screen asks the same server; if the first still holds the lease it
 * is told who holds it, and every write still carries the loaded updated_at so
 * a stale screen cannot overwrite newer words. */
export function locksKit(entity) {
  let holder = '';
  try {
    const key = 'vpl-edit-holder-' + entity;
    holder = sessionStorage.getItem(key) || '';
    if (!holder) {
      holder = (crypto.randomUUID ? crypto.randomUUID() : String(Date.now()) + Math.random().toString(36).slice(2));
      sessionStorage.setItem(key, holder);
    }
  } catch { holder = String(Date.now()) + Math.random().toString(36).slice(2); }
  async function acquire(id) {
    const db = await client();
    const { data, error } = await db.rpc('edit_lock', { p_entity: entity, p_id: id, p_holder: holder });
    if (error) throw error;
    return data || { locked: false };
  }
  async function release(id) {
    const db = await client();
    await db.rpc('edit_unlock', { p_entity: entity, p_id: id, p_holder: holder }).catch(() => {});
  }
  return { holder, acquire, release };
}
