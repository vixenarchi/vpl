/* vpl · shell — find: one field over the whole suite (VPL-UX-01).
 *
 * No app knows where a thing lives. A note is in vn, a requirement in vr, a
 * file in vf, a document in vd — and a person remembers the sentence, not the
 * app. This asks the other apps' tables the same way each app asks them: the
 * suite shares one database and one session, so the rows are already readable
 * and no new schema is needed.
 *
 * Client side only: it reads, groups by app and navigates. Nothing is written.
 *
 * Opens from Ctrl/Cmd+K or from the ⌕ button it adds to the desk's header bar
 * (the bar is built by desk.js, so the button is added when it appears).
 */
import { client } from './db.js';

const LIMIT = 120;          // server-matched rows read per table
const SHOWN = 60;           // hits drawn for one query

/* Where each app keeps its words, and how a hit gets back to its own screen. */
const SOURCES = [
  { app: 'notes', url: 'https://vn.terg.hr/', table: 'vn_notes',
    cols: ['title', 'body'], route: (r) => '#/n/' + r.id },
  { app: 'ideas', url: 'https://vi.terg.hr/', table: 'vi_ideas',
    cols: ['text', 'reason', 'exploration'], label: (r) => r.text || 'untitled idea' },
  { app: 'requirements', url: 'https://vr.terg.hr/', table: 'vr_reqs',
    cols: ['ref', 'title', 'statement', 'detail'] },
  { app: 'documents', url: 'https://vd.terg.hr/', table: 'vd_projects',
    cols: ['title', 'brief'], label: (r) => r.title || 'untitled document' },
  { app: 'architecture', url: 'https://va.terg.hr/', table: 'va_jobs',
    cols: ['task', 'note', 'path', 'error'], label: (r) => r.task || r.note || r.path || 'untitled job' },
  { app: 'files', url: 'https://vf.terg.hr/', table: 'vf_nodes',
    cols: ['title', 'file_name'], label: (r) => r.title || r.file_name || 'untitled file' },
  { app: 'compliance', url: 'https://vc.terg.hr/', table: 'vc_targets',
    cols: ['name'], label: (r) => r.name || 'untitled control' },
  { app: 'dictionary', url: 'https://vz.terg.hr/', table: 'vz_pairs',
    cols: ['key', 'value'], label: (r) => r.key || 'untitled word' },
];

