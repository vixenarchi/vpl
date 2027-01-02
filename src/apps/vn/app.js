/* vpl — a light notes app with a tree and a rich editor.
 *
 * Modes in the editor: WRITE (rich text) · VIEW (rendered).
 * Storage stays markdown; the rich surface is a view onto it.
 *
 * Routes: #/ (list) and #/n/:id (one note). A shared note has a document
 * address of its own: /s/<code>[/<note id>], rendered on the edge; the old
 * #/s/<code> fragment still opens the same reader inside the app.
 * Autosave is silent (§6.5); the tab title gets a dot (§6.6).
 */

import * as db from './lib/supabase.js';
import { render as renderMd, hint, cleanHtml, safeEditorHtml, primeSanitizer } from './lib/markdown.js';
import { mdToHtml, htmlToMd, wrapInBox } from './lib/editor.js';
import * as who from './vendor/who.js';
import { flipTheme, t as tr } from './vendor/i18n.js';

import { mountRail } from './vendor/rail.js';

/* ── what the sign-in screen does not need ───────────────────────────
 * The dock (with the model's own `ai.js` behind it) and the notice banner are
 * for the signed-in screen: a person on the gate has nothing to ask about and no
 * notice to read. Both used to be static imports, so 17 KB of them travelled
 * before a password was typed — the gate was heavier than the app it guards.
 *
 * They are fetched in `mountShell()`, called from `enterApp()`. */
let shellMounted = false;
async function mountShell() {
  if (shellMounted) return;
  shellMounted = true;
  const [{ mountDock }, { mountNotice }] = await Promise.all([
    import('./vendor/dock.js'),
    import('./vendor/notices.js'),
  ]);
  mountDock({
    app: 'vn',
    openSettings: () => openSettings(),
    context: dockContext,
    onUse: useFromDock,
  });
  mountNotice({ app: 'vn', column: '#main' });
}

/* ── what is not needed to arrive ────────────────────────────────────
 * The settings dialog, the model key and the zip reader are 23 KB of the 128 the
 * sign-in screen used to weigh, and not one of them is used by a person who has
 * not clicked anything: the theme button is one click, the gear is another, a zip
 * is a file they choose. Static imports put all of it in front of everybody.
 *
 * `settings.js` imports `ai.js`, so the two are one load; `engine.js` is the
 * endpoint list they both need. */
let _kit = null;
/* declared up here, not beside its function: `boot()` runs at the top of this
 * module and would reach a `let` declared 3000 lines below before it exists */
let _wired = null;
function kit() {
  if (!_kit) {
    _kit = Promise.all([
      import('./vendor/settings.js'),
      import('./vendor/engine.js'),
      import('./vendor/ai.js'),
    ]).then(([settings, engine, ai]) => {
      /* the model settings speak REST on their own and need the session's token;
       * setting it here is the moment that becomes true */
          return { settings, engine, ai };
    });
  }
  return _kit;
}

/* ── elements ─────────────────────────────────────────────────────── */
const $ = (id) => document.getElementById(id);

const el = {
  gate: $('gate'), gateForm: $('gate-form'), email: $('email'), pass: $('pass'),
  btnLogin: $('btn-login'), btnRegister: $('btn-register'), btnGoogle: $('btn-google'),
  btnEye: $('btn-eye'),
  gateMsg: $('gate-msg'),

  app: $('app'),
  btnList: $('btn-projects'), btnNew: $('btn-new'), btnRefresh: $('btn-refresh'), btnHelp: $('btn-help'),
  btnTheme: $('btn-theme'), gateTheme: $('gate-theme'), readerTheme: $('reader-theme'), btnOut: $('btn-out'), btnSettings: $('btn-settings'),

  bar: document.querySelector('.bar'),
  agent: $('agent'), agentOpen: $('btn-agent'),
  agentForm: $('agent-form'), agentInput: $('agent-input'),
  agentGo: $('agent-go'), agentOut: $('agent-out'), agentText: $('agent-text'),
  agentAdd: $('agent-add'), agentReplace: $('agent-replace'), agentDrop: $('agent-drop'),
  agentMsg: $('agent-msg'),

  list: $('list'), q: $('q'), listItems: $('list-items'), listEmpty: $('list-empty'),
  btnBin: $('btn-bin'), binCount: $('bin-count'), binWord: document.querySelector('#btn-bin .bin-word'),
  listHead: document.querySelector('.list-head'),

  main: $('main'),
  viewNone: $('view-none'), viewNote: $('view-note'),
  noteStatus: $('note-status'), noteVis: $('note-vis'),
  binEmpty: $('btn-bin-empty'), trashBanner: $('trash-banner'),
  trashBannerNote: $('trash-banner-note'),
  purge: $('purge'), purgeTitle: $('purge-title'), purgeText: $('purge-text'),
  purgeGo: $('purge-go'), purgeCancel: $('purge-cancel'), purgeX: $('purge-x'), btnChild: $('btn-child'), btnDel: $('btn-del'),
  btnShare: $('btn-share'), title: $('title'),
  btnImport: $('btn-import'), importFile: $('import-file'), btnExport: $('btn-export'),

  share: $('share'), shareFor: $('share-for'), shareClose: $('share-close'),
  shareLinkRow: $('share-link-row'), shareLink: $('share-link'),
  shareMake: $('share-make'), shareCopy: $('share-copy'), shareRenew: $('share-renew'),
  shareOff: $('share-off'),
  shareAdd: $('share-add'), shareEmail: $('share-email'), shareRole: $('share-role'),
  shareList: $('share-list'), shareMsg: $('share-msg'), shareCopyMsg: $('share-copy-msg'),
  shareWhoHint: $('share-who-hint'), shareX: $('share-x'), shareCancel: $('share-cancel'),
  shareOwnerLink: $('share-owner-link'), shareOwnerPeople: $('share-owner-people'),
  shareLeave: $('share-leave'), shareLeaveRole: $('share-leave-role'),
  shareLeaveGo: $('share-leave-go'), shareLeaveMsg: $('share-leave-msg'),

  reader: $('reader'), readerNav: $('reader-nav'), readerTitle: $('reader-title'),
  readerMd: $('reader-md'), readerRole: $('reader-role'), readerHome: $('reader-home'),
  readerCopy: $('reader-copy'), readerMdCopy: $('reader-md-copy'), readerOwn: $('reader-own'),

  tabs: [...document.querySelectorAll('.tab')],
  paneWrite: $('pane-write'), paneView: $('pane-view'),
  toolbar: $('toolbar'), editable: $('editable'),
  src: $('btn-src'), lock: $('btn-lock'), mdSource: $('md-source'),
  rendered: $('rendered'),

  help: $('help'), helpClose: $('help-close'),
};

/* ── state ────────────────────────────────────────────────────────── */
const S = {
  session: null,
  notes: [],
  trash: [],
  binnedRoots: new Map(),
  current: null,
  mode: 'write',        // write | view
  src: false,           // write surface: rich (false) or the markdown itself (true)
  marks: false,         // kept for the old internal mark helpers; the button is now L (lock)
  lockHeld: false, lockedElsewhere: false, lockTimer: null, lockPause: false,
  dockRange: null,      // the words the dock's *replace* will change
  lastSelection: null,  // { range, text, noteId } — the last words selected in the note
  dirty: false,
  saving: false,
  saveTimer: null,
  lastSaved: null,
  filter: '',
  route: '',
  freshId: null,
  saveAgain: false,
  opening: null,        // id of the note currently being fetched
  showingTrash: false,
  byId: new Map(),
  /* ids whose *body* is here, not just the preview the list carries. A click
   * fetches once and is answered from memory after that, so moving around a
   * tree you have already visited costs nothing. */
  fetched: new Set(),
  collapsed: new Set(JSON.parse(localStorage.getItem('vpl.collapsed') || '[]')),
  dragId: null,         // note being dragged, or null
  shares: [],           // grants this viewer may see (own, addressed to me, public)
  sharedRoots: new Map(),   // note_id -> 'view' | 'edit', grants addressed to me
};

/* who am I */
const myId = () => S.session?.user?.id || null;
const myEmail = () => (S.session?.user?.email || '').toLowerCase();

/* ── what may this viewer do ──────────────────────────────────────── */

/* The role a note is seen with, following the nearest grant that covers it
 * or one of its ancestors. 'owner' wins over everything. A grant whose
 * addressee put it in their bin is still found, so the bin can show the shared
 * root read-only; `isBinnedShare` says it is waiting there. */
function grantInfo(note) {
  if (!note) return null;
  if (note.user_id && note.user_id === myId()) return { role: 'owner', binned: false };
  if (!S.sharedRoots.size && !S.binnedRoots.size) return null;

  const byId = S.byId;
  let cur = note, guard = 0;
  while (cur && guard++ < 64) {
    if (S.sharedRoots.has(cur.id)) return { role: S.sharedRoots.get(cur.id), binned: false };
    if (S.binnedRoots.has(cur.id)) return { role: S.binnedRoots.get(cur.id), binned: true };
    cur = cur.parent_id ? byId?.get(cur.parent_id) : null;
  }
  return null;
}

function roleOf(note) {
  return grantInfo(note)?.role || null;
}

function isBinnedShare(note) {
  const g = grantInfo(note);
  return !!g && g.binned && note?.user_id !== myId();
}

function canEdit(note) {
  if (!note || note.deleted_at || isBinnedShare(note)) return false;
  const r = roleOf(note);
  return r === 'owner' || r === 'edit';
}

function isSharedWithMe(note) {
  const r = roleOf(note);
  return r === 'view' || r === 'edit';
}

/* How is this note shared? One answer, used for the stripe in the list and for
 * the header of the open note, so the two can never disagree:
 *   public   anyone with the link       (red)
 *   shared   someone may edit it        (green)
 *   readonly someone may only read it   (blue) */
function noteTone(note) {
  if (!note) return null;
  if (note.user_id === myId()) {
    const grants = S.shares.filter((g) => g.owner_id === myId() && g.note_id === note.id && !g.pending);
    if (grants.some((g) => g.code)) return 'public';
    return grants.length ? 'shared' : null;
  }
  const role = roleOf(note);
  if (role === 'edit') return 'shared';
  if (role === 'view') return 'readonly';
  return null;
}

/* words to go with the colour */
function noteBadge(note) {
  const tone = noteTone(note);
  if (tone === 'public') return 'public';
  if (tone === 'readonly') return 'read only';
  if (tone === 'shared') return note.user_id === myId() ? 'shared' : 'can write';
  return null;
}

/* split the grant rows into "mine to manage" and "addressed to me" */
function indexShares() {
  S.sharedRoots = new Map();
  S.binnedRoots = new Map();
  const mine = myEmail();
  for (const g of S.shares) {
    if (g.email && !g.pending && mine && g.email.toLowerCase() === mine) {
      if (g.binned_at) S.binnedRoots.set(g.note_id, g.role);
      else S.sharedRoots.set(g.note_id, g.role);
    }
  }
}

/* The bar's ✎, ⌨ and ⚙ are commented out in index.html (the dock is the
 * assistant, the gear is #btn-ai, and Ctrl+/ still opens the shortcut list).
 * What is left of that wiring gets a stand-in rather than twelve null checks:
 * it listens to nothing, it hides nothing, it says nothing. */
const quietEl = new Proxy({}, {
  get: (t, k) => {
    if (k === 'hidden') return true;
    if (k === 'children') return [];
    if (k === 'classList') return { toggle() {}, contains: () => false, add() {}, remove() {} };
    if (k === 'dataset') return {};
    if (['addEventListener', 'removeEventListener', 'setAttribute', 'append', 'appendChild',
      'focus', 'blur', 'click', 'scrollIntoView'].includes(k)) return () => {};
    if (k === 'contains') return () => false;
    if (k === 'getBoundingClientRect') return () => ({ width: 0, height: 0, top: 0, left: 0 });
    if (k === 'querySelector' || k === 'closest') return () => null;
    if (k === 'querySelectorAll') return () => [];
    return '';
  },
  set: () => true,
});
const QUIET = ['btnHelp', 'btnTheme', 'btnSettings', 'btnEye', 'agent', 'agentOpen',
  'agentForm', 'agentInput', 'agentGo', 'agentOut', 'agentText', 'agentMsg',
  'agentAdd', 'agentReplace', 'agentDrop'];
for (const k of QUIET) if (!el[k]) el[k] = quietEl;

const MODES = ['write', 'view'];

/* Light or dark, everywhere the app appears: the app bar, the sign-in corner
 * and the public reader. One saved answer, so a link you open is not a
 * different colour from the app you opened it out of. */
function toggleTheme() {
  flipTheme();   /* dark/light, remembered on the account too */
  paintThemeButtons();
  if (S.current && S.mode === 'view') void paintView(S.current);
}

function paintThemeButtons() {
  const dark = document.documentElement.dataset.theme === 'dark';
  const label = dark ? 'switch to light' : 'switch to dark';
  for (const b of [el.btnTheme, el.gateTheme, el.readerTheme]) {
    if (!b) continue;
    b.title = label;
    b.setAttribute('aria-label', label);
    b.setAttribute('aria-pressed', String(dark));
    b.textContent = dark ? '☀' : '◐';
  }
  const meta = document.querySelector('meta[name="theme-color"]');
  if (meta) meta.setAttribute('content', dark ? '#1a1816' : '#faf8f4');
}

/* ── boot ─────────────────────────────────────────────────────────── */

void boot();

async function boot() {
  wire();
  paintThemeButtons();

  let fitTimer = 0;
  window.addEventListener('resize', () => {
    clearTimeout(fitTimer);
    fitTimer = setTimeout(fitAgent, 120);
  });
  sayUrlTrouble();

  /* The shell's model settings speak REST on their own, so they need the
   * session's token: without this the "keep the key on my account" buttons never
   * appear and a new browser never adopts a key. (vn was the app that forgot.) */

  db.onAuthChange((s) => {
    const had = !!S.session;
    S.session = s;
    if (s && !had) enterApp();
    if (!s && had) leaveApp();
  }).catch(() => {});

  try {
    S.session = await db.session();
  } catch {
    S.session = null;
  }

  /* a shared link is a document on its own: signed in or not, it opens in the
   * reader, not in the editor with a list behind it */
  if (isShareRoute()) route({ force: true });
  else if (S.session) enterApp();
  else leaveApp();
}

/* Supabase sends a failed sign-in back with the reason in the address:
 * ?error=access_denied&error_description=…  A bare page that just sits there is
 * the worst possible answer, so read it out loud, then tidy the address. */
