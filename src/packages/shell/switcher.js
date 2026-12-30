/* vpl · shell — the app switcher (VPL-UX-03): from any app, one click to any
 * other.
 *
 * The suite is nine products with one look. Until now the only door between
 * them was inside the dock, which is a conversation first and a menu second —
 * so "where am I, and where can I go" was answered at the bottom of the page,
 * in the panel you open to ask a question. This is the same list, put where the
 * question is actually asked: in the bar, next to the app's own name.
 *
 * It mounts itself. Every app copies this file into vendor/ by stage.sh and
 * loads it with one line in index.html; there is no mount call to add to
 * desk.js or to each app.js, and nothing here reads or writes app state. If the
 * bar is not on the page yet (vd and va build it from desk.js) it waits for it.
 *
 * Rules it keeps:
 *   - no external assets, no fonts, no icons: a caret is a character;
 *   - the list is the suite's, and it is right in a dev server as well as in
 *     production (local ports exist for exactly that);
 *   - the panel is a list of links, not a menu, so middle-click and ctrl-click
 *     still work on every row;
 *   - Escape closes and gives the focus back to the button; arrows walk the
 *     list. A keyboard person never has to find the mouse.
 */

/* The nine doors. Kept here rather than fetched so the button is right on the
 * first paint, with no request and no flash of the wrong name; apps.json is
 * then read to pick up a name or url this file does not know about yet. */
const SUITE = [
  { id: 'vpl', name: 'start', url: 'https://vpl.terg.hr/' },
  { id: 'vn', name: 'notes', url: 'https://vn.terg.hr/' },
  { id: 'vi', name: 'ideas', url: 'https://vi.terg.hr/' },
  { id: 'vr', name: 'requirements', url: 'https://vr.terg.hr/' },
  { id: 'vz', name: 'dictionary', url: 'https://vz.terg.hr/' },
  { id: 'vd', name: 'documents', url: 'https://vd.terg.hr/' },
  { id: 'vc', name: 'compliance', url: 'https://vc.terg.hr/' },
  { id: 'vp', name: 'keys & codes', url: 'https://vp.terg.hr/' },
  { id: 'va', name: 'architecture', url: 'https://va.terg.hr/' },
  { id: 'vf', name: 'files', url: 'https://vf.terg.hr/' },
  { id: 'vm', name: 'chat & team', url: 'https://vm.terg.hr/' },
];

/* The dev servers from test-chrome.sh, so the switcher does not send you to
 * production while you are looking at localhost. */
const PORTS = { vn: 8102, vi: 8100, vr: 8101, vz: 8103, vd: 8104, vc: 8105, vp: 8106, va: 8107, vf: 8109 };

/* The desktop PoC (deploy/desktop) serves the same nine on 54322..54330 —
 * its pages are on localhost too, so the port has to answer "which app". */
const POC_PORTS = { vn: 54322, vi: 54323, vr: 54324, vz: 54325, vd: 54326, vc: 54327, vp: 54328, va: 54329, vf: 54330 };

const LOCAL = typeof location !== 'undefined'
  && (location.hostname === '127.0.0.1' || location.hostname === 'localhost');

const onPoc = () => LOCAL && Object.values(POC_PORTS).includes(Number(location.port));

/* One origin, one port, a path per app: `/vn/`, `/vr/` … (src/serve-all). The
 * pages carry absolute paths, so whichever app the path names is the one that
 * answers — the switcher just has to build the same shape of address. */
const inPaths = () => LOCAL && /^\/(vn|vi|vr|vz|vd|vc|vp|va|vf|vpl|vm)\//.test(location.pathname || '');
function urlOf(app) {
  if (LOCAL && inPaths()) return `${location.origin}/${app.id}/`;
  return LOCAL ? `${location.protocol}//${location.hostname}:${(onPoc() ? POC_PORTS : PORTS)[app.id]}/` : app.url;
}

/* Which app is this page? The port answers on a dev server, the first label of
 * the hostname in production ("vn.terg.hr"), and the title ("vn · notes") as a
 * last word — vd and va are served from a port too while their own app.js runs. */
function here() {
  const known = SUITE.map((a) => a.id);
  if (LOCAL && inPaths()) {
    const fromPath = String(location.pathname || '').split('/')[1] || '';
    if (known.includes(fromPath)) return fromPath;
  }
  const port = LOCAL ? Object.keys(PORTS).find((k) => PORTS[k] === Number(location.port))
    || Object.keys(POC_PORTS).find((k) => POC_PORTS[k] === Number(location.port)) : '';
  if (port) return port;
  const label = String(location.hostname || '').split('.')[0];
  if (known.includes(label)) return label;
  const fromTitle = String(document.title || '').split(' · ')[0].trim();
  return known.includes(fromTitle) ? fromTitle : '';
}

