/* vpl · vf — files.
 *
 * A tree of folders on the left and what is inside the open one on the right.
 * The shape is vn's and so is most of the code that walks it; what is new is
 * that a leaf is bytes rather than prose, which changes three things:
 *
 *   1. a file row cannot exist without its path (the storage policy asks the
 *      row's id), so the row goes in before the bytes;
 *   2. a download is a short signed URL, not a render — which is also why a PDF
 *      opens by itself and needs no preview here;
 *   3. a public link has to reach the bytes, so the bucket policy answers anon
 *      as well (see the migration). That is the one place vf departs from vd.
 *
 * There is no assistant, no editor and no markdown: a file is not read here,
 * it is kept here.
 */

import * as db from './lib/db.js';
import { paintTree, paintDir, pathOf, fmtSize } from './lib/tree.js';
/* settings, engine, ai and the document reader are for after sign-in, like the
 * dock and the notices below: they are loaded in `mountChrome()`. */
let settings = null, engine = null, ai = null, read = null;
import * as who from './vendor/who.js';
/* The dock (with the model's own `ai.js` behind it) and the notice banner are
 * for the signed-in screen: they are fetched in `mountChrome()` instead of
 * being static imports, so the gate does not carry them. */
import { mountRail } from './vendor/rail.js';
import { plainAuthError, guestLine, toAuthEmail } from './vendor/words.js';
import { clickAwayRefresh } from './vendor/ui.js';
import { applyTheme, currentTheme } from './vendor/settings.js';

const $ = (s) => document.querySelector(s);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) =>
  ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

/* ── elements ─────────────────────────────────────────────────────── */
const el = Object.fromEntries([
  'gate', 'gate-form', 'gate-msg', 'gate-theme', 'email', 'pass',
  'btn-login', 'btn-register', 'btn-google',
  'app', 'btn-projects', 'btn-new', 'who', 'btn-ai', 'btn-out',
  'list', 'q', 'btn-bin', 'bin-count', 'trash-banner', 'trash-banner-note', 'btn-refresh',
  'shared-banner', 'shared-note', 'shared-items',
  'btn-bin-empty', 'list-items', 'list-empty',
  'main', 'view-none', 'view-dir',
  'dir-path', 'dir-count', 'btn-upload', 'file-input', 'btn-subdir',
  'btn-share', 'btn-del', 'dir-title', 'dir-msg', 'dir-items', 'dir-empty',
  'share', 'share-x', 'share-for', 'share-public', 'share-link-row', 'share-link',
  'share-copy', 'share-renew', 'share-add', 'share-email', 'share-people',
  'share-role', 'share-who-hint', 'share-list', 'share-msg', 'share-copy-msg',
  'share-make', 'share-off',
  'share-cancel', 'share-close',
  'preview', 'preview-x', 'preview-title', 'preview-meta', 'preview-body',
  'preview-msg', 'preview-link', 'preview-download', 'preview-close',
  'purge', 'purge-x', 'purge-title', 'purge-text', 'purge-cancel', 'purge-go',
  'help', 'help-close',
  'reader', 'reader-role', 'reader-theme', 'reader-home',
  'reader-nav', 'reader-title', 'reader-note', 'reader-items', 'reader-empty',
  'ai-dialog',
].map((id) => [id, $(`#${id}`)]));

/* keyed by the id itself, so `el['btn-new']` is `$('#btn-new')` — one name for
 * one thing, the same one the markup uses. */
for (const k of Object.keys(el)) if (!el[k]) console.warn('missing element', k);

/* ── state ────────────────────────────────────────────────────────── */
const S = {
  me: null,
  nodes: [],
  trash: [],
  shares: [],
  current: null,          // the open folder (a row)
  showingTrash: false,
  filter: '',
  collapsed: new Set(),
  dirty: false,
  role: 'owner',          // owner | edit | view
  guest: null,            // null | 'share'
  shareNode: null,        // the node the share dialog is talking about
  purging: null,          // the node the purge dialog is talking about
  uploads: 0,
  reading: null,          // { node, text, note } — a file the dock has opened
  preview: null,          // the file shown in the preview dialog
  previewUrl: null,       // its short signed url while the dialog is open
  previewPublic: false,   // a public reader opened it, so download needs the code
  shareCode: null,        // the code this visitor arrived with, sent on every download
};

const myId = () => S.me?.id || null;
let _loadSeq = 0;

/* ── what may this viewer do ──────────────────────────────────────── */
/* A grant reaches down the tree, so "may I read this" is not the same question
 * as "is there a row for me on it": walk up. The database asks the same way
 * (vf_share_role), which is why the two never disagree. */
function inheritedRole(id) {
  const byId = new Map(S.nodes.map((n) => [n.id, n]));
  let at = byId.get(id) || null;
  let depth = 0;
  while (at && depth < 64) {
    const own = S.shares.find((s) => s.node_id === at.id && s.email && !s.code);
    if (own) return own.role;
    at = at.parent_id ? byId.get(at.parent_id) : null;
    depth++;
  }
  return null;
}

function canRead(n) { return n ? (n.user_id === myId() || !!inheritedRole(n.id)) : false; }
function canEdit(n) {
  if (!n) return false;
  if (n.user_id === myId()) return true;
  return inheritedRole(n.id) === 'edit';
}

/* ── small helpers ────────────────────────────────────────────────── */

function toast(text) {
  let t = document.getElementById('toast');
  if (!t) {
    t = document.createElement('div');
    t.id = 'toast';
    t.className = 'toast';
    t.setAttribute('role', 'status');
    document.body.append(t);
  }
  t.textContent = text;
  t.classList.add('on');
  clearTimeout(t._h);
  t._h = setTimeout(() => t.classList.remove('on'), 2600);
}

function msg(sel, text, kind = '') {
  const node = typeof sel === 'string' ? $(sel) : sel;
  if (!node) return;
  const s = text || '';
  node.textContent = s;
  node.dataset.kind = kind;
  clearTimeout(node._vplMsg);
  if (s && kind !== 'busy') {
    node._vplMsg = setTimeout(() => {
      if (node.textContent === s && (node.dataset.kind || '') === kind) {
        node.textContent = '';
        node.dataset.kind = '';
      }
    }, kind === 'bad' ? 12000 : 6000);
  }
}

/* ── boot ─────────────────────────────────────────────────────────── */
async function boot() {
  const code = new URLSearchParams(location.search).get('s');
  if (code) return openReader(code);

  const s = await db.session().catch(() => null);
  if (!s) return showGate();

  S.me = s.user;
  el.gate.hidden = true;
  el.app.hidden = false;
  await enterApp();
}

function showGate() {
  el.app.hidden = true;
  el.gate.hidden = false;
  el.email.focus();
}