function sayUrlTrouble() {
  const q = new URLSearchParams(location.search);
  const h = new URLSearchParams(location.hash.replace(/^#\/?/, ''));
  const err = q.get('error') || h.get('error');
  const why = q.get('error_description') || h.get('error_description') || '';
  if (!err) return;

  /* A confirmation link holds a one-time token. A second click, or a mail client
   * that prefetches, spends it — and the person is left on a page that says
   * "invalid or has expired" with no way forward. Naming the way forward is the
   * whole job of this sentence. */
  const spent = /otp_expired|link is invalid|has expired/i.test(why + ' ' + (h.get('error_code') || ''));
  gateMsg(spent
    ? 'that link was already used or has expired — sign in with your password, or sign up again for a fresh letter.'
    : (why
      ? 'sign-in did not go through: ' + why.replace(/\+/g, ' ')
      : 'sign-in did not go through (' + err + ').'));
  history.replaceState(null, '', location.pathname + (location.hash.startsWith('#/') ? location.hash : ''));
}

function enterApp() {
  el.gate.hidden = true;
  el.app.hidden = false;
  db.session().then((s) => who.paintWho(document.getElementById('who'), s)).catch(() => {});
  /* A key kept on the account arrives with the person, once, so a new browser is
   * ready before anybody opens the settings. Deferred to here rather than to the
   * settings dialog on purpose: "no model key yet" in a suite whose key is on the
   * account is a lie the first press tells. `ai.js` comes with the dock, so this
   * costs no request of its own. */
  import('./vendor/ai.js').then((m) => m.adoptAccountAi()).catch(() => {});
  /* a key kept on the account arrives with the person, once, so a new browser is
   * ready before anybody opens the settings — "no model key yet" in a suite whose
   * key is on the account is a lie the first press tells */
  mountShell().catch(() => {});
  void loadNotes();
  route();
}

function leaveApp() {
  el.app.hidden = true;
  el.gate.hidden = isShareRoute();       // reading a public link is not a login
  S.notes = [];
  S.trash = [];
  S.current = null;
  el.listItems.innerHTML = '';
  document.title = 'vpl';
}

/* ── gate ─────────────────────────────────────────────────────────── */

el.gateForm.addEventListener('submit', (e) => { e.preventDefault(); void doAuth('login'); });
el.btnRegister.addEventListener('click', () => doAuth('register'));

/* the password can be looked at while typing: on a phone keyboard this is the
 * difference between one attempt and three */
el.btnEye.addEventListener('click', () => {
  const show = el.pass.type === 'password';
  el.pass.type = show ? 'text' : 'password';
  el.btnEye.setAttribute('aria-pressed', String(show));
  el.btnEye.setAttribute('aria-label', show ? 'hide password' : 'show password');
  el.btnEye.title = show ? 'hide password' : 'show password';
  el.pass.focus();
});
el.btnGoogle.addEventListener('click', () => doAuth('google'));
if (el.email) lowerField(el.email);

/* Supabase signs in with an address. A bare name is turned into one on a
 * domain that cannot receive mail — deliberately, so it is obvious that the
 * account has no recovery address and no invitations by email. */
const NAME_DOMAIN = '@vpl.local';

/* Phones capitalise the first letter of a text field and computers do not.
 * Compared in lower case, shown in lower case; the password is never touched. */
function lowerField(el) {
  el.addEventListener('input', () => {
    const low = el.value.toLowerCase();
    if (low === el.value) return;
    const at = el.selectionStart;
    el.value = low;
    try { el.setSelectionRange(at, at); } catch {}
  });
}

function toAuthEmail(raw) {
  const v = (raw || '').trim().toLowerCase();
  if (!v) return '';
  return v.includes('@') ? v : v + NAME_DOMAIN;
}

/* what to call the person in the app: their name, else the part they typed */
/* The name in the corner is the suite's, not this app's (vendor/who.js):
 * the name Google gave us, else the address tidied, else a letter. */
function displayName(user) {
  return who.whoLabel(user);
}

async function doAuth(kind) {
  gateMsg('');
  const typed = el.email.value.trim();
  const email = toAuthEmail(typed);
  const password = el.pass.value;

  if (kind !== 'google') {
    if (!typed) return gateMsg('an email or a name is needed.');
    if (typed.includes('@') && !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(typed)) {
      return gateMsg('that address is missing its dot.');
    }
    if (!typed.includes('@') && typed.length < 2) {
      return gateMsg('a name of 2+ characters is needed.');
    }
    if (password.length < 6) return gateMsg('a password of 6+ characters is needed.');
  }

  setBusy(true);
  try {
    if (kind === 'google') {
      await db.signInWithGoogle();
    } else if (kind === 'login') {
      await db.signIn(email, password);
    } else {
      const out = await db.signUp(email, password);
      if (out?.needsConfirm) {
        gateMsg('almost — a link is on its way to ' + email +
          '. click it, then sign in here.');
        setBusy(false);
        return;
      }
    }
  } catch (err) {
    gateMsg(friendly(err));
  } finally {
    setBusy(false);
  }
}

function setBusy(on) {
  for (const b of [el.btnLogin, el.btnRegister, el.btnGoogle]) b.disabled = on;
}
/* one status line, gone after a few seconds; a progress line ending in an
 * ellipsis stays until the next line replaces it */
function lineMsg(node, text, ms = 8000) {
  const s = String(text ?? '');
  node.textContent = s;
  clearTimeout(node._vplMsg);
  if (s && !/(?:…|\.\.\.)$/.test(s)) {
    node._vplMsg = setTimeout(() => {
      if (node.textContent === s) node.textContent = '';
    }, ms);
  }
}
function gateMsg(text) { lineMsg(el.gateMsg, text); }

/* ── wiring ───────────────────────────────────────────────────────── */

function wire() {
  /* the gear is the one entry to the settings, and it must exist before the
   * dialog they open does — otherwise the first click sets the handler that the
   * first click was meant to run */
  const gear = document.getElementById('btn-ai');
  if (gear) gear.addEventListener('click', () => openSettings());

  el.btnOut.addEventListener('click', async () => {
    if (S.dirty) await flush();
    await db.signOut();
  });

  /* every ◐ walks the one list of themes (vendor/settings.js); vn's own
   * `toggleTheme` stays for the reader's paper/ink choice, which is about the
   * note in front of you, not about the suite. */
  for (const b of [el.btnTheme, el.gateTheme]) {
    if (b) b.addEventListener('click', async () => {
      const { settings } = await kit();
      settings.cycleTheme();
      paintThemeButtons();
    });
  }
  if (el.readerTheme) el.readerTheme.addEventListener('click', toggleTheme);

  el.btnList.addEventListener('click', () => {
    const mobile = window.matchMedia('(max-width: 720px)').matches;
    if (mobile) el.list.classList.toggle('open');
    else document.body.classList.toggle('rail-hidden');
    el.btnList.setAttribute('aria-expanded', String(mobile
      ? el.list.classList.contains('open')
      : !document.body.classList.contains('rail-hidden')));
  });
  el.btnNew.addEventListener('click', newNote);
  el.listEmpty.querySelector('#list-empty-new')?.addEventListener('click', newNote);
  el.btnChild.addEventListener('click', () => newChildNote());

  /* The tree is a live view of what other people and other tabs do to this
   * account: a share arrives, a share is taken back, a note is binned or
   * renamed. The button forces it; a click away from the tree, a window
   * focus, or a tab coming back refreshes it quietly (throttled, and the
   * shared refreshInFlight keeps one trip in the air). */
  el.btnRefresh.addEventListener('click', () => { void refreshTree(true); });
  document.addEventListener('click', (e) => {
    if (!S.session || el.app.hidden || isShareRoute()) return;
    const t = e.target instanceof Element ? e.target : null;
    if (!t || t.closest('#list') || t.closest('#btn-refresh') || t.closest('dialog')) return;
    /* A click on a control is a command with its own work; a quiet refresh
     * racing it can put the share it just removed back into `S.shares`. Only
     * a click on the page itself (reading pane, empty space) refreshes. */
    if (t.closest('button, a, input, textarea, select, label, [contenteditable], summary')) return;
    void refreshTree(false);
  });
  const canQuiet = () => S.session && !el.app.hidden && !isShareRoute()
    && !document.querySelector('dialog[open]');
  window.addEventListener('focus', () => { if (canQuiet()) void refreshTree(false); });
  document.addEventListener('visibilitychange', () => { if (!document.hidden && canQuiet()) void refreshTree(false); });
  el.btnHelp.addEventListener('click', () => el.help.showModal());
  el.helpClose.addEventListener('click', () => el.help.close());

  el.q.addEventListener('input', () => {
    S.filter = el.q.value.trim().toLowerCase();
    paintList();
  });

  el.btnBin.addEventListener('click', toggleTrash);
  el.btnImport.addEventListener('click', () => el.importFile.click());
  el.importFile.addEventListener('change', () => {
    const file = el.importFile.files?.[0];
    el.importFile.value = '';
    if (file) void importZip(file);
  });
  el.btnExport.addEventListener('click', exportZip);
  wireZipDrop();
  wireBinDrop();

  /* Empty space below the tree means the top level: dropping there lifts a
   * note out of its parent. Rows stop propagation, so this only fires on
   * the background. */
  el.listItems.addEventListener('dragover', (e) => {
    if (!S.dragId || !dragEnabled()) return;
    if (e.target.closest('.tree-row')) return;
    e.preventDefault();
    e.dataTransfer.dropEffect = 'move';
    el.listItems.classList.add('drop-root');
  });
  el.listItems.addEventListener('dragleave', (e) => {
    if (e.relatedTarget && el.listItems.contains(e.relatedTarget)) return;
    el.listItems.classList.remove('drop-root');
  });
  el.listItems.addEventListener('drop', (e) => {
    if (!S.dragId) return;
    e.preventDefault();
    const from = S.dragId;
    S.dragId = null;
    clearDropMarks();
    void reparent(from, null);
  });

  for (const tab of el.tabs) {
    tab.addEventListener('click', () => setMode(tab.dataset.mode));
  }

  el.toolbar.addEventListener('mousedown', (e) => {
    /* keep the selection in the editable when a toolbar button is pressed */
    if (e.target.closest('button')) e.preventDefault();
  });
  el.toolbar.addEventListener('click', (e) => {
    const b = e.target.closest('button');
    if (!b) return;
    if (b === el.src) { e.preventDefault(); toggleSource(); return; }
    if (b === el.lock) { e.preventDefault(); toggleLock(); return; }
    /* bold on a textarea is not a thing */
    if (el.toolbar.classList.contains('on-source')) return;
    runCommand(b.dataset.cmd, b.dataset.arg);
  });

  el.editable.addEventListener('click', (e) => {
    const act = e.target.closest('[data-act="uncode"]');
    if (!act) return;
    e.preventDefault();
    uncodeBlock(act.closest('.blk-code'));
  });

  el.editable.addEventListener('input', onEdit);
  el.title.addEventListener('input', onEdit);
  el.mdSource.addEventListener('input', onSourceEdit);

  /* remember the selection while it exists, not when it is asked for */
  document.addEventListener('selectionchange', () => {
    if (!S.current || S.mode !== 'write' || S.src) return;
    const sel = window.getSelection();
    if (!sel || !sel.rangeCount || sel.isCollapsed) return;
    const r = sel.getRangeAt(0);
    if (!el.editable.contains(r.commonAncestorContainer)) return;
    const text = r.toString();
    if (!text.trim()) return;
    S.lastSelection = { range: r.cloneRange(), text, noteId: S.current.id };
  });

  /* A paste from a word processor arrives as html full of fonts and colours
   * that markdown cannot hold: the browser shows them, the next render drops
   * them, and the formatting "disappears on its own". Clean it at the door. */
  el.editable.addEventListener('paste', async (e) => {
    const html = e.clipboardData?.getData('text/html');
    if (!html) return;                     // plain text: let the browser insert it
    e.preventDefault();
    try {
      const clean = await cleanHtml(html);
      document.execCommand('insertHTML', false, clean);
      /* Chrome re-applies the computed font size as an inline style on the way
       * in; markdown holds none of that, so it goes now rather than on the
       * next render, when it would look like the formatting had fallen off. */
      for (const n of el.editable.querySelectorAll('[style]')) n.removeAttribute('style');
    } catch {
      document.execCommand('insertText', false, e.clipboardData.getData('text/plain'));
    }
  });

  el.btnDel.addEventListener('click', trashCurrent);
  el.binEmpty.addEventListener('click', () => askPurge('all'));
  el.purgeCancel.addEventListener('click', () => el.purge.close());
  el.purgeX.addEventListener('click', () => el.purge.close());
  el.purgeGo.addEventListener('click', () => doPurge());

  el.btnShare.addEventListener('click', openShare);
  el.shareClose.addEventListener('click', () => el.share.close());
  el.shareX.addEventListener('click', () => el.share.close());
  el.shareCancel.addEventListener('click', () => el.share.close());
  el.shareMake.addEventListener('click', makePublicLink);
  el.shareCopy.addEventListener('click', copyPublicLink);
  el.shareRenew.addEventListener('click', renewPublicLink);
  el.shareOff.addEventListener('click', turnOffPublicLink);
  el.shareAdd.addEventListener('submit', (e) => { e.preventDefault(); void addPerson(); });
  el.shareLeaveGo.addEventListener('click', leaveShare);
  el.shareCopyMsg.addEventListener('click', copyShareMessage);

  document.addEventListener('keydown', onKey);
  window.addEventListener('hashchange', route);

  window.addEventListener('beforeunload', (e) => {
    if (S.dirty) { e.preventDefault(); e.returnValue = ''; }
  });
}

/* ── keyboard ─────────────────────────────────────────────────────── */

function onKey(e) {
  const inField = /^(INPUT|TEXTAREA)$/.test(e.target.tagName) || e.target.isContentEditable;
  const meta = e.metaKey || e.ctrlKey;

  if (e.key === 'Escape') {
    if (el.help.open) { el.help.close(); return; }
    if (S.current && e.target === el.editable) { el.editable.blur(); return; }
    if (S.current && e.target === el.mdSource) { el.mdSource.blur(); return; }
  }

  /* Help is Ctrl+/. A bare "?" was a trap: every question typed into the
   * assistant's chat opened this list instead of reaching the model. */
  if ((meta || e.ctrlKey) && e.key === '/') {
    e.preventDefault();
    el.help.showModal();
    return;
  }

  /* Ctrl+N never reaches the page: every browser turns it into "new window".
   * So the new note is Alt+N, which no browser claims. */
  if (e.altKey && !meta && !e.ctrlKey && e.key.toLowerCase() === 'n') {
    e.preventDefault();
    void newNote();
    return;
  }

  if (meta && !e.shiftKey) {
    switch (e.key.toLowerCase()) {
      case '1': if (S.current) { e.preventDefault(); setMode('write'); } return;
      case '2': if (S.current) { e.preventDefault(); setMode('view'); } return;
      case 'e':
        if (S.current) { e.preventDefault(); cycleMode(); }
        return;
      case 'm':
        if (S.current) { e.preventDefault(); toggleSource(); }
        return;
      case '\\':
        e.preventDefault();
        el.list.classList.toggle('open');
        return;
      default: break;
    }
  }

  /* Ctrl/Cmd+K belongs to the app switcher; the tree filter keeps its own key */
  if (meta && e.shiftKey && (e.key === 'f' || e.key === 'F')) {
    if (e.target === el.editable) return;
    e.preventDefault();
    el.q.focus();
    el.q.select();
    return;
  }

  if (meta && e.key === 'Enter') {
    if (S.current && !S.current.deleted_at) { e.preventDefault(); void newChildNote(); }
    return;
  }

  /* Alt+arrows: navigate and move in the tree */
  if (e.altKey && !meta) {
    if (e.key === 'ArrowUp') { e.preventDefault(); navNote(-1); }
    else if (e.key === 'ArrowDown') { e.preventDefault(); navNote(1); }
    else if (e.key === 'ArrowLeft' && S.current) { e.preventDefault(); outdent(); }
    else if (e.key === 'ArrowRight' && S.current) { e.preventDefault(); nestUnderPrevious(); }
  }

  /* Ctrl+B / Ctrl+I inside the rich editor are handled by the browser,
   * which already maps them to execCommand. Nothing to do. */
}

function cycleMode() {
  if (!S.current) return;
  const i = MODES.indexOf(S.mode);
  setMode(MODES[(i + 1) % MODES.length]);
}

/* ── routing ──────────────────────────────────────────────────────── */

function route(opts = {}) {
  const hash = location.hash || '#/';
  if (hash === S.route && S.current && !opts.force) return;
  S.route = hash;

  const target = shareTarget();
  if (target) {
    void showShare(target.code, target.noteId);
    return;
  }

  el.reader.hidden = true;

  if (!S.session) {
    el.app.hidden = true;
    el.gate.hidden = false;
    paintThemeButtons();
    return;
  }
  el.app.hidden = false;
  el.gate.hidden = true;

  const noteMatch = hash.match(/^#\/n\/([0-9a-f-]{36})$/i);

  /* The bin is a mode, not an address. Any route — a note, the list, a link
   * pasted by somebody else — means the person has left it, so the bin's
   * colours come off here, once, instead of in each branch below. */
  if (S.showingTrash) {
    S.showingTrash = false;
    paintTrashFrame();
  }

  if (noteMatch) {
    void openNote(noteMatch[1]);
  } else {
    S.current = null;
    el.viewNote.hidden = true;
    el.viewNone.hidden = false;
    document.title = 'vpl';
    markListCurrent(null);
    paintList();
  }
}

/* The bin's own rows. Fetched when the drawer is opened, not on the way in. */
async function loadTrash() {
  S.trashLoading = true;
  try {
    const all = await db.listNotes({ bin: true });
    const own = all.filter((n) => !!roleOf(n) && !isBinnedShare(n) && n.deleted_at);
    /* Shared things in my bin are grants I set aside, not notes I deleted:
     * show the root the grant names, read-only, with the owner's row untouched. */
    const shared = [];
    const mine = myEmail();
    for (const g of S.shares) {
      if (!g.binned_at || !g.note_id || !g.email || g.pending) continue;
      if (!mine || g.email.toLowerCase() !== mine) continue;
      let n = S.byId.get(g.note_id);
      if (!n) {
        try { n = await db.getNote(g.note_id); S.byId.set(n.id, n); } catch { continue; }
      }
      shared.push({ ...n, _shared: true, binned_at: g.binned_at });
    }
    S.trash = [...own, ...shared]
      .sort((a, b) => new Date(b.deleted_at || b.binned_at) - new Date(a.deleted_at || a.binned_at));
    S.trashCount = S.trash.length;
    S.trashLoading = false;
    /* Only if the bin is still the thing on screen. This runs after a network
     * answer, and the person may have clicked back to the notes while it was in
     * the air — repainting the tree from here would replace every row under
     * their cursor, and the click they were making would land on nothing. */
    if (S.showingTrash) paintList();
    paintTrashCount();
  } catch (err) {
    S.trashLoading = false;
    el.listEmpty.hidden = false;
    el.listEmpty.textContent = friendly(err);
  }
}

/* After anything that moves a note between the tree and the bin: the tree
 * always, the drawer too when the drawer is what is on screen. */
/* One refresh at a time. Deleting quickly presses the database as many times as
 * the finger: every delete asked for a full list (notes, shares, the bin count)
 * and ten deletes meant ten of those in parallel, each one scanning the table
 * behind the policy. Now a refresh that is already running is joined, and asks
 * for one more pass when it finishes — so the last delete is always seen and
 * the ten before it cost a single round trip. */
let refreshInFlight = null;
let refreshAgain = false;

async function refreshLists() {
  if (refreshInFlight) { refreshAgain = true; return refreshInFlight; }
  refreshInFlight = (async () => {
    try {
      do {
        refreshAgain = false;
        await loadNotes();
        if (S.showingTrash) await loadTrash();
      } while (refreshAgain);
    } finally {
      refreshInFlight = null;
    }
  })();
  return refreshInFlight;
}

let lastAutoRefresh = 0;

/* Force or quiet refresh of the tree. Quiet ones are throttled so a click in
 * the note does not make a request on every click; a forced one always asks
 * and spins its icon until the answer is painted. */
async function refreshTree(force = false) {
  if (!force) {
    const now = Date.now();
    if (now - lastAutoRefresh < 2000) return;
    lastAutoRefresh = now;
  }
  if (force) {
    el.btnRefresh.disabled = true;
    el.btnRefresh.classList.add('spinning');
    el.btnRefresh.setAttribute('aria-busy', 'true');
  }
  try {
    await refreshLists();
    /* The tree is the truth: if the note on screen is no longer readable (its
     * owner unshared it, binned it, or it was deleted elsewhere), close the
     * stale pane rather than leaving words that cannot be saved. */
    if (S.current && !S.showingTrash && !S.current.deleted_at && !S.byId.has(S.current.id)) {
      S.current = null;
      if (location.hash.startsWith('#/n/')) location.hash = '';
      else route({ force: true });
    }
  } catch (err) {
    if (force) toast(friendly(err));
  } finally {
    if (force) {
      el.btnRefresh.disabled = false;
      el.btnRefresh.classList.remove('spinning');
      el.btnRefresh.removeAttribute('aria-busy');
    }
  }
}

/* ── the tree ─────────────────────────────────────────────────────── */

/* A new account starts with one note, not with an empty screen: how the suite
 * works, in English, and they may delete it (the same text is a public link, so
 * it can be brought back). */
async function seedStartHere(all) {
  if (all.length) return false;
  try { if (localStorage.getItem('vpl.starthere') === 'done') return false; } catch { /* private */ }
  try {
    const md = await fetch('./start-here.md', { cache: 'force-cache' }).then((r) => (r.ok ? r.text() : ''));
    if (!md) return false;
    await db.createNote({ title: 'Start here — how vpl works', body: md });
    try { localStorage.setItem('vpl.starthere', 'done'); } catch { /* private */ }
    return true;
  } catch { return false; }
}

async function loadNotes() {
  /* Warm the sanitiser beside the notes, not before the gate: this is the first
   * moment a note could be shown, and the two fetches are parallel. */
  void primeSanitizer();
  try {
    const [all, shares] = await Promise.all([
      db.listNotes(),
      db.listShares().catch(() => []),   // a share failure must not hide the notes
    ]);
    if (await seedStartHere(all)) { await loadNotes(); return; }

    S.shares = shares;
    indexShares();

    /* A reload brings previews, not bodies. A body already fetched this session
     * is carried over rather than thrown away and asked for again — the editor
     * holds unsaved words, and a repaint must not be the moment they vanish. */
    const before = S.byId;
    S.byId = new Map(all.map((n) => {
      const had = before?.get(n.id);
      if (had && S.fetched.has(n.id) && typeof had.body === 'string') {
        /* the open note's title is the local truth while it is on screen:
         * a server snapshot asked for before the save landed must not overwrite
         * a title being typed (or just saved) */
        const title = S.current?.id === n.id ? S.current.title : n.title;
        return [n.id, { ...n, title, body: had.body }];
      }
      return [n.id, n];
    }));

    /* A public link is readable by everyone, but a public subtree is not
     * *yours*: it must not appear in the list of every signed-in account.
     * The list holds what you own plus what was shared with you by email.
     * Public subtrees stay reachable through their link alone (the reader),
     * which is why the reader fetches notes itself. */
    /* A shared subtree whose grant I put in my bin is not part of the tree;
     * its root waits in the bin instead (loadTrash), and the owner's note is
     * untouched. */
    const visible = all.filter((n) => !!roleOf(n) && !isBinnedShare(n));

    /* The tree is what you are looking at; the bin is a place you go to. Its rows
     * arrive when it is opened (loadTrash), and until then the button carries a
     * number — a count is a header, not a page of notes. */
    /* the tree and the open note share the same row objects, so a local
     * rename and a server refresh can never disagree about the title */
    S.notes = visible.filter((n) => !n.deleted_at).map((n) => S.byId.get(n.id) || n);
    S.trash = visible.filter((n) => n.deleted_at).map((n) => S.byId.get(n.id) || n)
      .sort((a, b) => new Date(b.deleted_at) - new Date(a.deleted_at));
    paintList();
    /* The shares may have arrived after a deep-linked note was painted: now the
     * grant is known, the share button (and the edit role, if any) can be true. */
    if (S.current) {
      paintCurrentControls();
      if (!canEdit(S.current) && S.mode === 'write') setMode('view', { force: true });
    }
    const sharedBinned = S.binnedRoots.size;
    db.countTrash().then((n) => {
      S.trashCount = (n || 0) + sharedBinned;
      paintTrashCount();
    }).catch(() => {});
  } catch (err) {
    el.listEmpty.hidden = false;
    el.listEmpty.textContent = friendly(err);
  }
}

/* Builds the tree: children grouped by parent_id, siblings by position. */
function treeOf(rows) {
  const byParent = new Map();
  const ids = new Set(rows.map((n) => n.id));

  for (const n of rows) {
    const p = (n.parent_id && ids.has(n.parent_id)) ? n.parent_id : null;
    if (!byParent.has(p)) byParent.set(p, []);
    byParent.get(p).push(n);
  }

  for (const list of byParent.values()) {
    /* Position first, then creation time as a stable tie-break. Sorting by
     * updated_at made a freshly edited note jump to the top of its siblings,
     * so the tree reshuffled under the cursor while typing. */
    list.sort((a, b) => (a.position ?? 0) - (b.position ?? 0)
      || new Date(a.created_at) - new Date(b.created_at));
  }

  return byParent;
}

/* What the list currently shows, as one string. Rebuilding a tree of 1,250 rows
 * is ~12,000 nodes; doing it to arrive at the same picture throws that many away
 * for nothing, and they sit in memory until the browser decides to collect them.
 * Returning to the list from a note — which changes nothing about the list — did
 * exactly that on every visit.
 *
 * Every fact the rows are drawn from is in here: the filter, which drawer, what
 * is folded, and each row's identity, title, hint and place. Anything that is
 * not in here cannot make the list look different, by construction. */
function listSignature(rows) {
  return [
    S.showingTrash ? 'bin' : 'live',
    S.filter,
    [...S.collapsed].sort().join(','),
    rows.length,
    rows.map((n) => JSON.stringify([
      n.id,
      /* the words themselves, not their lengths: a same-length rename used to
       * leave the old title in the tree, and a forced refresh compared the
       * same lengths and skipped the repaint again */
      n.title || '',
      n.preview || '',
      n.parent_id || '-',
      n.position ?? 0,
      /* A row's badge is part of the picture: unsharing a note changes no
       * title, child or order, and before this the signature called the old
       * SHARED badge "the same list" and never repainted it. */
      noteTone(n) || '',
      noteBadge(n) || '',
      n._shared ? 'b' : '',
    ])).join('|'),
  ].join('~');
}

function paintList(force = false) {
  const rows = S.showingTrash ? S.trash : S.notes;
  const sig = listSignature(rows);
  if (!force && sig === S.listSig) { paintTrashCount(); return; }
  S.listSig = sig;

  /* The filter reads the preview, because the list no longer carries the body.
   * That is a real narrowing: a word past the first 200 characters of a note is
   * no longer found by typing. It was a deliberate trade for opening 12x lighter
   * (1363 KB -> 114 KB), and it is said out loud in the empty state rather than
   * left as a quiet surprise. Searching the whole body means a query of its own,
   * which is what ⚲ does. */
  const match = (n) => {
    if (!S.filter) return true;
    return (n.title || '').toLowerCase().includes(S.filter)
        || (n.preview || '').toLowerCase().includes(S.filter);
  };

  el.listItems.innerHTML = '';

  let visible;
  if (S.filter) {
    /* a flat, filtered result — nesting would hide matches */
    visible = rows.filter(match);
    for (const n of visible) el.listItems.append(listRow(n, 0, false, true));
  } else {
    const byParent = treeOf(rows);
    const walk = (parentId, depth, ancestorCollapsed) => {
      const kids = byParent.get(parentId) || [];
      for (const n of kids) {
        const hasKids = (byParent.get(n.id) || []).length > 0;
        const collapsed = S.collapsed.has(n.id);
        el.listItems.append(
          /* `hidden` means "an ancestor is collapsed", not "this row is
           * collapsed" — collapsing a node must keep the node visible. */
          listRow(n, depth, hasKids && !S.showingTrash, collapsed, ancestorCollapsed));
        if (hasKids && !collapsed) walk(n.id, depth + 1, false);
      }
    };
    walk(null, 0, false);
    visible = rows;
  }

  el.listEmpty.hidden = el.listItems.children.length > 0;
  const emptyText = el.listEmpty.querySelector('.list-empty-text') || el.listEmpty;
  const emptyNew = el.listEmpty.querySelector('#list-empty-new');
  if (!el.listItems.children.length) {
    /* The bin's rows arrive when it is opened, so there is a moment where it is
     * neither empty nor full. Saying "empty" then is a claim about an answer that
     * has not come back yet. */
    emptyText.textContent = S.showingTrash
      ? (S.trashLoading ? 'reading the bin…' : 'the recycle bin is empty.')
      : (S.filter ? 'nothing matches.' : 'no notes yet.');
  }
  if (emptyNew) emptyNew.hidden = S.showingTrash || !!S.filter || !!S.trashLoading;
  paintTrashCount();
  paintTone();
}

function listRow(n, depth, hasKids, collapsed, hidden) {
  const li = document.createElement('li');
  li.setAttribute('role', 'treeitem');
  li.setAttribute('aria-level', String(depth + 1));
  if (hidden) li.hidden = true;
  if (hasKids) li.setAttribute('aria-expanded', String(!collapsed));

  const row = document.createElement('div');
  row.className = 'tree-row';
  row.style.paddingLeft = `calc(0.35rem + ${depth * 0.85}rem)`;

  const b = document.createElement('button');
  b.dataset.id = n.id;
  b.setAttribute('aria-current', String(S.current?.id === n.id));

  if (hasKids) {
    const tw = document.createElement('span');
    tw.className = 'twisty';
    tw.textContent = collapsed ? '▸' : '▾';
    tw.setAttribute('aria-hidden', 'true');
    tw.addEventListener('click', (e) => {
      e.stopPropagation();
      if (collapsed) S.collapsed.delete(n.id);
      else S.collapsed.add(n.id);
      try { localStorage.setItem('vpl.collapsed', JSON.stringify([...S.collapsed])); } catch {}
      paintList();
    });
    b.append(tw);
  } else {
    const dot = document.createElement('span');
    dot.className = 'twisty spacer';
    dot.setAttribute('aria-hidden', 'true');
    b.append(dot);
  }

  const text = document.createElement('span');
  text.className = 'li-text';

  /* The title is the part that gives way: it ellipsises. The badge beside it
   * must not, so the two are separate boxes in one row rather than the badge
   * living inside the ellipsised line — there "public" was cut through a letter
   * and read as "P…" at the edge of the rail. The words stay in .li-title so
   * that the title remains the one element that holds the title. */
  const t = document.createElement('span');
  t.className = 'li-title';
  t.textContent = n.title?.trim() || 'untitled';
  const tRow = document.createElement('span');
  tRow.className = 'li-title-row';
  tRow.append(t);

  const tone = noteTone(n);
  const badgeText = n._shared ? 'shared' : noteBadge(n);
  if (tone) row.dataset.tone = tone;

  if (badgeText) {
    const badge = document.createElement('span');
    badge.className = 'share-badge' + (n.user_id === myId() ? ' own' : '');
    badge.textContent = badgeText;
    badge.title = n.user_id === myId()
      ? (tone === 'public'
        ? 'anyone with the link can read this note and everything under it'
        : 'you shared this note and everything under it')
      : 'shared with you';
    tRow.append(badge);
  }

  const h = document.createElement('span');
  h.className = 'li-hint';
  h.textContent = hint(n.preview || '', 40) || 'empty';

  text.append(tRow, h);
  b.append(text);
  b.addEventListener('click', () => { location.hash = '#/n/' + n.id; });

  row.append(b);

  if (S.showingTrash && (n.user_id === myId() || n._shared)) {
    if (n._shared) {
      const back = document.createElement('button');
      back.className = 'row-restore';
      back.type = 'button';
      back.dataset.restore = n.id;
      back.title = 'put it back in your notes';
      back.setAttribute('aria-label', 'restore ' + (n.title?.trim() || 'untitled') + ' to your notes');
      back.textContent = 'restore';
      back.addEventListener('click', (e) => { e.stopPropagation(); void restoreNote(n); });
      row.classList.add('has-restore');
      row.append(back);
    }
    const x = document.createElement('button');
    x.className = 'row-purge';
    x.type = 'button';
    x.dataset.purge = n.id;
    x.title = n._shared ? 'remove the link for good — it stays theirs' : 'delete forever';
    x.setAttribute('aria-label', (n._shared ? 'remove the link to ' : 'delete ')
      + (n.title?.trim() || 'untitled') + (n._shared ? ' for good' : ' forever'));
    x.textContent = '✕';
    x.addEventListener('click', (e) => { e.stopPropagation(); askPurge(n.id); });
    row.classList.add('has-purge');
    row.append(x);
  }

  if (dragEnabled() && n.user_id === myId()) makeDraggable(li, row, n);
  li.append(row);
  return li;
}

/* PUBLIC / SHARED / PRIVATE in words, before anything else about the note.
 * The stripe and the tint are the fast signal; this is the one you can read
 * without having learned the colour language first. */
function visibilityOf(n) {
  if (!n) return null;
  const grants = noteShares(n.id);
  const pub = grants.some((g) => g.code);
  const people = grants.filter((g) => g.email && !g.pending);
  if (pub) return { key: 'public', word: 'public',
    title: 'a link is live: anyone who has it can read this note and everything under it' };
  if (people.length) return { key: 'shared', word: 'shared',
    title: people.length === 1 ? 'shared with one person' : 'shared with ' + people.length + ' people' };
  if (n.user_id !== myId()) return { key: 'shared', word: 'shared',
    title: 'somebody shared this with you' };
  return { key: 'private', word: 'private',
    title: 'nobody else can see this note — no link, no person' };
}

function paintVisibility(n) {
  const v = visibilityOf(n);
  if (!v) { el.noteVis.hidden = true; return; }
  el.noteVis.hidden = false;
  el.noteVis.textContent = v.word;
  el.noteVis.dataset.vis = v.key;
  el.noteVis.title = v.title;
}

function paintTrashCount() {
  const n = S.showingTrash ? S.trash.length : (S.trashCount || 0);
  el.binCount.textContent = n ? String(n) : '';
  el.binEmpty.hidden = !S.showingTrash || !n;
  el.binEmpty.textContent = 'empty all';
  el.binEmpty.title = n === 1 ? 'delete the one note in the bin for good'
    : 'delete all ' + n + ' notes in the bin for good';
  el.binEmpty.setAttribute('aria-label', el.binEmpty.title);
  el.btnBin.classList.toggle('active', S.showingTrash);
  el.btnBin.setAttribute('aria-pressed', String(S.showingTrash));
  el.btnBin.classList.toggle('on', S.showingTrash);
  el.btnBin.title = S.showingTrash
    ? 'close the recycle bin and go back to the notes'
    : n ? `the recycle bin of notes (${n})` : 'the recycle bin of notes is empty';
  el.btnBin.setAttribute('aria-label', el.btnBin.title);
  el.trashBannerNote.textContent = n
    ? `${n} note${n === 1 ? '' : 's'} in the bin — restore one, or delete it for good`
    : 'nothing in it — a deleted note waits here';
  el.binWord.textContent = 'notes';
}

function markListCurrent(id) {
  for (const b of el.listItems.querySelectorAll('button[data-id]')) {
    b.setAttribute('aria-current', String(b.dataset.id === id));
  }
}

/* The list's clothes are one decision, painted in one place: the tint, the
 * mark down the edge, the banner, the placeholder and the button's word. A
 * route that quietly set showingTrash = false used to leave the bin's colours
 * on a list of live notes — so nothing sets it directly any more. */
function paintTrashFrame() {
  el.list.classList.add('open');
  el.list.classList.toggle('trash-mode', S.showingTrash);
  el.trashBanner.hidden = !S.showingTrash;
  el.q.placeholder = S.showingTrash ? 'filter the bin…' : 'filter… (Ctrl+Shift+F)';
  paintTrashCount();
}

function toggleTrash() {
  const opening = !S.showingTrash;
  /* Both directions end on the list — one shows the bin, the other shows the
   * notes — so a note in the address leaves it. replaceState rather than an
   * assignment: it fires no hashchange, so the bin does not have to fight the
   * router for its own state. */
  if (/^#\/n\//.test(location.hash)) {
    history.replaceState(null, '', '#/');
    /* replaceState fires no hashchange, so the router's own record has to be
     * told too — otherwise the next click on that same note is a route the
     * router believes it is already on, and nothing happens. */
    S.route = '#/';
  }
  S.showingTrash = opening;
  el.q.value = '';
  S.filter = '';
  paintTrashFrame();
  paintList();
  if (opening) void loadTrash();
  if (S.showingTrash) {
    el.viewNote.hidden = true;
    el.viewNone.hidden = false;
  }
}

/* depth of a note, following parent_id */
function depthOf(id, rows = S.notes) {
  const byId = new Map(rows.map((n) => [n.id, n]));
  let d = 0, cur = byId.get(id), guard = 0;
  while (cur?.parent_id && guard++ < 64) {
    cur = byId.get(cur.parent_id);
    if (cur) d++;
  }
  return d;
}

/* Is `maybeDescendant` inside the subtree of `id`? Used to refuse a move
 * that would create a cycle. */
function isDescendant(id, maybeDescendant, rows = S.notes) {
  const byId = new Map(rows.map((n) => [n.id, n]));
  let cur = byId.get(maybeDescendant), guard = 0;
  while (cur?.parent_id && guard++ < 256) {
    if (cur.parent_id === id) return true;
    cur = byId.get(cur.parent_id);
  }
  return false;
}

/* Sibling order helpers */
function siblingsOf(parentId) {
  return S.notes
    .filter((n) => (n.parent_id || null) === (parentId || null))
    .sort((a, b) => (a.position ?? 0) - (b.position ?? 0)
      || new Date(a.created_at) - new Date(b.created_at));
}

/* Move `id` under `newParentId`, at `index` among its new siblings (append
 * when null). The children follow on their own: they still point at `id`, so
 * the whole subtree travels with it. */
async function reparent(id, newParentId, index = null) {
  if (id === newParentId) return toast('a note cannot sit under itself.');
  if (newParentId && isDescendant(id, newParentId)) {
    return toast('cannot move a note inside its own subtree.');
  }

  const note = S.notes.find((n) => n.id === id);
  if (!note) return;

  const sibs = siblingsOf(newParentId).filter((n) => n.id !== id);
  const at = index == null
    ? sibs.length
    : Math.max(0, Math.min(index, sibs.length));

  try {
    const saved = await db.updateNote(id, { parent_id: newParentId, position: at });
    note.parent_id = saved.parent_id;
    note.position = saved.position;

    /* Renumber the whole sibling list, so the order a drop produced in the
     * DOM is the order the next read returns; otherwise positions collide
     * and later drags land somewhere else than the drop line promised. */
    const order = [...sibs.slice(0, at), note, ...sibs.slice(at)];
    await Promise.all(order.map((n, i) =>
      (n.position === i ? null : db.updateNote(n.id, { position: i }).catch(() => {}))));

    if (newParentId) {
      /* show what was just dropped in, even if the target was collapsed */
      S.collapsed.delete(newParentId);
      try { localStorage.setItem('vpl.collapsed', JSON.stringify([...S.collapsed])); } catch {}
    }

    await loadNotes();
    toast(newParentId ? 'nested.' : 'moved out.');
  } catch (err) {
    toast(friendly(err));
  }
}

/* ── drag and drop in the tree ─────────────────────────────────────
 * Dragging only means something on the tree, so it is off in the recycle bin
 * and in a filtered (flat) list, where nesting is not drawn at all.
 * The vertical zone under the cursor decides the operation: the middle half
 * of a row nests, the top and bottom quarters reorder as siblings — the same
 * language as VS Code and Nautilus. */
function dragEnabled() {
  return !S.filter;    // a filtered list is flat: nesting has no meaning there
}

function makeDraggable(li, row, n) {
  row.draggable = true;
  row.dataset.noteId = n.id;          // a finger finds notes by element, not closure

  row.addEventListener('dragstart', (e) => {
    if (!dragEnabled()) return;
    S.dragId = n.id;
    e.dataTransfer.effectAllowed = 'move';
    e.dataTransfer.setData('text/plain', n.id);   // Firefox needs payload
    li.classList.add('dragging');
  });

  row.addEventListener('dragend', () => {
    S.dragId = null;
    li.classList.remove('dragging');
    clearDropMarks();
  });

  row.addEventListener('dragover', (e) => {
    if (!S.dragId || S.showingTrash || !dragEnabled()) return;
    if (n.user_id !== myId()) return;      // never rearrange someone else's tree
    if (S.dragId === n.id) return;
    /* n sits inside the dragged subtree: nesting there would make a cycle */
    if (isDescendant(S.dragId, n.id)) return;

    e.preventDefault();
    e.stopPropagation();          // the list itself means "move to the top"
    e.dataTransfer.dropEffect = 'move';

    const r = row.getBoundingClientRect();
    const y = (e.clientY - r.top) / (r.height || 1);
    const zone = y < 0.28 ? 'before' : y > 0.72 ? 'after' : 'inside';
    if (row.dataset.drop !== zone) {
      clearDropMarks();
      row.dataset.drop = zone;
    }
  });

  row.addEventListener('dragleave', (e) => {
    if (e.relatedTarget && row.contains(e.relatedTarget)) return;
    delete row.dataset.drop;
  });

  row.addEventListener('drop', (e) => {
    if (!S.dragId) return;
    e.preventDefault();
    e.stopPropagation();
    const zone = row.dataset.drop;
    const from = S.dragId;
    S.dragId = null;
    clearDropMarks();
    if (zone) void dropNote(from, n.id, zone);
  });

  row.addEventListener('pointerdown', (e) => startTouchHold(e, li, row, n));
}

/* ── the same drag, with a finger ───────────────────────────────────
 * HTML5 drag events never fire on a touch screen: that is not a missing
 * attribute, it is the browser refusing to invent a mouse. So a long press
 * lifts the row instead, and from then on the finger is followed with pointer
 * events. The zones, the guard against cycles and the marks drawn are exactly
 * the ones above — only the way a note is picked up is different. */
const HOLD_MS = 320;
const HOLD_SLOP = 10;               // px the finger may wander before it is a scroll

function startTouchHold(e, li, row, n) {
  if (e.pointerType === 'mouse') return;      // a mouse has real drag events
  if (!dragEnabled() || S.showingTrash) return;
  if (n.user_id !== myId()) return;

  const sx = e.clientX;
  const sy = e.clientY;
  let lifted = false;
  let ghost = null;
  let timer = 0;

  const blockScroll = (ev) => ev.preventDefault();
  const blockMenu = (ev) => ev.preventDefault();

  const mark = (x, y) => {
    const hit = document.elementFromPoint(x, y);

    if (el.listHead.contains(hit)) {
      clearDropMarks();
      setBinTarget(binDirection(S.dragId));
      return;
    }

    const under = hit && hit.closest ? hit.closest('.tree-row') : null;
    if (!under) {
      clearDropMarks();
      /* empty space under the tree means the top level */
      if (el.listItems.contains(hit)) el.listItems.classList.add('drop-root');
      return;
    }

    const targetId = under.dataset.noteId;
    if (!targetId || targetId === S.dragId || isDescendant(S.dragId, targetId)) {
      clearDropMarks();
      return;
    }

    const r = under.getBoundingClientRect();
    const f = (y - r.top) / (r.height || 1);
    const zone = f < 0.28 ? 'before' : f > 0.72 ? 'after' : 'inside';
    clearDropMarks();
    under.dataset.drop = zone;
  };

  const finish = (commit) => {
    clearTimeout(timer);
    window.removeEventListener('pointermove', onMove);
    window.removeEventListener('pointerup', onUp);
    window.removeEventListener('pointercancel', onUp);
    document.removeEventListener('touchmove', blockScroll, true);
    document.removeEventListener('contextmenu', blockMenu, true);
    document.documentElement.classList.remove('touch-dragging');
    if (ghost) ghost.remove();

    if (!lifted) return;
    lifted = false;

    const from = S.dragId;
    const binDir = el.btnBin.dataset.drop;
    const marked = el.listItems.querySelector('[data-drop]');
    /* read the zone before the marks are cleared: clearDropMarks deletes the
     * attribute, and reading it afterwards is how a drop silently became a
     * reorder instead of a nest */
    const zone = marked ? marked.dataset.drop : null;
    const targetId = marked ? marked.dataset.noteId : null;
    const toRoot = el.listItems.classList.contains('drop-root');
    S.dragId = null;
    li.classList.remove('dragging');
    clearDropMarks();
    if (!commit || !from) return;

    /* the release would also land as a click on the row, which would jump to
     * the note the person just moved */
    const swallow = (ev) => {
      ev.preventDefault();
      ev.stopPropagation();
      el.listItems.removeEventListener('click', swallow, true);
    };
    el.listItems.addEventListener('click', swallow, true);
    setTimeout(() => el.listItems.removeEventListener('click', swallow, true), 500);

    if (binDir) {
      const note = S.notes.find((x) => x.id === from) || S.trash.find((x) => x.id === from);
      if (!note) return;
      if (binDir === 'trash') void binNote(note);
      else void restoreNote(note);
      return;
    }
    if (targetId && zone) return dropNote(from, targetId, zone);
    if (toRoot) void reparent(from, null);
  };

  const onUp = () => finish(true);

  const onMove = (ev) => {
    if (!lifted) {
      /* before the hold fires, movement means the person is scrolling */
      if (Math.hypot(ev.clientX - sx, ev.clientY - sy) > HOLD_SLOP) void finish(false);
      return;
    }
    ev.preventDefault();
    /* the copy floats above the fingertip: a thumb is wide enough to hide the
     * very row the drop will land on */
    ghost.style.transform = 'translate(' + (ev.clientX + 12) + 'px,' + (ev.clientY - 46) + 'px)';
    mark(ev.clientX, ev.clientY);
  };

  timer = setTimeout(() => {
    if (!dragEnabled() || S.showingTrash) return finish(false);
    lifted = true;
    S.dragId = n.id;
    li.classList.add('dragging');
    document.documentElement.classList.add('touch-dragging');
    document.addEventListener('touchmove', blockScroll, { passive: false, capture: true });
    document.addEventListener('contextmenu', blockMenu, true);

    const r = row.getBoundingClientRect();
    ghost = row.cloneNode(true);
    ghost.className = 'drag-ghost';
    ghost.style.width = r.width + 'px';
    ghost.style.transform = 'translate(' + (sx + 12) + 'px,' + (sy - 46) + 'px)';
    document.body.append(ghost);

    navigator.vibrate?.(12);
  }, HOLD_MS);

  window.addEventListener('pointermove', onMove, { passive: false });
  window.addEventListener('pointerup', onUp);
  window.addEventListener('pointercancel', onUp);
}

function clearDropMarks() {
  for (const r of el.listItems.querySelectorAll('[data-drop]')) delete r.dataset.drop;
  el.listItems.classList.remove('drop-root');
  setBinTarget(null);
}

/* ── the recycle bin as a drop target ─────────────────────────────
 * The bin is one zone with two directions: a live note dropped on it goes in,
 * a binned note dropped on it comes back out. The label spells out which, so
 * the direction is never a guess. */
function binDirection(id) {
  const note = S.notes.find((n) => n.id === id) || S.trash.find((n) => n.id === id);
  if (!note) return null;
  return note.deleted_at ? 'restore' : 'trash';
}

function setBinTarget(dir) {
  if ((el.btnBin.dataset.drop || null) === dir) return;

  if (dir) el.btnBin.dataset.drop = dir;
  else delete el.btnBin.dataset.drop;

  el.btnBin.classList.toggle('drop-active', !!dir);
  /* the drag speaks through the label; when the drag ends the label returns to
   * whatever the bin is — open or closed */
  el.binWord.textContent = dir === 'trash' ? 'move to bin'
    : dir === 'restore' ? 'restore from bin' : 'notes';
}

function wireBinDrop() {
  /* the head is the zone and the chip is the sign: a chip is a 30 px promise,
   * a strip across the rail is a place a hand can actually find mid-drag */
  const zone = el.listHead;
  for (const ev of ['dragenter', 'dragover']) {
    zone.addEventListener(ev, (e) => {
      if (!S.dragId || !dragEnabled()) return;
      const dir = binDirection(S.dragId);
      if (!dir) return;
      e.preventDefault();
      e.stopPropagation();
      e.dataTransfer.dropEffect = 'move';
      clearDropMarks();
      setBinTarget(dir);
    });
  }

  zone.addEventListener('dragleave', (e) => {
    if (e.relatedTarget && zone.contains(e.relatedTarget)) return;
    setBinTarget(null);
  });

  zone.addEventListener('drop', (e) => {
    if (!S.dragId) return;
    e.preventDefault();
    e.stopPropagation();

    const id = S.dragId;
    const dir = binDirection(id);
    const note = S.notes.find((n) => n.id === id) || S.trash.find((n) => n.id === id);
    S.dragId = null;
    setBinTarget(null);
    clearDropMarks();

    if (!dir || !note) return;
    if (dir === 'trash') void binNote(note);
    else void restoreNote(note);
  });
}

/* inside  → target becomes the new parent (the drawn drop line is a box)
 * before/after → target becomes the previous/next sibling at that slot. */
function dropNote(id, targetId, zone) {
  if (!dragEnabled()) return;
  if (zone === 'inside') return reparent(id, targetId);

  const target = S.notes.find((n) => n.id === targetId);
  if (!target) return;

  const parentId = target.parent_id || null;
  const sibs = siblingsOf(parentId).filter((x) => x.id !== id);
  const i = sibs.findIndex((x) => x.id === targetId);
  if (i === -1) return reparent(id, parentId);

  void reparent(id, parentId, zone === 'before' ? i : i + 1);
}

/* Alt+Left: become a sibling of your parent (outdent) */
function outdent() {
  if (S.opening) return;          // a note is still loading
  const n = S.current;
  if (!n || !n.parent_id || n.deleted_at) return;
  const parent = S.notes.find((p) => p.id === n.parent_id);
  void reparent(n.id, parent?.parent_id || null);
}

/* Alt+Right: nest under the previous sibling */
function nestUnderPrevious() {
  if (S.opening) return;          // a note is still loading
  const n = S.current;
  if (!n || n.deleted_at) return;
  const sibs = siblingsOf(n.parent_id);
  const i = sibs.findIndex((s) => s.id === n.id);
  if (i <= 0) return toast('no previous sibling to nest under.');
  void reparent(n.id, sibs[i - 1].id);
}

/* Alt+Up / Alt+Down: previous or next note in visual order */
function navNote(dir) {
  const ids = [...el.listItems.querySelectorAll('button[data-id]')]
    .map((b) => b.dataset.id);
  if (!ids.length) return;
  const cur = S.current?.id;
  const i = ids.indexOf(cur);
  const next = i === -1
    ? (dir > 0 ? ids[0] : ids[ids.length - 1])
    : ids[Math.min(Math.max(i + dir, 0), ids.length - 1)];
  if (next && next !== cur) location.hash = '#/n/' + next;
}

/* ── create ───────────────────────────────────────────────────────── */

/* Opening a note the caller just created and already holds. Passing the row
 * in avoids a re-fetch that used to race the save of the note being left,
 * which wrote the previous note's title onto the new one. */
async function openCreated(note) {
  if (S.dirty && S.current?.id !== note.id) await flush();

  S.current = note;
  S.fetched.add(note.id);        // this row arrived with its body
  S.dirty = false;
  S.mode = 'write';
  S.src = false;
  S.lastSaved = new Date(note.updated_at);

  await loadNotes();

  /* put the new row back: loadNotes came from the server and must not
   * downgrade what we just wrote. The row it found holds a preview only, so the
   * body we already have is kept, not replaced. */
  const row = S.notes.find((n) => n.id === note.id);
  if (row) S.byId.set(note.id, { ...row, body: note.body });
  S.current = S.byId.get(note.id) || note;

  if (location.hash === '#/n/' + note.id) route({ force: true });
  else location.hash = '#/n/' + note.id;

  /* A new note is written at the top of the list, and the list is as long as
   * somebody's work. Pressing ＋ while a note in the middle is open used to
   * write a row nobody could see, at the top, above the fold — it looked like
   * the button did nothing. The row comes into view, and the caret goes in the
   * title: an untitled note is not yet a note. */
  S.freshId = note.id;
  requestAnimationFrame(() => {
    const row = el.listItems.querySelector(`[data-id="${note.id}"]`);
    if (row) row.scrollIntoView({ block: 'nearest' });
  });
}

let creatingNote = false;
async function whileCreatingNote(btn, fn) {
  if (creatingNote) return;
  creatingNote = true;
  const oldTitle = btn ? btn.title : '';
  if (btn) { btn.disabled = true; btn.setAttribute('aria-busy', 'true'); btn.title = 'creating…'; }
  try { await fn(); }
  catch (err) { toast(friendly(err)); }
  finally {
    creatingNote = false;
    if (btn) { btn.disabled = false; btn.removeAttribute('aria-busy'); btn.title = oldTitle; }
  }
}

async function newNote() {
  await whileCreatingNote(el.btnNew, async () => {
    S.showingTrash = false;
    const note = await db.createNote({ position: siblingsOf(null).length });
    await openCreated(note);
  });
}

async function newChildNote() {
  if (!S.current) return newNote();
  if (S.current.deleted_at) return toast('restore this note first.');
  if (!canEdit(S.current)) return toast('this note is read-only.');
  const parentId = S.current.id;
  await whileCreatingNote(el.btnChild, async () => {
    if (S.dirty) await flush();
    const note = await db.createNote({
      parent_id: parentId,
      position: siblingsOf(parentId).length,
    });
    S.collapsed.delete(parentId);
    await openCreated(note);
  });
}

/* ── open one note ────────────────────────────────────────────────── */

async function openNote(id) {
  /* A click is a read, and a read waits for nothing. Saving the note you are
   * leaving used to be awaited here, so one slow — or stuck — write made every
   * click in the tree do nothing until it finished. The text is taken off the
   * surface first, so nothing is lost, and the write goes on behind you. */
  if (S.dirty) saveBehind();

  const fresh = S.freshId === id;
  S.freshId = null;

  if (S.current?.id !== id) {
    if (locks && S.current?.id) locks.release(S.current.id).catch?.(() => {});
    S.lockedElsewhere = false; S.lockHeld = false; S.lockPause = false;
    /* The list carries a preview, not the body, so the pane asks for the one
     * note it is about to show: 0.3 KB and 68 ms measured, instead of every
     * body at boot. A note already fetched this session is answered from
     * memory — `S.fetched` is the set of notes whose body is really here, so a
     * click is a request only the first time. */
    const cached = S.byId?.get(id);
    /* Two conditions, not one: the set says a body was fetched and the map says
     * where it is. Checking only the set is how a preview-only row got handed to
     * the pane as though it were the note — the text disappeared on the second
     * visit and nothing complained. */
    let loaded = cached && S.fetched.has(id) && typeof cached.body === 'string'
      ? cached
      : null;

    if (!loaded) {
      /* Record the fetch so a keystroke that arrives mid-load cannot act on the
       * previously open note. Without this, Alt+Left right after clicking a
       * note in the list outdented whichever note was open before. */
      S.opening = id;
      try {
        loaded = await db.getNote(id);
      } catch (err) {
        S.opening = null;
        toast(friendly(err));
        location.hash = '#/';
        return;
      }
      S.opening = null;
      /* Put the body where the rest of the app looks for a note. Without this,
       * S.byId kept the preview-only row while S.fetched said "its body is
       * here", and the next open of the same note handed the pane an object
       * with no body at all — the text simply vanished after switching away and
       * back. The set and the map have to agree. */
      S.byId.set(id, loaded);
      S.fetched.add(id);
    }
    S.current = loaded;
    /* S.mode is left alone on purpose: if you are reading, clicking the next
     * note in the tree keeps you reading. Only the tabs (or Ctrl+1) leave
     * view, and a note you cannot edit is always read. */
    S.lastSaved = new Date(S.current.updated_at);
  }

  /* A saved selection is a `Range`, and a Range holds the nodes it points into.
   * After the editor's content is replaced the old subtree is detached but not
   * collectable while something still points at it — and this pointed at it for
   * the rest of the session. Dropping it here is what lets the previous note's
   * rendered tree go; the selection is re-saved the moment somebody selects
   * something in the new note. */
  if (S.lastSelection && S.lastSelection.noteId !== id) S.lastSelection = null;

  /* The sanitiser must be in hand *before* the editable surface is painted,
   * because safeEditorHtml cleans synchronously and refuses to guess. It used to
   * be primed at boot, which meant every visitor who only ever saw the sign-in
   * screen paid 36 KB for two CDN libraries and never used one of them. Priming
   * it here costs nothing on the gate and one await — already async — on the
   * first note. */
  await primeSanitizer();

  const editable = canEdit(S.current);

  el.viewNone.hidden = true;
  el.viewNote.hidden = false;
  el.title.value = S.current.title || '';
  paintWrite();
  paintCurrentControls();
  S.lockPause = false;
  paintLock();
  lockTick(false);
  lockStart();

  setMode(editable ? S.mode : 'view', { force: true });
  markListCurrent(id);
  el.list.classList.remove('open');

  /* the assistant writes into the note, so it only exists where writing does */
  showAgent(editable);
  paintAgent();

  if (fresh) {
    el.title.focus();
    el.title.select();
  }
  updateStatus();
}

/* ── the write surface: rich text, or the markdown underneath ───────
 * The note is stored as markdown; the rich surface is one view of it. The
 * second view is the text itself — which is also how you see the hidden
 * formatting, and the only honest way to type the parts the toolbar cannot
 * reach (tables, `::: box`, fences). N and M, not "normal" and "markdown":
 * two letters on one button, and the pressed one is dark. */
function paintWrite() {
  if (!S.current) return;
  const useSrc = !!S.src;
  if (!useSrc) S.marks = false;

  el.editable.hidden = useSrc;
  el.mdSource.hidden = !useSrc;
  el.toolbar.classList.toggle('on-source', useSrc);

  /* one scrollbar per surface: while the markdown is showing, the page column
   * stops scrolling and the text does its own — two nested scrollbars in the
   * same place is a thing you cannot drag with any confidence */
  el.paneWrite.classList.toggle('on-source', useSrc);
  const main = el.editable.closest('.main');
  if (main) {
    main.classList.toggle('on-source', useSrc);
    if (useSrc) main.scrollTop = 0;
  }

  el.src.textContent = useSrc ? 'M' : 'N';
  el.src.setAttribute('aria-pressed', String(useSrc));
  el.src.title = useSrc
    ? 'back to ordinary text (Ctrl+M)'
    : 'the markdown this note is stored as (Ctrl+M)';

  const body = S.current.body || '';
  if (useSrc) {
    const shown = S.marks ? withMarks(body) : body;
    if (el.mdSource.value !== shown) {
      el.mdSource.value = shown;
      /* Assigning .value puts the caret at the end, and focusing then scrolls
       * a long note to its last line. A note opens at its beginning. */
      try { el.mdSource.setSelectionRange(0, 0); } catch { /* older browsers */ }
      el.mdSource.scrollTop = 0;
    }
  } else {
    /* Rendering a long note builds thousands of nodes, and doing it again for a
     * body that is already on screen throws the old ones away for nothing — which
     * is exactly what a click on the open note, or a switch back to the list and
     * return, used to do. The pair is the note and its text: an edit changes the
     * text and still repaints. */
    if (S.renderedNote !== S.current.id || S.renderedBody !== body) {
      el.editable.innerHTML = safeEditorHtml(mdToHtml(body));
      S.renderedNote = S.current.id;
      S.renderedBody = body;
    }
  }
}

/* ── keeping your place across N ↔ M and write ↔ view ───────────────
 * Assigning a textarea's value moves its caret to the end and focusing it
 * scrolls there; rendering the other surface resets the column to the top.
 * On a long note that threw the person from the paragraph they were reading to
 * the last line (write → md) and back to the first line (md → write). The note
 * keeps its place instead: the same share of the scroll and the same share of
 * the text, in both directions. */
function caretRatioIn(root) {
  const total = (root.textContent || '').length;
  if (!total) return 0;
  const sel = window.getSelection();
  if (!sel || !sel.rangeCount || !root.contains(sel.focusNode)) return 0;
  const r = document.createRange();
  r.selectNodeContents(root);
  try { r.setEnd(sel.focusNode, sel.focusOffset); } catch { return 0; }
  return Math.max(0, Math.min(1, r.toString().length / total));
}

function currentScrollBox() {
  if (S.mode === 'write' && S.src) return el.mdSource;
  return el.editable.closest('.main') || document.scrollingElement;
}

function captureView() {
  const box = currentScrollBox();
  const max = Math.max(0, box.scrollHeight - box.clientHeight);
  const ratio = max > 0 ? Math.max(0, Math.min(1, (box.scrollTop || 0) / max)) : 0;
  let caret = 0;
  if (S.mode === 'write') {
    if (S.src) caret = el.mdSource.value.length ? el.mdSource.selectionStart / el.mdSource.value.length : 0;
    else caret = caretRatioIn(el.editable);
  }
  return { ratio, caret: Math.max(0, Math.min(1, caret || 0)) };
}

function placeCaretByRatio(root, ratio) {
  const total = (root.textContent || '').length;
  if (!total) return;
  const want = Math.round(Math.max(0, Math.min(1, ratio || 0)) * total);
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  let seen = 0;
  let node;
  while ((node = walker.nextNode())) {
    const len = node.nodeValue.length;
    if (seen + len >= want) {
      const r = document.createRange();
      r.setStart(node, Math.max(0, Math.min(len, want - seen)));
      r.collapse(true);
      const sel = window.getSelection();
      sel.removeAllRanges();
      sel.addRange(r);
      return;
    }
    seen += len;
  }
}

function restoreView(v) {
  if (!v) return;
  if (S.mode === 'write' && S.src) {
    const md = el.mdSource;
    const pos = Math.round((v.caret || 0) * md.value.length);
    try { md.setSelectionRange(pos, pos); } catch { /* ignore */ }
    md.focus({ preventScroll: true });
    const max = Math.max(0, md.scrollHeight - md.clientHeight);
    md.scrollTop = Math.round((v.ratio || 0) * max);
  } else if (S.mode === 'write') {
    el.editable.focus({ preventScroll: true });
    placeCaretByRatio(el.editable, v.caret || 0);
    const main = el.editable.closest('.main');
    if (main) main.scrollTop = Math.round((v.ratio || 0) * Math.max(0, main.scrollHeight - main.clientHeight));
  } else {
    const main = el.rendered?.closest('.main');
    if (main) main.scrollTop = Math.round((v.ratio || 0) * Math.max(0, main.scrollHeight - main.clientHeight));
  }
}

/* The surface on screen is the truth before we leave it. */
function takeSurface() {
  if (!S.current) return;
  if (S.mode !== 'write') return;
  if (S.src) S.current.body = S.marks
    ? withoutMarks(el.mdSource.value)
    : el.mdSource.value.replace(/\r/g, '');
  else S.current.body = htmlToMd(el.editable);
}

const MARK_SPACE = '\u00b7';
const MARK_LINE = '\u00b6';
const MARK_HARD = '\u00b0';
function withMarks(t) {
  return String(t || '')
    .replace(/\u00a0/g, MARK_HARD)
    .replace(/ /g, MARK_SPACE)
    .replace(/\n/g, MARK_LINE + '\n');
}
function withoutMarks(t) {
  return String(t || '').replace(/\r/g, '')
    .split('\n')
    .map((line) => (line.endsWith(MARK_LINE) ? line.slice(0, -MARK_LINE.length) : line))
    .join('\n')
    .replace(/\u00b7/g, ' ')
    .replace(/\u00b0/g, '\u00a0');
}

function toggleSource() {
  if (!S.current || !canEdit(S.current)) return;
  if (S.mode !== 'write') { setMode('write'); return; }

  const view = captureView();
  takeSurface();
  S.src = !S.src;
  if (!S.src) S.marks = false;
  paintWrite();
  restoreView(view);
  updateStatus();
}

/* ── the edit lock (L) ─────────────────────────────────────────────
 * A short lease in the database: the screen that holds it may write; another
 * screen sees L lit and is read-only. When the holder leaves or unlocks, the
 * other screen refreshes to the saved text instead of overwriting it. */
const locks = db.locksKit ? db.locksKit('vn_notes') : null;

function paintLock() {
  if (!el.lock) return;
  const locked = !!S.lockedElsewhere;
  el.lock.setAttribute('aria-pressed', String(locked || S.lockHeld));
  el.lock.classList.toggle('locked', locked || S.lockHeld);
  el.lock.title = locked ? 'locked on another screen — read only'
    : S.lockHeld ? 'locked here — click to release' : 'edit lock — free';
  el.lock.textContent = locked ? 'L·' : 'L';
  if (S.current) {
    const blocked = locked || (S.lockPause && !S.lockHeld);
    const editable = canEdit(S.current) && !blocked;
    if (el.title) el.title.readOnly = !editable || S.mode !== 'write';
    const surf = S.src ? el.mdSource : el.editable;
    if (surf) surf.contentEditable = S.mode === 'write' && editable ? 'true' : 'false';
    if (el.mdSource) el.mdSource.readOnly = !(S.mode === 'write' && editable);
    for (const tab of el.tabs) if (tab.dataset.mode === 'write') tab.disabled = !editable;
    el.btnChild.disabled = !editable;
  }
}

async function lockTick(force = false) {
  if (!locks || !S.current || !canEdit(S.current) || S.lockPause) return;
  const id = S.current.id;
  try {
    const r = await locks.acquire(id);
    if (S.current?.id !== id || S.lockPause) return;
    const elsewhere = !!r.locked;
    const changed = elsewhere !== S.lockedElsewhere;
    S.lockedElsewhere = elsewhere;
    S.lockHeld = !elsewhere;
    if (elsewhere) {
      if (S.mode === 'write' && S.dirty === false) { /* stay open, read only */ }
      if (changed) toast('this note is locked on another screen — read only');
    } else if (force || changed) {
      await reloadIfNewer(id);
    }
    paintLock();
    updateStatus();
  } catch { /* sign-in/wake races are harmless; next tick retries */ }
}

async function reloadIfNewer(id) {
  if (!S.current || S.current.id !== id) return;
  try {
    const fresh = await db.getNote(id);
    const old = S.current.updated_at || '';
    if ((fresh.updated_at || '') <= old) return;
    if (S.dirty) { /* the newer saved copy wins; tell, don't silently mix */
      toast('a newer copy was saved elsewhere — reloaded it');
    }
    S.current = fresh;
    S.byId.set(id, fresh);
    S.fetched.add(id);
    S.dirty = false;
    S.lastSaved = new Date(fresh.updated_at);
    el.title.value = fresh.title || '';
    paintWrite();
    paintCurrentControls();
    paintList();
    paintLock();
    updateStatus();
  } catch { /* offline */ }
}

function lockStop() {
  clearInterval(S.lockTimer);
  S.lockTimer = null;
  if (locks && S.current?.id) locks.release(S.current.id).catch?.(() => {});
}

function lockStart() {
  lockStop();
  if (!locks || !S.current || !canEdit(S.current)) { paintLock(); return; }
  if (S.lockPause) { paintLock(); return; }
  lockTick(false);
  S.lockTimer = setInterval(() => { if (!document.hidden) lockTick(false); }, 10000);
}

/* Clicks queue behind each other: a release RPC still in flight must finish
 * before the next click decides to acquire, or a fast double-press released
 * twice instead of releasing and locking again. */
let lockChain = Promise.resolve();
function toggleLock() {
  lockChain = lockChain.catch(() => {}).then(doToggleLock);
  return lockChain;
}

async function doToggleLock() {
  if (!S.current || !canEdit(S.current) || !locks) return;
  if (S.lockedElsewhere) { await lockTick(true); return; }
  if (S.lockHeld) {
    S.lockPause = true;
    clearInterval(S.lockTimer); S.lockTimer = null;
    await locks.release(S.current.id);
    S.lockHeld = false;
    toast('lock released — this screen is read only until you press L again');
  } else {
    S.lockPause = false;
    await lockTick(true);
    if (!S.lockedElsewhere) lockStart();
  }
  paintLock();
  updateStatus();
}

/* ── modes ────────────────────────────────────────────────────────── */

function setMode(mode, opts = {}) {
  if (!S.current) return;
  if (!canEdit(S.current)) mode = 'view';
  if (!MODES.includes(mode)) mode = 'write';

  if (mode === S.mode && !opts.force) return;

  const keep = opts.force ? null : captureView();

  /* leaving write: make sure the markdown is current */
  if (S.mode === 'write' && S.dirty) scheduleSave();

  S.mode = mode;

  for (const t of el.tabs) {
    t.setAttribute('aria-selected', String(t.dataset.mode === mode));
  }

  el.paneWrite.hidden = mode !== 'write';
  el.paneView.hidden = mode !== 'view';
  /* a reader is not an editor: in the view tab the title is read-only too */
  paintLock();

  if (mode === 'write') {
    paintWrite();
    if (keep) restoreView(keep);
    else (S.src ? el.mdSource : el.editable).focus({ preventScroll: true });
  } else {
    const painted = paintView(S.current);
    /* the renderer is async; put the column back once the markdown is there */
    if (keep) void painted.then(() => restoreView(keep));
  }

  updateStatus();
}

/* ── editing ──────────────────────────────────────────────────────── */

function runCommand(cmd, arg) {
  if (!canEdit(S.current) || S.mode !== 'write') return;
  el.editable.focus();
  if (cmd === 'createLink') {
    const url = prompt('link url', 'https://');
    if (!url) return;
    document.execCommand('createLink', false, url);
  } else if (cmd === 'formatBlock' && arg === 'h2') {
    toggleHeading();
    return;
  } else if (cmd === 'formatBlock' && arg === 'pre') {
    toggleCode();
    return;                     // toggleCode decides whether this makes or unmakes one
  } else if (cmd === 'formatBlock') {
    document.execCommand('formatBlock', false, arg);
  } else if (cmd === 'box') {
    wrapInBox(el.editable);
  } else {
    document.execCommand(cmd);
  }
  onEdit();
}

/* A code block is a box you can leave again: the toolbar button toggles, and a
 * "text" button sits inside the block itself for anyone who never found the
 * toolbar. Both end at the same place — the words survive, the box does not. */
function selectedBlock() {
  const sel = window.getSelection();
  let node = sel?.anchorNode || null;
  if (node && node.nodeType === 3) node = node.parentElement;
  return node?.closest?.('.blk-code, pre') || null;
}

function uncodeBlock(block) {
  if (!block) return;
  const text = (block.querySelector('pre') || block).textContent.replace(/\n$/, '');
  const lines = text.split('\n');
  const holders = lines.map((line) => {
    const p = document.createElement('p');
    if (line) p.textContent = line; else p.innerHTML = '<br>';
    return p;
  });
  block.replaceWith(...(holders.length ? holders : [document.createElement('p')]));
  el.editable.focus();
  onEdit();
}

/* Never entered: a heading you cannot leave is a trap, and the browser's
 * formatBlock has no "back to paragraph" gesture of its own. */
function blockTagAtCaret() {
  const sel = window.getSelection();
  let node = sel?.anchorNode || null;
  if (node && node.nodeType === 3) node = node.parentElement;
  const block = node?.closest?.('h1, h2, h3, h4, p, blockquote, li, div');
  return (block?.tagName || 'p').toLowerCase();
}

function toggleHeading() {
  /* a heading inside a code block would be a bug you cannot see */
  const sel = window.getSelection();
  let node = sel?.anchorNode || null;
  if (node && node.nodeType === 3) node = node.parentElement;
  if (node?.closest?.('.blk-code')) return;
  const tag = blockTagAtCaret();
  document.execCommand('formatBlock', false, /^h[1-4]$/.test(tag) ? 'p' : 'h2');
  onEdit();
}

function toggleCode() {
  const block = selectedBlock();
  if (block) { uncodeBlock(block); return; }
  document.execCommand('formatBlock', false, 'pre');
  onEdit();
}

/* The row the tree draws carries `preview`, and the server keeps that column in
 * step with `body` itself. While typing, the local row has to keep up too, or the
 * forty characters under the title go stale until the next reload. */
function keepPreviewInStep(row, body) {
  if (!row) return;
  row.preview = String(body ?? '').slice(0, 200);
}

function afterEdit() {
  S.dirty = true;

  const row = S.notes.find((n) => n.id === S.current.id);
  if (row) {
    row.title = S.current.title;
    row.body = S.current.body;
    keepPreviewInStep(row, S.current.body);
    S.fetched.add(row.id);       // the body is here now, so a click needs no fetch
    paintList();
  }

  scheduleSave();
  updateStatus();
}

function onEdit() {
  if (!canEdit(S.current) || S.mode !== 'write') return;

  S.current.title = el.title.value;
  if (S.mode === 'write' && !S.src) S.current.body = htmlToMd(el.editable);

  afterEdit();
}

/* typing in the markdown view: the body is the text, marks stripped */
function onSourceEdit() {
  if (!canEdit(S.current) || S.mode !== 'write') return;
  const text = el.mdSource.value;
  S.current.body = S.marks ? withoutMarks(text) : text.replace(/\r/g, '');
  afterEdit();
}

/* Guards against a slow render overwriting a newer one when the user moves
 * between notes quickly. */
let paintToken = 0;

async function paintView(note) {
  const token = ++paintToken;
  try {
    await renderMd(note.body || '', el.rendered);
    if (token !== paintToken) return;
    updateStatus();
  } catch (err) {
    el.rendered.textContent = 'could not render: ' + friendly(err);
  }
}

/* ── autosave ─────────────────────────────────────────────────────── */

window.addEventListener('focus', () => { if (S.current) lockTick(true); });
document.addEventListener('visibilitychange', () => { if (!document.hidden && S.current) lockTick(true); });
window.addEventListener('pagehide', () => { if (locks && S.current?.id) locks.release(S.current.id).catch?.(() => {}); });

function scheduleSave() {
  clearTimeout(S.saveTimer);
  S.saveTimer = setTimeout(flush, 800);       // R6: 800 ms, no button
}

/* One writer, one queue: two writes to the same note must land in the order
 * they were made, not in the order the network happened to answer. */
let writeQueue = Promise.resolve();

function writeNote(id, title, body) {
  const run = writeQueue.catch(() => {}).then(async () => {
    const rowAt = S.notes.find((n) => n.id === id) || (S.current?.id === id ? S.current : null);
    let saved;
    try {
      saved = await db.updateNote(id, { title, body }, rowAt?.updated_at);
    } catch (err) {
      if (err.code === 'STALE') {
        if (S.current?.id === id) {
          S.dirty = false;
          await reloadIfNewer(id);
          const fresh = S.current;
          if (fresh && (!fresh.updated_at || fresh.updated_at <= (rowAt?.updated_at || ''))) {
            const again = await db.getNote(id);
            S.current = again; S.byId.set(id, again);
            el.title.value = again.title || '';
            paintWrite(); paintCurrentControls(); paintList();
          }
          toast('this note changed somewhere else — reloaded the saved copy');
        }
        throw err;
      }
      throw err;
    }
    const row = S.notes.find((n) => n.id === id);
    if (row) {
      row.title = title;
      row.body = body;
      keepPreviewInStep(row, body);
      row.updated_at = saved.updated_at;
    }
    if (S.current?.id === id) S.lastSaved = new Date(saved.updated_at);
    return saved;
  });
  writeQueue = run;
  return run;
}

/* Leaving a note must not wait for its own save. The body is already in
 * S.current (onEdit keeps it current on every keystroke), so the write can be
 * handed to the database and forgotten, and the next note opened at once.
 * Errors are still spoken, on the note that is now open, because a save that
 * failed silently is worse than one that blocked a click. */
function saveBehind() {
  clearTimeout(S.saveTimer);
  const note = S.current;
  if (!note || !S.dirty) return;

  const id = note.id;
  const title = note.title;
  const body = note.body;
  S.dirty = false;

  writeNote(id, title, body).catch((err) => {
    /* The words are not lost because the write failed: they are put back where
     * the next save will find them. Telling somebody the save failed without
     * keeping the text would be the worse half of the same mistake. */
    const row = S.notes.find((n) => n.id === id);
    if (row) { row.title = title; row.body = body; }
    if (S.current?.id === id) { S.current.title = title; S.current.body = body; S.dirty = true; }
    updateStatus(friendly(err));
  });
}

async function flush() {
  clearTimeout(S.saveTimer);
  if (!S.current) return;

  /* If a save is already in flight, queue another and wait for the chain to
   * finish. Returning immediately here was a real bug: callers that await
   * flush() (creating a child note, signing out) then read the database
   * before the write landed and saw the previous title. */
  if (S.saving) {
    S.saveAgain = true;
    await S.inFlight;
    return;
  }

  if (!S.dirty) return;

  S.saving = true;
  S.saveAgain = false;

  const id = S.current.id;
  const title = S.current.title;
  const body = S.current.body;

  S.inFlight = (async () => {
    try {
      await writeNote(id, title, body);

      if (S.current?.id === id
          && S.current.title === title && S.current.body === body) S.dirty = false;

      const row = S.notes.find((n) => n.id === id);
      if (row) {
        paintList();
        markListCurrent(id);
      }
    } catch (err) {
      updateStatus(friendly(err));
    }
  })();

  await S.inFlight;

  S.saving = false;
  updateStatus();

  /* A keystroke arrived while writing: write again before resolving, so an
   * awaiting caller sees the final state. */
  if (S.saveAgain && S.dirty) await flush();
}

/* What the open note lets this viewer do: delete only when it is theirs, share
 * when it is theirs or when a grant reaches it, edit only with the role. It is
 * called both when a note opens and after the tree's shares arrive, because a
 * deep link can open a shared note before `listShares` has returned — and then
 * `myGrant` knows nothing and the one button that lets the person unshare it
 * stays hidden for the whole visit. */
function paintCurrentControls() {
  const note = S.current;
  if (!note) return;
  const inBin = !!note.deleted_at || isBinnedShare(note);
  const owned = note.user_id === myId();
  const editable = canEdit(note);
  el.title.readOnly = !editable || S.mode !== 'write';
  el.btnDel.textContent = inBin ? 'restore' : 'delete';
  el.btnDel.classList.toggle('restore', inBin);
  el.btnDel.hidden = !owned;         // not yours to bin
  /* An addressee cannot share this onward, but they can stop being an addressee:
   * a door that only opens one way is not a door. */
  el.btnShare.hidden = inBin || (!owned && !myGrant(note));
  el.btnChild.disabled = !editable;
  for (const tab of el.tabs) tab.disabled = !editable;
  paintLock();
  paintTone();
}

/* the colour of the header is the same answer the list gives */
function paintTone() {
  const tone = S.current ? noteTone(S.current) : null;
  if (tone) el.viewNote.dataset.tone = tone;
  else delete el.viewNote.dataset.tone;
  updateStatus();
}

function updateStatus(err) {
  document.title = (S.dirty ? '● ' : '') + 'vpl';

  if (err) { el.noteStatus.textContent = err; return; }
  if (!S.current) { el.noteStatus.textContent = ''; return; }

  const bits = [];
  paintVisibility(S.current);
  if (S.current.deleted_at || isBinnedShare(S.current)) bits.push('in the recycle bin');
  else if (roleOf(S.current) === 'view') bits.push('read only');
  else if (roleOf(S.current) === 'edit') bits.push('shared · ' + S.mode);
  else bits.push(S.mode);
  if (S.lastSaved) bits.push(timeAgo(S.lastSaved));
  if (S.lockedElsewhere) bits.push('locked elsewhere');
  else if (S.lockHeld) bits.push('locked here');
  el.noteStatus.textContent = bits.join(' · ');
}

/* ── delete and restore ─────────────────────────────────────────────
 * One implementation each, shared by the button and by drag and drop, so the
 * two paths cannot drift apart. */

/* A folder is a thing, not a header: binning it takes what is inside with it,
 * and restoring it brings them back together.
 *
 * Before this, binning a parent left its children alive with a parent_id
 * pointing at something that was no longer in the tree — and the tree, finding
 * no parent for a child, drew it at the top level. So deleting one folder
 * "promoted" everything inside it into the root, where it had to be dragged
 * back one note at a time. */
function subtreeIds(root) {
  const out = [root.id];
  const byParent = new Map();
  for (const n of [...S.notes, ...S.trash]) {
    const p = n.parent_id || null;
    if (!byParent.has(p)) byParent.set(p, []);
    byParent.get(p).push(n);
  }
  const walk = (id) => {
    for (const k of byParent.get(id) || []) { out.push(k.id); walk(k.id); }
  };
  walk(root.id);
  return out;
}

async function binNote(note) {
  if (S.dirty) await flush();

  try {
    if (note.user_id !== myId()) {
      const grant = myGrant(note);
      if (!grant) { toast('this note is not yours to remove.'); return false; }
      await db.binShare(grant.note_id, true);
      grant.binned_at = new Date().toISOString();
      indexShares();
      if (S.current && isBinnedShare(S.current)) {
        S.current = null;
        S.dirty = false;
        location.hash = '#/';
      }
      await refreshLists();
      toast('moved to your recycle bin — it stays theirs.');
      return true;
    }

    const ids = subtreeIds(note);
    await db.updateNotes(ids, { deleted_at: new Date().toISOString() });

    /* the note on screen may be the folder or anything inside it */
    if (S.current && ids.includes(S.current.id)) {
      S.current = null;
      S.dirty = false;
      location.hash = '#/';
    }

    await refreshLists();
    toast(ids.length > 1
      ? 'moved to the recycle bin with the ' + (ids.length - 1) + (ids.length === 2 ? ' note inside.' : ' notes inside.')
      : 'moved to the recycle bin.');
    return true;
  } catch (err) {
    toast(friendly(err));
    return false;
  }
}

async function restoreNote(note) {
  try {
    if (note.user_id !== myId()) {
      const mine = myEmail();
      const grant = S.shares.find((g) => g.note_id === note.id && g.email
        && g.email.toLowerCase() === mine);
      if (!grant) { toast('that is not yours to restore.'); return false; }
      await db.binShare(note.id, false);
      grant.binned_at = null;
      indexShares();
      await refreshLists();
      toast('back in your notes.');
      return true;
    }

    const ids = subtreeIds(note);
    const saved = await db.updateNote(note.id, { deleted_at: null });
    /* what came out with it goes back with it */
    if (ids.length > 1) await db.updateNotes(ids.filter((x) => x !== note.id), { deleted_at: null });
    const wasOpen = S.current?.id === note.id;
    if (wasOpen) S.current = saved;

    await refreshLists();

    if (wasOpen) {
      /* the editor was read-only while binned — give it back, title included */
      el.title.readOnly = false;
      el.btnDel.textContent = 'delete';
      el.btnDel.classList.remove('restore');
      el.btnChild.disabled = false;
      for (const tab of el.tabs) tab.disabled = false;
      setMode('write', { force: true });
    }

    toast('restored.');
    return true;
  } catch (err) {
    toast(friendly(err));
    return false;
  }
}

async function trashCurrent() {
  if (!S.current) return;
  if (S.current.user_id !== myId()) return toast('this note is not yours to delete.');
  if (S.current.deleted_at) await restoreNote(S.current);
  else await binNote(S.current);
  el.list.classList.remove('open');
}

/* ── out of the bin, for good ───────────────────────────────────────
 * Binning is undoable and stays a single click. Leaving the bin is not: it
 * asks and it names what it will take.
 *
 * A folder is a thing, not a header, in both directions: deleting it for good
 * takes the notes under it too, the way binning took them in. The database
 * still sets `parent_id = null` on delete (a foreign key cannot bin or restore
 * anything), so the subtree is gathered here, from what the bin already shows,
 * and removed in one call — otherwise the children would be left alone and
 * would climb to the top level, which is what "it promoted them" was. */
let purgeTarget = null;

function closeNote() {
  S.current = null;
  S.dirty = false;
  location.hash = '#/';
  el.viewNote.hidden = true;
  el.viewNone.hidden = false;
  document.title = 'vpl';
  markListCurrent(null);
}

function askPurge(what) {
  purgeTarget = what;

  if (what === 'all') {
    const n = S.trash.length;
    if (!n) return;
    el.purgeTitle.textContent = 'do you really want to empty all?';
    el.purgeText.textContent = n + (n === 1 ? ' note leaves' : ' notes leave')
      + ' the recycle bin for good, with everything you wrote in ' + (n === 1 ? 'it' : 'them')
      + ', and everything that sits under them goes with them. there is no undo.';
    el.purgeGo.textContent = 'yes, empty it';
  } else {
    const note = S.trash.find((x) => x.id === what);
    if (!note) return;
    if (note._shared) {
      el.purgeTitle.textContent = 'remove the link to “' + (note.title?.trim() || 'untitled') + '” for good?';
      el.purgeText.textContent = 'it leaves your recycle bin and you can no longer open it. it stays theirs — nothing they wrote is deleted. there is no undo.';
      el.purgeGo.textContent = 'remove the link';
      el.purge.showModal();
      return;
    }
    const kids = subtreeIds(note).length - 1;
    el.purgeTitle.textContent = 'delete “' + (note.title?.trim() || 'untitled') + '” for good?';
    el.purgeText.textContent = 'it leaves the recycle bin and is gone — no undo.'
      + (kids
        ? ' the ' + kids + (kids === 1 ? ' note under it goes' : ' notes under it go') + ' with it.'
        : '');
    el.purgeGo.textContent = 'delete for good';
  }

  el.purge.showModal();
}

async function doPurge() {
  const what = purgeTarget;
  purgeTarget = null;
  el.purge.close();

  try {
    if (what === 'all') {
      const own = S.trash.filter((n) => !n._shared && n.user_id === myId());
      const shared = S.trash.filter((n) => n._shared);
      const gone = new Set(own.map((n) => n.id));
      if (own.length) await db.purgeNotes([...gone]);
      const goneGrants = new Set();
      for (const n of shared) {
        const grant = S.shares.find((g) => g.note_id === n.id && g.email
          && g.email.toLowerCase() === myEmail());
        if (!grant) continue;
        await db.removeShare(grant.id);
        goneGrants.add(grant.id);
        gone.add(n.id);
      }
      if (goneGrants.size) {
        S.shares = S.shares.filter((g) => !goneGrants.has(g.id));
        indexShares();
      }
      for (const n of S.trash) {
        if (n.parent_id && gone.has(n.parent_id)) n.parent_id = null;
      }
      S.trash = S.trash.filter((n) => !gone.has(n.id));
      if (S.current && gone.has(S.current.id)) closeNote();
      else if (S.current && gone.has(S.current.parent_id)) { S.current.parent_id = null; S.current = S.byId.get(S.current.id) || S.current; }
      toast('the recycle bin is empty.');
    } else {
      const note = S.trash.find((n) => n.id === what);
      if (note && note._shared) {
        const grant = S.shares.find((g) => g.note_id === note.id && g.email
          && g.email.toLowerCase() === myEmail());
        if (!grant) throw new Error('that is not yours to remove');
        await db.removeShare(grant.id);
        S.shares = S.shares.filter((g) => g.id !== grant.id);
        indexShares();
        S.trash = S.trash.filter((n) => n.id !== note.id);
        if (S.current && S.current.id === note.id) closeNote();
        toast('the link is gone — it stays theirs.');
        paintList();
        if (S.current) updateStatus();
        return;
      }
      const ids = subtreeIds(note);
      const gone = new Set(ids);
      await db.purgeNotes(ids);
      /* anything whose parent is gone and which is NOT in this subtree (a note
       * shared in from somewhere else) still climbs, as the database says */
      for (const n of S.trash) if (n.parent_id && gone.has(n.parent_id) && !gone.has(n.id)) n.parent_id = null;
      S.trash = S.trash.filter((n) => !gone.has(n.id));
      if (S.current && gone.has(S.current.id)) closeNote();
      else if (S.current?.parent_id && gone.has(S.current.parent_id)) S.current.parent_id = null;
      if (note) toast('“' + (note.title?.trim() || 'untitled') + '” is gone for good'
        + (ids.length > 1 ? ' with the ' + (ids.length - 1) + (ids.length === 2 ? ' note under it.' : ' notes under it.') : '.'));
    }
  } catch (err) {
    toast(friendly(err));
  }

  paintList();
  if (S.current) updateStatus();
}

/* ── share ──────────────────────────────────────────────────────────
 * One link covers a note and its subtree. Two kinds of grant, both in
 * note_shares: a public code (read-only, no account) or an email + role.
 * Only the owner of the note sees this dialog at all. */

function shareUrl(code) {
  return location.origin + '/s/' + code;
}

function noteShares(noteId) {
  return S.shares.filter((g) => g.note_id === noteId);
}

function shareMsg(msg) { lineMsg(el.shareMsg, msg || ''); }

/* The grant that gives me this note, if it is somebody else's. A note is
 * reached through the nearest grant on it or on an ancestor, which is exactly
 * what roleOf walks — so the same walk finds the row I am allowed to give back. */
function myGrant(note) {
  if (!note) return null;
  const mine = myEmail();
  if (!mine) return null;
  let cur = note, guard = 0;
  while (cur && guard++ < 64) {
    const g = S.shares.find((x) => x.note_id === cur.id && x.email
      && !x.pending && x.email.toLowerCase() === mine);
    if (g) return g;
    cur = cur.parent_id ? S.byId?.get(cur.parent_id) : null;
  }
  return null;
}

function openShare() {
  const note = S.current;
  if (!note) return;
  const owned = note.user_id === myId();
  const grant = owned ? null : myGrant(note);
  /* TEAM-02: an edit grant carries the right to invite further people; a view
   * grant carries only the leave control; a stranger gets no dialog at all. */
  const canShare = owned || grant?.role === 'edit';
  if (!canShare && !grant) return;

  el.shareFor.textContent = note.title?.trim() || 'untitled';
  el.shareOwnerLink.hidden = !canShare;
  el.shareOwnerPeople.hidden = !canShare;
  el.shareLeave.hidden = owned;
  el.shareCancel.hidden = false;
  shareMsg('');
  whoHint('');
  leaveMsg('');
  if (canShare) paintShare();
  if (!owned) paintLeave(grant);
  el.share.showModal();
}

function leaveMsg(msg) { lineMsg(el.shareLeaveMsg, msg || ''); }

/* The recipient's half of the dialog: what was given, and the one thing that is
 * theirs to do with it. */
function paintLeave(grant) {
  el.shareLeaveRole.textContent = grant.role === 'edit' ? 'can write' : 'can read';
  el.shareLeaveGo.disabled = false;
  el.shareLeaveGo.hidden = false;
}

function replaceShare(row) {
  const i = S.shares.findIndex((x) => x.id === row.id);
  if (i === -1) S.shares.push(row);
  else S.shares[i] = row;
  indexShares();
}

function paintShare() {
  if (!S.current) return;
  const owned = S.current.user_id === myId();
  const grants = noteShares(S.current.id);
  const pub = grants.find((g) => g.code);
  const people = grants.filter((g) => g.email);

  el.shareLink.value = pub ? shareUrl(pub.code) : '';
  el.shareMake.hidden = !!pub;
  el.shareCopy.disabled = !pub;
  el.shareRenew.hidden = !pub;
  el.shareOff.hidden = !pub;

  /* the addresses you have shared with before, offered as you type. Sharing is
   * an address you must remember exactly, and remembering '@vpl.local' or not
   * is the difference between reaching somebody and reaching nobody. */
  const known = [...new Set(grants.filter((g) => g.email)
    .map((g) => g.email.toLowerCase()))].sort((a, b) => a.localeCompare(b));
  const dl = $('share-people');
  if (dl) {
    dl.innerHTML = '';
    for (const e of known) {
      const o = document.createElement('option');
      o.value = e;
      dl.append(o);
    }
  }

  el.shareList.innerHTML = '';
  if (!people.length) {
    const li = document.createElement('li');
    li.className = 'share-empty muted';
    li.textContent = 'nobody yet.';
    el.shareList.append(li);
  }

  for (const g of people) {
    const li = document.createElement('li');
    li.className = 'share-person';

    const who = document.createElement('span');
    who.className = 'share-who';
    who.textContent = g.email;
    who.title = g.email;

    /* TEAM-02: one line per grant names who made it. A grantor who no longer
     * holds edit on this note is marked rather than silently looking active. */
    if (g.granted_by || g.granted_by_email) {
      const by = document.createElement('span');
      by.className = 'share-by muted';
      const self = g.granted_by === myId();
      const ownerMade = g.granted_by && g.granted_by === g.owner_id;
      const label = self ? 'you' : (g.granted_by_email || 'someone');
      const active = ownerMade || self || grants.some((x) => x.granted_by_email
        && g.granted_by_email && x.granted_by_email.toLowerCase() === g.granted_by_email.toLowerCase() && x.role === 'edit');
      by.textContent = ' · granted by ' + label + (label !== 'you' && !active ? ' (no longer has access)' : '');
      who.append(by);
    }

    if (g.pending) {
      const wait = document.createElement('span');
      wait.className = 'share-wait';
      wait.textContent = 'waiting';
      wait.title = 'no account with this address yet — it grants nothing until allowed';
      who.append(wait);
    }

    const canManage = owned || g.granted_by === myId();
    const role = document.createElement('select');
    role.className = 'share-role';
    role.disabled = !canManage;
    role.setAttribute('aria-label', 'permission for ' + g.email);
    for (const [value, label] of [['view', 'can read'], ['edit', 'can write']]) {
      const o = document.createElement('option');
      o.value = value;
      o.textContent = label;
      if (value === g.role) o.selected = true;
      role.append(o);
    }
    role.addEventListener('change', async () => {
      try {
        replaceShare(await db.setShareRole(g.id, role.value));
        paintList();
        paintTone();
        shareMsg('permission changed.');
      } catch (err) {
        shareMsg(friendly(err));
        paintShare();
      }
    });

    /* who is that address? an account with a name answers, and the answer is
     * the whole difference between "shared" and "shared with the right person" */
    if (!g.pending && g.email) {
      db.accountHint(g.email).then((hint) => {
        if (!hint?.found || !hint.name) return;
        const name = document.createElement('span');
        name.className = 'share-name';
        name.textContent = hint.name;
        who.append(' ', name);
      }).catch(() => { /* a name is a kindness, not a requirement */ });
    }

    const rm = document.createElement('button');
    rm.type = 'button';
    rm.className = 'ghost danger share-remove';
    rm.textContent = '×';
    rm.title = 'stop sharing with ' + g.email;
    rm.setAttribute('aria-label', 'stop sharing with ' + g.email);
    rm.addEventListener('click', async () => {
      try {
        await db.removeShare(g.id);
        S.shares = S.shares.filter((x) => x.id !== g.id);
        indexShares();
        paintShare();
        paintList();
        paintTone();
        shareMsg('removed.');
      } catch (err) {
        shareMsg(friendly(err));
      }
    });

    /* a waiting invitation gets one extra control: let them in, by hand */
    if (g.pending) {
      const allow = document.createElement('button');
      allow.type = 'button';
      allow.className = 'ghost share-allow';
      allow.textContent = 'allow';
      allow.title = 'they have signed up — let them in';
      allow.hidden = !canManage;
      allow.addEventListener('click', async () => {
        allow.disabled = true;
        try {
          if (!(await db.accountExists(g.email))) {
            shareMsg('nobody has signed up with ' + g.email + ' yet.');
            allow.disabled = false;
            return;
          }
          replaceShare(await db.allowShare(g.id));
          paintShare();
          paintList();
          paintTone();
          shareMsg(g.email + ' can open it now.');
        } catch (err) {
          allow.disabled = false;
          shareMsg(friendly(err));
        }
      });
      if (canManage) li.append(who, role, allow, rm);
      else li.append(who, role, allow);
    } else {
      if (canManage) li.append(who, role, rm);
      else li.append(who, role);
    }
    el.shareList.append(li);
  }
}

/* Making a public link is a deliberate click, not a side effect of ticking a
 * box: this chapter can be read by anyone with the address the moment the code
 * exists. */
async function makePublicLink() {
  const note = S.current;
  if (!note) return;
  if (noteShares(note.id).some((g) => g.code)) return;
  el.shareMake.disabled = true;
  try {
    replaceShare(await db.addPublicLink(note.id));
    paintShare();
    paintList();
    paintTone();
    const url = el.shareLink.value || '';
    let copied = false;
    if (url) copied = await copyText(url);
    el.shareMake.textContent = copied ? 'copied' : 'make link';
    shareMsg(copied
      ? 'the link is live and copied — anyone who has it can read this chapter.'
      : 'the link is live. anyone who has it can read this chapter.');
  } catch (err) {
    shareMsg(friendly(err));
  } finally {
    el.shareMake.disabled = false;
  }
}

async function turnOffPublicLink() {
  const note = S.current;
  if (!note) return;
  const pub = noteShares(note.id).find((g) => g.code);
  if (!pub) return;
  try {
    await db.removeShare(pub.id);
    S.shares = S.shares.filter((x) => x.id !== pub.id);
    indexShares();
    paintShare();
    paintList();
    paintTone();
    shareMsg('the link is dead.');
  } catch (err) {
    shareMsg(friendly(err));
  }
}

/* Removing a shared note from your list is reversible: the grant addressed to
 * you waits in your recycle bin (its `binned_at` is set by the database for your
 * own email only). The link is removed for good only from the bin, and even then
 * only your access goes — the note stays its owner's. */
async function leaveShare() {
  const note = S.current;
  if (!note) return;
  const grant = myGrant(note);
  if (!grant) return;

  el.shareLeaveGo.disabled = true;
  try {
    await db.binShare(grant.note_id, true);
    grant.binned_at = new Date().toISOString();
    indexShares();
    await refreshLists();

    el.share.close();
    /* The note is no longer in your tree; fall back to the parent if that is
     * still readable, else to no note. */
    const parent = note.parent_id ? S.byId.get(note.parent_id) : null;
    if (parent && roleOf(parent) && !isBinnedShare(parent)) location.hash = '#/n/' + parent.id;
    else location.hash = '';
    el.shareLeaveGo.disabled = false;
    paintList();
    toast('moved to your recycle bin — it stays theirs.');
  } catch (err) {
    el.shareLeaveGo.disabled = false;
    leaveMsg(friendly(err));
  }
}

async function addPerson() {
  const note = S.current;
  if (!note) return;

  /* A bare name is accepted here exactly as it is at the gate: this app's own
   * accounts live at @vpl.local, so "ana" and "ana@vpl.local" are one person.
   * Any other address has to be the real thing. */
  const email = toAuthEmail(el.shareEmail.value);
  const role = el.shareRole.value;
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) return shareMsg('that is not an email address.');

  try {
    /* A grant is an address, and whoever signs up with that address receives the
     * note. If the account exists, the grant is immediate; if not, it waits and
     * grants nothing, and the owner allows it by hand once they sign up. Either
     * way no address can be guessed into a working grant. */
    const known = await db.accountExists(email);
    const existing = noteShares(note.id).find((g) => g.email === email);

    if (existing?.pending && known) {
      replaceShare(await db.allowShare(existing.id));
      replaceShare(await db.setShareRole(existing.id, role));
      shareMsg('allowed — they can open it now.');
    } else if (existing?.pending) {
      return shareMsg('still waiting: nobody has signed up with that address yet.');
    } else if (existing) {
      replaceShare(await db.setShareRole(existing.id, role));
      shareMsg('already shared — the permission was changed.');
    } else {
      replaceShare(await db.addEmailShare(note.id, email, role, !known));
      shareMsg(known
        ? 'shared with ' + email + '.'
        : 'waiting: ' + email + ' has no account yet. it grants nothing until you allow it.');
    }
    el.shareEmail.value = '';
    paintShare();
    paintList();
    paintTone();
  } catch (err) {
    shareMsg(friendly(err));
  }
}

/* A link that leaked is replaced, not just switched off and on: the old row is
 * deleted, so the old URL is dead the moment this returns. */
async function renewPublicLink() {
  const note = S.current;
  if (!note) return;
  const pub = noteShares(note.id).find((g) => g.code);
  if (!pub) return;

  try {
    await db.removeShare(pub.id);
    S.shares = S.shares.filter((x) => x.id !== pub.id);
    indexShares();
    replaceShare(await db.addPublicLink(note.id));
    paintShare();
    paintList();
    paintTone();
    shareMsg('new link. the old one is dead.');
  } catch (err) {
    shareMsg(friendly(err));
  }
}

/* The clipboard API needs a secure origin; over a bare LAN address it is not
 * there at all. The old selection trick still works, so try the modern call and
 * fall back to it rather than telling the user to press Ctrl+C. */
async function copyText(text) {
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {}

  const ta = document.createElement('textarea');
  ta.value = text;
  ta.setAttribute('readonly', '');
  ta.style.position = 'fixed';
  ta.style.top = '-1000px';
  document.body.append(ta);
  ta.select();
  let ok = false;
  try { ok = document.execCommand('copy'); } catch {}
  ta.remove();
  return ok;
}

async function copyPublicLink() {
  if (await copyText(el.shareLink.value)) shareMsg('link copied.');
  else { el.shareLink.select(); shareMsg('press Ctrl+C to copy.'); }
}

/* ── the public reader ──────────────────────────────────────────────
 * /s/<code> opens one shared subtree with no account, no list and no editor.
 * Production answers that address at the edge with the whole document; locally
 * the dev server hands back the app and this same reader draws it. The old
 * #/s/<code> fragment still works, because links sent before this change are
 * in chats and mailboxes already. The database decides what comes back; this
 * only draws it. */

function pathShare() {
  const m = location.pathname.match(/^\/s\/([A-Za-z0-9]{4,64})(?:\/([0-9a-f-]{36}))?\/?$/i);
  return m ? { code: m[1], noteId: m[2] || null } : null;
}

function hashShare(hash = location.hash) {
  const m = String(hash || '').match(/^#\/s\/([A-Za-z0-9]{4,64})(?:\/([0-9a-f-]{36}))?$/i);
  return m ? { code: m[1], noteId: m[2] || null } : null;
}

function shareTarget() {
  return pathShare() || hashShare();
}

function isShareRoute(hash = location.hash) {
  return !!(pathShare() || hashShare(hash));
}

let readerToken = 0;
/* what the reader is looking at, kept so the two transfer buttons work without
 * another round trip: the code, the subtree, and the chapter on screen */
const readerNow = { code: '', rows: [], rootId: null, noteId: null };

function readerSay(msg) {
  el.readerNav.innerHTML = '';
  el.readerTitle.textContent = '';
  el.readerMd.textContent = msg;
}

async function showShare(code, noteId) {
  const token = ++readerToken;

  el.gate.hidden = true;
  el.app.hidden = true;
  el.reader.hidden = false;
  paintThemeButtons();
  el.readerHome.hidden = !S.session;
  el.readerNav.innerHTML = '';
  el.readerTitle.textContent = '';
  el.readerMd.textContent = 'loading…';

  try {
    const share = await db.getShareByCode(code);
    if (token !== readerToken) return;
    if (!share) return readerSay('this link is not live.');

    /* the code is the capability: the database answers with this subtree and
     * nothing else, so a signed-in reader cannot list what is not theirs */
    const rows = await db.readShare(code);
    if (token !== readerToken) return;
    if (!rows.length) return readerSay('this link is not live.');

    const byId = new Map(rows.map((n) => [n.id, n]));
    const root = byId.get(share.note_id) || rows[0];

    readerNow.code = code;
    readerNow.rows = rows;
    readerNow.rootId = root.id;
    el.readerOwn.hidden = !S.session;

    paintReaderNav(code, rows);
    await drawReaderPage(byId.get(noteId) || root);
  } catch (err) {
    if (token === readerToken) readerSay(friendly(err));
  }
}

function paintReaderNav(code, frag) {
  const byParent = new Map();
  const ids = new Set(frag.map((n) => n.id));

  for (const n of frag) {
    const p = (n.parent_id && ids.has(n.parent_id)) ? n.parent_id : null;
    if (!byParent.has(p)) byParent.set(p, []);
    byParent.get(p).push(n);
  }
  for (const list of byParent.values()) {
    list.sort((a, b) => (a.position ?? 0) - (b.position ?? 0)
      || new Date(a.created_at) - new Date(b.created_at));
  }

  el.readerNav.innerHTML = '';
  const walk = (parentId, depth) => {
    for (const n of byParent.get(parentId) || []) {
      const a = document.createElement('a');
      a.className = 'reader-link';
      a.href = '/s/' + code + '/' + n.id;
      a.style.paddingLeft = (0.5 + depth * 0.85) + 'rem';
      a.textContent = n.title?.trim() || 'untitled';
      el.readerNav.append(a);
      walk(n.id, depth + 1);
    }
  };
  walk(null, 0);
}

async function drawReaderPage(note) {
  if (!note) return;
  const token = readerToken;      // two fast chapter clicks must not cross
  const title = note.title?.trim() || 'untitled';
  document.title = title + ' · vpl';

  el.readerTitle.textContent = title;
  for (const a of el.readerNav.querySelectorAll('.reader-link')) {
    const here = (a.getAttribute('href') || '').endsWith('/' + note.id);
    a.setAttribute('aria-current', String(here));
  }

  readerNow.noteId = note.id;

  /* Rendered into a detached node: marked arrives from a CDN, so a slow older
   * render used to be able to land after a newer one and win. */
  const holder = document.createElement('div');
  try {
    await renderMd(note.body || '', holder);
    if (token !== readerToken) return;

    el.readerMd.innerHTML = holder.innerHTML;
    if (!el.readerMd.innerHTML.trim()) {
      el.readerMd.innerHTML = '<p class="muted">this note has no text yet.</p>';
    }
  } catch (err) {
    if (token !== readerToken) return;
    el.readerMd.textContent = 'could not render: ' + friendly(err);
  }
}

/* ── taking something with you ─────────────────────────────────────── */

/* A shared note is markdown already; what is missing is the shape. The root
 * becomes the title, each level one # more, and the chapters keep the order the
 * reader saw. Anything the reader builds from this is their own text. */
function subtreeMarkdown(rows, rootId) {
  const byParent = new Map();
  const ids = new Set(rows.map((n) => n.id));
  for (const n of rows) {
    const p = n.parent_id && ids.has(n.parent_id) ? n.parent_id : null;
    if (!byParent.has(p)) byParent.set(p, []);
    byParent.get(p).push(n);
  }
  for (const list of byParent.values()) {
    list.sort((a, b) => (a.position ?? 0) - (b.position ?? 0)
      || new Date(a.created_at) - new Date(b.created_at));
  }

  const byId = new Map(rows.map((n) => [n.id, n]));
  const out = [];
  const walk = (id, depth) => {
    const n = byId.get(id);
    if (!n) return;
    const hashes = '#'.repeat(Math.min(depth, 6));
    out.push(`${hashes} ${n.title?.trim() || 'untitled'}`, '');
    if (n.body?.trim()) out.push(n.body.trim(), '');
    for (const kid of byParent.get(id) || []) walk(kid.id, depth + 1);
  };
  walk(rootId, 1);
  return out.join('\n').replace(/\n{3,}/g, '\n\n').trim() + '\n';
}

/* The document, not the chapter you happen to stand on: the reader's nav is a
 * table of contents, and what you take away is the thing it is a contents of. */
async function copyReaderMarkdown() {
  const text = subtreeMarkdown(readerNow.rows, readerNow.rootId);
  if (await copyText(text)) toast('the whole note is on your clipboard, as markdown.');
  else toast('the clipboard said no; select the text instead.');
}

/* Copying into my notes is not importing: every row is inserted under my own
 * id with fresh note ids, so the copy is mine to rename, move and delete. */
async function copyReaderToMine() {
  if (!S.session) return toast('sign in first — a copy needs an owner.');
  const btn = el.readerOwn;
  const was = btn.textContent;
  btn.disabled = true;
  btn.textContent = 'copying…';
  try {
    const rows = readerNow.rows;
    const byParent = new Map();
    const ids = new Set(rows.map((n) => n.id));
    for (const n of rows) {
      const p = n.parent_id && ids.has(n.parent_id) ? n.parent_id : null;
      if (!byParent.has(p)) byParent.set(p, []);
      byParent.get(p).push(n);
    }
    for (const list of byParent.values()) {
      list.sort((a, b) => (a.position ?? 0) - (b.position ?? 0)
        || new Date(a.created_at) - new Date(b.created_at));
    }

    const rootId = readerNow.rootId;
    const clone = async (src, parentId, position) => {
      const made = await db.createNote({
        title: src.title || '',
        body: src.body || '',
        parent_id: parentId,
        position,
      });
      let i = 0;
      for (const kid of byParent.get(src.id) || []) await clone(kid, made.id, i++);
      return made;
    };
    const rootSrc = rows.find((r) => r.id === rootId) || rows[0];
    const made = await clone(rootSrc, null, S.notes.length);
    await loadNotes();
    btn.textContent = 'copied';
    toast('a copy is in your notes.');
    /* a real address, not a fragment on the share path: `/s/<code>` stays a
     * share route, so the copy opens at `/#/n/<id>` */
    setTimeout(() => { location.href = '/#/n/' + made.id; }, 900);
  } catch (err) {
    toast(friendly(err));
  } finally {
    setTimeout(() => { btn.disabled = false; btn.textContent = was; }, 1600);
  }
}

/* ── a folder of markdown, in and out ───────────────────────────────
 *
 * A bundle is the documentation a person already has: a folder of `.md` files,
 * made into one zip. Reading it is lazy (`lib/zip.js` hands over one note at a
 * time) and writing it is one call (`vn_import_bundle` inside the database),
 * because the edge has no CPU to unpack a megabyte and a hundred and thirty
 * notes is a hundred and thirty round trips if written one by one.
 *
 * The rules are the ones the command-line tool has had all along: a directory is
 * a container note, a `.md` file is a note titled with its name, a binned
 * container blocks its branch, and an import never undoes a deletion.
 */

/* A zip dropped on the rail is the same request as the button: a folder of notes
 * arriving. Dragging a note inside the app is a move; dragging a file from the
 * desktop is an import, and the two are told apart by what the drag carries. */
function wireZipDrop() {
  const hasFiles = (e) => Array.from(e.dataTransfer?.types || []).includes('Files');
  el.list.addEventListener('dragover', (e) => {
    if (!hasFiles(e)) return;      // a note being moved is not an import
    e.preventDefault();
    e.dataTransfer.dropEffect = 'copy';
    el.list.classList.add('drop-zip');
  });
  el.list.addEventListener('dragleave', (e) => {
    if (e.target === el.list) el.list.classList.remove('drop-zip');
  });
  el.list.addEventListener('drop', (e) => {
    if (!hasFiles(e)) return;
    e.preventDefault();
    el.list.classList.remove('drop-zip');
    const file = Array.from(e.dataTransfer.files || []).find((f) => /\.zip$/i.test(f.name));
    if (file) void importZip(file);
    else toast('drop a .zip of markdown');
  });
}

function bundleName() {
  const t = (S.current?.title || 'notes').trim() || 'notes';
  return t.replace(/[\\/:*?"<>|]+/g, '-').replace(/\s+/g, ' ').slice(0, 80);
}

function download(blob, name) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 4000);
}

let importing = false;

async function importZip(file) {
  if (importing) return;
  importing = true;
  const into = S.current?.id || null;
  try {
    const zip = await import('./lib/zip.js');
    const bytes = new Uint8Array(await file.arrayBuffer());
    if (!zip.isZip(bytes)) throw new Error('that is not a zip file');

    const total = zip.list(bytes).length;
    toast(`reading ${total} file${total === 1 ? '' : 's'}…`);

    /* one note at a time: peak memory is a note, not the archive */
    const notes = [];
    for await (const entry of zip.entries(bytes)) {
      if (!/\.md$/i.test(entry.path)) continue;
      notes.push(entry);
      if (notes.length % 25 === 0) toast(`reading ${notes.length} of ${total}…`);
    }
    if (!notes.length) throw new Error('no markdown in that zip');

    toast(`writing ${notes.length} notes…`);
    const r = await db.importBundle(into, notes.map((n) => ({ path: n.path, body: n.body })));
    await loadNotes();

    const bits = [];
    if (r.created) bits.push(`${r.created} new`);
    if (r.updated) bits.push(`${r.updated} updated`);
    if (r.unchanged) bits.push(`${r.unchanged} unchanged`);
    if (r.binned) bits.push(`${r.binned} skipped (in the bin)`);
    if (r.dirs) bits.push(`${r.dirs} folders`);
    toast(`imported: ${bits.join(', ') || 'nothing to do'}`);
  } catch (e) {
    toast(String(e.message || e));
  } finally {
    importing = false;
  }
}

async function exportZip() {
  if (!S.current) return;
  try {
    toast('collecting…');
    const { root, tree } = await db.exportBundle(S.current.id);
    /* the same mapping the server uses, so an export is a bundle that imports
     * back into the same shape */
    const fileName = (t) => String(t || 'untitled').replace(/[/\\:*?"<>|]+/g, '-').trim().slice(0, 120) || 'untitled';
    const files = [];
    const walk = (nodes, prefix) => {
      for (const n of nodes) {
        const name = fileName(n.title);
        const kids = n.children || [];
        if (kids.length) {
          /* a container with words of its own keeps them as a file inside itself */
          if ((n.body || '').trim()) files.push({ path: `${prefix}${name}/${name}.md`, body: n.body });
          walk(kids, `${prefix}${name}/`);
        } else {
          files.push({ path: `${prefix}${name}.md`, body: n.body || '' });
        }
      }
    };
    /* The note the export starts from is the folder of the bundle, and its own
     * words travel too — the old walk started at its children, so a leaf note
     * exported nothing and a parent's own text was left behind. A leaf is one
     * `<name>.md`; a note with children is `<name>/` and, when it has words of
     * its own, `<name>/<name>.md` beside them. */
    const top = fileName(root?.title ?? S.current.title);
    if ((tree || []).length) {
      if ((root?.body || '').trim()) files.push({ path: `${top}/${top}.md`, body: root.body });
      walk(tree, `${top}/`);
    } else {
      files.push({ path: `${top}.md`, body: root?.body ?? S.current.body ?? '' });
    }
    if (!files.length) throw new Error('nothing to export');
    toast(`packing ${files.length} notes…`);
    const zip = await import('./lib/zip.js');
    const blob = await zip.make(files);
    download(blob, `${bundleName()}.zip`);
    toast(`exported ${files.length} notes`);
  } catch (e) {
    toast(String(e.message || e));
  }
}

/* ── helpers ──────────────────────────────────────────────────────── */

function escapeHtml(s) {
  return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

let toastTimer = null;
function toast(msg) {
  el.noteStatus.textContent = msg;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => updateStatus(), 4000);
}

function timeAgo(date) {
  const s = (Date.now() - date.getTime()) / 1000;
  if (s < 45) return 'just now';
  if (s < 3600) return Math.round(s / 60) + ' min ago';
  if (s < 86400) return Math.round(s / 3600) + ' h ago';
  if (s < 86400 * 7) return Math.round(s / 86400) + ' d ago';
  return date.toLocaleDateString();
}

function friendly(err) {
  const m = err?.message || String(err);
  if (/row-level security/i.test(m)) {
    return 'the database refused that — you are not signed in as the owner of this note.';
  }
  if (/JWT|token|session/i.test(m)) return 'your session expired. sign in again.';
  if (/already registered/i.test(m)) return 'that email already has an account. sign in instead.';
  if (/Invalid login/i.test(m)) return 'wrong email or password.';
  if (/Failed to fetch|NetworkError/i.test(m)) return 'cannot reach the server.';
  return m;
}

/* ── the assistant ──────────────────────────────────────────────────
 * One line, one job: it reformats or expands what is already written. It has no
 * rights of its own — no key can reach the database from here except the one
 * this app already uses for the signed-in person, and the model only ever sends
 * text back, which is held until a button is pressed. The API key lives in this
 * browser's storage, not on a server, because there is no server.
 */

const AI_STORE = 'vpl.ai';

function aiConfig() {
  try {
    const raw = JSON.parse(localStorage.getItem(AI_STORE) || '{}');
    return { url: raw.url || '', model: raw.model || '', key: raw.key || '' };
  } catch { return { url: '', model: '', key: '' }; }
}


/* Model APIs do not send CORS headers, so the browser throws their answer
 * away — the same key that works in curl fails on a page. The request goes
 * through a door on our own side (the shared proxy, or /api/chat locally),
 * server to server, where CORS does not exist. If no door is there, it tries
 * the endpoint directly. */
/* Model endpoints do not send CORS headers, so a browser cannot call them
 * directly: the request has to leave from our own origin. There is one door in
 * production:
 *
 *   https://api.terg.hr/chat   the suite's shared proxy (vpl-api)
 *
 * and `/api/chat` is what answers locally (src/serve.py) and what a fork that
 * ships its own function would answer under. vn had its own Pages Function
 * once; it was a second allowlist and a second refusal surface, and it is gone.
 *
 * Same origin first while it answers, the shared one second. `proxyMode`
 * remembers which one answered, so the test button can say so out loud and a
 * CORS wall is never mistaken for a bad key. */
/* The shared door. `proxy` in config.local.js names it; with no value the app
 * uses /api/chat and stops there. Nothing here has a default that points at
 * somebody else's server. */
const SHARED_PROXY = ((window.__VPL_CONFIG__ || {}).proxy || '').replace(/\/$/, '');
let proxyMode = null;   /* 'same' | 'shared' | 'direct' */

async function chatCall({ url, key, model, messages, max_tokens, temperature }) {
  /* The rule for endpoints lives in vendor/ai.js, so vn and vi cannot disagree
   * about whether Gemini wants /v1 — and it arrives with the model call rather
   * than with the page. */
  const { aiEndpoint, coldRetry, isLocalUrl, localCall } = await import('./vendor/ai.js');
  /* A model on this computer is called by the page itself: our proxy is on
   * Cloudflare's edge, where localhost is Cloudflare's machine. */
  if (isLocalUrl(url)) {
    proxyMode = 'direct';
    return localCall(url, { key, model, messages, max_tokens, temperature });
  }
  const target = aiEndpoint(url);
  const body = JSON.stringify({ url: target, key, model, messages, max_tokens, temperature });
  const doors = (proxyMode === 'shared' ? [SHARED_PROXY, '/api/chat'] : ['/api/chat', SHARED_PROXY])
    .filter(Boolean);

  const once = async () => {
    for (const door of doors) {
      let res;
      try {
        res = await fetch(door, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body,
        });
      } catch {
        continue;   /* no such door (or offline) — try the next one */
      }
      if (res.headers.get('X-Vpl-Proxy') === '1') {
        proxyMode = door === SHARED_PROXY ? 'shared' : 'same';
        return res;
      }
    }

    /* Nothing answered as a proxy. Last resort: the endpoint itself, which only
     * works for a host that does send CORS headers. */
    proxyMode = 'direct';
    return fetch(target, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + key },
      body: JSON.stringify({ model, messages, max_tokens, temperature }),
    });
  };

  /* one retry when the edge closed a cold GPU's first answer (see coldRetry) */
  return coldRetry(once);
}

const AGENT_RULES = [
  'You are a quiet assistant inside a small notes app.',
  'You receive the text of one note as markdown and one instruction.',
  'Answer with markdown only: no preamble, no explanation, no code fences around the whole answer.',
  'Keep the language of the note. Keep its structure unless the instruction asks to change it.',
  'Never invent facts that are not in the note; when asked to expand, expand on what is there.',
  'If the note is empty, write from the instruction alone and say nothing about it.',
].join(' ');

async function askAgent(instruction) {
  const cfg = aiConfig();
  if (!cfg.url) throw new Error('no endpoint yet — add one in settings.');
  const { needsKey } = await import('./vendor/ai.js');
  if (!cfg.key && needsKey(cfg.url)) throw new Error('no api key yet — add one in settings.');

  const note = S.current;
  if (!note) throw new Error('open a note first.');

  const res = await chatCall({
    url: cfg.url,
    key: cfg.key,
    model: cfg.model || 'gpt-4o-mini',
    temperature: 0.3,
    messages: [
      { role: 'system', content: AGENT_RULES },
      {
        role: 'user',
        content: `title: ${note.title || ''}\n\n${note.body || ''}\n\n---\n${instruction}`,
      },
    ],
  });

  if (!res.ok) {
    const detail = await res.text().catch(() => '');
    const { refusal } = await import('./vendor/ai.js');
    throw new Error(refusal(res.status, detail, { url: cfg.url, model: cfg.model }));
  }

  const json = await res.json().catch(() => null);
  const text = json?.choices?.[0]?.message?.content;
  if (!text || !String(text).trim()) throw new Error('the model sent nothing back.');
  return String(text).trim();
}

let agentAnswer = '';

function agentMsg(text) { lineMsg(el.agentMsg, text || ''); }

/* Does the bar still have room for a field you could read? If not, the pill
 * steps aside and a ✎ takes its place. This is measured, not guessed from a
 * media query: a narrow desktop window and a phone both hit it, and a wide
 * phone in landscape does not. */
function fitAgent() {
  if (!el.bar) return;
  const gap = parseFloat(getComputedStyle(el.bar).gap) || 0;
  const others = [...el.bar.children].filter((c) => c !== el.agent
    && !c.classList.contains('bar-gap-a') && !c.classList.contains('bar-gap-b')
    && c.offsetParent !== null && !c.hidden);
  const used = others.reduce((w, c) => w + c.getBoundingClientRect().width, 0) + gap * (others.length + 3);
  document.documentElement.classList.toggle('agent-tight', el.bar.clientWidth - used < 185);
}

function paintAgent() {
  const ready = !!(aiConfig().url && aiConfig().key);
  fitAgent();
  el.agentGo.disabled = !ready;
  el.agentInput.placeholder = ready
    ? 'ask the assistant…'
    : 'set an api key in ⚙';
}

/* On a phone the bar holds only a ✎; pressing it opens the assistant as a
 * strip under the bar, wide enough to read and type in. */
function setAgentOpen(open) {
  el.agent.classList.toggle('open', !!open);
  el.agentOpen.setAttribute('aria-expanded', open ? 'true' : 'false');
  if (open) setTimeout(() => el.agentInput.focus(), 30);
  else { el.agentOut.hidden = true; agentMsg(''); }
}

function showAgent(on) {
  el.agent.hidden = !on;
  el.agentOpen.hidden = !on;      // no note to ask about, no ✎ to press
  if (on) requestAnimationFrame(fitAgent);
  if (!on) setAgentOpen(false);
  // an answer belongs to the note it was written for, never to the next one
  if (!on) {
    agentAnswer = '';
    el.agentOut.hidden = true;
    agentMsg('');
  }
}

async function runAgent(e) {
  e?.preventDefault();
  const instruction = el.agentInput.value.trim();
  if (!instruction) return;

  el.agentGo.disabled = true;
  agentMsg('thinking…');
  try {
    agentAnswer = await askAgent(instruction);
    el.agentText.textContent = agentAnswer;
    el.agentOut.hidden = false;
    agentMsg('');
    el.agentInput.value = '';
  } catch (err) {
    agentMsg(friendly(err) + ' (see settings ⚙)');
  } finally {
    paintAgent();
  }
}

function agentInto(where) {
  if (!agentAnswer) return;
  const html = safeEditorHtml(mdToHtml(agentAnswer));
  if (where === 'end') el.editable.insertAdjacentHTML('beforeend', html);
  else el.editable.innerHTML = html;
  el.agentOut.hidden = true;
  agentMsg(where === 'end' ? 'added at the end.' : 'the note was replaced.');
  onEdit();
}

/* ── settings ──────────────────────────────────────────────────────── */
async function openSettings() {
  /* First click on the gear: this is where the dialog comes from. The account's
   * key follows you in, if there is one — the moment somebody wants the model is
   * the moment that is worth a round trip. */
  await wireSettings();
  try { await (await kit()).ai.adoptAccountAi(); } catch { /* no account key, no harm */ }
  if (SET) SET.open();
}



/* the answer hangs over the note; it must be easy to put away */
function closeAgentAnswer() {
  if (el.agentOut.hidden) return false;
  el.agentOut.hidden = true;
  agentMsg('');
  return true;
}
document.addEventListener('keydown', (e) => {
  if (e.key !== 'Escape') return;
  const open = el.agent.classList.contains('open');
  if (closeAgentAnswer() || open) {
    if (open) setAgentOpen(false);
    e.preventDefault();
    e.stopPropagation();
  }
}, true);
document.addEventListener('pointerdown', (e) => {
  if (el.agent.contains(e.target) || e.target === el.agentOpen) return;
  if (el.agent.classList.contains('open')) setAgentOpen(false);
  if (!el.agentOut.hidden) closeAgentAnswer();
});

el.agentOpen.addEventListener('click', () => setAgentOpen(!el.agent.classList.contains('open')));
el.agentForm.addEventListener('submit', runAgent);
el.agentAdd.addEventListener('click', () => agentInto('end'));
el.agentReplace.addEventListener('click', () => agentInto('all'));
el.agentDrop.addEventListener('click', () => {
  agentAnswer = '';
  el.agentOut.hidden = true;
  agentMsg('');
});

/* A message someone can paste into a chat. The app sends no mail, so this is the
 * whole notification story: one line, one link, no account needed for a link. */
async function copyShareMessage() {
  const note = S.current;
  if (!note) return;

  const grants = noteShares(note.id);
  const pub = grants.find((g) => g.code);
  const people = grants.filter((g) => g.email && !g.pending);
  const title = note.title?.trim() || 'untitled';
  const where = location.origin + location.pathname;

  const lines = ['"' + title + '" — a note I shared with you.'];
  if (pub) lines.push('open it here, no account needed: ' + shareUrl(pub.code));
  if (people.length) {
    lines.push((pub ? 'or sign in at ' : 'sign in at ') + where +
      ' with the address this came to, and it is in your list.');
  }
  if (!pub && !people.length) lines.push('nothing is shared yet.');

  const text = lines.join('\n');
  if (await copyText(text)) shareMsg('the message is on your clipboard.');
  else shareMsg(text);
}

/* ── who is behind an address? ────────────────────────────────────────
 * Sharing by address is a promise that the address belongs to the person. With
 * no email confirmation the app cannot prove it, so it shows what it knows
 * before the grant is made: the name on that account and how old it is. A
 * minute-old account claiming a friend's address is then visible, and the
 * owner — not the app — decides.
 */
let hintTimer = 0;
let hintSeq = 0;

function whoHint(text, state = '') {
  el.shareWhoHint.textContent = text || '';
  el.shareWhoHint.hidden = !text;
  if (state) el.shareWhoHint.dataset.state = state;
  else delete el.shareWhoHint.dataset.state;
}

function accountAge(iso) {
  const made = new Date(iso);
  if (Number.isNaN(made.getTime())) return 'at an unknown time';

  const days = (Date.now() - made.getTime()) / 86400000;
  if (days < 1) return 'just now';
  if (days < 7) return Math.round(days) === 1 ? 'yesterday' : Math.round(days) + ' days ago';
  return 'on ' + made.toLocaleDateString();
}

async function showWhoHint(email) {
  const seq = ++hintSeq;
  let hint;
  try { hint = await db.accountHint(email); } catch { return; }
  if (seq !== hintSeq) return;          // a newer address was typed meanwhile

  if (!hint) {
    whoHint('no account with this address yet — the invitation will wait.', 'wait');
    return;
  }

  /* The database answers a name and a date only for an address you already
   * share with; for anybody else it says "that account exists" and nothing more
   * (20261219000000). So the line is built from what actually arrived. */
  if (!hint.made) return whoHint('this address has an account.', 'known');

  const age = accountAge(hint.made);
  const made = new Date(hint.made).getTime();
  const fresh = Number.isFinite(made) && Date.now() - made < 36 * 3600 * 1000;

  whoHint([hint.name, 'account made ' + age].filter(Boolean).join(' · '),
    fresh ? 'new' : 'known');
}

el.shareEmail.addEventListener('input', () => {
  clearTimeout(hintTimer);
  if (!el.shareEmail.value.trim()) { hintSeq++; whoHint(''); return; }
  hintTimer = setTimeout(() => showWhoHint(toAuthEmail(el.shareEmail.value)), 350);
});

/* ── a link to the chapter you are reading ─────────────────────────── */
el.readerMdCopy.addEventListener('click', copyReaderMarkdown);
el.readerOwn.addEventListener('click', copyReaderToMine);

el.readerCopy.addEventListener('click', async () => {
  const ok = await copyText(location.href);
  const was = el.readerCopy.textContent;
  el.readerCopy.textContent = ok ? 'copied' : 'select the address bar';
  el.readerCopy.disabled = true;
  setTimeout(() => { el.readerCopy.textContent = was; el.readerCopy.disabled = false; }, 1600);
});

/* ── the settings dialog, and the dock ─────────────────────────────
 * Same dialog as every other app, same dock. The dock reads what is on
 * screen and answers about it; nothing it writes lands anywhere until a
 * person says so. */
let SET = null;

function wireSettings() {
  if (_wired) return _wired;
  _wired = (async () => {
    const { settings, engine } = await kit();
    SET = settings.mountSettings({
    team: db.teamList,
    dialog: document.getElementById('ai-dialog'),
    proxy: engine.PROXY,
    onSaved: () => {
      try { paintSpec(); } catch { }
      try { paintAiHint(); } catch { }
      /* the name in the corner follows a rename in this same dialog */
      (async () => {
        const fresh = await db.currentUser?.().catch(() => null);
        const ses = await db.session().catch(() => null);
        const u = fresh || ses?.user;
        if (u) who.paintWho(document.getElementById('who'), { user: u });
      })().catch(() => {});
    },
    /* the person, in the same dialog as the key: the old second dialog was the
     * same three fields in another place. vn is the one app that also owns the
     * data, so it is the one that can say what deleting it would destroy. */
    account: {
      who: async () => {
        /* the fresh user first: a name saved a moment ago is in the server's
         * answer and not yet in the session this browser is holding */
        const fresh = await db.currentUser?.().catch(() => null);
        const s = await db.session().catch(() => null);
        const u = fresh || s?.user;
        if (!u) return null;
        return {
          name: u.user_metadata?.full_name || u.user_metadata?.name || '',
          email: u.email || '',
          google: u.app_metadata?.provider === 'google',
        };
      },
      rename: (name) => db.setName(name),
      password: (pw) => db.setPassword(pw),
      what: () => {
        const notes = S.notes.length + S.trash.length;
        const links = S.shares.filter((g) => g.owner_id === myId()).length;
        /* a sentence with numbers in it is keys with placeholders, not a
         * concatenation: the catalogue can then hold it in every language */
        const s = links
          ? 'this deletes {notes} note(s) and {links} shared link(s), and the account itself.'
          : 'this deletes {notes} note(s), and the account itself.';
        return tr(s).replace('{notes}', String(notes)).replace('{links}', String(links));
      },
      destroy: () => db.deleteAccount(),
      after: async () => { await db.signOut(); location.hash = '#/'; location.reload(); },
    },
  });
    return SET;
  })();
  return _wired;
}

/* The gear is wired in index.html to openSettings(), which loads this on first
 * press. Nothing calls wireSettings() at boot any more: a person who never opens
 * the settings should not pay for them. */

/* What the dock is allowed to know: the note, and the words the person had
 * selected when they asked. The selection is kept as a range, because by the
 * time an answer arrives the caret may be in the dock. */
function dockContext() {
  if (!S.current) return '';
  const body = S.current.body || '';
  const text = (S.current.title ? '# ' + S.current.title + '\n\n' : '') + body;

  /* The words somebody selected in the note, remembered from the moment they
   * selected them. Reading the live selection here would be too late: to ask a
   * question you have to click the dock's input, and that click ends the
   * selection. A remembered range is the only way *replace* can mean what it
   * says. */
  S.dockRange = null;
  let selection = '';
  const kept = S.lastSelection;
  if (kept && kept.noteId === S.current.id && el.editable.contains(kept.range.commonAncestorContainer)) {
    const now = kept.range.toString();
    /* the note may have moved under the range since; a stale one would replace
     * the wrong words, so it has to still read the same */
    if (now.trim() && now === kept.text) {
      selection = kept.text;
      S.dockRange = kept.range.cloneRange();
    }
  }
  return { text, selection };
}

/* *replace selection* puts the answer exactly where the selected words were;
 * *use it* puts it at the caret, or at the end when there is no caret. Either
 * way it goes through the same autosave as typing, and nothing else is decided
 * for you. */
function useFromDock(text) {
  if (!S.current || !canEdit(S.current)) return 'open a note you can edit first';
  if (S.mode !== 'write') setMode('write');
  if (S.src) { S.src = false; paintWrite(); }
  el.editable.focus();

  const replacing = S.dockRange && el.editable.contains(S.dockRange.commonAncestorContainer);
  if (replacing) {
    const sel = window.getSelection();
    sel.removeAllRanges();
    sel.addRange(S.dockRange);
  } else {
    const inside = el.editable.contains(document.getSelection()?.anchorNode || null);
    if (!inside) {
      const r = document.createRange();
      r.selectNodeContents(el.editable);
      r.collapse(false);
      const sel2 = window.getSelection();
      sel2.removeAllRanges();
      sel2.addRange(r);
    }
  }
  S.dockRange = null;
  S.lastSelection = null;

  const added = document.execCommand('insertText', false, replacing ? text : '\n' + text + '\n');
  if (!added) {
    const p = document.createElement('p');
    p.textContent = text;
    el.editable.append(p);
  }
  el.editable.dispatchEvent(new Event('input', { bubbles: true }));
  scheduleSave();
}


/* The rail is a place where words pile up, so its width is the person's
 * to choose; the grip on its edge writes --rail-w and this app's layout
 * already asks for that width. */
mountRail(document.getElementById('list'), { app: 'vn', setVar: '--list-w' });
