/* vpl · shell — the screen helpers the apps were copying.
 *
 * An app owns its screen; what repeats is how it gets to it: the selector and
 * the escaper, the small text helpers, the gate form, the auth watcher, the
 * settings dialog's wiring and the share dialog. Those live here, staged into
 * vendor/ui.js like the rest of the shell — copied, never imported across app
 * folders.
 */
import { flipTheme, t as tr } from './i18n.js';
import * as who from './who.js';
import { plainAuthError, toAuthEmail } from './words.js';
export { toAuthEmail };

export const $ = (s, r = document) => r.querySelector(s);
export const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => (
  { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));


/* A message line the code built itself ("could not save: HTTP 500") is not a
 * label in any HTML file: the catalogue has the whole sentence when it is one,
 * and the head before the colon when it was concatenated. One place, so every
 * toast and every msg in every app is translated the same way. */
function say(text) {
  const s = String(text ?? '');
  const whole = tr(s);
  if (whole !== s) return whole;
  const i = s.indexOf(': ');
  if (i > 0) {
    const head = s.slice(0, i + 1);
    const translated = tr(head);
    if (translated !== head) return translated + ' ' + s.slice(i + 2);
  }
  return s;
}

export function toast(text) {
  const t = $('#toast');
  t.textContent = say(text);
  t.classList.add('on');
  clearTimeout(t._h);
  t._h = setTimeout(() => t.classList.remove('on'), 2400);
}

export function msg(el, text, state = '') {
  const node = typeof el === 'string' ? $(el) : el;
  if (!node) return;
  const s = say(text);
  node.textContent = s;
  if (state) node.dataset.state = state; else delete node.dataset.state;
  /* a finished line is a moment, not a headline: success fades in a few
   * seconds, an error lingers longer, and a busy line stays until replaced */
  clearTimeout(node._vplMsg);
  if (s && state !== 'busy') {
    node._vplMsg = setTimeout(() => {
      if (node.textContent === s && (node.dataset.state || '') === state) {
        node.textContent = '';
        delete node.dataset.state;
      }
    }, state === 'bad' ? 12000 : 6000);
  }
}

/* ── a dialog is one room with one door ──────────────────────────────
 * Tab that walks out of a modal lands on the page behind it, which looks
 * like the dialog is broken; and closing one leaves the caret nowhere, so a
 * keyboard reader starts again from the top of the document. Both are the
 * browser's to fix and neither is fixed, so: Tab cycles inside the open
 * dialog, and a close returns the caret to the control that opened it.
 * `open` and `toggle` both fire as plain events on the <dialog> itself, so
 * they are caught in the capture phase, where bubbling cannot hide them. */
if (typeof document !== 'undefined') {
  let back = null;
  const focusable = (d) => [...d.querySelectorAll(
    'button, [href], input, select, textarea, [tabindex]:not([tabindex="-1"])',
  )].filter((n) => !n.disabled && n.getClientRects().length > 0);

  document.addEventListener('open', (e) => {
    const d = e.target;
    if (!(d instanceof HTMLDialogElement) || !d.open) return;
    back = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    d.addEventListener('keydown', (ev) => {
      if (ev.key !== 'Tab') return;
      const f = focusable(d);
      if (!f.length) return;
      const first = f[0];
      const last = f[f.length - 1];
      const at = document.activeElement;
      if (ev.shiftKey && (at === first || !d.contains(at))) { ev.preventDefault(); last.focus(); }
      else if (!ev.shiftKey && (at === last || !d.contains(at))) { ev.preventDefault(); first.focus(); }
    });
  }, true);

  document.addEventListener('toggle', (e) => {
    const d = e.target;
    if (!(d instanceof HTMLDialogElement) || d.open) return;
    if (back?.isConnected) back.focus();
    back = null;
  }, true);
}

export function applyTheme() {
  flipTheme();
}

/* TREE-01: a click on ordinary content outside a rail asks the rail to
 * re-read from the server. Controls keep their own work, a dialog is a place
 * of its own, and a rail is left to itself; the call is throttled so reading
 * and scrolling never hammer the database. */
export function clickAwayRefresh({ roots = [], run, throttle = 2000, enabled = () => true } = {}) {
  let last = 0;
  let busy = false;
  const fresh = async () => {
    if (busy || !enabled()) return;
    const now = Date.now();
    if (now - last < throttle) return;
    last = now;
    busy = true;
    try { await run(); } catch { /* a quiet refresh says nothing on failure */ }
    finally { busy = false; }
  };
  document.addEventListener('click', (e) => {
    const t = e.target instanceof Element ? e.target : null;
    if (!t) return;
    if (t.closest('button, a, input, textarea, select, label, [contenteditable], summary, dialog')) return;
    if (document.querySelector('dialog[open]')) return;
    for (const r of roots) {
      const node = typeof r === 'string' ? document.querySelector(r) : r;
      if (node && node.contains(t)) return;
    }
    void fresh();
  });
  return { now: fresh };
}

export function debounce(fn, ms = 750) {
  let t = null;
  return (...args) => { clearTimeout(t); t = setTimeout(() => fn(...args), ms); };
}