async function enterApp() {
  const me = await db.currentUser();
  if (!me) return showGate();
  S.me = me;

  who.paintWho(el.who, { user: me });
  clickAwayRefresh({
    roots: ['#list'],
    enabled: () => !S.guest,
    run: async () => {
      await loadNodes();
      paintList();
      if (S.current) paintDirView();
    },
  });
  const seqAtBoot = ++_loadSeq;
  try {
    await Promise.all([loadNodes(), loadShares()]);
  } catch (err) {
    toast(plainAuthError(err));
    return showGate();
  }
  if (seqAtBoot !== _loadSeq) return;

  paintList();
  paintShared();
  /* Boot opens a folder only when nobody has opened one while this was in
   * flight: `openNode` may already have been called by the hash route, and
   * painting the first folder over it is how the app ends up showing one
   * folder while the next click saves into another. */
  const routed = hashNodeId();
  if (routed) await openNode(routed);
  else if (S.nodes.length) {
    const first = S.nodes.filter((n) => n.kind === 'dir' && !n.deleted_at)
      .sort((a, b) => (a.position ?? 0) - (b.position ?? 0))[0];
    if (first) await openNode(first.id);
    else renderWelcome();
  } else renderWelcome();

  mountChrome().catch(() => {});
}

async function loadNodes() {
  /* What you own plus what was shared with you by address — the database has
   * already decided that (vf_nodes_own_all, vf_nodes_shared_read), so this does
   * not filter again. A public code is not a grant: it is read through
   * readShare() by somebody who may have no account at all.
   *
   * A shared folder whose grant I moved to my bin is not part of the live tree:
   * its root waits in the bin read-only, and the owner's rows are untouched. */
  const [all, shares] = await Promise.all([
    db.listNodes(),
    db.listShares().catch(() => S.shares || []),
  ]);
  S.shares = shares;
  const meId = S.me?.id || null;
  const meEmail = (S.me?.email || '').toLowerCase();
  const binned = new Map();
  for (const g of shares) {
    if (!g.binned_at || !g.node_id || !g.email) continue;
    if (g.email.toLowerCase() === meEmail && g.owner_id !== meId) binned.set(g.node_id, g);
  }
  const byId = new Map(all.map((n) => [n.id, n]));
  const underBinned = (n) => {
    if (n.user_id === meId) return null;
    let cur = n;
    for (let guard = 0; cur && guard < 64; guard++) {
      if (binned.has(cur.id)) return binned.get(cur.id);
      cur = cur.parent_id ? byId.get(cur.parent_id) : null;
    }
    return null;
  };
  const live = [];
  const ownTrash = [];
  const sharedBin = [];
  for (const n of all) {
    if (n.user_id === meId) {
      if (n.deleted_at) ownTrash.push(n);
      else live.push(n);
      continue;
    }
    const g = underBinned(n);
    if (g) {
      if (n.id === g.node_id) sharedBin.push({ ...n, _shared: true, binned_at: g.binned_at });
      continue;
    }
    if (!n.deleted_at) live.push(n);
  }
  S.nodes = live;
  S.trash = [...ownTrash, ...sharedBin]
    .sort((a, b) => new Date(b.deleted_at || b.binned_at) - new Date(a.deleted_at || a.binned_at));
}

async function loadShares() {
  S.shares = await db.listShares().catch(() => []);
}

/* Settings is one component in every app (vendor/settings.js), so two apps
 * cannot drift into two dialogs. It is mounted here, after the first paint,
 * because it needs a signed-in session to talk about the account. */
let SET = null;
let DOCK = null;

/* What the dock is allowed to see. Without this it falls back to scraping the
 * page, which in a file app is a list of whatever happens to be scrolled into
 * view — so "how many files do I have" got a different number each time it was
 * asked, because it was counting rows on screen rather than rows in the tree.
 *
 * The inventory is written out in full rather than counted at the model's end:
 * a count is one number to get wrong, and a list is something it can check. */
function dockContext() {
  const live = S.nodes.filter((n) => !n.deleted_at);
  const dirs = live.filter((n) => n.kind === 'dir');
  const files = live.filter((n) => n.kind === 'file');
  const bytes = files.reduce((s, n) => s + (Number(n.file_size) || 0), 0);

  const parts = [];
  parts.push(`This is vf, a file app. The person has ${files.length} file${files.length === 1 ? '' : 's'} `
    + `in ${dirs.length} folder${dirs.length === 1 ? '' : 's'}, ${fmtSize(bytes)} in total. `
    + 'That count is of everything they own or were given, not of what is on screen.');

  if (dirs.length) {
    parts.push('Folders (path — files directly inside):');
    for (const d of dirs.slice(0, 200)) {
      const inside = files.filter((f) => (f.parent_id || null) === d.id);
      parts.push(`- ${pathOf(S, d.id)} — ${inside.length} file${inside.length === 1 ? '' : 's'}`);
    }
  }

  if (files.length) {
    parts.push('Files (name — folder — size):');
    for (const f of files.slice(0, 400)) {
      const where = pathOf(S, f.parent_id) || 'the top';
      parts.push(`- ${f.title?.trim() || f.file_name || 'untitled'} — ${where} — ${fmtSize(f.file_size)}`);
    }
  } else {
    parts.push('There are no files yet.');
  }

  if (S.current) {
    const inside = files.filter((f) => (f.parent_id || null) === S.current.id);
    parts.push(`The folder open on the right is "${pathOf(S, S.current.id)}", `
      + `holding ${inside.length} file${inside.length === 1 ? '' : 's'}`
      + (inside.length ? ': ' + inside.map((f) => f.title?.trim() || f.file_name).join(', ') : '') + '.');
  }

  if (S.filter) parts.push(`They are searching for "${S.filter}".`);

  /* A file the dock is currently reading is what the questions are about, so
   * it goes last and it goes whole: the instructions above are context, this
   * is the subject. */
  if (S.reading?.text) {
    parts.push(`The file they asked about is "${S.reading.node.title || S.reading.node.file_name}" `
      + `(${S.reading.note || 'text'}). Its text follows:\n\n${S.reading.text}`);
  }

  return { text: parts.join('\n'), selection: '' };
}

async function mountChrome() {
  try {
    const [dock, notices, settingsM, engineM, aiM, readM] = await Promise.all([
      import('./vendor/dock.js'), import('./vendor/notices.js'),
      import('./vendor/settings.js'), import('./vendor/engine.js'),
      import('./vendor/ai.js'), import('./lib/read.js'),
    ]);
    settings = settingsM; engine = engineM; ai = aiM; read = readM;
    /* on a phone the notice goes to the top of the work column, so it has to be
     * told which column that is — the two states of the right-hand pane */
    notices.mountNotice({ app: 'vf', column: ['#view-dir', '#view-none'] });
    DOCK = dock.mountDock({ app: 'vf', context: dockContext });

    SET = settings.mountSettings({
    team: db.teamList,
      dialog: el['ai-dialog'],
      proxy: engine.PROXY,
      account: {
        who: async () => {
          const me = await db.currentUser();
          if (!me) return null;
          return {
            name: me.user_metadata?.full_name || me.user_metadata?.name || '',
            email: me.email || '',
            google: me.app_metadata?.provider === 'google',
          };
        },
        rename: (name) => db.setAccount({ name }),
        password: (pw) => db.setAccount({ password: pw }),
      },
    });
  } catch (err) {
    /* the chrome is a nicety; a failure there must not take the files down */
    console.warn('chrome', err);
  }
}

/* ── routing: #/d/<id> is the open folder, so a reload lands where you were */
function hashNodeId() {
  const m = /^#\/d\/([0-9a-f-]{36})$/i.exec(location.hash);
  return m ? m[1] : null;
}

