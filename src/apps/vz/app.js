import * as who from './vendor/who.js';
/* ── what the sign-in screen does not need ───────────────────────────
 * The dock (with the model's own `ai.js` behind it) and the notice banner are
 * for the signed-in screen: a person on the gate has nothing to ask about and no
 * notice to read. Both used to be static imports, so their bytes travelled
 * before a password was typed. They are fetched in `mountShell()`, called from
 * the place where the app shows itself. */
let shellMounted = false;
let dockMod = null;
const lastField = (...a) => dockMod?.lastField(...a) ?? null;
const putInto = (...a) => dockMod?.putInto(...a) ?? false;
import { mountRail } from './vendor/rail.js';
/* vpl · vz — zed. A project is a dictionary; a row is a key and a value.
 *
 * The screen is one list. Keys are monospace and always visible; values stay
 * folded (either because the project hides them, or because a long value would
 * eat the sheet) and open one at a time. Nothing here renders markdown: the
 * value is text, shown as text.
 */

import * as db from './lib/db.js';
import { plainAuthError, guestLine } from './vendor/words.js';
import { clickAwayRefresh } from './vendor/ui.js';

/* Loaded in `mountShell()` (after sign-in), not with the page: the model, the */
/* settings dialog and the engine are not needed to show a sign-in screen. */
let aiShell = null, ai = null, engine = null, settings = null;

