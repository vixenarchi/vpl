/* vpl · va — the whole database surface of this app, in one file.
 *
 * Six tables: a job, its inputs, its runs, its outputs, its shares, and the
 * queue of hand-offs to an agent.
 * supabase-js comes from a CDN — no bundler, and nothing here knows about
 * the screen.
 */

let _client = null;

/* The client is ours and local — vendor/api.js, staged from
 * packages/shell/api.js — instead of 48 KB of @supabase/supabase-js from a CDN.
 * That library brought realtime, edge functions and a query builder surface this
 * app never calls; the replacement is 7 KB and speaks the same few things. */
import { createClient, storedId } from '../vendor/api.js';
export { storedId };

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
  _client = createClient(c.url, c.anon, {
    auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: true },
  });
  return _client;
}


const P = 'id,user_id,title,brief,template,deleted_at,created_at,updated_at';
const A = 'id,project_id,user_id,kind,title,text,file_path,file_name,file_size,file_mime,pos,deleted_at,created_at,updated_at';
const R = 'id,project_id,user_id,template,model,notes,prompt,status,error,took_ms,created_at';
const O = 'id,project_id,run_id,user_id,kind,title,body,pos,created_at,updated_at';
const SH = 'id,project_id,owner_id,code,email,role,pending,created_at';
const J = 'id,project_id,user_id,template,task,note,path,status,report,files,error,created_at,started_at,done_at';
const T = 'id,owner_id,name,about,needs,task,shape,system,deleted_at,created_at,updated_at';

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

/* ── sharing: a link or a person ──────────────────────────────────── */
function newCode() {
  const bytes = crypto.getRandomValues(new Uint8Array(12));
  return [...bytes].map((b) => b.toString(36).padStart(2, '0')).join('').slice(0, 20);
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

export async function listShares(projectId) {
  const db = await client();
  return pages(
    () => db.from('va_shares').select(SH).eq('project_id', projectId),
    [['created_at', { ascending: true }], ['id', { ascending: true }]],
  );
}

export async function makeLink(projectId) {
  const db = await client();
  const s = await session();
  const { data, error } = await db.from('va_shares')
    .insert({ project_id: projectId, owner_id: s.user.id, code: newCode(), pending: false })
    .select(SH).single();
  if (error) throw error;
  return data;
}

export async function revokeShare(id) {
  const db = await client();
  const { error } = await db.from('va_shares').delete().eq('id', id);
  if (error) throw error;
}

export async function shareWith(projectId, email, role = 'view') {
  const db = await client();
  const s = await session();
  const addr = String(email || '').trim().toLowerCase();
  if (!addr || !addr.includes('@')) throw new Error('that is not an address');
  const { data: had } = await db.from('va_shares').select(SH)
    .eq('project_id', projectId).eq('email', addr).maybeSingle();
  if (had) {
    const { data, error } = await db.from('va_shares')
      .update({ role, pending: false }).eq('id', had.id).select(SH).single();
    if (error) throw error;
    return data;
  }
  const { data, error } = await db.from('va_shares')
    .insert({ project_id: projectId, owner_id: s.user.id, email: addr, role, pending: false })
    .select(SH).single();
  if (error) throw error;
  return data;
}

export async function readShare(code) {
  const db = await client();
  const { data, error } = await db.rpc('va_read_share', { p_code: code });
  if (error) throw error;
  return data || null;
}

export async function roleOn(project) {
  const s = await session();
  if (!s || !project) return null;
  if (project.user_id === s.user.id) return 'owner';
  const db = await client();
  const { data, error } = await db.rpc('va_share_role', {
    project: project.id, viewer_email: (s.user.email || '').toLowerCase(),
  });
  if (error) return null;
  return data || null;
}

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

/* ── leaving ────────────────────────────────────────────────────────
 * A project somebody shared with you cannot be renamed or binned by you — it is
 * theirs. But the grant addressed to your own address is yours to give back, or
 * it would sit in your rail for ever with no way out but deleting the account.
 * Owner deletes their grants; an addressee deletes the one addressed to them.
 * See the `*_shares_leave` policies.
 *
 * `select('id')` is not decoration: PostgREST answers a delete RLS refuses with
 * no error and no rows, so without asking for the deleted row back the app would
 * report a removal that did not happen. */
export async function leaveShare(projectId) {
  const db = await client();
  const s = await session();
  const mine = (s?.user?.email || '').toLowerCase();
  if (!mine) throw new Error('not signed in');
  const { data, error } = await db.from('va_shares')
    .delete().eq('project_id', projectId).eq('email', mine).select('id');
  if (error) throw error;
  if (!data || !data.length) throw new Error('that is not yours to remove');
}