/* The panel lives inside the bar and is drawn with the shell's own variables,
 * so it is the same warm paper as everything else and dark mode costs nothing.
 * Injected rather than shipped as a second file: one script line per app is the
 * whole install, and an app's own CSS never has to know this exists. */
const CSS = `
.vpl-sw { position: relative; display: inline-flex; }
.vpl-sw-btn {
  display: inline-flex; align-items: center; gap: 6px; height: 1.9rem;
  padding: 0 8px; font: inherit; font-size: 0.78rem; line-height: 1;
  color: var(--ink-2, #55504a); background: transparent; cursor: pointer;
  border: 1px solid var(--line, #e0d9cd); border-radius: 4px;
  font-variant-numeric: tabular-nums;
}
.vpl-sw-btn:hover { color: var(--ink, #1f1d1a); background: var(--paper-2, #f2eee6); }
.vpl-sw-btn:focus-visible { outline: 2px solid var(--mark, #b4531f); outline-offset: 1px; }
.vpl-sw-btn[aria-expanded="true"] { color: var(--ink, #1f1d1a); background: var(--paper-2, #f2eee6); border-color: var(--line-strong, #cdc3b2); }
.vpl-sw-mark { font-weight: 600; letter-spacing: 0.02em; }
.vpl-sw-word { color: var(--ink-3, #8a8378); max-width: 9rem; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.vpl-sw-caret { color: var(--ink-3, #8a8378); font-size: 0.7rem; }
.vpl-sw-panel {
  position: absolute; top: calc(100% + 6px); right: 0; z-index: 60;
  min-width: 15rem; margin: 0; padding: 4px; list-style: none;
  background: var(--paper, #faf8f4); color: var(--ink, #1f1d1a);
  border: 1px solid var(--line-strong, #cdc3b2); border-radius: 8px;
  box-shadow: 0 8px 24px rgba(31, 29, 26, 0.14);
}
.vpl-sw-panel[hidden] { display: none; }
.vpl-sw-item {
  display: flex; align-items: center; gap: 8px; padding: 6px 8px;
  border-radius: 4px; color: inherit; text-decoration: none; font-size: 0.86rem;
}
.vpl-sw-item:hover, .vpl-sw-item:focus-visible { background: var(--paper-2, #f2eee6); outline: none; }
.vpl-sw-item:focus-visible { box-shadow: inset 0 0 0 1px var(--mark, #b4531f); }
.vpl-sw-item[aria-current="page"] { background: var(--paper-3, #e9e3d8); }
.vpl-sw-item .vpl-sw-item-mark { width: 1.5rem; color: var(--ink-3, #8a8378); font-size: 0.78rem; font-variant-numeric: tabular-nums; }
.vpl-sw-item .vpl-sw-item-name { flex: 1; }
.vpl-sw-item .vpl-sw-item-here { color: var(--mark, #b4531f); font-size: 0.7rem; letter-spacing: 0.04em; text-transform: lowercase; }
.vpl-sw-empty { padding: 6px 8px; color: var(--ink-3, #8a8378); font-size: 0.78rem; }
@media (max-width: 620px) { .vpl-sw-word { display: none; } }
`;

function styleOnce() {
  if (document.getElementById('vpl-sw-css')) return;
  const s = document.createElement('style');
  s.id = 'vpl-sw-css';
  s.textContent = CSS;
  document.head.append(s);
}

