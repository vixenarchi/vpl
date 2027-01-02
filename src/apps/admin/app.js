/* vpl · admin — the platform's own screen (admin.terg.hr).
 *
 * Not one of the eleven: no wheel, no switcher, no sharing. It answers "how
 * much is here, who is using it, and what would the janitor take" — and only
 * for an owner (vpl_owners). Everybody else signs in and reads one line.
 *
 * Reads go through vpl_admin_overview() and vpl_quota(); the sweep is
 * vpl_janitor(days, initial), called by an owner on purpose.
 */
import * as db from './vendor/db.js';
import * as who from './vendor/who.js';
import { mountSettings } from './vendor/settings.js';
import { plainAuthError } from './vendor/words.js';

const $ = (s) => document.querySelector(s);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => (
  { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

let cl = null;
let overview = null;

function bytes(n) {
  const b = Number(n || 0);
  if (b < 1024) return b + ' B';
  if (b < 1024 * 1024) return (b / 1024).toFixed(0) + ' KB';
  if (b < 1024 * 1024 * 1024) return (b / 1024 / 1024).toFixed(1) + ' MB';
  return (b / 1024 / 1024 / 1024).toFixed(2) + ' GB';
}

function day(s) {
  if (!s) return '—';
  try { return new Date(s).toISOString().slice(0, 10); } catch { return '—'; }
}

function welcome() {
  if (!overview) return;
  const o = overview;
  $('#cards').innerHTML = `
    <div class="card"><b>${o.accounts}</b><span>accounts</span></div>
    <div class="card"><b>${o.google}</b><span>through Google</span></div>
    <div class="card"><b>${o.owners}</b><span>owners</span></div>
    <div class="card"><b>${Object.values(o.rows || {}).reduce((a, b) => a + Number(b || 0), 0)}</b><span>rows in all apps</span></div>`;
  $('#rows-list').innerHTML = Object.entries(o.rows || {})
    .sort((a, b) => b[1] - a[1])
    .map(([t, n]) => `<li><span>${esc(t)}</span><b>${Number(n).toLocaleString()}</b></li>`).join('');
  paintUsers();
}

function paintUsers() {
  const q = ($('#user-q').value || '').trim().toLowerCase();
  const list = (overview?.users || []).filter((u) => !q || (u.email || '').toLowerCase().includes(q));
  $('#users-body').innerHTML = list.map((u) => {
    const q0 = u.quota || {};
    return `<tr>
      <td>${esc(u.email || '—')}${u.google ? ' <span class="tag">google</span>' : ''}</td>
      <td>${esc(u.plan || 'free')}</td>
      <td>${Number(q0.files || 0).toLocaleString()}</td>
      <td>${bytes(q0.used_bytes)}</td>
      <td>${bytes(q0.max_total_bytes)}</td>
      <td>${u.owner ? 'yes' : ''}</td>
      <td>${day(u.seen)}</td>
    </tr>`;
  }).join('') || '<tr><td colspan="7" class="muted">no accounts match</td></tr>';
}

async function load() {
  cl = await db.client();
  const { data, error } = await cl.rpc('vpl_admin_overview');
  if (error) {
    if (/not an owner/i.test(error.message || '')) { $('#denied').hidden = false; return; }
    $('#denied').hidden = false;
    $('#denied').textContent = 'could not read the overview: ' + error.message;
    return;
  }
  overview = data;
  $('#denied').hidden = true;
  $('#overview').hidden = false;
  $('#users').hidden = false;
  welcome();
}

async function sweep(initial) {
  if (initial && !confirm('Initial sweep: every account that is not ours and not a Google one loses all its rows. Continue?')) return;
  const days = Math.max(1, Number($('#jan-days').value) || 7);
  const run = async () => {
    const { data, error } = await cl.rpc('vpl_janitor', { p_days: days, p_initial: initial });
    const out = $('#jan-out');
    out.hidden = false;
    out.textContent = error ? ('error: ' + error.message) : JSON.stringify(data, null, 2);
    if (!error) await load();
  };
  if (initial) {
    /* the share guards need a signed-in actor; a sweep has none — the RPC is
     * the owner's and the database carries it out with the triggers off */
    await run();
  } else {
    await run();
  }
}

function enterApp() {
  $('#gate').hidden = true;
  $('#app').hidden = false;
  db.session().then((s) => who.paintWho($('#who'), s)).catch(() => {});
  load().catch((e) => { $('#denied').hidden = false; $('#denied').textContent = String(e.message || e); });
}

/* the gate: same form, same words as everywhere */
const gate = $('#gate');
if (gate) {
  gate.innerHTML = `<form id="gate-form" class="gate-form">
    <h1>vpl · admin</h1>
    <label for="email">e-mail</label>
    <input id="email" type="text" autocomplete="username" spellcheck="false">
    <label for="pass">password</label>
    <input id="pass" type="password" autocomplete="current-password">
    <p id="gate-msg" class="gate-msg" aria-live="polite"></p>
    <button id="btn-login" class="primary" type="submit">sign in</button>
  </form>`;
}
$('#gate-form')?.addEventListener('submit', async (e) => {
  e.preventDefault();
  try {
    await db.signIn($('#email').value.trim(), $('#pass').value);
    enterApp();
  } catch (err) {
    $('#gate-msg').textContent = plainAuthError(err) || String(err.message || err);
  }
});

$('#btn-out')?.addEventListener('click', async () => {
  await db.signOut();
  location.reload();
});

$('#jan-sweep')?.addEventListener('click', () => sweep(false));
$('#jan-initial')?.addEventListener('click', () => sweep(true));
$('#user-q')?.addEventListener('input', paintUsers);

/* settings: the same dialog, so the theme and the language are the same here */
$('#btn-ai')?.addEventListener('click', () => {
  const dlg = $('#ai-dialog');
  dlg.showModal();
  mountSettings({ dialog: dlg, account: null, team: null });
});

db.session().then((s) => {
  if (s?.user) enterApp();
  else gate.hidden = false;
});