async function route() {
  const id = hashNodeId();
  if (!id) return;
  if (S.current?.id === id) return;
  await openNode(id);
}

/* ── opening a folder ─────────────────────────────────────────────── */
async function openNode(id) {
  /* The sequence moves before the early return: a slow sharesFor() still in the
   * air must not land afterwards and take the screen back to the folder you
   * already left. */
  const seq = ++_loadSeq;

  /* the folder already open is not asked about again */
  if (S.current?.id === id && !S.showingTrash) { el.list.classList.remove('open'); return; }
  const found = S.nodes.find((n) => n.id === id) || S.trash.find((n) => n.id === id) || null;
  if (!found || found.kind !== 'dir') return;

  /* Everything the screen needs is gathered *first*, then adopted at the end
   * and only if this is still the newest open. Adopting `S.current` before the
   * round trips is how a superseded open leaves the desk showing one folder
   * while the next save goes into another. */
  let shares = [];
  try { shares = await db.sharesFor(id); } catch { /* a viewer may not see grants */ }
  if (seq !== _loadSeq) return;

  S.shares = mergeShares(S.shares, shares);
  S.current = found;
  S.showingTrash = false;
  if (el['btn-share']) el['btn-share'].hidden = found.user_id !== myId() && myGrantFor(found)?.role !== 'edit';

  el['view-none'].hidden = true;
  el['view-dir'].hidden = false;
  if (location.hash !== `#/d/${id}`) history.replaceState(null, '', `#/d/${id}`);

  paintList();
  paintDirView();
}

/* The list this tab holds is what the dialog reads; `sharesFor` returns one
 * node's grants. Merging keeps the rest of the tree's badges correct without a
 * full reload on every click. */
function mergeShares(all, some) {
  const keep = all.filter((s) => !some.some((x) => x.node_id === s.node_id));
  return [...keep, ...some];
}

function renderWelcome() {
  S.current = null;
  el['view-dir'].hidden = true;
  el['view-none'].hidden = false;
  history.replaceState(null, '', '#/');
  paintList();
}

function paintList() {
  paintTree(S, el, {
    open: (id) => openNode(id),
    restore: (n) => restoreOne(n),
    purge: (n) => askPurge(n),
    download: (n) => download(n),
    read: (n) => readFile(n),
    repaint: () => paintList(),
    leave: (n) => leaveNode(n),
  });
}

/* Removing a shared folder or file from your list is reversible: the grant
 * addressed to you waits in your recycle bin, and the link is removed for good
 * only from there. The button appears only on the row the grant names. */
async function leaveNode(n) {
  try {
    await db.binShare(n.id, true);
    await loadNodes();
    paintList();
    paintShared();
    if (S.current && !S.nodes.some((x) => x.id === S.current.id)) {
      el.view.hidden = true;
      location.hash = '';
    }
    msg(el['dir-msg'], 'moved to your recycle bin — it stays theirs', 'ok');
  } catch (err) {
    msg(el['dir-msg'], err.message || 'could not remove', 'bad');
  }
}

/* The grant addressed to my email that covers this node (or the nearest
 * ancestor of it that carries one). */
function myGrantFor(n) {
  const me = (S.me?.email || '').toLowerCase();
  if (!me || !n) return null;
  const byId = new Map([...S.nodes, ...S.trash].map((x) => [x.id, x]));
  let cur = n;
  for (let guard = 0; cur && guard < 64; guard++) {
    const g = S.shares.find((s) => s.node_id === cur.id && s.email && s.email.toLowerCase() === me);
    if (g) return g;
    cur = cur.parent_id ? byId.get(cur.parent_id) : null;
  }
  return null;
}

function paintDirView() {
  paintDir(S, el, {
    open: (id) => openNode(id),
    download: (n) => download(n),
    read: (n) => readFile(n),
    preview: (n) => openPreview(n),
    link: (n) => copyFileLink(n),
    bin: (n) => binOne(n),
  });
}

/* ── previewing a file, and handing out a link to it ─────────────────
 * A file app's list is names; a name is only useful if you can look inside
 * without downloading it first. Text and images preview here; other types say
 * what they are and point at download. The link copied for a file is the same
 * short signed url the download uses — it lasts an hour and needs no session. */
let _previewSeq = 0;

async function copyText(text) {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.setAttribute('readonly', '');
    ta.style.position = 'fixed';
    ta.style.top = '-1000px';
    document.body.append(ta);
    ta.select();
    let ok = false;
    try { ok = document.execCommand('copy'); } catch { ok = false; }
    ta.remove();
    return ok;
  }
}

async function fileLink(n) {
  return n?.file_path
    ? db.fileUrl(n.file_path, n.file_name || n.title)
    : '';
}

async function copyFileLink(n, inPreview = false) {
  if (!n?.file_path) return;
  try {
    const url = inPreview && S.previewUrl ? S.previewUrl : await fileLink(n);
    const ok = await copyText(url);
    const what = ok
      ? 'a link to this file is on your clipboard — it lasts one hour'
      : 'the browser refused the clipboard';
    if (inPreview) msg('#preview-msg', what, ok ? 'ok' : 'bad');
    else msg('#dir-msg', what, ok ? 'ok' : 'bad');
    toast(ok ? 'link copied' : what);
  } catch (err) {
    const what = plainAuthError(err);
    if (inPreview) msg('#preview-msg', what, 'bad');
    else msg('#dir-msg', what, 'bad');
  }
}

async function openPreview(n) {
  if (!n?.file_path) return;
  const seq = ++_previewSeq;
  S.preview = n;
  S.previewUrl = null;
  S.previewPublic = false;
  el['preview-title'].textContent = n.title?.trim() || n.file_name || 'file';
  el['preview-meta'].textContent = [n.file_name, n.file_mime, fmtSize(n.file_size)]
    .filter(Boolean).join(' · ');
  msg('#preview-msg', '');
  const body = el['preview-body'];
  body.replaceChildren();
  const loading = document.createElement('p');
  loading.className = 'muted';
  loading.textContent = 'fetching the bytes…';
  body.append(loading);
  if (!el.preview.open) el.preview.showModal();

  try {
    const url = await fileLink(n);
    if (seq !== _previewSeq) return;
    S.previewUrl = url;
    const name = String(n.file_name || n.title || '').toLowerCase();
    const mime = String(n.file_mime || '');
    const isImg = mime.startsWith('image/') || /\.(png|jpe?g|gif|webp|svg|bmp)$/.test(name);
    const isPdf = mime === 'application/pdf' || /\.pdf$/.test(name);
    if (isImg) {
      const img = document.createElement('img');
      img.src = url;
      img.alt = n.title?.trim() || n.file_name || 'file';
      if (seq !== _previewSeq) return;
      body.replaceChildren(img);
      return;
    }
    if (read && engine) {
      try {
        const file = await read.fileFrom(url, n.file_name || n.title, n.file_mime);
        const got = await read.textOf(file);
        if (seq !== _previewSeq) return;
        if (got?.kind !== 'image' && got?.text?.trim()) {
          const pre = document.createElement('pre');
          pre.className = 'preview-text';
          pre.textContent = got.text.length > 200000
            ? got.text.slice(0, 200000) + '\n\n… (the first 200,000 characters)'
            : got.text;
          body.replaceChildren(pre);
          return;
        }
      } catch { /* a format the reader cannot open falls through to the browser's own view */ }
    }
    if (seq !== _previewSeq) return;
    if (isPdf) {
      const frame = document.createElement('iframe');
      frame.className = 'preview-frame';
      frame.src = url;
      frame.title = n.title?.trim() || n.file_name || 'pdf';
      body.replaceChildren(frame);
      return;
    }
    const note = document.createElement('p');
    note.className = 'muted';
    note.textContent = 'this kind of file has no preview here — download it to open it.';
    body.replaceChildren(note);
  } catch (err) {
    if (seq !== _previewSeq) return;
    const bad = document.createElement('p');
    bad.className = 'msg';
    bad.dataset.kind = 'bad';
    bad.textContent = plainAuthError(err);
    body.replaceChildren(bad);
  }
}