const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => [...r.querySelectorAll(s)];
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => (
  { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const PER = 20;

const S = {
  session: null,
  projects: [],
  project: null,
  pairs: [],
  bin: [],
  jobBin: false,        // the rail is showing binned dictionaries
  funnelsBinned: 0,
  shares: [],
  role: null,
  guest: null,          // null | 'share' | 'public'
  q: '',
  page: 0,
  openId: null,         // the row whose value is unfolded
  editId: null,         // the row being edited
  showAll: false,
  saveTimer: null,
  binTimer: null,
};

/* ── window dressing ──────────────────────────────────────────────── */
function toast(msg) {
  const t = $('#toast');
  t.textContent = msg;
  t.classList.add('on');
  clearTimeout(t._h);
  t._h = setTimeout(() => t.classList.remove('on'), 2200);
}

function msg(el, text, state = '') {
  const s = String(text ?? '');
  el.textContent = s;
  if (state) el.dataset.state = state; else delete el.dataset.state;
  clearTimeout(el._vplMsg);
  if (s && state !== 'busy') {
    el._vplMsg = setTimeout(() => {
      if (el.textContent === s && (el.dataset.state || '') === state) {
        el.textContent = '';
        delete el.dataset.state;
      }
    }, state === 'bad' ? 12000 : 6000);
  }
}

function applyTheme() {
  const now = document.documentElement.dataset.theme;
  const next = now === 'dark' ? 'light' : 'dark';
  document.documentElement.dataset.theme = next;
  try { localStorage.setItem('vpl.theme', next); } catch { /* private mode */ }
}

/* Phones capitalise the first letter of a field and computers do not. Names and
 * addresses are compared in lower case; the password never is. A bare name is
 * an account at @vpl.local, exactly as in vn, vi and vr. */
function lowerField(el) {
  el.addEventListener('input', () => {
    const low = el.value.toLowerCase();
    if (low === el.value) return;
    const at = el.selectionStart;
    el.value = low;
    try { el.setSelectionRange(at, at); } catch { /* not focusable yet */ }
  });
}

function toAuthEmail(v) {
  const t = v.trim();
  return t.includes('@')
    ? t.toLowerCase()
    : t.toLowerCase().replace(/\s+/g, '') + '@vpl.local';
}

/* The name in the corner is the suite's, not this app's (vendor/who.js):
 * the name Google gave us, else the address tidied, else a letter. */
function displayName(session) {
  return who.whoLabel(session);
}

/* Supabase says "User already registered" and "Unable to validate email
 * address"; a person deserves the same fact in fewer words. */
function until(fn, ms = 8000) {
  const t0 = performance.now();
  return new Promise((resolve, reject) => {
    const tick = () => {
      let v;
      try { v = fn(); } catch { v = false; }
      if (v) return resolve(v);
      if (performance.now() - t0 > ms) return reject(new Error('timeout'));
      setTimeout(tick, 60);
    };
    tick();
  });
}

/* ── boot ─────────────────────────────────────────────────────────── */
async function boot() {
  $('#gate-theme').onclick = applyTheme;
  lowerField($('#email'));
  wireGate();

  const params = new URLSearchParams(location.search);
  const shareCode = params.get('s');
  const pubCode = params.get('p');
  if (shareCode) return openGuest(shareCode, 'share');
  if (pubCode) return openGuest(pubCode, 'public');

  /* the shared settings dialog speaks REST to `vpl_ai` on its own; without the
   * token the "keep the key on my account" buttons never appear */
  /* `aiShell` loads with the dock (see mountShell), which sets this too */
  if (aiShell) aiShell.setTokenSource(db.currentToken);

  S.session = await db.session().catch(() => null);
  if (!S.session) { showGate(); return; }
  await enterApp();
}

function showGate() {
  $('#gate').hidden = false;
  $('#app').hidden = true;
  $('#email').focus();
}

function wireGate() {
  $('#gate-form').onsubmit = async (e) => {
    e.preventDefault();
    const email = toAuthEmail($('#email').value);
    const pass = $('#pass').value;
    msg($('#gate-msg'), 'signing in…', 'busy');
    try {
      await db.signIn(email, pass);
      $('#gate-msg').textContent = '';
      S.session = await db.session();
      await enterApp();
    } catch (err) {
      msg($('#gate-msg'), plainAuthError(err), 'bad');
    }
  };
  $('#btn-register').onclick = async () => {
    const email = toAuthEmail($('#email').value);
    const pass = $('#pass').value;
    if (!email || pass.length < 6) {
      return msg($('#gate-msg'), 'a name or an address, and a password of six characters or more', 'bad');
    }
    try {
      await db.signUp(email, pass);
      S.session = await db.session();
      await enterApp();
    } catch (err) {
      msg($('#gate-msg'), plainAuthError(err), 'bad');
    }
  };
  $('#btn-google').onclick = async () => {
    try { await db.signInWithGoogle(); } catch (err) { msg($('#gate-msg'), err.message, 'bad'); }
  };
}

async function enterApp() {
  await mountShell();   /* the dock, the notices, the model and the settings */
  /* the account's model key arrives with the person, once (see vn) */
  aiShell.adoptAccountAi().catch(() => {});
  $('#gate').hidden = true;
  $('#app').hidden = false;
  $('#who').textContent = displayName(S.session);
  who.chip($('#who'));
  $('#who').title = S.session?.user?.email || '';
  clickAwayRefresh({ roots: ['#projects'], run: () => loadProjects(), enabled: () => !S.guest });
  const seqAtBoot = _loadSeq;
  await loadProjects();
  /* The list is a round trip, and a person can click "new project" inside it.
   * This then opened the first project on top of the one they had just asked
   * for, and wrote its id into vz.last — so the reload after that reopened
   * somebody else's dictionary and every check about keys was about the wrong
   * project. Whoever touched the desk last wins. */
  if (_loadSeq !== seqAtBoot) return;
  const last = localStorage.getItem('vz.last');
  const open = S.projects.find((p) => p.id === last) || S.projects[0];
  if (open) await openProject(open.id);
  else renderWelcome();
}

/* ── the rail ─────────────────────────────────────────────────────── */
async function loadProjects() {
  S.projects = await db.listProjects({ bin: S.jobBin });
  S.grants = await db.listMyGrants().catch(() => S.grants || []);
  S.funnelsBinned = S.jobBin
    ? S.projects.length
    : await db.listProjects({ bin: true }).then((r) => r.length).catch(() => S.funnelsBinned || 0);
  renderRail();
}

/* The rail lists what I own and what was shared with me in one column, so the
 * difference has to be visible without opening anything: a dictionary whose
 * owner is somebody else carries the word `shared`. */
function sharedWithMe(p) {
  const me = S.session?.user?.id;
  return !!p.user_id && !!me && p.user_id !== me;
}

function renderRail() {
  const list = $('#proj-list');
  list.innerHTML = '';
  list.classList.toggle('bin-mode', S.jobBin);
  for (const p of S.projects) {
    const li = document.createElement('li');
    li.className = 'proj-row' + (p.id === S.project?.id ? ' on' : '');
    li.dataset.id = p.id;
    li.innerHTML = S.jobBin
      ? `<span class="pick">${esc(p.title || 'untitled')}</span>`
        + (sharedWithMe(p) ? '<span class="shared-mark" title="shared with you — this is only your link to it">shared</span>' : '')
        + `<button class="row-restore" type="button" title="${sharedWithMe(p) ? 'restore it to your list — the link is still live' : 'put it back'}" data-back-project>restore</button>`
        + `<button class="kill" type="button" title="${sharedWithMe(p) ? 'remove the link for good — it stays theirs' : 'delete it for good'}" data-purge-project>✕</button>`
      : `<button class="pick" type="button">${esc(p.title || 'untitled')}</button>`
        + (sharedWithMe(p) ? '<span class="shared-mark" title="shared with you — not yours to rename">shared</span>' : '')
        + (p.published ? '<span class="n" title="published">pub</span>' : '')
        /* a shared row's remove is reversible: it goes to your bin, and the
         * link is removed for good only from there */
        + (sharedWithMe(p)
          ? '<button class="leave" type="button" title="remove this dictionary from your list — it goes to your recycle bin; it stays theirs">remove</button>'
          : '<button class="kill" type="button" title="move the dictionary to the recycle bin">✕</button>');
    list.append(li);
  }
  $('#proj-none').hidden = S.projects.length > 0;
  $('#proj-none').textContent = S.jobBin
    ? 'nothing in the bin.'
    : 'no projects yet. one project is one dictionary.';
  $('#btn-new').hidden = !!S.guest;
  paintProjectsBin();
  paintJobBin();
  paintShared();
}

/* `shared with me` said once at the top of the rail: a banner with the count,
 * and under it one row per dictionary somebody addressed to me — the row
 * opens the dictionary, the word on its right says whose grant it was. A
 * dictionary put in my bin keeps quiet here: the grant is mine to keep aside,
 * not mine to be reminded of. */
function paintShared() {
  const banner = $('#shared-banner');
  const list = $('#shared-items');
  if (!banner || !list) return;
  const me = S.session?.user?.id;
  const byProject = new Map((S.grants || [])
    .filter((g) => g.project_id && !g.pending && !g.binned_at)
    .map((g) => [g.project_id, g]));
  const rows = S.projects
    .filter((p) => p.user_id && me && p.user_id !== me && byProject.has(p.id))
    .map((p) => ({ p, grant: byProject.get(p.id) }));
  banner.hidden = rows.length === 0;
  list.hidden = rows.length === 0;
  $('#shared-note').textContent = rows.length
    ? `${rows.length} dictionar${rows.length === 1 ? 'y' : 'ies'} left with you`
    : 'nothing shared yet';
  list.innerHTML = '';
  for (const { p, grant } of rows) {
    const li = document.createElement('li');
    const b = document.createElement('button');
    b.className = 'shared-item';
    b.type = 'button';
    const t = document.createElement('span');
    t.className = 'shared-title';
    t.textContent = p.title || 'untitled dictionary';
    b.append(t);
    const o = document.createElement('span');
    o.className = 'shared-owner';
    o.textContent = grant?.granted_by_email || 'someone';
    b.append(o);
    b.addEventListener('click', () => openProject(p.id));
    li.append(b);
    list.append(li);
  }
}

/* the rail's bin, beside the words bin: same shape, different loss */
function paintJobBin() {
  const btn = $('#btn-job-bin');
  if (!btn) return;
  const n = S.funnelsBinned || 0;
  btn.setAttribute('aria-pressed', String(S.jobBin));
  btn.classList.toggle('on', S.jobBin);
  btn.title = S.jobBin ? 'back to the dictionaries' : `dictionaries in the recycle bin (${n})`;
  $('#job-bin-count').textContent = n ? String(n) : '';
  $('#job-bin-banner').hidden = !S.jobBin;
  $('#job-bin-note').textContent = S.jobBin
    ? (n ? `${n} dictionar${n === 1 ? 'y' : 'ies'} binned — restore one, or delete it for good`
         : 'nothing in it — a deleted dictionary waits here')
    : '';
}

$('#btn-job-bin').onclick = async () => {
  S.jobBin = !S.jobBin;
  await loadProjects();
  if (!S.jobBin && !S.project && S.projects[0]) await openProject(S.projects[0].id);
};

/* The bin button says what it is and where it goes, in words and in colour:
 * filled when the bin is open, with the count in it. */
function paintProjectsBin() {
  const count = S.bin.length;
  const btn = $('#btn-bin');
  if (btn) {
    const open = !$('#binview').hidden;
    btn.hidden = !S.project || !!S.guest;
    btn.classList.toggle('on', open);
    btn.setAttribute('aria-pressed', String(open));
    btn.title = open ? 'close the recycle bin and go back to the sheet'
      : count ? `the recycle bin of words (${count})` : 'the recycle bin of words is empty';
    btn.setAttribute('aria-label', btn.title);
    $('#bin-count').textContent = count ? String(count) : '';
    $('#bin-banner-note').textContent = count
      ? `${count} key${count === 1 ? '' : 's'} in the bin — restore one, or empty it for good`
      : 'nothing in it — a removed key waits here';
  }
}

$('#proj-list').addEventListener('click', async (e) => {
  const li = e.target.closest('.proj-row');
  if (!li) return;
  if (e.target.hasAttribute('data-back-project')) {
    const p = S.projects.find((x) => x.id === li.dataset.id);
    if (p && sharedWithMe(p)) await db.binShare(p.id, false);
    else await db.restoreProject(li.dataset.id);
    S.jobBin = false;
    await loadProjects();
    if (p) await openProject(p.id).catch(() => {});
    return;
  }
  if (e.target.hasAttribute('data-purge-project')) {
    const p = S.projects.find((x) => x.id === li.dataset.id);
    if (p && sharedWithMe(p)) {
      if (!confirm(`remove the link to “${p.title || 'this dictionary'}” for good? it stays theirs.`)) return;
      await db.leaveShare(p.id);
      await loadProjects();
      return;
    }
    if (!confirm(`delete "${p?.title || 'this dictionary'}" and every key in it, for good?`)) return;
    await db.deleteProject(li.dataset.id);
    await loadProjects();
    return;
  }
  if (e.target.classList.contains('leave')) {
    const p = S.projects.find((x) => x.id === li.dataset.id);
    if (!p) return;
    try {
      await db.binShare(p.id, true);
      if (S.project && S.project.id === p.id) {
        S.project = null;
        $('#proj-title').value = '';
      }
      await loadProjects();
      if (S.projects[0]) await openProject(S.projects[0].id);
      else renderWelcome();
    } catch (err) {
      alert(err.message || 'could not remove');
    }
    return;
  }
  if (e.target.classList.contains('kill')) {
    const p = S.projects.find((x) => x.id === li.dataset.id);
    if (!p) return;
    /* ✕ bins. A dictionary holds every key, so it keeps its words and the
     * rail's bin is the way back. */
    await db.binProject(p.id);
    if (S.project?.id === p.id) { S.project = null; S.pairs = []; }
    await loadProjects();
    if (S.projects[0]) await openProject(S.projects[0].id);
    else renderWelcome();
    return;
  }
  await openProject(li.dataset.id);
});


async function refreshProjects(force = false) {
  const btn = document.getElementById('btn-refresh');
  if (force) {
    btn.disabled = true;
    btn.classList.add('spinning');
    btn.setAttribute('aria-busy', 'true');
  }
  try {
    await loadProjects();
  } catch (err) {
    console.error(err);
  } finally {
    if (force) {
      btn.disabled = false;
      btn.classList.remove('spinning');
      btn.removeAttribute('aria-busy');
    }
  }
}

$('#btn-refresh').onclick = () => { void refreshProjects(true); };

$('#btn-new').onclick = async () => {
  const btn = $('#btn-new'), first = $('#btn-first');
  if (btn.dataset.busy === '1') return;
  btn.dataset.busy = '1';
  btn.disabled = true; btn.setAttribute('aria-busy', 'true');
  const firstText = first ? first.textContent : '';
  if (first) { first.disabled = true; first.setAttribute('aria-busy', 'true'); first.textContent = 'creating…'; }
  try {
    const p = await db.createProject('untitled');
    await loadProjects();
    await openProject(p.id);
    $('#proj-title').focus();
    $('#proj-title').select();
  } finally {
    btn.dataset.busy = '';
    btn.disabled = false; btn.removeAttribute('aria-busy');
    if (first) { first.disabled = false; first.removeAttribute('aria-busy'); first.textContent = firstText; }
  }
};

$('#btn-first').onclick = () => $('#btn-new').click();

function renderWelcome() {
  $('#welcome').hidden = false;
  $('#spec').hidden = true;
  $('#binview').hidden = true;
  renderRail();
}

/* ── one project ──────────────────────────────────────────────────── */
async function openProject(id) {
  /* The sequence moves here, before anything is fetched: a slow open still in
   * the air must not land afterwards and take the screen back. See refresh(). */
  const seq = ++_loadSeq;
  const project = S.projects.find((p) => p.id === id) || null;
  if (!project) { S.project = null; return renderWelcome(); }
  /* the sheet already on screen is not fetched again */
  if (S.project?.id === id && !S.guest) { document.body.dataset.rail = ''; return; }
  /* the role is a round trip; adopt the project after it, not before (see va) */
  const role = await db.roleOn(project).catch(() => null);
  if (seq !== _loadSeq) return;              // another sheet was opened meanwhile
  S.project = project;
  S.role = role;
  S.guest = null;
  S.q = '';
  $('#q').value = '';
  S.page = 0;
  S.openId = null;
  S.editId = null;
  S.showAll = project.hide_values === false;
  localStorage.setItem('vz.last', id);
  history.replaceState(null, '', location.pathname);

  $('#welcome').hidden = true;
  $('#binview').hidden = true;
  $('#spec').hidden = false;
  $('#projects').hidden = false;
  $('#btn-projects').hidden = false;
  document.body.dataset.guest = '';

  applyRole();
  await refresh();
}

function applyRole() {
  const owner = S.role === 'owner';
  const mayWrite = owner || S.role === 'edit';
  const guest = !!S.guest;
  document.body.dataset.role = guest ? 'guest' : S.role || 'view';
  document.body.dataset.guest = guest ? '1' : '';
  $('#proj-title').readOnly = !owner;
  $('#proj-title').classList.toggle('ro', !owner);
  $('#add').hidden = !mayWrite;
  $('#btn-share').hidden = !(owner || S.role === 'edit');
  $('#btn-paste').hidden = !mayWrite;

  const banner = $('#guest-banner');
  if (guest && S.guest === 'public') {
    banner.hidden = false;
    banner.textContent = guestLine({ thing: 'sheet', publicLink: true });
  } else if (guest && S.role === 'edit') {
    banner.hidden = false;
    banner.textContent = guestLine({ thing: 'sheet', role: 'edit', signedIn: !!S.session });
  } else if (guest) {
    banner.hidden = false;
    banner.textContent = guestLine({ thing: 'sheet', signedIn: !!S.session, canCopy: true });
  } else if (S.role === 'edit') {
    banner.hidden = false;
    banner.textContent = guestLine({ thing: 'sheet', role: 'edit', signedIn: true });
  } else if (S.role === 'view') {
    banner.hidden = false;
    banner.textContent = guestLine({ thing: 'sheet', signedIn: true });
  } else {
    banner.hidden = true;
  }
  $('#btn-own').hidden = owner || !S.project;
}

/* ── data in, sheet out ───────────────────────────────────────────── */
let _loadSeq = 0;

async function refresh() {
  if (!S.project) return;
  /* Two saves can be in the air at once (type, Enter, type, Enter). The older
   * answer must not paint over the newer one, so only the last request counts. */
  const seq = ++_loadSeq;
  const pairs = await db.listPairs(S.project.id);
  const bin = S.role === 'owner' || S.role === 'edit'
    ? await db.listPairs(S.project.id, { bin: true }).catch(() => [])
    : [];
  if (seq !== _loadSeq) return;
  S.pairs = pairs;
  S.bin = bin;
  renderMeta();
  renderSheet();
  renderRail();
}

function renderMeta() {
  const p = S.project;
  const n = S.pairs.length;
  const bits = [`<b>${n}</b> ${n === 1 ? 'key' : 'keys'}`];
  bits.push(p.hide_values === false ? 'values on the sheet' : 'values hidden until opened');
  if (p.published) bits.push('<b>published</b>');
  if (S.guest) bits.push('a copy, read only');
  $('#proj-meta').innerHTML = bits.join(' · ');
  if (document.activeElement !== $('#proj-title')) $('#proj-title').value = p.title || '';
}

function sorted() {
  return S.pairs.slice().sort((a, b) => {
    const x = a.key.toLowerCase(); const y = b.key.toLowerCase();
    return x < y ? -1 : x > y ? 1 : 0;
  });
}

function visible() {
  const q = S.q.trim().toLowerCase();
  let rows = sorted();
  if (q) rows = rows.filter((r) => r.key.toLowerCase().includes(q) || (r.value || '').toLowerCase().includes(q));
  return rows;
}

function renderSheet() {
  const rows = visible();
  const pages = Math.max(1, Math.ceil(rows.length / PER));
  if (S.page >= pages) S.page = pages - 1;
  const from = S.page * PER;
  const slice = rows.slice(from, from + PER);

  const list = $('#pairs');
  list.innerHTML = slice.map(pairHTML).join('');
  $('#pairs-none').hidden = rows.length > 0;
  if (!rows.length && S.pairs.length) {
    $('#pairs-none').textContent = `nothing matches “${S.q}”.`;
  } else if (!rows.length) {
    $('#pairs-none').textContent = 'nothing here yet — a key and a value go in the boxes below.';
  }

  renderPager(rows.length, pages);
  $('#btn-values').textContent = S.showAll ? 'hide values' : 'show values';
  $('#btn-values').setAttribute('aria-pressed', S.showAll ? 'true' : 'false');
}

function renderPager(total, pages) {
  const el = $('#pager');
  if (total <= PER) { el.innerHTML = total ? `<b>${total}</b> ${total === 1 ? 'key' : 'keys'}` : ''; return; }
  el.innerHTML = `<button type="button" data-pg="-1" ${S.page === 0 ? 'disabled' : ''} aria-label="previous page">←</button>`
    + `<span>page <b>${S.page + 1}</b> / ${pages}</span>`
    + `<button type="button" data-pg="1" ${S.page >= pages - 1 ? 'disabled' : ''} aria-label="next page">→</button>`;
}

$('#pager').addEventListener('click', (e) => {
  const b = e.target.closest('button[data-pg]');
  if (!b) return;
  S.page = Math.max(0, S.page + Number(b.dataset.pg));
  renderSheet();
});

/* who may change a row: the owner, or somebody given write; a reader of a
 * public link is neither, and must not be shown the owner's tools at all —
 * a pencil that opens an editor which cannot save is a lie */
const mayWrite = () => S.role === 'owner' || S.role === 'edit';

function pairHTML(r) {
  const open = S.openId === r.id;
  const editing = S.editId === r.id;
  const hasValue = (r.value || '').length > 0;
  const folded = !open && !S.showAll && S.project.hide_values !== false && hasValue;
  const valClass = !hasValue && !open ? 'val empty'
    : open ? 'val open'
    : folded ? 'val folded' : 'val';
  const valText = open ? esc(r.value || '')
    : !hasValue ? '(empty)'
    : folded ? '·····' : esc(firstLine(r.value));

  return `<li class="pair${open ? ' on' : ''}" data-id="${r.id}">
    <div class="pair-line">
      <button class="key" type="button" data-reveal title="${open ? 'fold the value' : 'show the value'}">${esc(r.key)}</button>
      <span class="${valClass}">${valText}</span>
      ${mayWrite() ? `<span class="row-tools">
        <button type="button" data-edit title="edit this key">✎</button>
        <button type="button" data-bin title="move to the recycle bin">✕</button>
      </span>` : ''}
    </div>
    ${editing ? editHTML(r) : ''}
  </li>`;
}

function firstLine(v) {
  const s = String(v || '').split('\n')[0];
  return s.length > 90 ? s.slice(0, 90) + '…' : s;
}

function editHTML(r) {
  return `<div class="pair-edit">
    <input class="e-key" type="text" spellcheck="false" autocapitalize="none" value="${esc(r.key)}" aria-label="key">
    <textarea class="e-val" rows="${Math.min(12, Math.max(3, (r.value || '').split('\n').length + 1))}"
              spellcheck="true" aria-label="value">${esc(r.value || '')}</textarea>
    <div class="e-foot">
      <span class="msg"></span>
      <span class="grow"></span>
      <button class="ghost" type="button" data-save>save</button>
      <button class="ghost" type="button" data-close title="close">✕</button>
    </div>
  </div>`;
}

/* ── what a row does when you touch it ────────────────────────────── */
$('#pairs').addEventListener('click', async (e) => {
  const li = e.target.closest('.pair');
  if (!li) return;
  const id = li.dataset.id;
  const r = S.pairs.find((x) => x.id === id);
  if (!r) return;

  if (e.target.closest('[data-reveal]')) {
    S.editId = null;
    S.openId = S.openId === id ? null : id;
    return renderSheet();
  }
  if (e.target.closest('[data-edit]')) {
    if (!mayWrite()) return;
    S.editId = S.editId === id ? null : id;
    S.openId = id;
    return renderSheet();
  }
  if (e.target.closest('[data-bin]')) {
    if (!mayWrite()) return;
    await db.binPair(id);
    S.pairs = S.pairs.filter((x) => x.id !== id);
    S.openId = S.openId === id ? null : S.openId;
    S.editId = S.editId === id ? null : S.editId;
    await refresh();
    toast(`“${r.key}” is in the bin`);
    return;
  }
  if (e.target.closest('[data-close]')) {
    S.editId = null;
    return renderSheet();
  }
  if (e.target.closest('[data-save]')) {
    return saveEdit(li, r, true);
  }
});

$('#pairs').addEventListener('input', (e) => {
  if (!e.target.classList.contains('e-key') && !e.target.classList.contains('e-val')) return;
  const li = e.target.closest('.pair');
  const r = S.pairs.find((x) => x.id === li.dataset.id);
  if (!r) return;
  msg(li.querySelector('.e-foot .msg'), 'saving…', 'busy');
  clearTimeout(S.saveTimer);
  S.saveTimer = setTimeout(() => saveEdit(li, r, false), 700);
});

async function saveEdit(li, r, alsoClose) {
  clearTimeout(S.saveTimer);
  if (!mayWrite()) return;
  const key = li.querySelector('.e-key').value.trim();
  const value = li.querySelector('.e-val').value;
  const note = li.querySelector('.e-foot .msg');
  if (!key) { msg(note, 'a key cannot be empty', 'bad'); return; }
  const clash = S.pairs.find((x) => x.id !== r.id && x.key.toLowerCase() === key.toLowerCase());
  if (clash) { msg(note, `“${clash.key}” already has this name`, 'bad'); return; }
  try {
    await db.updatePair(r.id, { key, value });
    Object.assign(r, { key, value });
    if (alsoClose) { S.editId = null; renderSheet(); }
    else { msg(note, 'saved', 'ok'); renderMeta(); }
  } catch (err) {
    msg(note, err?.message || err?.msg || 'could not save', 'bad');
  }
}

/* ── the add box: one key, one value, Enter ────────────────────────── */
$('#add').addEventListener('submit', async (e) => {
  e.preventDefault();
  const keyEl = $('#add-key');
  const valEl = $('#add-val');
  const key = keyEl.value.trim();
  if (!key) { keyEl.focus(); return; }
  const value = valEl.value;
  const existing = S.pairs.find((x) => x.key.toLowerCase() === key.toLowerCase());
  try {
    if (existing) await db.updatePair(existing.id, { value });
    else await db.addPair(S.project.id, key, value);
    keyEl.value = '';
    valEl.value = '';
    keyEl.focus();
    await refresh();
    S.page = 0;
    renderSheet();
    msg($('#add-msg'), existing ? `“${key}” replaced` : `“${key}” added`, 'ok');
  } catch (err) {
    msg($('#add-msg'), err.message || 'could not add the key', 'bad');
  }
});

$('#add-key').addEventListener('keydown', (e) => {
  if (e.key === 'Enter') { e.preventDefault(); $('#add-val').focus(); }
});
$('#add-val').addEventListener('keydown', (e) => {
  if (e.key === 'Enter') { e.preventDefault(); $('#add').requestSubmit(); }
});

/* ── search ───────────────────────────────────────────────────────── */
$('#q').addEventListener('input', () => {
  S.q = $('#q').value;
  S.page = 0;
  S.openId = null;
  renderSheet();
});

/* ── show or hide every value (a reading comfort, not a lock) ─────── */
/* Values plainly, or folded — and the choice belongs to the sheet, not to the
 * row you happen to open. The hide has to repaint the sheet after the setting
 * lands: painting before it read the old hide_values, and nothing painted
 * after, so "hide values" left every value on screen until a row was opened. */
$('#btn-values').onclick = async () => {
  S.showAll = !S.showAll;
  if (S.role === 'owner' && !S.guest) S.project.hide_values = !S.showAll;
  renderSheet();
  if (S.role === 'owner' && !S.guest) {
    const p = await db.setHideValues(S.project, !S.showAll).catch(() => null);
    if (p) { Object.assign(S.project, p); renderMeta(); renderSheet(); }
  }
};

/* ── copy: the sheet as markdown, and the sheet as yours ──────────── */
function markdown() {
  const p = S.project;
  const out = [`# ${p.title || 'untitled'}`, ''];
  if (p.note) out.push(p.note, '');
  const rows = visible();
  out.push(rows.length ? '' : '_empty_');
  for (const r of rows) {
    const v = r.value || '';
    if (v.includes('\n')) {
      out.push(`- **${r.key}**`, '', '  ```', ...v.split('\n').map((l) => '  ' + l), '  ```');
    } else {
      out.push(`- **${r.key}** — ${v}`);
    }
  }
  if (S.guest) out.push('', `_shared from ${location.host}_`);
  return out.join('\n');
}

async function copyText(text, what = 'copied') {
  try {
    await navigator.clipboard.writeText(text);
    toast(what);
  } catch {
    const ta = document.createElement('textarea');
    ta.value = text;
    document.body.append(ta);
    ta.select();
    document.execCommand('copy');
    ta.remove();
    toast(what);
  }
}

$('#btn-copy').onclick = () => copyText(markdown(), 'the sheet is on the clipboard');

$('#btn-own').onclick = async () => {
  if (!S.project) return;
  if (!S.session) {
    toast('copy to mine needs an account — sign in first');
    return;
  }
  const before = S.pairs.length;
  try {
    const p = await db.copyToMe(S.project, S.pairs);
    S.guest = null;
    S.role = 'owner';
    history.replaceState(null, '', location.pathname);
    await loadProjects();
    await openProject(p.id);
    toast(`${before} ${before === 1 ? 'key' : 'keys'} copied to your projects`);
  } catch (err) {
    toast(err.message || 'could not copy');
  }
};

$('#btn-print').onclick = () => window.print();

/* ── paste: .env, two columns, or a JSON object ───────────────────── */
function parsePaste(text) {
  const t = String(text || '').trim();
  if (!t) return [];
  if (t.startsWith('{') || t.startsWith('[')) {
    try {
      const obj = JSON.parse(t);
      const src = Array.isArray(obj) ? Object.assign({}, ...obj) : obj;
      return Object.entries(src)
        .filter(([k]) => String(k).trim())
        .map(([k, v]) => ({
          key: String(k).trim(),
          value: typeof v === 'string' ? v : JSON.stringify(v, null, 2),
        }));
    } catch { /* not JSON after all — fall through to lines */ }
  }
  const out = [];
  for (const raw of t.split(/\r?\n/)) {
    const line = raw.replace(/^\s*export\s+/, '');
    if (!line.trim() || line.trim().startsWith('#')) continue;
    /* a JSON object on its own line is a handful of keys, not a pair */
    if (line.trim().startsWith('{')) {
      try {
        const obj = JSON.parse(line.trim());
        for (const [k, v] of Object.entries(obj)) {
          out.push({ key: String(k).trim(), value: typeof v === 'string' ? v : JSON.stringify(v, null, 2) });
        }
        continue;
      } catch { /* an ordinary line that happens to begin with a brace */ }
    }
    const tab = line.indexOf('\t');
    const eq = line.indexOf('=');
    let k; let v;
    if (tab > 0) { k = line.slice(0, tab); v = line.slice(tab + 1); }
    else if (eq > 0) { k = line.slice(0, eq); v = line.slice(eq + 1); }
    else continue;
    k = k.trim().replace(/^["']|["']$/g, '');
    v = v.trim();
    if (/^".*"$/.test(v) || /^'.*'$/.test(v)) v = v.slice(1, -1);
    if (k) out.push({ key: k, value: v });
  }
  return out;
}

$('#btn-paste').onclick = () => {
  $('#paste-text').value = '';
  msg($('#paste-msg'), '');
  $('#paste-dialog').showModal();
  $('#paste-text').focus();
};
$('#paste-x').onclick = () => $('#paste-dialog').close();
$('#paste-x2').onclick = () => $('#paste-dialog').close();

$('#paste-do').onclick = async () => {
  const rows = parsePaste($('#paste-text').value);
  if (!rows.length) return msg($('#paste-msg'), 'no key=value lines in there', 'bad');
  msg($('#paste-msg'), `adding ${rows.length}…`, 'busy');
  const fresh = [];
  let replaced = 0;
  const byKey = new Map(S.pairs.map((r) => [r.key.toLowerCase(), r]));
  for (const r of rows) {
    const had = byKey.get(r.key.toLowerCase());
    if (had) {
      try { await db.updatePair(had.id, { value: r.value }); replaced++; } catch { /* keep going */ }
    } else {
      fresh.push(r);
      byKey.set(r.key.toLowerCase(), r);
    }
  }
  try {
    for (let i = 0; i < fresh.length; i += 50) await db.addPairs(S.project.id, fresh.slice(i, i + 50));
  } catch (err) {
    return msg($('#paste-msg'), err.message || 'could not add the keys', 'bad');
  }
  $('#paste-dialog').close();
  await refresh();
  toast(`${fresh.length} added${replaced ? `, ${replaced} replaced` : ''}`);
};

/* ── share: link, person, published service ───────────────────────── */
async function openShare() {
  if (!S.project || !(S.role === 'owner' || S.role === 'edit')) return;
  S.shares = await db.listShares(S.project.id).catch(() => []);
  $('#share-email').value = '';
  msg($('#share-msg'), '');
  renderShare();
  $('#share-dialog').showModal();
}

function renderShare() {
  const link = S.shares.find((s) => s.code);
  $('#share-link').value = link ? `${location.origin}/?s=${link.code}` : '';
  const people = S.shares.filter((s) => s.email);
  const list = $('#share-list');
  const me = S.session?.user?.id;
  const ownerId = S.project?.user_id;
  list.innerHTML = people.map((s) => {
    const active = s.granted_by === s.owner_id || !s.granted_by_email
      || S.shares.some((x) => x.email && x.role === 'edit' && x.email.toLowerCase() === s.granted_by_email.toLowerCase());
    const by = s.granted_by ? ` · granted by ${s.granted_by === ownerId ? 'owner' : (s.granted_by_email || 'someone')}`
      + (s.granted_by !== ownerId && !active ? ' (no longer has access)' : '') : '';
    const canRemove = me && (ownerId === me || s.granted_by === me);
    return `<li data-id="${s.id}">
      <span class="who">${esc(s.email)}${by ? esc(by) : ''}</span>
      <span class="role">${s.role === 'edit' ? 'can write' : 'can read'}</span>
      ${canRemove ? '<button type="button" data-revoke>revoke</button>' : ''}
    </li>`;
  }).join('');

  const p = S.project;
  $('#publish-on').checked = !!p.published;
  const urls = $('#publish-urls');
  urls.hidden = !p.published || !p.publish_code;
  if (p.published && p.publish_code) {
    const base = `${location.origin}/p/${p.publish_code}`;
    const sample = sorted()[0];
    $('#pub-human').value = `${location.origin}/?p=${p.publish_code}`;
    $('#pub-map').value = base;
    $('#pub-one').value = sample ? `${base}/${encodeURIComponent(sample.key)}` : base + '/<key>';
  }
}

$('#btn-share').onclick = openShare;
$('#share-x').onclick = () => $('#share-dialog').close();

$('#share-make').onclick = async () => {
  try {
    await db.makeLink(S.project.id);
    S.shares = await db.listShares(S.project.id);
    renderShare();
    msg($('#share-msg'), 'a link that anyone can read', 'ok');
  } catch (err) { msg($('#share-msg'), err.message || 'could not make a link', 'bad'); }
};

$('#share-copy').onclick = () => {
  const v = $('#share-link').value;
  if (v) void copyText(v, 'the link is on the clipboard');
};

$('#share-add').onclick = async () => {
  const email = $('#share-email').value.trim();
  const role = $('#share-role').value;
  try {
    await db.shareWith(S.project.id, email, role);
    S.shares = await db.listShares(S.project.id);
    $('#share-email').value = '';
    renderShare();
    msg($('#share-msg'), `${email} can ${role === 'edit' ? 'write' : 'read'}`, 'ok');
  } catch (err) { msg($('#share-msg'), err.message || 'could not share', 'bad'); }
};

$('#share-list').addEventListener('click', async (e) => {
  const b = e.target.closest('[data-revoke]');
  if (!b) return;
  const li = b.closest('li');
  try {
    await db.revokeShare(li.dataset.id);
    S.shares = await db.listShares(S.project.id);
    renderShare();
    msg($('#share-msg'), 'revoked', 'ok');
  } catch (err) { msg($('#share-msg'), err.message || 'could not revoke', 'bad'); }
});

$('#publish-on').onchange = async (e) => {
  const on = e.target.checked;
  if (on && !confirm('publish this project? every key and value here becomes public '
    + 'text on the internet, including the ones the screen hides.')) {
    e.target.checked = false;
    return;
  }
  try {
    const p = await db.setPublished(S.project, on);
    Object.assign(S.project, p);
    renderShare();
    renderMeta();
    renderRail();
    msg($('#share-msg'), on ? 'published — the service is live' : 'unpublished', 'ok');
  } catch (err) {
    e.target.checked = !on;
    msg($('#share-msg'), err.message || 'could not change publishing', 'bad');
  }
};

/* ── the bin ──────────────────────────────────────────────────────── */
/* Opening the bin from halfway down a long list showed a tinted list and
 * nothing else: the banner that names the place was above the fold. The place
 * announces itself when you enter it. */
function scrollBinIntoView() {
  requestAnimationFrame(() => {
    const b = document.querySelector('.bin-banner, .trash-banner, #binview .bin-banner');
    if (b) b.scrollIntoView({ block: 'start', behavior: 'smooth' });
  });
}

async function openBin() {
  if (!S.project) return;
  S.bin = await db.listPairs(S.project.id, { bin: true });
  $('#spec').hidden = true;
  $('#binview').hidden = false;
  $('#welcome').hidden = true;
  renderBin();
  scrollBinIntoView();
}

function renderBin() {
  const list = $('#bin-list');
  list.innerHTML = S.bin.map((r) => `<li class="pair" data-id="${r.id}">
      <div class="pair-line">
        <span class="key">${esc(r.key)}</span>
        <span class="val folded">${esc(firstLine(r.value) || '')}</span>
        <span class="bin-when">${esc(when(r.deleted_at))}</span>
        <span class="row-tools">
          <button type="button" data-restore title="put it back">restore</button>
          <button type="button" data-purge title="delete for good">✕</button>
        </span>
      </div>
    </li>`).join('');
  $('#bin-none').hidden = S.bin.length > 0;
  $('#btn-empty').hidden = S.role !== 'owner' || !S.bin.length;
  $('#btn-bin').classList.add('on');
  $('#bin-count').textContent = S.bin.length ? String(S.bin.length) : '';
  paintProjectsBin();
  msg($('#bin-msg'), '');
}

function when(iso) {
  if (!iso) return '';
  const d = new Date(iso);
  return d.toLocaleDateString(undefined, { day: '2-digit', month: 'short' });
}

/* One button, both directions: while the bin is open it reads "back to the
 * sheet", so pressing it must go back rather than open the same bin again. */
$('#btn-bin').onclick = () => {
  if (!$('#binview').hidden) { $('#btn-bin-back').click(); return; }
  void openBin();
};
$('#btn-bin-back').onclick = () => {
  $('#btn-bin').classList.remove('on');
  $('#binview').hidden = true;
  $('#spec').hidden = false;
  renderSheet();
  paintProjectsBin();
};

$('#bin-list').addEventListener('click', async (e) => {
  const li = e.target.closest('.pair');
  if (!li) return;
  const id = li.dataset.id;
  const r = S.bin.find((x) => x.id === id);
  if (!r) return;
  if (e.target.closest('[data-restore]')) {
    const clash = S.pairs.find((x) => x.key.toLowerCase() === r.key.toLowerCase());
    if (clash) { msg($('#bin-msg'), `“${clash.key}” has that name now — rename or bin it first`, 'bad'); return; }
    await db.restorePair(id);
    await refresh();
    S.bin = await db.listPairs(S.project.id, { bin: true });
    renderBin();
    toast(`“${r.key}” is back`);
  }
  if (e.target.closest('[data-purge]')) {
    if (!confirm(`delete “${r.key}” for good?`)) return;
    await db.purgePair(id);
    S.bin = S.bin.filter((x) => x.id !== id);
    renderBin();
    renderRail();
  }
});

$('#btn-empty').onclick = async () => {
  if (!confirm(`empty the bin — ${S.bin.length} ${S.bin.length === 1 ? 'key' : 'keys'} gone for good?`)) return;
  await db.emptyBin(S.project.id);
  S.bin = [];
  renderBin();
  renderRail();
};

/* ── the project's name ───────────────────────────────────────────── */
/* Typing saves quietly; leaving the field flushes at once. The rail and the
 * project row must both carry the new title, and a repaint must not write the
 * old one back over the person's cursor. */
let titleTimer = 0;
async function saveTitle() {
  clearTimeout(titleTimer);
  if (S.role !== 'owner' || S.guest || !S.project) return;
  const title = $('#proj-title').value.trim() || 'untitled';
  if (title === S.project.title) return;
  try {
    const p = await db.updateProject(S.project.id, { title });
    Object.assign(S.project, p);
    const row = S.projects.find((x) => x.id === S.project.id);
    if (row) row.title = p.title;
    renderRail();
  } catch (err) { toast(err.message || 'could not rename'); }
}
$('#proj-title').addEventListener('input', () => {
  clearTimeout(titleTimer);
  titleTimer = setTimeout(saveTitle, 450);
});
$('#proj-title').addEventListener('change', () => { void saveTitle(); });

/* ── reading somebody else's project ──────────────────────────────── */
async function openGuest(code, kind) {
  S.session = await db.session().catch(() => null);

  let project; let pairs;
  try {
    if (kind === 'share') {
      const data = await db.readShare(code);
      if (!data) return deadLink();
      project = data.project;
      pairs = data.pairs || [];
    } else {
      const data = await db.readPublic(code);
      if (!data) return deadLink();
      project = { id: 'public', title: data.title, hide_values: true, published: true };
      pairs = Object.entries(data.keys || {}).map(([key, value], i) => ({
        id: `p${i}`, key, value: String(value), deleted_at: null,
      }));
    }
  } catch {
    return deadLink();
  }

  S.project = project;
  S.pairs = pairs;
  S.guest = kind;
  S.role = S.session ? await db.roleOn(project).catch(() => null) : null;
  S.showAll = false;

  $('#gate').hidden = true;
  $('#app').hidden = false;
  $('#welcome').hidden = true;
  $('#binview').hidden = true;
  $('#spec').hidden = false;
  $('#projects').hidden = true;
  $('#btn-projects').hidden = true;
  document.body.dataset.guest = '1';
  $('#who').textContent = displayName(S.session);
  who.chip($('#who'));

  applyRole();
  renderMeta();
  $('#proj-meta').innerHTML = `${S.pairs.length} ${S.pairs.length === 1 ? 'key' : 'keys'} · a shared sheet`;
  renderSheet();
}

function deadLink() {
  $('#app').hidden = true;
  $('#gate').hidden = false;
  msg($('#gate-msg'), 'that link is gone — ask for a new one', 'bad');
}

/* ── out, and start ───────────────────────────────────────────────── */
$('#btn-out').onclick = async () => {
  await db.signOut();
  location.href = location.pathname;
};

$('#btn-projects').onclick = () => {
  document.body.dataset.rail = document.body.dataset.rail === 'open' ? '' : 'open';
};

document.addEventListener('click', (e) => {
  if (e.target.closest('#projects') || e.target.closest('#btn-projects')) return;
  if (document.body.dataset.rail === 'open' && e.target !== $('#btn-projects')) {
    document.body.dataset.rail = '';
  }
});

/* Who is signed in, and whether that is still true. Registered before boot() and
 * outside its "there is already a session" branch, because a person who arrived
 * at the gate and only then typed a password must be noticed by a second tab
 * too. All three ask *storage*: the client in this tab still believes it is
 * whoever loaded the page. The same three listeners exist in every app. */
function wireWatch() {
  const check = () => {
    /* read from storage, not from the model module: this runs on the gate too */
    const now = db.storedId() || null;
    if (!S.session) {
      if (now) location.reload();
      return;
    }
    if (now !== S.session.user?.id) location.reload();
  };
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') check();
  });
  window.addEventListener('focus', check);
  window.addEventListener('storage', (e) => {
    if (e.key && e.key.includes('-auth-token')) check();
  });
}

wireWatch();
boot().catch((err) => {
  $('#gate').hidden = false;
  msg($('#gate-msg'), err.message || 'could not start', 'bad');
});

/* ── the settings dialog, and the dock ─────────────────────────────
 * Same dialog as every other app, same dock. The dock reads what is on
 * screen and answers about it; nothing it writes lands anywhere until a
 * person says so. */
let SET = null;

function wireSettings() {
  SET = settings.mountSettings({
    team: db.teamList,
    dialog: $('#ai-dialog'),
    proxy: engine.PROXY,
    onSaved: () => { try { paintSpec(); } catch { } try { paintAiHint(); } catch { } },
    /* the same account in every app: a name and a password are auth calls */
    account: {
      who: async () => {
        const s = await db.session();
        const u = s?.user;
        if (!u) return null;
        return {
          name: u.user_metadata?.full_name || u.user_metadata?.name || '',
          email: u.email || '',
          google: u.app_metadata?.provider === 'google',
        };
      },
      rename: (name) => db.setAccount({ name }),
      password: (pw) => db.setAccount({ password: pw }),
    },
  });
  const gear = $('#btn-ai');
  if (gear) gear.onclick = () => SET.open();
}

/* wireSettings() runs from mountShell: it needs the settings module, which is
 * fetched after sign-in. */

/* A dictionary is a list of pairs; the model gets the open one and a slice of
 * the rest, so "what do we call this elsewhere" is answerable. */
function dockContext() {
  if (!S.project) {
    return {
      text: 'vpl · vz, a dictionary. No project is open. One project is one '
        + 'dictionary of keys and values: the key is the identity, the value is plain text.',
      selection: '',
    };
  }
  const open = S.pairs.find((r) => r.id === S.openId);
  const parts = [
    'vpl · vz, a dictionary: the key is the identity, the value is plain text.',
    `Dictionary: ${S.project.name || S.project.title || 'untitled'}`,
  ];
  if (open) parts.push(`Open pair:\n${open.key}: ${open.value || '(no value yet)'}`);
  const near = S.pairs.slice(0, 30).map((r) => `${r.key}: ${String(r.value || '').slice(0, 80)}`);
  if (near.length) parts.push('In the sheet:\n' + near.join('\n'));
  const field = lastField();
  const sel = field && field.selectionEnd > field.selectionStart
    ? field.value.slice(field.selectionStart, field.selectionEnd) : '';
  return { text: parts.join('\n\n'), selection: sel };
}

function useFromDock(text) {
  const field = lastField();
  if (!field) return 'open a row and put the caret in its value first';
  if (S.role === 'view') return 'this dictionary is read-only for you';
  return putInto(field, text, null) ? '' : 'that field will not take it';
}

async function mountShell() {
  if (shellMounted) return;
  shellMounted = true;
  const [dock, notices, aiM, engineM, settingsM] = await Promise.all([
    import('./vendor/dock.js'), import('./vendor/notices.js'),
    import('./vendor/ai.js'), import('./vendor/engine.js'), import('./vendor/settings.js'),
  ]);
  aiShell = aiM; ai = aiM; engine = engineM; settings = settingsM;
  aiShell.setTokenSource(db.currentToken);
  dockMod = dock;
  dock.mountDock({
    app: 'vz',
    openSettings: () => SET && SET.open(),
    context: dockContext,
    onUse: useFromDock,
  });
  notices.mountNotice({ app: 'vz', column: ['#spec', '#welcome'] });
  wireSettings();
}

/* The rail is a place where words pile up, so its width is the person's
 * to choose; the grip on its edge writes --rail-w and this app's layout
 * already asks for that width. */
mountRail(document.getElementById('projects'), { app: 'vz' });
