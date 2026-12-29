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
/* vpl · vp — slips, keys and the ledger, in one screen.
 *
 * Three verbs: make (a code), take (a code somebody gave you), revoke (either).
 * Everything else on the page is a list of what happened, because a key drawer
 * without a ledger is a mystery.
 */
import * as db from './lib/db.js';
import { writeAi, readAi, accountAi, saveAccountAi } from './vendor/ai.js';
import { plainAuthError } from './vendor/words.js';

/* Loaded in `mountShell()` (after sign-in), not with the page: the model, the */
/* settings dialog and the engine are not needed to show a sign-in screen. */
let aiShell = null, ai = null, engine = null, settings = null;

/* Where a credit is spent: `door` in config.local.js. Without one, vp still
 * writes keys and tracks credits — it simply has no door to hand them out at. */
const DOOR = ((window.__VPL_CONFIG__ || {}).door || '').replace(/\/$/, '');

const $ = (sel) => document.querySelector(sel);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => (
  { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

const S = { session: null, codes: [], keys: [], charges: [], slips: [] };

/* ── small helpers ────────────────────────────────────────────────── */
function msg(el, text, kind = '') {
  const s = text || '';
  el.textContent = s;
  el.className = 'msg' + (kind ? ' ' + kind : '');
  clearTimeout(el._vplMsg);
  if (s && kind !== 'busy') {
    el._vplMsg = setTimeout(() => {
      if (el.textContent === s) {
        el.textContent = '';
        el.className = 'msg';
      }
    }, kind === 'bad' ? 12000 : 6000);
  }
}

function toast(text) {
  const t = $('#toast');
  t.textContent = text;
  t.classList.add('on');
  clearTimeout(toast._t);
  toast._t = setTimeout(() => t.classList.remove('on'), 2200);
}

function when(iso) {
  if (!iso) return '';
  const d = new Date(iso);
  if (isNaN(d)) return '';
  return d.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' });
}

function day(iso) {
  if (!iso) return 'no expiry';
  return 'until ' + when(iso);
}

function lowerField(el) {
  el.addEventListener('input', () => {
    const low = el.value.toLowerCase();
    if (low === el.value) return;
    const at = el.selectionStart;
    el.value = low;
    try { el.setSelectionRange(at, at); } catch {}
  });
}

/* names and addresses ignore case; passwords never do */
function toAuthEmail(v) {
  const t = v.trim();
  return t.includes('@') ? t.toLowerCase() : t.toLowerCase().replace(/\s+/g, '') + '@vpl.local';
}

/* The name in the corner is the suite's, not this app's (vendor/who.js):
 * the name Google gave us, else the address tidied, else a letter. */
function displayName(session) {
  return who.whoLabel(session);
}

/* ── theme ────────────────────────────────────────────────────────── */
function applyTheme() {
  const root = document.documentElement;
  const next = root.dataset.theme === 'dark' ? 'light' : 'dark';
  root.dataset.theme = next;
  try { localStorage.setItem('vpl.theme', next); } catch {}
}

/* ── the gate ─────────────────────────────────────────────────────── */
function showGate() {
  $('#gate').hidden = false;
  $('#app').hidden = true;
  $('#email').focus();
}

async function enterApp() {
  /* a key kept on the account arrives with the person, once: a code spends the
   * issuer's key, and "no key" is a worse first sentence than the key working */
  await mountShell();   /* the dock, the notices, the model and the settings */
  aiShell.adoptAccountAi().catch(() => {});
  $('#gate').hidden = true;
  $('#app').hidden = false;
  $('#who').textContent = displayName(S.session);
  who.chip($('#who'));
  $('#who').title = S.session?.user?.email || '';
  /* a code spends the issuer's key, so say plainly when there is none — and
   * stop the slips from being made: a code that is refused at the door is a
   * dead slip that still reads "waiting" in the ledger. */
  await refreshKeyState();
  await paintAll();
}

async function refreshKeyState() {
  let has = false;
  try { has = !!(await accountAi())?.key; } catch { has = false; }
  S.hasKey = has;
  $('#key-warn').hidden = has;
  $('#mk-go').disabled = !has;
  if (has) $('#mk-go').removeAttribute('title');
  else $('#mk-go').title = 'save a model key on your account first';
  return has;
}

$('#gate-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  msg($('#gate-msg'), 'signing in…', 'busy');
  try {
    await db.signIn(toAuthEmail($('#email').value), $('#pass').value);
    $('#gate-msg').textContent = '';
    S.session = await db.session();
    await enterApp();
  } catch (err) {
    msg($('#gate-msg'), plainAuthError(err), 'bad');
  }
});

$('#btn-register').addEventListener('click', async () => {
  const email = toAuthEmail($('#email').value);
  const pass = $('#pass').value;
  if (!email || pass.length < 6) {
    return msg($('#gate-msg'), 'a name or an address, and a password of six characters or more', 'bad');
  }
  try {
    await db.signUp(email, pass);
    S.session = await db.session();
    if (!S.session) return msg($('#gate-msg'), 'check your mailbox to confirm', 'ok');
    await enterApp();
  } catch (err) {
    msg($('#gate-msg'), plainAuthError(err), 'bad');
  }
});
$('#btn-google').addEventListener('click', async () => {
  try { await db.signInWithGoogle(); }
  catch (err) { msg($('#gate-msg'), err.message || String(err), 'bad'); }
});


$('#empty-open-settings')?.addEventListener('click', () => $('#btn-ai')?.click());

/* ── making slips ─────────────────────────────────────────────────── */
$('#mk-go').addEventListener('click', async () => {
  const btn = $('#mk-go');
  if (btn.dataset.busy === '1') return;
  btn.dataset.busy = '1';
  btn.disabled = true; btn.setAttribute('aria-busy', 'true');
  try {
    if (!(await refreshKeyState())) {
      msg($('#mk-msg'), 'save a model key on your account first — ⚙ settings', 'bad');
      return;
    }
    const count = Number($('#mk-count').value) || 1;
    const credits = Number($('#mk-credits').value) || 1;
    const until = $('#mk-until').value || null;
    const label = $('#mk-label').value.trim();
    msg($('#mk-msg'), 'making them…', 'busy');
    try {
      const slips = await db.makeCodes({ count, credits, until, label });
      S.slips = slips;
      renderSlips(slips);
      msg($('#mk-msg'), slips.length + (slips.length === 1 ? ' code made' : ' codes made'), 'ok');
      await paintCodes();
    } catch (err) {
      msg($('#mk-msg'), err.message || String(err), 'bad');
    }
  } finally {
    btn.dataset.busy = '';
    btn.removeAttribute('aria-busy');
    await refreshKeyState().catch(() => {});
  }
});

function renderSlips(slips) {
  const box = $('#slips');
  box.hidden = !slips.length;
  $('#slip-list').innerHTML = slips.map((s) => `
    <li class="slip">
      <span class="slip-code">${esc(s.code)}</span>
      <span class="slip-meta">${s.credits} calls · ${day(s.valid_until)}${s.label ? ' · ' + esc(s.label) : ''}</span>
    </li>`).join('');
  $('#print-slips').textContent = slips.map((s) => (
    `${s.code}   ${s.credits} calls   ${day(s.valid_until)}${s.label ? '   ' + s.label : ''}`
  )).join('\n') + `\n\nuse it as a model key:\n  address  ${DOOR}\n  model    ${readAi().model || '(any the issuer allows)'}\n`;
}

$('#slips-copy').addEventListener('click', async () => {
  const text = S.slips.map((s) => s.code).join('\n');
  try {
    await navigator.clipboard.writeText(text);
    toast('copied');
  } catch {
    toast('the browser said no — select the codes by hand');
  }
});

$('#slips-print').addEventListener('click', () => window.print());

/* ── the codes already made ───────────────────────────────────────── */
async function paintCodes() {
  let rows = [];
  try { rows = await db.listCodes(); } catch (err) { msg($('#mk-msg'), err.message, 'bad'); }
  S.codes = rows;
  $('#codes-none').hidden = rows.length > 0;
  $('#codes').innerHTML = rows.map((c) => {
    const state = c.revoked ? 'revoked'
      : c.redeemed_by ? 'taken ' + when(c.redeemed_at)
      : 'waiting';
    return `<li data-id="${esc(c.id)}">
      <span class="r-label">${esc(c.label)}</span>
      <span class="r-meta">${c.credits} calls · ${day(c.valid_until)}</span>
      <span class="r-state ${c.redeemed_by ? 'used' : 'waiting'}">${esc(state)}</span>
      ${c.revoked ? '' : '<button class="ghost danger" data-kill="code" type="button">revoke</button>'}
    </li>`;
  }).join('');
  $('#codes').querySelectorAll('[data-kill="code"]').forEach((b) => {
    b.onclick = async () => {
      const li = b.closest('li');
      /* a question names the thing it is about: "this code" is not a name */
      const label = S.codes.find((c) => c.id === li.dataset.id)?.label || 'this code';
      if (!confirm(`revoke “${label}”? anyone holding the slip will be refused.`)) return;
      await db.revokeCode(li.dataset.id);
      await paintCodes();
      toast('revoked');
    };
  });
}

/* ── taking a code ────────────────────────────────────────────────── */
$('#rd-go').addEventListener('click', async () => {
  $('#rd-code')?.setAttribute('aria-label', 'use a code');
  const code = $('#rd-code').value.trim();
  if (!code) return msg($('#rd-msg'), 'paste the code first', 'bad');
  msg($('#rd-msg'), 'checking…', 'busy');
  try {
    const got = await db.redeem(code);
    if (!got) throw new Error('that code did not answer');
    $('#rd-out').hidden = false;
    $('#rd-url').textContent = DOOR || 'no door configured';
    $('#rd-model').textContent = got.model || '';
    $('#rd-key').textContent = got.api_key;
    $('#rd-key').dataset.key = got.api_key;
    $('#rd-key').dataset.model = got.model || '';
    msg($('#rd-msg'), `${got.credits} calls, ${day(got.valid_until)}`, 'ok');
    $('#rd-code').value = '';
    await paintKeys();
  } catch (err) {
    msg($('#rd-msg'), err.message || String(err), 'bad');
  }
});

/* A key is one per person, not one per origin: the browser's localStorage is
 * scoped to this host, so "every app here uses it" was false until the key also
 * went to the account (vpl_ai), which every app adopts when a person signs in. */
$('#rd-use').addEventListener('click', async () => {
  const key = $('#rd-key').dataset.key;
  const model = $('#rd-key').dataset.model;
  if (!key) return;
  const next = { url: DOOR, model, key };
  writeAi(next);
  msg($('#rd-use-msg'), 'in this browser now…', 'busy');
  try {
    await saveAccountAi(next);
    msg($('#rd-use-msg'), 'on your account — every app here uses it when you sign in', 'ok');
    /* redeeming on the making account too? the slips button wakes up */
    refreshKeyState().catch(() => {});
  } catch (err) {
    msg($('#rd-use-msg'), `in this browser only — the account refused it: ${err.message || err}`, 'bad');
  }
});

$('#rd-copy').addEventListener('click', async () => {
  const key = $('#rd-key').dataset.key;
  if (!key) return;
  try { await navigator.clipboard.writeText(key); toast('key copied'); }
  catch { toast('the browser said no — select it by hand'); }
});

/* ── keys ─────────────────────────────────────────────────────────── */
async function paintKeys() {
  let rows = [];
  try { rows = await db.listKeys(); } catch (err) { toast(err.message); }
  S.keys = rows;
  $('#keys-none').hidden = rows.length > 0;
  const eo = $('#empty-open-settings'); if (eo) eo.hidden = rows.length > 0;
  const me = S.session?.user?.id;
  $('#keys').innerHTML = rows.map((k) => {
    const mine = k.holder_id === me;
    const state = k.revoked ? 'revoked'
      : k.credits_left < 1 ? 'spent'
      : mine ? 'yours' : 'given out';
    return `<li data-id="${esc(k.id)}" class="${k.credits_left < 1 || k.revoked ? 'spent' : ''}">
      <span class="r-label">${esc(k.label)}</span>
      <span class="r-meta">${k.credits_left} calls left · ${day(k.valid_until)} · ${k.calls} used</span>
      <span class="r-state ${k.credits_left < 1 ? 'low' : mine ? 'used' : 'waiting'}">${state}</span>
      ${k.revoked ? '' : '<button class="ghost danger" data-kill="key" type="button">revoke</button>'}
    </li>`;
  }).join('');
  $('#keys').querySelectorAll('[data-kill="key"]').forEach((b) => {
    b.onclick = async () => {
      const li = b.closest('li');
      const label = S.keys.find((k) => k.id === li.dataset.id)?.label || 'this key';
      if (!confirm(`revoke “${label}”? calls through it stop now.`)) return;
      await db.revokeKey(li.dataset.id);
      await paintKeys();
      toast('revoked');
    };
  });
}

/* ── the ledger ───────────────────────────────────────────────────── */
async function paintCharges() {
  let rows = [];
  try { rows = await db.charges(); } catch { rows = []; }
  S.charges = rows;
  $('#spent-none').hidden = rows.length > 0;
  $('#charges').innerHTML = rows.map((c) => {
    const okCall = c.status >= 200 && c.status < 400;
    const tokens = (c.in_tokens + c.out_tokens)
      ? `${c.in_tokens} in · ${c.out_tokens} out` : 'no tokens';
    return `<li>
      <span class="r-label mono">${esc(c.model || 'unknown model')}</span>
      <span class="r-meta">${when(c.created_at)} · ${tokens} · ${c.ms} ms</span>
      <span class="r-state ${okCall ? 'used' : 'low'}">${okCall ? 'answered' : 'refused ' + c.status}</span>
    </li>`;
  }).join('');
}

async function paintAll() {
  await Promise.all([paintCodes(), paintKeys(), paintCharges()]);
}

/* ── boot ─────────────────────────────────────────────────────────── */
async function boot() {
  const gateTheme = document.getElementById('gate-theme');
  if (gateTheme) gateTheme.onclick = applyTheme;
  $('#btn-out').onclick = async () => { await db.signOut(); location.reload(); };
  lowerField($('#email'));

  /* a default expiry date is a kindness: today plus a year */
  const d = new Date();
  d.setFullYear(d.getFullYear() + 1);
  $('#mk-until').value = d.toISOString().slice(0, 10);

  void db.onAuthChange((s) => { if (!s) showGate(); });

  /* the shared settings dialog speaks REST to `vpl_ai` on its own */
  /* `aiShell` loads with the dock (see mountShell), which sets this too */
  if (aiShell) aiShell.setTokenSource(db.currentToken);

  S.session = await db.session().catch(() => null);
  if (!S.session) return showGate();
  await enterApp();
}

/* Who is signed in, and whether that is still true. Registered before anybody can
 * sign in, because a person who arrived at the gate and only then typed a
 * password must still be noticed by a second tab — so this cannot live inside
 * boot's "there is already a session" branch. Three ways to notice, because one
 * is not enough, and all three ask *storage*: the client in this tab still
 * believes it is whoever loaded the page. */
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
void boot();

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
  const gear = document.getElementById('btn-ai');
  if (gear) gear.onclick = () => SET.open();
  const warnOpen = document.getElementById('key-warn-open');
  if (warnOpen) warnOpen.onclick = () => SET && SET.open();
  /* saved a key in the dialog? the slips button wakes up as soon as it closes */
  const dlg = document.getElementById('ai-dialog');
  if (dlg) dlg.addEventListener('close', () => { refreshKeyState().catch(() => {}); });
}

/* wireSettings() runs from mountShell: it needs the settings module, which is
 * fetched after sign-in. */

/* vp has no document: a code, a key and a ledger. So the dock answers and offers
 * no *use it* — there is nowhere honest for the words to go. */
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
    app: 'vp',
    openSettings: () => SET && SET.open(),
    context: () => ((S.codes || []).length
      ? 'Codes in the drawer:\n' + S.codes.map((c) =>
          `- ${c.label || 'a code'} · ${c.credits} calls · `
          + (c.revoked ? 'revoked' : c.redeemed_by ? 'taken' : 'waiting')).join('\n')
      : ''),
  });
  notices.mountNotice({ app: 'vp', column: '.desk' });
  wireSettings();
}