function closePreview() {
  _previewSeq++;
  S.preview = null;
  S.previewUrl = null;
  S.previewPublic = false;
  if (el.preview?.open) el.preview.close();
}

/* ── asking what is inside a file ─────────────────────────────────── */
/* The bytes are fetched here, signed, and turned into text in this tab. Only
 * the text goes to the model; the file itself is never uploaded anywhere a
 * second time. A PDF the browser can read is read page by page, and a file too
 * large to send in one prompt is walked in chunks (lib/read.js).
 *
 * The result is kept in S.reading so the next question ("and the budget?")
 * still knows what "it" is, and the dock's context carries it. */
let READING = null;          // an AbortController while a read is in flight

async function readFile(n) {
  if (!n?.file_path) return;
  if (!engine.hasKey()) {
    const why = 'a model key is needed to read a file — paste one here, save, then ask again';
    msg(el['dir-msg'], why, 'bad');
    SET?.open('model', why);
    return;
  }
  if (READING) READING.abort();
  const ctl = new AbortController();
  READING = ctl;

  const say = (t, state = 'busy') => msg(el['dir-msg'], t, state);
  say(`fetching ${n.title || n.file_name}…`);

  try {
    const url = await db.fileUrl(n.file_path, n.file_name || n.title);
    const file = await read.fileFrom(url, n.file_name || n.title, n.file_mime);
    const { text, kind, note } = await read.textOf(file, (t) => say(t));

    if (kind === 'image') {
      say('that is an image — this reads text, and a picture has to be looked at', 'bad');
      return;
    }
    if (!text.trim()) {
      say(note || 'no text in that one', 'bad');
      return;
    }

    const { words } = read.shapeOf(text);
    const question = `what is in this file? give me an executive summary`;
    DOCK?.open();

    /* A document that fits in a prompt is handed to the dock and answered in
     * the ordinary way — the dock keeps it as context, so the next question
     * still knows what "it" is.
     *
     * A document that does not fit is summarised here, in chunks, and the dock
     * is given the finished answer plus a condensed body it can keep asking
     * about. Sending 15 million characters to a 12000-character context would
     * not be a summary; it would be the first three chapters. */
    if (text.length <= 18000) {
      S.reading = { node: n, text, note };
      say(`${words.toLocaleString()} words read — asking…`);
      await DOCK?.ask(question);
      say('');
      return;
    }

    say(`${words.toLocaleString()} words — too long for one read, so it goes in parts…`);
    const { answer, digest } = await read.summariseLong(text, {
      question,
      signal: ctl.signal,
      onStep: (t) => say(t),
    });
    S.reading = { node: n, text: digest, note: `${note} (${words.toLocaleString()} words, summarised in parts)` };
    DOCK?.tell(question + ' — ' + (n.title || n.file_name), answer);
    say('');
  } catch (err) {
    if (err?.name === 'AbortError') return say('');
    say(plainAuthError(err), 'bad');
  } finally {
    if (READING === ctl) READING = null;
  }
}

/* ── creating ─────────────────────────────────────────────────────── */
let creatingFolder = false;
async function newFolder(parentId = null) {
  if (parentId && !canEdit(S.nodes.find((n) => n.id === parentId))) {
    return toast('you may read this folder, not add to it');
  }
  if (creatingFolder) return;
  creatingFolder = true;
  const btns = [el['btn-new'], el['btn-subdir'], document.getElementById('launch-new')].filter(Boolean);
  const saved = btns.map((b) => b.textContent);
  for (const b of btns) { b.disabled = true; b.setAttribute('aria-busy', 'true'); }
  const launch = document.getElementById('launch-new');
  if (launch) launch.textContent = 'creating…';
  try {
    const position = S.nodes.filter((n) => (n.parent_id || null) === (parentId || null)).length;
    const made = await db.createNode({ kind: 'dir', title: '', parent_id: parentId, position });
    S.nodes.push(made);
    await loadShares().catch(() => {});
    await openNode(made.id);
    el['dir-title'].focus();
    el['dir-title'].select();
  } catch (err) {
    toast(plainAuthError(err));
  } finally {
    creatingFolder = false;
    btns.forEach((b, i) => { b.disabled = false; b.removeAttribute('aria-busy'); b.textContent = saved[i]; });
  }
}

/* A folder's name saves on a debounce, like a note's. The list is repainted from
 * the same row, so the two never disagree about what it is called. */
let titleTimer = null;
el['dir-title'].addEventListener('input', () => {
  if (!S.current) return;
  S.dirty = true;
  msg('#dir-msg', '');
  clearTimeout(titleTimer);
  titleTimer = setTimeout(saveTitle, 600);
});
el['dir-title'].addEventListener('blur', () => {
  if (S.dirty) { clearTimeout(titleTimer); void saveTitle(); }
});
el['dir-title'].addEventListener('keydown', (e) => {
  if (e.key === 'Enter') { e.preventDefault(); clearTimeout(titleTimer); void saveTitle(); el['dir-title'].blur(); }
});

async function saveTitle() {
  const cur = S.current;
  if (!cur) return;
  const title = el['dir-title'].value.trim();
  if (title === (cur.title || '')) { S.dirty = false; return; }
  try {
    const saved = await db.updateNode(cur.id, { title: title || 'untitled folder' }, cur.updated_at);
    S.current = saved;
    const at = S.nodes.findIndex((n) => n.id === saved.id);
    if (at >= 0) S.nodes[at] = saved;
    S.dirty = false;
    paintList();
    el['dir-path'].textContent = pathOf(S, saved.id);
  } catch (err) {
    if (err.code === 'STALE') {
      const fresh = await db.getNode(cur.id).catch(() => null);
      if (fresh) {
        S.current = fresh;
        const at = S.nodes.findIndex((n) => n.id === fresh.id);
        if (at >= 0) S.nodes[at] = fresh;
        el['dir-title'].value = fresh.title || '';
        S.dirty = false;
        paintList();
        el['dir-path'].textContent = pathOf(S, fresh.id);
      }
      msg('#dir-msg', 'this folder changed somewhere else — reloaded the saved copy', 'bad');
    } else msg('#dir-msg', plainAuthError(err), 'bad');
  }
}