/* Names and addresses ignore case; passwords never do. A bare name is an
 * account at @vpl.local, exactly as in vn, vi, vr and vz. */
export function lowerField(el) {
  el.addEventListener('input', () => {
    const low = el.value.toLowerCase();
    if (low === el.value) return;
    const at = el.selectionStart;
    el.value = low;
    try { el.setSelectionRange(at, at); } catch { /* not focusable yet */ }
  });
}

/* The name in the corner is the suite's, not this app's (vendor/who.js):
 * the name Google gave us, else the address tidied, else a letter. */
export function displayName(session) {
  return who.whoLabel(session);
}

/* ── the gate: sign in, register, google ───────────────────────────── */
export function wireGate({ db, state, enter }) {
  $('#gate-form').onsubmit = async (e) => {
    e.preventDefault();
    msg('#gate-msg', 'signing in…', 'busy');
    try {
      await db.signIn(toAuthEmail($('#email').value), $('#pass').value);
      $('#gate-msg').textContent = '';
      state.session = await db.session();
      await enter();
    } catch (err) {
      msg('#gate-msg', plainAuthError(err), 'bad');
    }
  };
  $('#btn-register').onclick = async () => {
    const email = toAuthEmail($('#email').value);
    const pass = $('#pass').value;
    if (!email || pass.length < 6) {
      return msg('#gate-msg', 'a name or an address, and a password of six characters or more', 'bad');
    }
    try {
      await db.signUp(email, pass);
      state.session = await db.session();
      await enter();
    } catch (err) {
      msg('#gate-msg', plainAuthError(err), 'bad');
    }
  };
  $('#btn-google').onclick = async () => {
    try { await db.signInWithGoogle(); } catch (err) { msg('#gate-msg', err.message, 'bad'); }
  };
}

/* ── who is signed in, and whether it is still who was here ─────────
 * A browser does not promise one person per tab: a second tab can sign in as
 * somebody else and the session in storage is shared. So this tab asks again
 * whenever it becomes visible, and reloads when the answer is not the person
 * whose rows are on screen. Reloading is the honest fix — guessing which row
 * belongs to whom is how one account's data ends up under another's name. */
export function wireAuth({ db, session, ai = null }) {
  /* `ai` loads with the dock (see mountShell), which sets this too */
  if (ai) ai.setTokenSource(db.currentToken);
  /* The very first event arrives before a session is read, and reloading on it
   * would be a loop. Only a page that is already showing somebody can be
   * showing the wrong somebody. */
  db.watchAuth((event, id) => {
    const mine = session()?.user?.id;
    if (!mine) return;
    if (!id || event === 'SIGNED_OUT') { location.reload(); return; }
    if (id !== mine) location.reload();
  }).catch(() => {});
  /* Three ways to notice, because one is not enough: coming back into view, the
   * storage event another tab's sign-in fires, and the client's own state. The
   * first two ask storage — the client in this tab still believes it is the
   * person who loaded the page. */
  const check = () => {
    /* read from storage, not from the model module: this runs on the gate too */
    const now = db.storedId() || null;
    const cur = session();
    /* sitting on the gate while another tab signs in is the same question in
     * reverse: if a session exists and this page has nobody, take it */
    if (!cur) {
      if (now) location.reload();
      return;
    }
    if (now !== cur.user?.id) location.reload();
  };
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') check();
  });
  window.addEventListener('focus', check);
  window.addEventListener('storage', (e) => {
    if (e.key && e.key.includes('-auth-token')) check();
  });
}

/* ── the settings dialog's wiring ───────────────────────────────────
 * The dialog itself is vendor/settings.js; this is what it needs from an app:
 * the account block (a name and a password are auth calls against the same
 * user in every app) and the two buttons that open it.
 *
 * Returns { set, open } — `set.open()` shows the dialog, `open()` adopts the
 * account's model key first and repaints what the key was for. */
export function wireAi({ db, settings, engine, ai, onSaved, onAdopted = onSaved }) {
  const set = settings.mountSettings({
    dialog: $('#ai-dialog'),
    proxy: engine.PROXY,
    onSaved,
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
    /* the team, the same list in every app (SHARE-01) */
    team: db.listTeam ? () => db.listTeam() : undefined,
  });
  const open = async (reason = '') => {
    if (await ai.adoptAccountAi()) onAdopted();
    set.open('model', reason);
  };
  $('#btn-ai').onclick = () => open();
  $('#ai-hint-open')?.addEventListener('click', () => open());
  return { set, open };
}

/* ── sharing: a link or a person ────────────────────────────────────
 * The dialog is the same in every job app: one link, a list of people, and a
 * form that adds an address with a role. `project` is a getter because the
 * open job is the app's state, not this module's.
 *
 * The markup is the shell's too — the desk apps carried the same thirty lines.
 * What is the app's is the noun in the heading ("job", "check") and, where the
 * rules differ, the sentence that says what a reader and a writer may do. */
const SHARE_INTRO = 'A guest who <b>can read</b> reads the inputs and outputs.'
  + ' A guest who <b>can write</b> may add inputs, write outputs and generate.'
  + ' The name, the template and the sharing stay with you.';

