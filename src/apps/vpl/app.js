/* vpl · vpl — the start page: the nine apps as one wheel.
 *
 * The list is the suite's own manifest (`apps.json`, the file the switcher
 * already reads): a tenth app is a row there, not a change here. What this
 * page adds is the shape — one bubble each, the name in the middle — and the
 * one door everything else already has: the same gate, the same settings, the
 * same notice, the same dock.
 */
import { toast } from './vendor/ui.js';
import * as db from './vendor/db.js';
import * as who from './vendor/who.js';
import { plainAuthError } from './vendor/words.js';

const $ = (sel) => document.querySelector(sel);
/* the gate's ◐ (gate.js draws it): one press, dark or paper — and the account
 * keeps it, like the settings dialog does in the other apps */
document.addEventListener('click', (e) => {
  if (e.target && e.target.id === 'gate-theme') import('./vendor/i18n.js').then((m) => m.flipTheme());
});
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => (
  { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

const S = { session: null, apps: [] };

function plainError(err) {
  try { return plainAuthError(err) || String(err?.message || err); }
  catch { return String(err?.message || err); }
}

/* ── the wheel ─────────────────────────────────────────────────────── */
async function loadApps() {
  try {
    const res = await fetch('apps.json', { cache: 'no-store' });
    if (res.ok) S.apps = await res.json();
  } catch { /* no manifest: an empty wheel is still a door */ }
  if (!Array.isArray(S.apps)) S.apps = [];
}

function paintWheel() {
  const wheel = $('#wheel');
  if (!wheel) return;
  const list = S.apps.filter((a) => a && a.id && a.id !== 'vpl');
  const n = list.length || 1;
  const R = 36.5;                      /* % of the box from the centre */
  const first = -90;
  const hub = `<div class="hub" id="wheel-hub"><span><b>vpl</b>ten small apps<br>one account</span></div>`;
  wheel.innerHTML = hub + list.map((a, i) => {
    const ang = ((first + (i * 360) / n) * Math.PI) / 180;
    const x = 50 + R * Math.cos(ang);
    const y = 50 + R * Math.sin(ang);
    return `<a class="b" data-id="${esc(a.id)}" href="${esc(a.url || ('https://' + a.id + '.terg.hr/'))}"
               style="left:${x.toFixed(2)}%;top:${y.toFixed(2)}%;--c:var(--c-${(i % 9) + 1})"
               title="${esc(a.name || a.id)}">
      ${esc(a.id)}<span class="n">${esc(a.name || a.id)}</span>
    </a>`;
  }).join('');

  /* the hub says what the bubble under the hand is */
  const h = $('#wheel-hub');
  const home = h ? h.innerHTML : '';
  const say = (a) => {
    if (!h) return;
    h.innerHTML = `<span><b>${esc(a.id)}</b>${esc(a.about || a.name || '')}</span>`;
  };
  for (const el of wheel.querySelectorAll('.b')) {
    const a = list.find((x) => x.id === el.dataset.id);
    if (!a) continue;
    el.addEventListener('mouseenter', () => say(a));
    el.addEventListener('focus', () => say(a));
    el.addEventListener('mouseleave', () => { if (h) h.innerHTML = home; });
    el.addEventListener('blur', () => { if (h) h.innerHTML = home; });
  }
}

/* ── the shell after sign-in ───────────────────────────────────────── */
let dockMod = null;
let mounted = false;

async function mountShell() {
  if (mounted) return;
  mounted = true;
  try {
    const [dock, notices] = await Promise.all([
      import('./vendor/dock.js'), import('./vendor/notices.js'),
    ]);
    dockMod = dock;
    dock.mountDock({ app: 'vpl', openSettings: () => { SET && SET.open(); } });
    notices.mountNotice({ app: 'vpl', column: '.start' });
  } catch { /* the wheel still works without the dock */ }
}

async function wireSettings() {
  try {
    const settings = await import('./vendor/settings.js');
    const ai = await import('./vendor/ai.js');
    SET = settings.mountSettings({
      dialog: $('#ai-dialog'),
      account: {
        who: async () => {
          const s = await db.session();
          const u = s?.user;
          if (!u) return null;
          return { name: u.user_metadata?.full_name || u.user_metadata?.name || '', email: u.email || '' };
        },
        rename: (name) => db.setAccount({ name }),
        password: (pw) => db.setAccount({ password: pw }),
      },
      team: db.teamList ? () => db.teamList() : undefined,
    });
    const gear = $('#btn-ai');
    if (gear) gear.onclick = () => SET && SET.open();
    void ai;
  } catch { /* settings is a comfort, not a requirement */ }
}
let SET = null;

/* ── gate and entry ────────────────────────────────────────────────── */
async function enterApp() {
  await mountShell();
  $('#gate').hidden = true;
  $('#app').hidden = false;
  $('#who').textContent = S.session?.user?.user_metadata?.full_name
    || S.session?.user?.email || '';
  try { who.chip($('#who')); } catch { /* older shell */ }
  if (S.session?.user?.email) $('#who').title = S.session.user.email;
  paintWheel();
  void wireSettings();
}

async function boot() {
  await loadApps();
  paintWheel();
  try {
    S.session = await db.session();
  } catch { S.session = null; }
  if (S.session?.user) { await enterApp(); return; }
  $('#gate').hidden = false;
}

$('#gate-form')?.addEventListener('submit', async (e) => {
  e.preventDefault();
  const m = $('#gate-msg');
  if (m) m.textContent = 'signing in…';
  try {
    await db.signIn(toAuthEmail($('#email').value), $('#pass').value);
    S.session = await db.session();
    await enterApp();
  } catch (err) {
    if (m) m.textContent = plainError(err);
  }
});

$('#btn-register')?.addEventListener('click', async () => {
  const m = $('#gate-msg');
  try {
    await db.signUp(toAuthEmail($('#email').value), $('#pass').value);
    S.session = await db.session();
    if (!S.session) { if (m) m.textContent = 'check your mailbox to confirm'; return; }
    await enterApp();
  } catch (err) { if (m) m.textContent = plainError(err); }
});

$('#btn-google')?.addEventListener('click', async () => {
  try { await db.signInWithGoogle(); }
  catch (err) { const m = $('#gate-msg'); if (m) m.textContent = plainError(err); }
});

$('#btn-out')?.addEventListener('click', async () => {
  try { await db.signOut(); } catch { /* already out */ }
  location.reload();
});

function toAuthEmail(v) {
  const s = String(v || '').trim();
  return s.includes('@') ? s : (s ? s.toLowerCase().replace(/\s+/g, '') + '@vpl.local' : '');
}

boot().catch((e) => {
  $('#app').hidden = false;
  console.error(e);
});

/* ── the public directory ─────────────────────────────────────────────
 * Row level security decides what is here: the view carries only rows flagged
 * public, and reading it needs no account. "add to mine" is a copy (an RPC in
 * the database), never a grant — the original stays the author's. */
async function loadDirectory() {
  const list = $('#dir-list');
  if (!list) return;
  const c = window.__VPL_CONFIG__ || {};
  const q = ($('#dir-q')?.value || '').trim();
  const app = $('#dir-app')?.value || '';
  const params = new URLSearchParams({ select: '*', order: 'listed_at.desc', limit: '60' });
  if (app) params.set('app', 'eq.' + app);
  if (q) params.set('or', `(title.ilike.*${q}*,preview.ilike.*${q}*)`);
  let rows = [];
  try {
    const r = await fetch(`${c.url}/rest/v1/vpl_directory?${params}`, {
      headers: { apikey: c.anon, Authorization: 'Bearer ' + c.anon },
    });
    if (r.ok) rows = await r.json();
  } catch { /* the directory is not the page */ }
  const empty = $('#dir-empty');
  if (empty) empty.hidden = rows.length > 0;
  list.innerHTML = rows.map((r) => `<li data-app="${esc(r.app)}" data-id="${esc(r.id)}">
      <span class="dir-app">${esc(r.app)}</span>
      <span class="dir-t" title="${esc(r.preview || '')}">${esc(r.title)}</span>
      <span class="dir-owner">${esc(r.owner || '')}</span>
      <a href="${esc(linkOf(r))}" target="_blank" rel="noopener">open</a>
      <button type="button" data-copy="${esc(r.id)}">add to mine</button>
    </li>`).join('');
  for (const b of list.querySelectorAll('[data-copy]')) {
    b.onclick = async () => {
      const row = b.closest('li');
      const db = await import('./vendor/db.js');
      const cl = await db.client();
      const { data, error } = await cl.rpc('vpl_directory_copy', { p_app: row.dataset.app, p_id: b.dataset.copy });
      if (error) { toast(error.message || 'could not copy it'); return; }
      toast('copied into your notes');
      window.open(`https://vn.terg.hr/?n=${data}`, '_blank', 'noopener');
    };
  }
}

function linkOf(r) {
  if (r.app === 'vn') return `https://vn.terg.hr/?n=${r.id}`;
  if (r.app === 'vz') return `https://vz.terg.hr/?p=${r.id}`;
  return '#';
}

document.addEventListener('DOMContentLoaded', () => {
  const q = $('#dir-q'), a = $('#dir-app');
  if (!q) return;
  let t = null;
  q.addEventListener('input', () => { clearTimeout(t); t = setTimeout(loadDirectory, 250); });
  a.addEventListener('change', loadDirectory);
  loadDirectory();
});