async function refreshCurrent() {
  if (!S.current || S.dirty) return;
  if (document.activeElement === el['dir-title']) return;
  const id = S.current.id;
  const fresh = await db.getNode(id).catch(() => null);
  if (!S.current || S.current.id !== id) return;
  if (!fresh || fresh.updated_at === S.current.updated_at) return;
  S.current = fresh;
  const at = S.nodes.findIndex((n) => n.id === fresh.id);
  if (at >= 0) S.nodes[at] = fresh;
  el['dir-title'].value = fresh.title || '';
  S.dirty = false;
  paintList();
  el['dir-path'].textContent = pathOf(S, fresh.id);
}
window.addEventListener('focus', () => { refreshCurrent().catch(() => {}); });


function paintShared() {
  const me = S.me?.id || null;
  const shared = S.nodes.filter((n) => n.user_id && me && n.user_id !== me);
  const seen = new Set();
  const rows = [];
  for (const n of shared) {
    if (seen.has(n.id)) continue;
    seen.add(n.id);
    const grant = S.shares.find((s) => s.node_id === n.id && s.email
      && s.email.toLowerCase() === (S.me?.email || '').toLowerCase()) || null;
    rows.push({ n, grant });
  }
  el['shared-banner'].hidden = rows.length === 0;
  el['shared-items'].hidden = rows.length === 0;
  el['shared-note'].textContent = rows.length ? `${rows.length} shared item${rows.length === 1 ? '' : 's'}` : 'nothing shared yet';
  el['shared-items'].innerHTML = '';
  for (const { n, grant } of rows) {
    const li = document.createElement('li');
    const b = document.createElement('button');
    b.className = 'shared-item';
    b.type = 'button';
    b.dataset.id = n.id;
    const t = document.createElement('span');
    t.className = 'shared-title';
    t.textContent = n.title?.trim() || n.file_name?.trim() || (n.kind === 'dir' ? 'untitled folder' : 'untitled file');
    b.append(t);
    const o = document.createElement('span');
    o.className = 'shared-owner';
    o.textContent = grant?.granted_by_email || grant?.email || 'someone';
    b.append(o);
    b.addEventListener('click', () => openNode(n.id));
    li.append(b);
    el['shared-items'].append(li);
  }
}
async function refreshTree(force = false) {
  if (force) {
    el['btn-refresh'].disabled = true;
    el['btn-refresh'].classList.add('spinning');
    el['btn-refresh'].setAttribute('aria-busy', 'true');
  }
  try {
    await loadNodes();
    paintList();
    paintShared();
  } catch (err) {
    if (force) toast(err.message || 'could not refresh');
  } finally {
    if (force) {
      el['btn-refresh'].disabled = false;
      el['btn-refresh'].classList.remove('spinning');
      el['btn-refresh'].removeAttribute('aria-busy');
    }
  }
}
document.addEventListener('visibilitychange', () => { if (!document.hidden) refreshCurrent().catch(() => {}); });

/* ── uploading ────────────────────────────────────────────────────── */
el['btn-upload'].addEventListener('click', () => el['file-input'].click());
document.getElementById('list-empty-new')?.addEventListener('click', () => newFolder(null));
document.getElementById('empty-upload')?.addEventListener('click', () => el['btn-upload'].click());
document.getElementById('empty-folder')?.addEventListener('click', () => newFolder(S.current?.id ?? null));
el['btn-subdir'].addEventListener('click', () => newFolder(S.current?.id || null));
el['btn-new'].addEventListener('click', () => newFolder(S.current?.id ?? null));

el['btn-refresh'].addEventListener('click', () => { void refreshTree(true); });

el['file-input'].addEventListener('change', async (e) => {
  const files = [...e.target.files];
  e.target.value = '';
  if (files.length) await uploadAll(files);
});

async function uploadAll(files) {
  if (!S.current) return;
  const parentId = S.current.id;
  if (!(S.current.user_id === myId() || inheritedEdit(S, parentId))) {
    return toast('you may read this folder, not add to it');
  }

  let done = 0;
  for (let i = 0; i < files.length; i++) {
    const file = files[i];
    msg('#dir-msg', `uploading ${file.name} (${i + 1}/${files.length})…`, 'busy');
    try {
      /* The row first, then the bytes: the storage policy asks about the row's
       * id, which is the first segment of the path, so an upload that arrives
       * before the row is refused. `createFileNode` picks the id and returns
       * the path it wrote into the row. */
      const id = db.newNodeId();
      const { node, path } = await db.createFileNode({
        id, parent_id: parentId, title: file.name,
        name: file.name, size: file.size, mime: file.type || null,
      });
      try {
        await db.uploadBytes(path, file);
      } catch (err) {
        /* the row names bytes that are not there: take the row back out, or the
         * list shows a download that will 404 */
        await db.purgeNode(node).catch(() => {});
        throw err;
      }
      S.nodes.push(node);
      done++;
    } catch (err) {
      msg('#dir-msg', `${file.name}: ${plainAuthError(err)}`, 'bad');
    }
  }
  paintList();
  paintDirView();
  if (done) {
    msg('#dir-msg', `${done} file${done === 1 ? '' : 's'} uploaded`, 'ok');
    toast(done === 1 ? 'uploaded' : `${done} files uploaded`);
  }
}

/* The whole pane is a drop target, not a band at the top: a folder of papers
 * dragged from the desktop is usually let go somewhere in the middle. */
['dragenter', 'dragover'].forEach((ev) => {
  el.main.addEventListener(ev, (e) => {
    if (!e.dataTransfer?.types?.includes('Files')) return;
    e.preventDefault();
    el.main.classList.add('dropping');
  });
});
['dragleave', 'drop'].forEach((ev) => {
  el.main.addEventListener(ev, (e) => {
    if (ev === 'dragleave' && el.main.contains(e.relatedTarget)) return;
    el.main.classList.remove('dropping');
  });
});
el.main.addEventListener('drop', async (e) => {
  if (!e.dataTransfer?.files?.length) return;
  e.preventDefault();
  await uploadAll([...e.dataTransfer.files]);
});

/* ── downloading ──────────────────────────────────────────────────── */
async function download(n) {
  if (!n?.file_path) return;
  try {
    msg('#dir-msg', '');
    /* `file_name` is the name as it was typed, accents intact; without it the
     * browser saves the sanitised bucket key instead. */
    const url = await db.fileUrl(n.file_path, n.file_name || n.title);
    window.open(url, '_blank', 'noopener');
  } catch (err) {
    msg('#dir-msg', plainAuthError(err), 'bad');
  }
}

/* ── the recycle bin ──────────────────────────────────────────────── */
el['btn-bin'].addEventListener('click', () => {
  S.showingTrash = !S.showingTrash;
  if (S.showingTrash) renderWelcome();
  paintList();
});

async function restoreOne(n) {
  try {
    if (n._shared) await db.binShare(n.id, false);
    else await db.restoreNode(n.id);
    await loadNodes();
    /* The bin stays open. Putting something back is a decision about one row,
     * and leaving the place you are standing in is a second, unasked one — vn
     * leaves the bin open here too. */
    paintList();
    if (S.current && !S.nodes.some((x) => x.id === S.current.id)) renderWelcome();
    else if (S.current) paintDirView();
    toast(`“${n.title || n.file_name || 'it'}” is back`);
  } catch (err) {
    toast(plainAuthError(err));
  }
}