export function mountShareDialog({ db, project, thing = 'job', intro = '' }) {
  if (!$('#share-dialog')) {
    const dlg = document.createElement('dialog');
    dlg.id = 'share-dialog';
    dlg.className = 'dialog';
    dlg.innerHTML = `<button id="share-x" class="dialog-x" type="button" aria-label="close">✕</button>
  <h2>share this ${esc(thing)}</h2>
  <p>${intro || SHARE_INTRO}</p>

  <p class="dialog-sep">a public link — anyone with it can read</p>
  <div class="share-link-row">
    <input id="share-link" type="text" readonly placeholder="no link yet">
    <button id="share-make" class="ghost" type="button">make link</button>
    <button id="share-off" class="ghost danger" type="button" hidden>turn it off</button>
  </div>
  <button id="share-copy" class="ghost" type="button">copy the link</button>

  <p class="dialog-sep">one person</p>
  <div class="share-person-row">
    <input id="share-email" type="text" spellcheck="false" autocapitalize="none"
           placeholder="name@example.com or a username">
    <select id="share-role">
      <option value="view">can read</option>
      <option value="edit">can write</option>
    </select>
    <button id="share-add" class="primary" type="button">share</button>
  </div>

  <ul id="share-list" class="share-list"></ul>
  <p id="share-msg" class="share-msg" aria-live="polite"></p>`;
    document.body.append(dlg);
  }

  async function paintShares() {
    const rows = await db.listShares(project().id);
    const link = rows.find((r) => r.code);
    $('#share-link').value = link ? `${location.origin}/?s=${link.code}` : '';
    $('#share-copy').disabled = !link;
    $('#share-make').hidden = !!link;
    $('#share-off').hidden = !link;
    const list = $('#share-list');
    list.innerHTML = '';
    let me = null;
    try { me = (await db.session?.())?.user?.id || null; } catch { /* guest */ }
    const ownerId = project()?.user_id || null;
    for (const r of rows.filter((x) => !x.code)) {
      const li = document.createElement('li');
      const active = r.granted_by === r.owner_id || !r.granted_by_email
        || rows.some((x) => x.email && x.role === 'edit'
          && x.email.toLowerCase() === r.granted_by_email.toLowerCase());
      const by = r.granted_by ? ` · granted by ${r.granted_by === ownerId ? 'owner' : (r.granted_by_email || 'someone')}`
        + (r.granted_by !== ownerId && !active ? ' (no longer has access)' : '') : '';
      const canRemove = me && (ownerId === me || r.granted_by === me);
      li.innerHTML = `<span class="who">${esc(r.email)}</span>`
        + `<span class="role">${r.role === 'edit' ? 'can write' : 'can read'}</span>`
        + (by ? `<span class="muted share-by">${esc(by)}</span>` : '')
        + (canRemove ? `<button class="ghost" type="button" data-off="${r.id}">remove</button>` : '');
      list.append(li);
    }
  }

  $('#btn-share').onclick = async () => {
    if (!project()) return;
    msg('#share-msg', '');
    $('#share-email').value = '';
    await paintShares();
    $('#share-dialog').showModal();
  };

  $('#share-dialog').addEventListener('click', async (e) => {
    const off = e.target.closest('[data-off]');
    if (!off) return;
    await db.revokeShare(off.dataset.off);
    await paintShares();
  });

  $('#share-x').onclick = () => $('#share-dialog').close();
  $('#share-make').onclick = async () => {
    try {
      /* a new link replaces any earlier one: an old URL must not stay alive */
      const old = (await db.listShares(project().id)).find((r) => r.code);
      if (old) await db.revokeShare(old.id);
      const row = await db.makeLink(project().id);
      await paintShares();
      msg('#share-msg', 'a link that reads; it never writes', 'ok');
    } catch (err) { msg('#share-msg', err.message, 'bad'); }
  };
  $('#share-off').onclick = async () => {
    try {
      const old = (await db.listShares(project().id)).find((r) => r.code);
      if (old) await db.revokeShare(old.id);
      await paintShares();
      msg('#share-msg', 'the link is off', 'ok');
    } catch (err) { msg('#share-msg', err.message, 'bad'); }
  };
  $('#share-copy').onclick = async () => {
    const v = $('#share-link').value;
    if (!v) return msg('#share-msg', 'make the link first', 'bad');
    try { await navigator.clipboard.writeText(v); msg('#share-msg', 'copied', 'ok'); }
    catch { msg('#share-msg', 'the browser refused the clipboard', 'bad'); }
  };
  $('#share-add').onclick = async () => {
    const email = $('#share-email').value.trim();
    const role = $('#share-role').value;
    if (!email) return msg('#share-msg', 'an address or a username', 'bad');
    try {
      await db.shareWith(project().id, email, role);
      $('#share-email').value = '';
      await paintShares();
      msg('#share-msg', `${email} sees it as ${role === 'edit' ? 'a writer' : 'a reader'}`, 'ok');
    } catch (err) { msg('#share-msg', err.message, 'bad'); }
  };

  return { paintShares };
}