function mount() {
  if (document.querySelector('.vpl-sw')) return true;      /* already there */
  const bar = document.querySelector('header.bar, header.top, .bar');
  if (!bar) return false;

  styleOnce();
  const me = here();
  const mine = SUITE.find((a) => a.id === me) || {};

  const wrap = document.createElement('div');
  wrap.className = 'vpl-sw';

  const btn = document.createElement('button');
  btn.type = 'button';
  btn.className = 'vpl-sw-btn';
  btn.id = 'btn-switcher';
  btn.setAttribute('aria-haspopup', 'true');
  btn.setAttribute('aria-expanded', 'false');
  btn.setAttribute('aria-controls', 'vpl-sw-panel');
  btn.title = 'go to another app';
  btn.setAttribute('aria-label', `switch app — now in ${me || 'this one'}`);
  btn.innerHTML = `<span class="vpl-sw-mark">${me || 'vpl'}</span>`
    + `<span class="vpl-sw-word">${mine.name || ''}</span>`
    + '<span class="vpl-sw-caret" aria-hidden="true">▾</span>';

  const panel = document.createElement('ul');
  panel.className = 'vpl-sw-panel';
  panel.id = 'vpl-sw-panel';
  panel.hidden = true;
  panel.setAttribute('role', 'list');
  panel.setAttribute('aria-label', 'the nine apps');

  for (const app of SUITE) {
    const li = document.createElement('li');
    const a = document.createElement('a');
    a.className = 'vpl-sw-item';
    a.href = urlOf(app);
    a.dataset.app = app.id;
    if (app.id === me) {
      a.setAttribute('aria-current', 'page');
      a.title = `you are in ${app.name}`;
    } else {
      a.title = `open ${app.name}`;
    }
    a.innerHTML = `<span class="vpl-sw-item-mark" aria-hidden="true">${app.id}</span>`
      + `<span class="vpl-sw-item-name">${app.name.replace(/[<>&]/g, '')}</span>`
      + (app.id === me ? '<span class="vpl-sw-item-here">here</span>' : '');
    li.append(a);
    panel.append(li);
  }

  wrap.append(btn, panel);

  /* Where in the bar: before the person's name, which is the seat the bar
   * already gives "who and where" — so the app's own buttons keep their places
   * and no app has to move anything. */
  const who = bar.querySelector('#who');
  if (who && who.parentNode === bar) who.before(wrap);
  else bar.append(wrap);

  const items = () => [...panel.querySelectorAll('.vpl-sw-item')];

  function open(focusIndex) {
    panel.hidden = false;
    btn.setAttribute('aria-expanded', 'true');
    const all = items();
    const start = typeof focusIndex === 'number'
      ? focusIndex
      : Math.max(0, all.findIndex((a) => a.dataset.app === me));
    (all[start] || all[0] || btn).focus();
  }
  function close(refocus = true) {
    if (panel.hidden) return;
    panel.hidden = true;
    btn.setAttribute('aria-expanded', 'false');
    if (refocus) btn.focus();
  }

  btn.addEventListener('click', () => (panel.hidden ? open() : close()));
  btn.addEventListener('keydown', (e) => {
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); open(); }
  });

  panel.addEventListener('keydown', (e) => {
    const all = items();
    const at = all.indexOf(document.activeElement);
    if (e.key === 'Escape') { e.preventDefault(); close(); return; }
    if (e.key === 'ArrowDown') { e.preventDefault(); (all[(at + 1) % all.length] || all[0]).focus(); return; }
    if (e.key === 'ArrowUp') { e.preventDefault(); (all[(at - 1 + all.length) % all.length] || all[0]).focus(); return; }
    if (e.key === 'Home') { e.preventDefault(); all[0]?.focus(); return; }
    if (e.key === 'End') { e.preventDefault(); all[all.length - 1]?.focus(); return; }
    if (e.key === 'Tab') { close(); }   /* tabbing out of the list is leaving it */
  });

  /* A click anywhere else, or Escape with the focus outside the panel (the
   * button itself, a field in the bar), closes it too: an open panel behind you
   * is a panel you have to close twice. */
  document.addEventListener('click', (e) => { if (!wrap.contains(e.target)) close(false); });
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && !panel.hidden) { e.preventDefault(); close(); }
  }, true);

  /* apps.json is the suite's own manifest: if it names a door this file does
   * not, take its word for it. Silent on failure — the list above is enough. */
  fetch('apps.json', { cache: 'no-store' })
    .then((r) => (r.ok ? r.json() : null))
    .then((list) => {
      if (!Array.isArray(list)) return;
      for (const app of list) {
        const a = panel.querySelector(`.vpl-sw-item[data-app="${app.id}"]`);
        if (!a) continue;
        if (app.url) a.href = LOCAL ? urlOf(app) : app.url;
        if (app.name) {
          const nameEl = a.querySelector('.vpl-sw-item-name');
          if (nameEl) nameEl.textContent = app.name;
          if (app.id === me) {
            const word = btn.querySelector('.vpl-sw-word');
            if (word) word.textContent = app.name;
          }
        }
      }
    })
    .catch(() => {});

  return true;
}

function boot() {
  if (mount()) return;
  /* vd and va build their bar from desk.js after this file loads. Wait for the
   * bar to appear rather than for a fixed number of ticks, and stop waiting
   * after a few seconds so a page with no bar is not observed forever. */
  const obs = new MutationObserver(() => { if (mount()) obs.disconnect(); });
  obs.observe(document.documentElement, { childList: true, subtree: true });
  setTimeout(() => obs.disconnect(), 8000);
  window.addEventListener('load', () => { if (mount()) obs.disconnect(); });
}

if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot);
else boot();

export { mount };