/* In the tree this moves a folder to the bin; in the bin the row carries two
 * buttons of its own, so this is only ever the first meaning. */
async function binOne(n) {
  try {
    if (n.user_id !== S.me?.id) {
      const g = myGrantFor(n);
      if (!g) { toast('that is not yours to remove'); return; }
      await db.binShare(g.node_id, true);
      await loadNodes();
      if (S.current && !S.nodes.some((x) => x.id === S.current.id)) renderWelcome();
      paintList();
      if (S.current) paintDirView();
      toast('moved to your recycle bin — it stays theirs');
      return;
    }
    await db.binNode(n.id);
    /* A folder's contents are not binned with it — the same rule as vn: a
     * deleted folder's children move up rather than disappearing quietly. The
     * dialog says so when the folder has anything inside. */
    await loadNodes();
    await loadShares().catch(() => {});
    if (S.current?.id === n.id) renderWelcome();
    paintList();
    if (S.current) paintDirView();
    toast(`“${n.title || n.file_name || 'it'}” is in the recycle bin`);
  } catch (err) {
    toast(plainAuthError(err));
  }
}

el['btn-del'].addEventListener('click', () => { if (S.current) void binOne(S.current); });

function askPurge(n) {
  S.purging = n;
  if (n._shared) {
    el['purge-title'].textContent = 'remove the link for good?';
    el['purge-text'].textContent =
      `“${n.title || n.file_name || 'it'}” stays theirs — only your link to it goes, and you can no longer open it.`;
    el['purge-go'].dataset.all = '';
    el.purge.showModal();
    return;
  }
  const depth = descendants(n.id).length;
  el['purge-title'].textContent = 'delete for good?';
  el['purge-text'].textContent = depth
    ? `“${n.title || n.file_name || 'it'}” and the ${depth} thing${depth === 1 ? '' : 's'} inside it will be gone, files included.`
    : `“${n.title || n.file_name || 'it'}” and its bytes will be gone.`;
  el['purge-go'].dataset.all = '';
  el.purge.showModal();
}

/* Everything under a node, however deep — purging a folder has to take the
 * files inside it too, or their bytes stay in the bucket with nothing naming
 * them. */
function descendants(id) {
  const all = [...S.trash, ...S.nodes];
  const out = [];
  const walk = (pid, depth) => {
    if (depth > 64) return;
    for (const n of all.filter((x) => x.parent_id === pid)) { out.push(n); walk(n.id, depth + 1); }
  };
  walk(id, 0);
  return out;
}

/* out of the bin for good — the bytes go first, because a row that is gone
 * cannot tell us which object it named */
el['purge-go'].addEventListener('click', async () => {
  const all = el['purge-go'].dataset.all === '1';
  const n = S.purging;
  el.purge.close();
  S.purging = null;
  try {
    if (all) {
      for (const t of [...S.trash]) {
        if (t._shared) await db.leaveShare([t.id]).catch(() => {});
        else await db.purgeNode(t).catch(() => {});
      }
      toast('the bin is empty');
    } else {
      if (!n) return;
      if (n._shared) {
        await db.leaveShare([n.id]);
        toast('the link is gone — it stays theirs');
      } else {
        for (const k of descendants(n.id).reverse()) await db.purgeNode(k).catch(() => {});
        await db.purgeNode(n);
        toast('deleted for good');
      }
    }
    await loadNodes();
    paintList();
    paintShared();
    if (S.current) paintDirView();
  } catch (err) {
    toast(plainAuthError(err));
  }
});
el['purge-cancel'].addEventListener('click', () => el.purge.close());
el['purge-x'].addEventListener('click', () => el.purge.close());

el['btn-bin-empty'].addEventListener('click', () => {
  if (!S.trash.length) return;
  S.purging = null;
  el['purge-title'].textContent = 'empty the recycle bin?';
  el['purge-text'].textContent =
    `${S.trash.length} thing${S.trash.length === 1 ? '' : 's'} will be gone for good, files included.`;
  el['purge-go'].dataset.all = '1';
  el.purge.showModal();
});

/* ── the public reader ────────────────────────────────────────────── */
async function openReader(code) {
  S.shareCode = code;
  el.gate.hidden = true;
  el.app.hidden = true;
  el.reader.hidden = false;

  let rows = [];
  let role = null;
  try {
    rows = await db.readShare(code);
    role = await db.codeRole(code).catch(() => null);
  } catch (err) {
    el['reader-title'].textContent = 'this link does not work';
    el['reader-note'].textContent = plainAuthError(err);
    return;
  }

  const me = await db.currentUser().catch(() => null);
  el['reader-home'].hidden = !me;

  if (!rows.length) {
    el['reader-title'].textContent = 'nothing here';
    el['reader-note'].textContent = 'the link is either wrong or has been switched off.';
    return;
  }

  el['reader-role'].textContent = role === 'edit' ? 'can write' : 'read only';

  /* The code's own node is the root of what it covers. */
  const rootId = rows.find((r) => !rows.some((x) => x.id === r.parent_id))?.id;
  paintReader(code, rows, rootId || rows[0].id);
}

function paintReader(code, rows, atId) {
  const at = rows.find((r) => r.id === atId) || rows[0];
  const kids = rows.filter((r) => r.parent_id === at.id)
    .sort((a, b) => {
      if (a.kind !== b.kind) return a.kind === 'dir' ? -1 : 1;
      return (a.title || '').localeCompare(b.title || '', undefined, { sensitivity: 'base' });
    });

  el['reader-title'].textContent = at.title || 'shared files';
  el['reader-note'].textContent = at.kind === 'file' ? 'a file' : '';

  /* the folders above this one, so a visitor can climb back out of a subfolder */
  const trail = [];
  let walker = at;
  let depth = 0;
  const byId = new Map(rows.map((r) => [r.id, r]));
  while (walker && depth < 64) {
    trail.unshift(walker);
    walker = walker.parent_id ? byId.get(walker.parent_id) : null;
    depth++;
  }
  el['reader-nav'].innerHTML = '';
  for (const t of trail) {
    const b = document.createElement('button');
    b.className = 'reader-link' + (t.id === at.id ? ' on' : '');
    b.type = 'button';
    b.textContent = t.title?.trim() || 'untitled';
    b.addEventListener('click', () => paintReader(code, rows, t.id));
    el['reader-nav'].append(b);
  }

  el['reader-items'].innerHTML = '';
  el['reader-empty'].hidden = kids.length > 0;
  for (const n of kids) {
    const li = document.createElement('li');
    li.className = 'item';
    li.dataset.kind = n.kind;

    const icon = document.createElement('span');
    icon.className = 'item-icon';
    icon.textContent = n.kind === 'dir' ? '▸' : '▩';

    const name = document.createElement('button');
    name.className = 'item-name';
    name.type = 'button';
    name.textContent = n.title?.trim() || n.file_name || 'untitled';
    name.addEventListener('click', () => {
      if (n.kind === 'dir') paintReader(code, rows, n.id);
      else void readerPreview(n, code, rows);
    });

    const meta = document.createElement('span');
    meta.className = 'item-meta';
    meta.textContent = n.kind === 'file' ? fmtSize(n.file_size) : 'folder';

    const tools = document.createElement('span');
    tools.className = 'item-tools';
    if (n.kind === 'file') {
      const dl = document.createElement('button');
      dl.className = 'dl';
      dl.type = 'button';
      dl.title = 'download';
      dl.setAttribute('aria-label', `download ${n.file_name || n.title}`);
      dl.textContent = '↓';
      dl.addEventListener('click', () => readerDownload(n));
      tools.append(dl);
    }

    li.append(icon, name, meta, tools);
    el['reader-items'].append(li);
  }
}