const esc = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => (
  { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

const norm = (s) => String(s ?? '').replace(/\s+/g, ' ').trim();

/* ── markup ───────────────────────────────────────────────────────── */
const overlay = document.createElement('div');
overlay.className = 'vfind';
overlay.id = 'vfind';
overlay.hidden = true;
overlay.innerHTML = `
  <div class="vfind-scrim" data-close="1"></div>
  <div class="vfind-panel" role="dialog" aria-modal="true" aria-label="find anything">
    <div class="vfind-field">
      <span class="vfind-mark" aria-hidden="true">⌕</span>
      <input id="vfind-input" class="vfind-input" type="search" role="combobox"
             aria-controls="vfind-list" aria-expanded="true" autocomplete="off"
             spellcheck="false" placeholder="find a note, a requirement, a file, a document… (Ctrl/Cmd+Shift+F)">
      <span id="vfind-status" class="vfind-status" aria-live="polite"></span>
      <button class="vfind-close" type="button" data-close="1" title="close (esc)">esc</button>
    </div>
    <ul id="vfind-list" class="vfind-list" role="listbox" aria-label="hits"></ul>
    <p id="vfind-empty" class="vfind-empty">type to search every app at once</p>
    <div class="vfind-foot">
      <span><kbd>↑</kbd><kbd>↓</kbd> move</span>
      <span><kbd>↵</kbd> open</span>
      <span><kbd>⌘⇧F</kbd> close</span>
    </div>
  </div>`;
(document.body || document.documentElement).appendChild(overlay);

const input = overlay.querySelector('#vfind-input');
const list = overlay.querySelector('#vfind-list');
const empty = overlay.querySelector('#vfind-empty');
const status = overlay.querySelector('#vfind-status');

/* ── state ────────────────────────────────────────────────────────── */
let flat = [];              // drawn rows, in order: { el, go }
let cursor = -1;
let seq = 0;                // a stale answer must not paint over a newer one
let timer = 0;

/* ── reading one table ────────────────────────────────────────────── */
/* Column lists are the apps' own. If a column is not there (an older table),
 * the read falls back to what every table here has, so one hop never blanks
 * the whole search. */
/* Ask the database for rows matching the longest word, in every text column
 * the app owns, instead of reading the first 400 rows and hoping the thing is
 * among them. The suite has 6,900 notes; a global find that only sees the
 * newest 400 is not a global find. All words are then checked locally. */
async function rowsOf(db, src, needle) {
  const cols = src.cols.join(',');
  const expr = src.cols.map((c) => c + '.ilike.*' + needle + '*').join(',');
  try {
    const { data, error } = await db.from(src.table).select(cols).or(expr).limit(LIMIT);
    if (!error) return data || [];
  } catch { /* fall through */ }
  return [];
}

function snippet(text, words) {
  const t = norm(text);
  if (!t) return '';
  const low = t.toLowerCase();
  let at = -1;
  for (const w of words) { const i = low.indexOf(w); if (i >= 0 && (at < 0 || i < at)) at = i; }
  const from = Math.max(0, at - 40);
  const cut = t.slice(from, from + 160);
  return (from > 0 ? '…' : '') + cut + (from + 160 < t.length ? '…' : '');
}

function titleOf(src, row) {
  if (src.label) return norm(src.label(row)) || 'untitled';
  const ref = norm(row.ref);
  const name = norm(row.title || row.term || row.file_name);
  if (ref && name) return ref + ' · ' + name;
  return name || ref || 'untitled';
}

/* ── searching ────────────────────────────────────────────────────── */
async function search(query) {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  if (!words.length) { draw([], query); return; }

  const mine = ++seq;
  let db;
  try { db = await client(); } catch { status.textContent = 'no data'; return; }

  const needle = words.slice().sort((a, b) => b.length - a.length)[0]
    .replace(/[(),*%]/g, ' ').trim() || words[0];
  const hits = [];
  await Promise.all(SOURCES.map(async (src) => {
    let rows;
    try { rows = await rowsOf(db, src, needle); } catch { return; }
    if (mine !== seq) return;
    for (const row of rows) {
      const title = titleOf(src, row);
      const body = norm(src.cols.map((c) => row[c]).filter((v) => typeof v === 'string').join(' '));
      const hay = (title + ' ' + body).toLowerCase();
      if (!words.every((w) => hay.includes(w))) continue;
      const t = title.toLowerCase();
      let score = words.filter((w) => t.includes(w)).length * 20;
      if (t.startsWith(words[0])) score += 40;
      else if (t.includes(words[0])) score += 12;
      score += Math.min(body.length, 400) / 400;
      hits.push({ app: src.app, title, snip: snippet(body.replace(title, ''), words), score, src, row });
    }
  }));
  if (mine !== seq) return;

  hits.sort((a, b) => b.score - a.score);
  draw(hits.slice(0, SHOWN), query);
}

/* ── drawing ──────────────────────────────────────────────────────── */
function draw(hits, query) {
  list.innerHTML = '';
  flat = [];
  cursor = -1;
  empty.hidden = !!hits.length;
  empty.textContent = query
    ? 'nothing matches “' + query + '” in any app'
    : 'type to search every app at once';
  status.textContent = query ? (hits.length ? hits.length + ' hit' + (hits.length === 1 ? '' : 's') : '') : '';

  const groups = new Map();
  for (const h of hits) {
    if (!groups.has(h.app)) groups.set(h.app, []);
    groups.get(h.app).push(h);
  }

  for (const [app, items] of groups) {
    const head = document.createElement('li');
    head.className = 'vfind-group';
    head.setAttribute('role', 'presentation');
    head.innerHTML = '<span class="vfind-app">' + esc(app) + '</span>'
      + '<span class="vfind-count">' + items.length + '</span>';
    list.appendChild(head);

    for (const h of items) {
      const li = document.createElement('li');
      li.className = 'vfind-hit';
      li.setAttribute('role', 'option');
      li.innerHTML = '<span class="vfind-title">' + esc(h.title) + '</span>'
        + '<span class="vfind-where">' + esc(app) + '</span>'
        + (h.snip ? '<span class="vfind-snip">' + esc(h.snip) + '</span>' : '');
      const go = () => openHit(h.src, h.row);
      li.addEventListener('click', go);
      li.addEventListener('mousemove', () => place(flat.findIndex((r) => r.el === li)));
      list.appendChild(li);
      flat.push({ el: li, go });
    }
  }
  if (flat.length) place(0);
}

function place(i) {
  if (!flat.length) return;
  cursor = Math.max(0, Math.min(flat.length - 1, i));
  flat.forEach((r, n) => {
    const on = n === cursor;
    r.el.classList.toggle('is-active', on);
    r.el.setAttribute('aria-selected', on ? 'true' : 'false');
  });
  const el = flat[cursor].el;
  if (el.scrollIntoView) el.scrollIntoView({ block: 'nearest' });
}

/* ── opening one hit ──────────────────────────────────────────────── */
function openHit(src, row) {
  const href = src.url + (src.route ? src.route(row) : '');
  close();
  let here = '';
  try { here = new URL(src.url).origin; } catch { /* a bad url is still a url */ }
  if (location.origin === here) location.assign(href);
  else window.open(href, '_blank', 'noopener');
}

/* ── open, close, keyboard ────────────────────────────────────────── */
function open() {
  if (!overlay.hidden) { input.focus(); input.select(); return; }
  overlay.hidden = false;
  document.documentElement.classList.add('vfind-open');
  input.value = '';
  draw([], '');
  input.focus();
}

function close() {
  overlay.hidden = true;
  document.documentElement.classList.remove('vfind-open');
  seq++;                     // a read still in flight is now unwanted
}

function toggle() { overlay.hidden ? open() : close(); }

overlay.addEventListener('click', (e) => {
  if (e.target.closest('[data-close]')) close();
});

input.addEventListener('input', () => {
  const q = input.value.trim();
  clearTimeout(timer);
  if (!q) { draw([], ''); return; }
  status.textContent = 'searching…';
  timer = setTimeout(() => search(q), 140);
});

overlay.addEventListener('keydown', (e) => {
  if (e.key === 'Escape') { e.preventDefault(); close(); return; }
  if (e.key === 'ArrowDown') { e.preventDefault(); place(cursor + 1); return; }
  if (e.key === 'ArrowUp') { e.preventDefault(); place(cursor - 1); return; }
  if (e.key === 'Enter') {
    e.preventDefault();
    if (flat[cursor]) flat[cursor].go();
  }
});

document.addEventListener('keydown', (e) => {
  const k = (e.key || '').toLowerCase();
  if (k === 'f' && (e.metaKey || e.ctrlKey) && e.shiftKey && !e.altKey) {
    e.preventDefault();
    toggle();
  }
}, true);

/* ── the header button ────────────────────────────────────────────── */
/* The bar belongs to desk.js and is written after this module runs, so the
 * button waits for it instead of racing it. */
function addButton() {
  const bars = document.querySelectorAll('.bar');
  const bar = bars[0];
  if (!bar) return false;
  if (bar.querySelector('#btn-find')) return true;
  const b = document.createElement('button');
  b.id = 'btn-find';
  b.className = 'icon vfind-btn';
  b.type = 'button';
  b.title = 'find anything (Ctrl/Cmd+Shift+F)';
  b.setAttribute('aria-label', 'find anything');
  b.innerHTML = '<span class="vfind-btn-mark" aria-hidden="true">⌕</span><kbd class="vfind-kbd">⌘⇧F</kbd>';
  b.addEventListener('click', open);
  const ai = bar.querySelector('#btn-ai');
  bar.insertBefore(b, ai || null);
  return true;
}

addButton();
if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', addButton);
let tries = 0;
const poll = setInterval(() => {
  if (addButton() || ++tries > 120) clearInterval(poll);
}, 250);



/* ── chat search wrapper (VEC-01) ────────────────────────────────────
 * One read-only entry point for the dock: no embedding model is downloaded in
 * the browser. Until a server-side embed endpoint exists this uses the
 * database's text fallback; its rows are already scoped by chat_can_read.
 * Returns [{ channel, at, from, body, score }]. */
async function searchChat(query, channel = null, limit = 10) {
  const q = String(query ?? '').trim();
  if (!q) return [];
  const db = await client();
  const { data, error } = await db.rpc('chat_text_search', {
    p_query: q, p_channel: channel, p_limit: limit,
  });
  if (error) throw error;
  return (data || []).map((r) => ({
    channel: r.channel, at: r.at, from: r.from_member, body: r.body, score: r.score,
  }));
}

export { open as openFind, close as closeFind, toggle as toggleFind, searchChat };
window.__vplFind = { open, close, toggle, searchChat };
