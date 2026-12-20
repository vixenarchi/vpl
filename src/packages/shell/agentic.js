/* vpl · shell — agentic: the "run an agent" entry point (VPL · Cognizant MVP 0.3).
 *
 * An agent site publishes one file that says what it can do: agent-manifest.json
 * (spec §1, §2). It lists the networks the site owns, the front agent of each,
 * and where the resolved network definition lives. This panel is the visitor's
 * door to that list: it fetches the manifest, says in one sentence what each
 * network does, and stops there.
 *
 * What it deliberately does not do: no inference, no key, no network definition
 * fetched, no peer origin contacted. Choosing a network is a later step; this is
 * only "show me what this site can do", which is the part a person can read.
 *
 * The bar belongs to desk.js and is written after this module runs, so the
 * button waits for it instead of racing it (same as find.js).
 */
import { esc } from './ui.js';

const MANIFEST = '/agent-manifest.json';

/* ── markup ───────────────────────────────────────────────────────── */
const overlay = document.createElement('div');
overlay.className = 'vagent';
overlay.id = 'vagent';
overlay.hidden = true;
overlay.setAttribute('role', 'dialog');
overlay.setAttribute('aria-modal', 'true');
overlay.setAttribute('aria-labelledby', 'vagent-title');
overlay.innerHTML = `
  <div class="vagent-panel" role="document">
    <div class="vagent-head">
      <h2 class="vagent-title" id="vagent-title">run an agent</h2>
      <span class="vagent-sub">what this site publishes</span>
      <button class="vagent-close" id="vagent-close" type="button" title="close" aria-label="close">✕</button>
    </div>
    <div class="vagent-body" id="vagent-body">
      <p class="vagent-say">looking for the manifest…</p>
    </div>
    <div class="vagent-foot">Nothing runs yet. The panel reads one public file and lists it.</div>
  </div>`;
document.body.appendChild(overlay);

const body = overlay.querySelector('#vagent-body');

/* ── reading the manifest ─────────────────────────────────────────── */

/* The spec allows `networks` as a list; the reference implementation also
 * writes it as a map keyed by name. Accept both, and keep the name on each
 * entry so nothing downstream has to guess. */
function networksOf(manifest) {
  const raw = manifest && typeof manifest.networks === 'object' && manifest.networks
    ? manifest.networks : {};
  const rows = Array.isArray(raw)
    ? raw.map((v) => ({ ...(v || {}) }))
    : Object.keys(raw).map((k) => (
      typeof raw[k] === 'object' && raw[k] ? { name: k, ...raw[k] } : { name: k }
    ));
  return rows.filter((r) => r && (r.name || r.hocon));
}

function nameOf(net, i) {
  return String(net.name || net.network || `network ${i + 1}`).trim();
}

/* One sentence, in the manifest's own words when it has them. A publisher's
 * description is the honest answer; a made-up one would be a lie about what the
 * network does, so the fallback stays deliberately plain. */
function says(net) {
  const d = String(net.description || net["short_description"] || net.summary || '').replace(/\s+/g, ' ').trim();
  if (d) return /[.!?]$/.test(d) ? d : d + '.';
  const front = String(net.front_man || net.front_agent || '').trim();
  if (front) return `Runs the ${front} agent, which is this site's way in to ${nameOf(net, 0)}.`;
  return 'A published agent network. The site gives no description, so this is all the manifest says.';
}

function frontOf(net) {
  const f = net.front_man || net.front_agent;
  return f ? `front agent · ${String(f).trim()}` : '';
}

function drawNetworks(nets) {
  const items = nets.map((net, i) => {
    const front = frontOf(net);
    return `
      <li class="vagent-net">
        <span class="vagent-net-name">${esc(nameOf(net, i))}</span>
        <p class="vagent-net-says">${esc(says(net))}</p>
        ${front ? `<p class="vagent-net-front">${esc(front)}</p>` : ''}
      </li>`;
  }).join('');
  body.innerHTML = `<ul class="vagent-list">${items}</ul>`;
}

/* Every way this can fail says what happened and what to do, never a blank box
 * and never a raw exception. */
function drawProblem(what) {
  body.innerHTML = `<p class="vagent-say">${what}</p>`;
}

/* ── load, once per open, with the last good answer kept on screen ── */
let loading = false;

async function load() {
  if (loading) return;
  loading = true;
  try {
    let res;
    try {
      res = await fetch(MANIFEST, { headers: { accept: 'application/json' }, cache: 'no-store' });
    } catch {
      drawProblem(`This site did not answer for <code>agent-manifest.json</code>. Either the file is not
        published yet or it is being served from somewhere this page cannot reach.`);
      return;
    }
    if (!res.ok) {
      drawProblem(res.status === 404
        ? `This site does not publish <code>agent-manifest.json</code> yet, so there are no agents to list.`
        : `The manifest could not be read (the server answered ${res.status}). Nothing else is affected.`);
      return;
    }
    let manifest;
    try {
      manifest = await res.json();
    } catch {
      drawProblem(`<code>agent-manifest.json</code> arrived, but it is not valid JSON, so no networks can be
        listed from it.`);
      return;
    }
    const nets = networksOf(manifest);
    if (!nets.length) {
      drawProblem(`The manifest is readable but names no networks. This site has nothing to run yet.`);
      return;
    }
    drawNetworks(nets);
  } finally {
    loading = false;
  }
}

/* ── open and close ───────────────────────────────────────────────── */
function open() {
  overlay.hidden = false;
  const close = overlay.querySelector('#vagent-close');
  if (close) close.focus();
  load();
}

function close() {
  overlay.hidden = true;
  const b = document.querySelector('#btn-agent');
  if (b) b.focus();
}

function toggle() { overlay.hidden ? open() : close(); }

overlay.addEventListener('click', (e) => { if (e.target === overlay) close(); });
overlay.querySelector('#vagent-close').addEventListener('click', close);
document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape' && !overlay.hidden) { e.preventDefault(); close(); }
}, true);

/* ── the header button ────────────────────────────────────────────── */
/* desk.js writes `.bar` after this module runs, so the button waits for it. */
function addButton() {
  const bar = document.querySelector('.bar');
  if (!bar) return false;
  if (bar.querySelector('#btn-agent')) return true;
  const b = document.createElement('button');
  b.id = 'btn-agent';
  b.className = 'icon vagent-btn';
  b.type = 'button';
  b.title = 'run an agent';
  b.setAttribute('aria-label', 'run an agent');
  b.innerHTML = '<span aria-hidden="true">✦</span>';
  b.addEventListener('click', toggle);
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

export { open as openAgents, close as closeAgents, toggle as toggleAgents };
window.__vplAgents = { open, close, toggle, manifest: MANIFEST };