async function readerPreview(n, code, rows) {
  if (!n?.file_path) return;
  const seq = ++_previewSeq;
  S.preview = n;
  S.previewUrl = null;
  S.previewPublic = true;
  el['preview-title'].textContent = n.title?.trim() || n.file_name || 'file';
  el['preview-meta'].textContent = [n.file_name, n.file_mime, fmtSize(n.file_size)]
    .filter(Boolean).join(' · ');
  msg('#preview-msg', '');
  const body = el['preview-body'];
  body.replaceChildren();
  const loading = document.createElement('p');
  loading.className = 'muted';
  loading.textContent = 'fetching the bytes…';
  body.append(loading);
  if (!el.preview.open) el.preview.showModal();
  try {
    const url = await db.publicFileUrl(n.file_path, n.file_name || n.title, code);
    if (seq !== _previewSeq) return;
    S.previewUrl = url;
    const name = String(n.file_name || n.title || '').toLowerCase();
    const mime = String(n.file_mime || '');
    if (mime.startsWith('image/') || /\.(png|jpe?g|gif|webp|svg|bmp)$/.test(name)) {
      const img = document.createElement('img');
      img.src = url; img.alt = n.title?.trim() || n.file_name || 'file';
      body.replaceChildren(img);
      return;
    }
    if (read && engine) {
      try {
        const file = await read.fileFrom(url, n.file_name || n.title, n.file_mime);
        const got = await read.textOf(file);
        if (seq !== _previewSeq) return;
        if (got?.kind !== 'image' && got?.text?.trim()) {
          const pre = document.createElement('pre');
          pre.className = 'preview-text';
          pre.textContent = got.text.length > 200000
            ? got.text.slice(0, 200000) + '\n\n… (the first 200,000 characters)'
            : got.text;
          body.replaceChildren(pre);
          return;
        }
      } catch { /* fall through */ }
    }
    const note = document.createElement('p');
    note.className = 'muted';
    note.textContent = 'this kind of file has no preview here — download it to open it.';
    body.replaceChildren(note);
  } catch (err) {
    if (seq !== _previewSeq) return;
    const bad = document.createElement('p');
    bad.className = 'msg';
    bad.dataset.kind = 'bad';
    bad.textContent = plainAuthError(err);
    body.replaceChildren(bad);
  }
}

async function readerDownload(n) {
  if (!n.file_path) return;
  try {
    /* The code is this visitor's credential and it goes on the request: the
     * bucket policy compares it with the share row on the folder. Having a
     * public link somewhere is not enough, which it used to be — that made
     * every linked folder listable with the anon key alone. */
    const url = await db.publicFileUrl(n.file_path, n.file_name || n.title, S.shareCode);
    window.open(url, '_blank', 'noopener');
  } catch (err) {
    el['reader-note'].textContent = plainAuthError(err);
  }
}

/* ── sharing ──────────────────────────────────────────────────────── */
el['btn-share'].addEventListener('click', () => openShare());
el['share-x'].addEventListener('click', () => el.share.close());
el['share-cancel'].addEventListener('click', () => el.share.close());
el['share-close'].addEventListener('click', () => el.share.close());
el['share-make'].addEventListener('click', () => makeLink());
el['share-off'].addEventListener('click', () => dropLink());
el['share-copy'].addEventListener('click', () => copyLink());
el['share-renew'].addEventListener('click', () => renewLink());
el['share-add'].addEventListener('submit', (e) => { e.preventDefault(); void addPerson(); });

async function openShare() {
  const cur = S.current;
  if (!cur) return;
  if (cur.user_id !== myId() && myGrantFor(cur)?.role !== 'edit') return toast('only the owner or an editor shares this folder');

  S.shareNode = cur;
  msg('#share-msg', '');
  el['share-email'].value = '';
  el['share-for'].textContent = `“${cur.title || 'untitled folder'}”`;

  try { S.shares = await db.listShares(); } catch { /* viewer */ }
  paintShare();
  el.share.showModal();
}

function paintShare() {
  const cur = S.shareNode;
  if (!cur) return;
  const mine = S.shares.filter((s) => s.node_id === cur.id);

  const link = mine.find((s) => s.code);
  el['share-link'].value = link ? `${location.origin}/?s=${link.code}` : '';
  el['share-make'].hidden = !!link;
  el['share-copy'].disabled = !link;
  el['share-renew'].hidden = !link;
  el['share-off'].hidden = !link;

  const people = mine.filter((s) => s.email);
  const me = myId();
  const ownerId = cur.user_id;
  el['share-list'].innerHTML = '';
  for (const g of people) {
    const li = document.createElement('li');
    li.className = 'share-person';
    const active = g.granted_by === g.owner_id || !g.granted_by_email
      || S.shares.some((x) => x.email && x.role === 'edit' && x.email.toLowerCase() === g.granted_by_email.toLowerCase());
    const by = g.granted_by ? ` · granted by ${g.granted_by === ownerId ? 'owner' : (g.granted_by_email || 'someone')}`
      + (g.granted_by !== ownerId && !active ? ' (no longer has access)' : '') : '';
    const canRemove = ownerId === me || g.granted_by === me;
    li.innerHTML = `<span class="share-who">${esc(g.email)}${by ? esc(by) : ''}</span>`
      + `<span class="share-role-tag">${g.role === 'edit' ? 'can write' : 'can read'}</span>`
      + (canRemove ? '<button class="share-drop" type="button" title="take it back">✕</button>' : '');
    const drop = li.querySelector('.share-drop');
    if (drop) drop.addEventListener('click', async () => {
      try { await db.revokeShare(g.id); await refreshShares(); }
      catch (err) { msg('#share-msg', plainAuthError(err), 'bad'); }
    });
    el['share-list'].append(li);
  }

  const dl = el['share-people'];
  dl.innerHTML = '';
  for (const e of [...new Set(S.shares.filter((s) => s.email).map((s) => s.email))]) {
    const o = document.createElement('option');
    o.value = e;
    dl.append(o);
  }
}

async function refreshShares() {
  S.shares = await db.listShares().catch(() => S.shares);
  paintShare();
  paintList();
}

async function makeLink() {
  const cur = S.shareNode;
  if (!cur || S.shares.some((s) => s.node_id === cur.id && s.code)) return;
  el['share-make'].disabled = true;
  try {
    await db.makeLink(cur.id);
    await refreshShares();
    msg('#share-msg', 'the link is live — anyone who has it can download', 'ok');
  } catch (err) {
    msg('#share-msg', plainAuthError(err), 'bad');
  } finally {
    el['share-make'].disabled = false;
  }
}

async function dropLink() {
  const cur = S.shareNode;
  if (!cur) return;
  try {
    await db.dropLink(cur.id);
    await refreshShares();
    msg('#share-msg', 'the link is off', 'ok');
  } catch (err) {
    msg('#share-msg', plainAuthError(err), 'bad');
  }
}

async function renewLink() {
  const cur = S.shareNode;
  if (!cur) return;
  try {
    await db.dropLink(cur.id);
    await db.makeLink(cur.id);
    await refreshShares();
    msg('#share-msg', 'a new link — the old one is dead', 'ok');
  } catch (err) {
    msg('#share-msg', plainAuthError(err), 'bad');
  }
}

async function copyLink() {
  try {
    await navigator.clipboard.writeText(el['share-link'].value);
    msg('#share-msg', 'copied', 'ok');
  } catch {
    el['share-link'].select();
    msg('#share-msg', 'press Ctrl+C', 'ok');
  }
}

async function addPerson() {
  const cur = S.shareNode;
  if (!cur) return;
  const email = el['share-email'].value.trim().toLowerCase();
  if (!email) return;
  const role = el['share-role'].value;
  try {
    /* An address with no account here would be a grant nobody can use. Say so
     * instead of storing it: the person is told to make an account first. */
    const exists = await db.accountExists(email);
    if (!exists) {
      msg('#share-msg', 'no account with that address yet — they have to make one first', 'bad');
      return;
    }
    await db.grantTo(cur.id, email, role);
    el['share-email'].value = '';
    await refreshShares();
    msg('#share-msg', role === 'edit' ? 'they can write' : 'they can read', 'ok');
  } catch (err) {
    msg('#share-msg', plainAuthError(err), 'bad');
  }
}

el['preview-x'].addEventListener('click', closePreview);
el['preview-close'].addEventListener('click', closePreview);
el['preview'].addEventListener('close', () => { S.preview = null; S.previewUrl = null; });
el['preview-link'].addEventListener('click', () => copyFileLink(S.preview, true));
el['preview-download'].addEventListener('click', () => {
  if (!S.preview) return;
  if (S.previewPublic) void readerDownload(S.preview);
  else void download(S.preview);
});

el['share-copy-msg'].addEventListener('click', async () => {
  const cur = S.shareNode;
  const link = S.shares.find((s) => s.node_id === cur?.id && s.code);
  if (!link) return msg('#share-msg', 'there is no link to send yet', 'bad');
  const text = `“${cur.title || 'files'}” — ${location.origin}/?s=${link.code}`;
  try {
    await navigator.clipboard.writeText(text);
    msg('#share-msg', 'copied — paste it into a chat', 'ok');
  } catch {
    msg('#share-msg', text, 'ok');
  }
});

/* ── keyboard ─────────────────────────────────────────────────────── */
document.addEventListener('keydown', (e) => {
  const typing = /^(INPUT|TEXTAREA)$/.test(document.activeElement?.tagName || '')
    || document.activeElement?.isContentEditable;

  if ((e.ctrlKey || e.metaKey) && e.key === '/') {
    e.preventDefault();
    return el.help.showModal();
  }
  if (e.key === 'Escape') {
    if (el.help.open) el.help.close();
    if (el.share.open) el.share.close();
    return;
  }
  if (el.share.open || el.help.open || el.purge.open) return;

  if (e.altKey && (e.key === 'n' || e.key === 'N')) {
    e.preventDefault();
    return newFolder(null);
  }
  if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') {
    if (!S.current) return;
    e.preventDefault();
    return newFolder(S.current.id);
  }
  if ((e.ctrlKey || e.metaKey) && e.shiftKey && (e.key === 'f' || e.key === 'F')) {
    e.preventDefault();
    return el.q.focus();
  }
  if ((e.ctrlKey || e.metaKey) && e.key === '\\') {
    e.preventDefault();
    el.list.hidden = !el.list.hidden;
    return;
  }
  if (e.altKey && (e.key === 'ArrowUp' || e.key === 'ArrowDown')) {
    e.preventDefault();
    const folders = S.nodes.filter((n) => n.kind === 'dir');
    if (!folders.length) return;
    const at = folders.findIndex((n) => n.id === S.current?.id);
    const next = e.key === 'ArrowUp'
      ? (at <= 0 ? folders.length - 1 : at - 1)
      : (at + 1) % folders.length;
    return openNode(folders[next].id);
  }
  if (typing) return;
  if (e.key === '/') { e.preventDefault(); el.q.focus(); }
});

el['help-close'].addEventListener('click', () => el.help.close());

/* ── wiring the rest ──────────────────────────────────────────────── */
el['gate-form'].addEventListener('submit', async (e) => {
  e.preventDefault();
  await doAuth('in');
});
el['btn-register'].addEventListener('click', async () => {
  await doAuth('up');
});
el['btn-google'].addEventListener('click', async () => {
  try { await db.signInWithGoogle(); } catch (err) { msg('#gate-msg', plainAuthError(err), 'bad'); }
});
el['gate-theme'].addEventListener('click', () => toggleTheme());
el['reader-theme'].addEventListener('click', () => toggleTheme());

function toggleTheme() {
  /* the shared one: it also saves the choice to this account, so the next
   * app opens in the same paper or ink (vf used to keep it to itself) */
  applyTheme(currentTheme() === 'dark' ? 'light' : 'dark');
}

async function doAuth(kind) {
  const email = toAuthEmail(el.email.value);
  const pass = el.pass.value;
  if (!email || !pass) return msg('#gate-msg', 'an address and a password', 'bad');
  msg('#gate-msg', kind === 'up' ? 'making the account…' : 'signing in…', 'busy');
  try {
    if (kind === 'up') await db.signUp(email, pass);
    else await db.signIn(email, pass);
    const s = await db.session();
    if (!s) {
      msg('#gate-msg', 'confirm your address first — the mail is on its way', 'bad');
      return;
    }
    S.me = s.user;
    msg('#gate-msg', '');
    el.gate.hidden = true;
    el.app.hidden = false;
    await enterApp();
  } catch (err) {
    msg('#gate-msg', plainAuthError(err), 'bad');
  }
}

el['btn-ai'].addEventListener('click', async () => {
  try { await ai.adoptAccountAi(); } catch { /* no key is a normal state */ }
  SET?.open();
});

el['btn-out'].addEventListener('click', async () => {
  await db.signOut();
  location.href = location.pathname;
});

el['q'].addEventListener('input', () => {
  S.filter = el.q.value.trim().toLowerCase();
  paintList();
});

el['btn-projects'].addEventListener('click', () => {
  if (window.matchMedia('(max-width: 720px)').matches) el.list.classList.toggle('open');
  else el.list.hidden = !el.list.hidden;
});

window.addEventListener('hashchange', () => {
  if (S.guest) return;
  void route();
});

/* ── start ────────────────────────────────────────────────────────── */
try {
  S.collapsed = new Set(JSON.parse(localStorage.getItem('vpl.collapsed') || '[]'));
} catch { S.collapsed = new Set(); }

/* the rail is the person's width, in every app: one grip, a remembered width,
 * and the arrow keys (vendor/rail.js). vn calls the same thing on the same
 * element, which is why this is one line and not a feature. */
mountRail(el.list, { app: 'vf', setVar: '--list-w' });

boot().catch((err) => {
  console.error(err);
  el.gate.hidden = false;
  msg('#gate-msg', plainAuthError(err), 'bad');
});
