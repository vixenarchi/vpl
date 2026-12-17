/* vpl · va — architecture. The pile in, the picture out.
 *
 * The screen is a desk: the pile you were given on the left, the answer you
 * will keep on the right. The model is behind one button, and what it writes
 * lands in a textarea, not in the database's idea of truth — the person edits
 * it, and what is written is theirs.
 *
 * The machine is vendor/engine.js, copied from the suite's shell. This file
 * owns only the desk: which template, which inputs, which output is open.
 */

import * as db from './lib/db.js';
import {
  $, esc, toast, msg, applyTheme, debounce, lowerField, toAuthEmail, displayName,
  wireGate, wireAuth, wireAi, mountShareDialog,
} from '../vendor/ui.js';
import { jobDesk } from '../vendor/jobdesk.js';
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
import { TEMPLATES, DEFAULT_TEMPLATE, templateById as builtinTemplate } from './templates.js';
import { parseDocument, setXY, VIEWS } from './lib/boxes.js';
import { draw } from './lib/draw.js';

/* Loaded in `mountShell()` (after sign-in), not with the page: the model, the */
/* settings dialog and the engine are not needed to show a sign-in screen. */
let ai = null, engine = null, settings = null;

/* The four built-in templates plus the person's own rows. A deleted row is
 * still found here — a job written with it keeps its name and keeps generating
 * — it is only gone from the list you choose from. */
function templateById(id) {
  const own = S.templates.find((t) => t.id === id);
  if (own) return own;
  return builtinTemplate(id);
}
const templateName = (t) => (t && (t.name || t.id)) || '';

const S = {
  session: null,
  projects: [],
  project: null,
  templates: [],      // the person's own "what to make" rows (deleted ones too)
  artifacts: [],
  bin: [],             // inputs in the recycle bin
  binMode: false,
  jobBin: false,
  jobsBinned: 0,
  outputs: [],
  jobs: [],
  role: null,          // owner | edit | view | null
  guest: null,         // null | 'share'
  current: null,       // the output on the desk
  drawing: false,      // the answer read as shapes instead of words
  view: 'all',         // a filter over one box list, not a schema
  artDraft: null,      // the input open in the dialog
  notes: '',
  busy: false,
  lastMs: 0,
};

/* ── the desk: inputs, the bin, the guest page (vendor/jobdesk.js) ─── */
const {
  fmtSize, growBrief, binRowHTML, paintBin, paintJobBin, renderArtifacts, openArtifact,
  paintBusy, toggleBin, restoreInput, purgeInput, emptyBin, scrollBinIntoView,
  loadProjects, copyFromCode, openGuest, useFromDock, dockContext, currentOutput,
  fillPrintDoc, renderWelcome, showGate, wireApp,
} = jobDesk({
  S, db,
  engine: () => engine,
  hooks: { paintSpec, renderRail, openJob, mountShell, lastField, putInto },
});

/* ── window dressing ──────────────────────────────────────────────── */

/* ── boot ─────────────────────────────────────────────────────────── */
async function boot() {
  $('#gate-theme').onclick = () => settings.cycleTheme();
  lowerField($('#email'));
  wireGate({ db, state: S, enter: enterApp });
  wireApp();
  wireAuth({ db, session: () => S.session, ai });

  const params = new URLSearchParams(location.search);
  const code = params.get('s');
  if (code) return openGuest(code);

  S.session = await db.session().catch(() => null);
  if (!S.session) { showGate(); return; }
  await enterApp();
}

/* ── who is signed in, and whether it is still who was here ─────────
 * One person per tab is not something a browser promises: a second tab can
 * sign in as somebody else, and the session in storage is shared. So this tab
 * asks again whenever it comes back into view, and reloads when the answer is
 * not the person whose rows are on screen. Reloading is the honest fix: the
 * alternative is sniffing which row belongs to whom, and getting it wrong. */

async function enterApp() {
  await mountShell();   /* the dock, the notices, the model and the settings */
  /* the account's model key arrives with the person, once (see vn) */
  ai.adoptAccountAi().catch(() => {});
  $('#gate').hidden = true;
  $('#app').hidden = false;
  $('#who').textContent = displayName(S.session);
  who.chip($('#who'));
  $('#who').title = S.session?.user?.email || '';
  AI = wireAi({ db, settings, engine, ai, onSaved: () => { paintSpec(); paintJobs(); }, onAdopted: () => paintSpec() });
  const seqAtBoot = _loadSeq;
  S.templates = await db.listTemplates().catch(() => []);
  await loadProjects();
  const bring = localStorage.getItem('va.copy');
  if (bring) {
    localStorage.removeItem('va.copy');
    await copyFromCode(bring);
    return;
  }
  /* The list takes a round trip, and a person can act while it is in flight:
   * click "new job" in that window and this used to open the *last* job on top
   * of the one they had just asked for — the desk showed somebody's old work,
   * named it "untitled job", and everything done next landed on the wrong row.
   * Whoever touched the desk last wins, so a job opened meanwhile ends this.
   * (`_loadSeq` moves every time a job is opened.) */
  if (_loadSeq !== seqAtBoot) return;
  const last = localStorage.getItem('va.last');
  const open = S.projects.find((p) => p.id === last) || S.projects[0];
  if (open) await openJob(open.id);
  else renderWelcome();
}

/* ── the rail ─────────────────────────────────────────────────────── */

function renderRail() {
  const list = $('#proj-list');
  list.innerHTML = '';
  for (const p of S.projects) {
    const li = document.createElement('li');
    li.className = 'proj-row' + (p.id === S.project?.id ? ' on' : '') + (S.jobBin ? ' bin-row' : '');
    li.dataset.id = p.id;
    const tpl = templateById(p.template);
    const mine = p.user_id === S.session?.user?.id;
    /* in the bin a row has two doors and no pick: put it back, or end it */
    li.innerHTML = S.jobBin
      ? `<span class="pick bin-row-name">${esc(p.title || 'untitled job')}</span>`
        + `<span class="tpl" title="${esc(templateName(tpl))}">${esc(tpl.id)}</span>`
        + '<span class="tools">'
        + '<button class="row-restore" type="button" data-back title="put it back">restore</button>'
        + '<button class="kill" type="button" data-purge title="delete it for good">✕</button>'
        + '</span>'
      : `<button class="pick" type="button">${esc(p.title || 'untitled job')}</button>`
        + `<span class="tpl" title="${esc(templateName(tpl))}">${esc(tpl.id)}</span>`
        + (mine ? '' : '<span class="shared-mark" title="shared with you — not yours to rename">shared</span>')
        /* the bin is the owner's decision, so a shared row gets no ✕ — but the
         * grant addressed to you is yours to give back, or it sits here for ever */
        + (mine
          ? '<button class="kill" type="button" title="move it to the recycle bin">✕</button>'
          : '<button class="leave" type="button" title="remove it from your list — it stays theirs">leave</button>');
    list.append(li);
  }
  $('#proj-none').hidden = S.projects.length > 0;
  $('#proj-none').textContent = S.jobBin ? 'nothing in the bin.' : 'no jobs yet. one job is one picture you have to draw in words.';
}

$('#proj-list').addEventListener('click', async (e) => {
  const kill = e.target.closest('.kill');
  const leave = e.target.closest('.leave');
  const back = e.target.closest('[data-back]');
  const purge = e.target.closest('[data-purge]');
  const row = e.target.closest('.proj-row');
  if (!row) return;
  const id = row.dataset.id;
  if (back) {
    const p = S.projects.find((x) => x.id === id);
    await db.restoreProject(id);
    /* restoring leaves the bin and opens what was restored: a job that comes
     * back into a list you are not looking at is a job that came back silently */
    S.jobBin = false;
    await loadProjects();
    await openJob(id).catch(() => {});
    toast('“' + (p?.title || 'the job') + '” is back');
    return;
  }
  if (purge) {
    const p = S.projects.find((x) => x.id === id);
    if (!confirm(`delete “${p?.title || 'this job'}” for good?`)) return;
    await db.deleteProject(id);
    await loadProjects();
    return;
  }
  if (leave) {
    const p = S.projects.find((x) => x.id === id);
    if (!confirm(`Remove “${p?.title || 'this'}” from your list? It stays theirs.`)) return;
    try {
      await db.leaveShare(id);
      if (S.project?.id === id) { S.project = null; }
      await loadProjects();
      toast('removed from your list — it is still theirs');
    } catch (err) {
      toast(err.message || 'could not leave');
    }
    return;
  }

  if (kill) {
    const p = S.projects.find((x) => x.id === id);
    /* ✕ bins. A job holds a whole document, so it keeps its words and the
     * rail's bin is the way back; nothing is destroyed from the live list. */
    await db.binProject(id);
    if (S.project?.id === id) S.project = null;
    await loadProjects();
    if (S.projects[0]) await openJob(S.projects[0].id);
    else renderWelcome();
    toast('“' + (p?.title || 'the job') + '” is in the recycle bin');
    return;
  }
  await openJob(id);
});

/* The bin in the rail: a switch, a count, a sentence, and an emptying that asks
 * with a number in it. */

$('#btn-job-bin').onclick = async () => {
  S.jobBin = !S.jobBin;
  await loadProjects();
};

$('#btn-new').onclick = async () => {
  const p = await db.createProject('untitled job', DEFAULT_TEMPLATE);
  await loadProjects();
  await openJob(p.id);
  $('#proj-title').focus();
  $('#proj-title').select();
  document.body.dataset.rail = '';
};

$('#btn-first').onclick = () => $('#btn-new').click();

$('#btn-projects').onclick = () => {
  document.body.dataset.rail = document.body.dataset.rail === 'open' ? '' : 'open';
};

/* ── a job on the desk ────────────────────────────────────────────── */

let _loadSeq = 0;

async function openJob(id) {
  /* the sequence moves even when nothing is fetched: a slow open still in the
   * air must not land afterwards and take the screen back */
  const seq = ++_loadSeq;
  if (S.project?.id === id) { document.body.dataset.rail = ''; return; }
  const p = S.projects.find((x) => x.id === id) || null;
  if (!p) { S.project = null; return renderWelcome(); }
  localStorage.setItem('va.last', id);
  /* Everything below is a round trip, and a person can open another job while
   * these are in flight. S.project was set here before the answers came back,
   * so a slow, superseded open left the desk showing one job while every save
   * went to another — a title typed on screen landed on somebody's older work.
   * The job that is on screen and the job being saved to are now the same
   * object: the assignment happens at the end, and only for the last open. */
  const artifacts = await db.listArtifacts(id);
  const bin = await db.listArtifacts(id, { bin: true }).catch(() => []);
  const outputs = await db.listOutputs(id);
  const jobs = await db.listJobs(id).catch(() => []);
  const role = await db.roleOn(p);
  if (seq !== _loadSeq) return;             // only the last answer counts
  S.project = p;
  S.artifacts = artifacts;
  S.bin = bin;
  S.outputs = outputs;
  S.jobs = jobs;
  S.role = role;
  S.current = S.outputs[0]?.id || null;
  document.body.dataset.role = S.role || 'view';
  document.body.dataset.guest = '';
  $('#welcome').hidden = true;
  $('#spec').hidden = false;
  $('#btn-own').hidden = S.role === 'owner' || !S.role;
  $('#guest-banner').hidden = true;
  renderRail();
  paintSpec();
  paintJobs();
}

function paintSpec() {
  const p = S.project;
  if (!p) return renderWelcome();
  /* never write into a field the person is typing in: a late repaint must not
   * eat the words between two keystrokes */
  const title = $('#proj-title');
  if (document.activeElement !== title && title.value !== p.title) title.value = p.title;
  title.readOnly = S.role !== 'owner';
  const brief = $('#brief');
  if (document.activeElement !== brief && brief.value !== (p.brief || '')) brief.value = p.brief || '';
  growBrief(brief);

  /* "what to make": the four built-in templates and the person's own rows.
   * The old line asked for `t.label`, which the templates never carried — every
   * option came out empty. The list is rebuilt only when it really changed, so
   * a repaint cannot close the picker under a cursor. */
  const sel = $('#template');
  const chosen = p.template || DEFAULT_TEMPLATE;
  /* a template that was deleted while this job still uses it stays listed, so
   * the picker never claims a different template than the one that will run */
  const stale = S.templates.find((t) => t.id === chosen && t.deleted_at);
  const choices = [...TEMPLATES, ...S.templates.filter((t) => !t.deleted_at), ...(stale ? [stale] : [])];
  const sig = choices.map((t) => t.id + ':' + (t.name || '') + (t.deleted_at ? ':x' : '')).join('|');
  if (sel.dataset.sig !== sig) {
    sel.innerHTML = choices.map((t) => `<option value="${esc(t.id)}">${esc(templateName(t))}${t.deleted_at ? ' (deleted)' : ''}</option>`).join('');
    sel.dataset.sig = sig;
  }
  sel.value = choices.some((t) => t.id === chosen) ? chosen : DEFAULT_TEMPLATE;
  const tpl = templateById(chosen);
  const about = [];
  if (tpl.about) about.push(tpl.about);
  if (tpl.needs) about.push('expects: ' + tpl.needs);
  $('#template-about').textContent = about.length ? '— ' + about.join('. ') + '.' : '';
  /* delete belongs to the rows you made; the four built-ins are code */
  const ownRow = S.templates.some((t) => t.id === chosen && !t.deleted_at);
  $('#tpl-del').hidden = !(S.role === 'owner' && ownRow);
  $('#tpl-del').disabled = !(S.role === 'owner' && ownRow);

  const words = S.artifacts.reduce((n, a) => n + engine.countWords(a.text), 0);
  $('#proj-meta').textContent = [
    `${S.artifacts.length} input${S.artifacts.length === 1 ? '' : 's'}`,
    words ? `${words.toLocaleString()} words to read` : 'nothing to read yet',
    engine.hasKey() ? engine.modelName() : 'no model key yet',
  ].join(' · ');

  renderArtifacts();
  paintOutput();
  /* a job runs code on the owner's desk, and the database refuses anybody
   * else's job (VA-1, `va_jobs_add`). A button that cannot do what it says is
   * worse than a button that is not there, so a guest does not get one — and
   * the message says who does. */
  const runs = S.role === 'owner';
  $('#btn-first-generate').hidden = !runs;
  $('#btn-generate').hidden = !runs;
  if (!runs && S.project) msg('#gen-msg', 'the owner starts a job here — you can edit the pile and the answer', '');
  else if (runs) msg('#gen-msg', '', '');
}

/* title and brief save themselves; a job with no name is a job you lose */
const saveProject = debounce(async () => {
  if (!S.project || S.role !== 'owner') return;
  const title = $('#proj-title').value.trim() || 'untitled job';
  const brief = $('#brief').value;
  try {
    S.project = await db.updateProject(S.project.id, { title, brief });
    const row = S.projects.find((p) => p.id === S.project.id);
    if (row) Object.assign(row, S.project);
    renderRail();
  } catch (err) { toast(err.message); }
});

$('#proj-title').addEventListener('input', saveProject);
$('#brief').addEventListener('input', () => { growBrief($('#brief')); saveProject(); });

$('#template').addEventListener('change', async () => {
  if (S.role !== 'owner' || !S.project) return;
  try {
    S.project = await db.updateProject(S.project.id, { template: $('#template').value });
    const row = S.projects.find((p) => p.id === S.project.id);
    if (row) Object.assign(row, S.project);
    renderRail();
    paintSpec();
    toast('the next answer follows the new template');
  } catch (err) { msg('#gen-msg', err.message, 'bad'); }
});

/* ── what to make: your own templates ───────────────────────────────
 * A template is a name and a prompt (plus an optional shape and voice), so it
 * is the person's to write and to remove. The four built-ins stay in code —
 * they work for anybody, with no account. */
$('#tpl-add').onclick = () => {
  if (S.role !== 'owner') return;
  for (const id of ['#tpl-name', '#tpl-about', '#tpl-task', '#tpl-shape', '#tpl-system']) $(id).value = '';
  msg('#tpl-msg', '', '');
  $('#tpl-dialog').showModal();
  $('#tpl-name').focus();
};
$('#tpl-x').onclick = () => $('#tpl-dialog').close();
$('#tpl-cancel').onclick = () => $('#tpl-dialog').close();
$('#tpl-save').onclick = async () => {
  const name = $('#tpl-name').value.trim();
  const task = $('#tpl-task').value.trim();
  if (!name) return msg('#tpl-msg', 'give it a name — the picker has to say something', 'bad');
  if (task.length < 8) return msg('#tpl-msg', 'the task is the prompt: say what the model should do with the pile', 'bad');
  try {
    const row = await db.addTemplate({
      name, about: $('#tpl-about').value, task,
      shape: $('#tpl-shape').value, system: $('#tpl-system').value,
    });
    S.templates.push(row);
    $('#tpl-dialog').close();
    if (S.project) {
      S.project = await db.updateProject(S.project.id, { template: row.id });
      const r = S.projects.find((p) => p.id === S.project.id);
      if (r) Object.assign(r, { template: row.id });
    }
    paintSpec(); renderRail();
    toast('“' + name + '” is in the list, and this job uses it');
  } catch (err) { msg('#tpl-msg', err.message, 'bad'); }
};
$('#tpl-del').onclick = async () => {
  const id = S.project?.template;
  const row = S.templates.find((t) => t.id === id && !t.deleted_at);
  if (!row || S.role !== 'owner') return;
  try {
    await db.removeTemplate(row.id);
    row.deleted_at = new Date().toISOString();
    S.project = await db.updateProject(S.project.id, { template: DEFAULT_TEMPLATE });
    const r = S.projects.find((p) => p.id === S.project.id);
    if (r) Object.assign(r, { template: DEFAULT_TEMPLATE });
    paintSpec(); renderRail();
    toast('“' + row.name + '” is off the list; this job is back to ' + DEFAULT_TEMPLATE);
  } catch (err) { msg('#gen-msg', err.message, 'bad'); }
};

/* ── the pile of inputs ───────────────────────────────────────────── */

/* ── the recycle bin ───────────────────────────────────────────────
 * Four signals, none of them colour alone: the banner names the place and
 * counts it, each list is tinted with a mark strip, the button under the lists
 * is filled, and every row says *restore* instead of the usual tools. */

/* Opening the bin from halfway down a long list showed a tinted list and
 * nothing else: the banner that names the place was above the fold. The place
 * announces itself when you enter it. */

$('#artifacts').addEventListener('click', async (e) => {
  const li = e.target.closest('.art');
  if (!li) return;
  const a = S.binMode
    ? S.bin.find((x) => x.id === li.dataset.id)
    : S.artifacts.find((x) => x.id === li.dataset.id);
  if (!a) return;

  if (e.target.closest('[data-back]')) return restoreInput(a);
  if (e.target.closest('[data-purge]')) return purgeInput(a);

  if (e.target.closest('.del')) {
    /* ✕ removes it from the job, not from the world: the words go to the bin */
    await db.binArtifact(a.id);
    S.artifacts = S.artifacts.filter((x) => x.id !== a.id);
    S.bin = [{ ...a, deleted_at: new Date().toISOString() }, ...S.bin];
    renderArtifacts();
    paintSpec();
    toast('“' + (a.title || 'the input') + '” is in the recycle bin');
    return;
  }
  if (e.target.closest('.dl')) {
    try {
      const url = await db.fileUrl(a.file_path);
      window.open(url, '_blank', 'noopener');
    } catch (err) { toast(err.message); }
    return;
  }
  openArtifact(a);
});

$('#btn-bin').onclick = toggleBin;
$('#btn-bin-empty').onclick = emptyBin;

$('#btn-add-text').onclick = () => openArtifact(null);
$('#art-x').onclick = () => $('#art-dialog').close();
$('#art-x2').onclick = () => $('#art-dialog').close();

$('#art-save').onclick = async () => {
  const d = S.artDraft;
  if (!d || !S.project) return;
  const title = $('#art-title').value.trim() || 'untitled input';
  const text = $('#art-text').value;
  msg('#art-dlg-msg', 'saving…', 'busy');
  try {
    if (d.id) {
      const row = await db.updateArtifact(d.id, { title, text });
      const i = S.artifacts.findIndex((x) => x.id === d.id);
      if (i >= 0) S.artifacts[i] = row;
    } else {
      const row = await db.addArtifact(S.project.id, {
        kind: d.kind || 'text', title, text,
        file_path: d.file_path, file_name: d.file_name,
        file_size: d.file_size, file_mime: d.file_mime,
      });
      S.artifacts.push(row);
    }
    $('#art-dialog').close();
    renderArtifacts();
    paintSpec();
  } catch (err) { msg('#art-dlg-msg', err.message, 'bad'); }
};

$('#art-del').onclick = async () => {
  const d = S.artDraft;
  if (!d?.id) return;
  try {
    await db.binArtifact(d.id);
    const gone = S.artifacts.find((x) => x.id === d.id);
    if (gone) S.bin = [{ ...gone, deleted_at: new Date().toISOString() }, ...S.bin];
    S.artifacts = S.artifacts.filter((x) => x.id !== d.id);
    $('#art-dialog').close();
    renderArtifacts();
    paintSpec();
  } catch (err) { msg('#art-dlg-msg', err.message, 'bad'); }
};

/* ── files: a pdf becomes text, the original stays in the bucket ──── */
$('#btn-add-file').onclick = () => $('#file-input').click();

$('#file-input').addEventListener('change', async (e) => {
  const files = [...e.target.files];
  e.target.value = '';
  if (!files.length || !S.project) return;
  for (let i = 0; i < files.length; i++) {
    const file = files[i];
    msg('#art-msg', `reading ${file.name} (${i + 1}/${files.length})…`, 'busy');
    let stored = null;
    try {
      stored = await db.uploadFile(S.project.id, file);
    } catch (err) {
      msg('#art-msg', `${file.name}: ${err.message}`, 'bad');
      continue;
    }
    const got = await engine.extract(file, (page, pages) => {
      msg('#art-msg', `${file.name} — page ${page} of ${pages}`, 'busy');
    });
    try {
      const row = await db.addArtifact(S.project.id, {
        kind: got.kind,
        title: file.name,
        text: got.text,
        file_path: stored.path, file_name: stored.name,
        file_size: stored.size, file_mime: stored.mime,
      });
      S.artifacts.push(row);
    } catch (err) {
      msg('#art-msg', `${file.name}: ${err.message}`, 'bad');
    }
  }
  renderArtifacts();
  paintSpec();
  msg('#art-msg', `${files.length} added`, 'ok');
  toast('read it, then generate');
});

/* ── the output on the desk ───────────────────────────────────────── */

function paintOutput() {
  const o = currentOutput();
  const body = $('#out-body');
  const none = $('#out-none');
  const versions = $('#out-versions');

  if (!o) {
    none.hidden = false;
    body.hidden = true;
    versions.hidden = true;
    $('#out-meta').textContent = '';
    body.value = '';
    S.drawing = false;
    paintDrawing();
    return;
  }
  none.hidden = true;
  body.hidden = !!S.drawing;            // read as words, or read as shapes
  if (body.value !== o.body) body.value = o.body;
  body.readOnly = S.role === 'view';

  versions.hidden = S.outputs.length < 2;
  /* an answer is a paper, and a paper has a name: two reports from two evenings
   * should not be told apart by a word count alone */
  versions.innerHTML = S.outputs.map((x, i) => {
    const label = x.title || (i === 0 ? 'just now' : engine.when(x.created_at));
    return `<option value="${x.id}">${esc(label)} · ${engine.countWords(x.body)} words</option>`;
  }).join('');
  versions.value = o.id;
  $('#out-meta').textContent = `${engine.countWords(o.body).toLocaleString()} words · ${engine.when(o.created_at)}`;
  paintDrawing();
}

$('#out-versions').addEventListener('change', () => {
  S.current = $('#out-versions').value;
  paintOutput();
});

/* Autosave the document. Silent by design: the person writes, the row follows
 * 750 ms later, and nothing jumps. */
const saveOutput = debounce(async () => {
  const o = currentOutput();
  if (!o || S.role === 'view') return;
  const body = $('#out-body').value;
  if (body === o.body) return;
  try {
    const row = await db.updateOutput(o.id, { body });
    o.body = row.body;
    o.updated_at = row.updated_at;
    $('#out-meta').textContent = `${engine.countWords(o.body).toLocaleString()} words · ${engine.when(o.updated_at)}`;
  } catch (err) { toast('could not save: ' + err.message); }
});

$('#out-body').addEventListener('input', saveOutput);

/* ── the drawing: the same answer, read as shapes ───────────────────
 * The text is the truth. This parses the answer's fenced box list, draws it,
 * and the only thing it may write back is where a box sits — because a drag is
 * a way of editing `x` and `y`, and those are lines in the yaml like any other.
 * Nothing here decides what the architecture is; it shows what somebody wrote. */
function listOfAnswer() {
  const o = currentOutput();
  return o ? parseDocument(o.body) : { boxes: [], arrows: [], problems: [], blocks: 0 };
}

function paintDrawing() {
  const o = currentOutput();
  const wrap = $('#draw');
  const btn = $('#btn-draw');
  const list = listOfAnswer();
  const has = list.boxes.length > 0;

  btn.hidden = !has;
  if (!has) { S.drawing = false; }
  if (!has || !S.drawing) { wrap.hidden = true; btn.classList.remove('on'); return; }

  wrap.hidden = false;
  btn.classList.add('on');
  btn.textContent = 'text';
  for (const b of document.querySelectorAll('#draw-views .view')) b.classList.toggle('on', b.dataset.view === S.view);

  const counted = draw($('#draw-svg'), list, {
    view: S.view,
    onMove: (id, x, y) => moveBox(id, x, y),
  });

  $('#draw-count').textContent = `${counted.boxes} boxes · ${counted.arrows} arrows`
    + (S.view === 'all' ? '' : ` · ${S.view}`);

  const strip = $('#draw-strip');
  const problems = list.problems;
  strip.hidden = !problems.length;
  if (problems.length) {
    strip.textContent = problems.length === 1
      ? '1 thing to fix: ' + problems[0]
      : `${problems.length} things to fix: ` + problems.slice(0, 3).join(' · ')
        + (problems.length > 3 ? ' · …' : '');
  }
  if (!o) strip.hidden = true;
}

/* a drag writes two lines and saves like typing does */
function moveBox(id, x, y) {
  const o = currentOutput();
  if (!o || S.role === 'view') return;
  const next = setXY($('#out-body').value, id, x, y);
  if (next === $('#out-body').value) return;
  $('#out-body').value = next;
  saveOutput();
  paintDrawing();
}

$('#btn-draw').onclick = () => {
  S.drawing = !S.drawing;
  $('#btn-draw').textContent = S.drawing ? 'text' : 'drawing';
  paintOutput();
};

$('#draw-views').addEventListener('click', (e) => {
  const b = e.target.closest('[data-view]');
  if (!b) return;
  S.view = b.dataset.view;
  paintDrawing();
});

$('#btn-copy').onclick = async () => {
  const o = currentOutput();
  const text = o ? o.body : '';
  if (!text) return toast('nothing to copy yet');
  try {
    await navigator.clipboard.writeText(text);
    toast('the answer is on the clipboard');
  } catch { toast('the browser refused the clipboard'); }
};

$('#btn-print').onclick = () => {
  const o = currentOutput();
  if (!o) return toast('nothing to print yet');
  fillPrintDoc();
  window.print();
};

/* Ctrl+P is the other way to print, and it used to print a blank page: the
 * `.print-doc` sheet is what the print CSS shows, and it was only ever filled by
 * the button. The work is the same either way — the whole document, once. */

window.addEventListener('beforeprint', fillPrintDoc);

/* ── the hand-off ─────────────────────────────────────────────────── */
/* The desk never commands a shell. It writes a folder — task.md plus the pile
 * as text — and a row that says "queued". An agent that already has an account
 * and a shell polls the row, works in the folder, and writes its answer back.
 * Nothing here can execute anything, which is the only reason it is safe to
 * leave a page like this on the open internet. */

const JOB_WORDS = { queued: 'waiting', running: 'working', done: 'answered', failed: 'gave up' };

function jobWhen(j) {
  return engine.when(j.done_at || j.started_at || j.created_at);
}

function slugName(s, i) {
  const base = String(s || '').toLowerCase().replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '').slice(0, 40) || 'input';
  return String(i + 1).padStart(2, '0') + '-' + base + '.md';
}

/* The task the agent reads: our template id in the front matter, then the brief,
 * the note, and a list of what is in inputs/ — no paths it did not get. */
function taskFor(job, refs) {
  const p = S.project;
  const lines = [
    '---',
    'template: ' + job.template,
    'title: ' + (p?.title || 'untitled job'),
    '---',
    '',
    '## What is asked',
    (p?.brief || '').trim() || '[no brief — say so in the report rather than inventing one]',
    '',
  ];
  if (job.note.trim()) lines.push('## How it should be done', job.note.trim(), '');
  lines.push('## On the pile', ...refs.map((r) => '- inputs/' + r), '');
  return lines.join('\n');
}

async function handOver() {
  const p = S.project;
  /* A job is code on a machine, not a paragraph: only the desk's owner hands
   * one over, and the database says the same thing (va_jobs_add). */
  if (!p || S.role !== 'owner') {
    if (S.role === 'edit') toast('an editor writes text — the owner hands work to an agent');
    return;
  }
  const texts = S.artifacts.filter((a) => (a.text || '').trim());
  if (!texts.length) return toast('the pile is empty — paste the brief first');
  const btn = $('#btn-hand');
  btn.disabled = true;
  msg('#hand-msg', 'writing the job…', 'busy');
  try {
    const job = await db.addJob(p.id, {
      template: $('#template').value,
      note: $('#notes').value.trim(),
      task: (p.brief || '').trim(),
    });
    const dir = p.id + '/jobs/' + job.id;
    const refs = texts.map((a, i) => ({ a, name: slugName(a.title, i) }));
    for (const r of refs) {
      await db.jobPut(dir + '/inputs/' + r.name,
        '# ' + (r.a.title || 'input') + '\n\n' + r.a.text);
    }
    const files = S.artifacts.filter((a) => a.file_path);
    await db.jobPut(dir + '/task.md', taskFor({ ...job, note: $('#notes').value.trim() }, refs.map((r) => r.name))
      + (files.length ? '\n## Files that did not travel\n'
        + files.map((f) => '- ' + f.file_name + ' (in the desk, not in this folder)').join('\n') + '\n' : ''));
    const saved = await db.updateJob(job.id, { path: dir });
    S.jobs.unshift(saved);
    paintJobs();
    msg('#hand-msg', 'handed over — an agent picks it up when it is running', 'good');
    startPolling();
  } catch (err) {
    msg('#hand-msg', 'could not hand it over: ' + err.message, 'bad');
  } finally {
    btn.disabled = false;
  }
}

$('#btn-hand').onclick = handOver;

function paintJobs() {
  const list = $('#jobs');
  const mine = S.jobs || [];
  list.innerHTML = '';
  /* the hand-over is the owner's: an editor sees the panel's work but not the
   * button that starts a machine (va_jobs_add in the database agrees) */
  $('#handoff').hidden = S.role === 'view' || !S.project;
  $('#btn-hand').hidden = S.role !== 'owner';
  if (S.role !== 'owner') {
    $('#hand-msg').textContent = 'the owner of this desk hands work to an agent';
  }
  if (!mine.length) return;
  for (const j of mine) {
    const li = document.createElement('li');
    li.className = 'job ' + j.status;
    const files = Array.isArray(j.files) ? j.files : [];
    li.innerHTML = `<div class="job-line">
        <span class="job-what">${esc(templateName(templateById(j.template)) || j.template)}</span>
        <span class="job-state"><i class="mark"></i>${esc(JOB_WORDS[j.status] || j.status)}</span>
        <span class="job-when muted">${esc(jobWhen(j))}</span>
      </div>`
      + (j.error ? `<p class="job-err">${esc(j.error)}</p>` : '')
      + (j.status === 'done'
        ? `<div class="job-acts">
             <button class="ghost" type="button" data-act="keep">keep what came back</button>
             <button class="link" type="button" data-act="drop">drop</button>
           </div>`
        : (j.status === 'failed'
          ? `<div class="job-acts"><button class="link" type="button" data-act="drop">drop</button></div>`
          : '<p class="job-wait muted">the desk checks again by itself</p>'));
    if (j.status === 'done' && files.length) {
      li.insertAdjacentHTML('beforeend', '<ul class="job-files">'
        + files.map((f) => `<li><span>${esc(f.name)}</span>`
          + (/\.ya?ml$/i.test(f.name) ? '<em class="job-draw">a list the desk can draw</em>' : '')
          + '</li>').join('') + '</ul>');
    }
    li.querySelectorAll('[data-act]').forEach((b) => {
      b.onclick = () => (b.dataset.act === 'keep' ? keepJob(j) : dropJob(j));
    });
    list.append(li);
  }
}

/* The reverse pull, in its smallest form. An agent that read a real environment
 * comes back with a list of boxes; a list of boxes is a drawing. So keeping the
 * job keeps the report *and*, if one of the files is a list, the list as an
 * answer of its own — the canvas reads answers, so nothing new is stored and no
 * second kind of truth appears. If the file cannot be read, the report is still
 * kept: one unreadable file is not a reason to lose the answer. */
async function listFromJob(j) {
  const files = (Array.isArray(j.files) ? j.files : []);
  for (const f of files) {
    if (!/\.ya?ml$/i.test(f.name)) continue;
    try {
      const text = await db.jobText(j.path + '/out/files/' + f.name);
      if (parseDocument(text).boxes.length) return { name: f.name, text };
    } catch { /* fall through to the next file */ }
  }
  return null;
}

async function keepJob(j) {
  const title = (templateName(templateById(j.template)) || j.template) + ' — ' + jobWhen(j);
  try {
    const body = (j.report || '').trim() || '[the agent said nothing]';
    const out = await db.addOutput(S.project.id, { kind: 'report', title, body });
    S.outputs.unshift(out);

    /* a list came back? then the person gets the picture with the paper */
    const pulled = await listFromJob(j);
    let drawn = null;
    if (pulled) {
      drawn = await db.addOutput(S.project.id, {
        kind: 'code', title: pulled.name + ' — ' + jobWhen(j), body: pulled.text,
      });
      S.outputs.unshift(drawn);
    }

    S.current = drawn ? drawn.id : out.id;
    paintOutput();
    if (drawn) { S.drawing = true; S.view = 'all'; paintOutput(); }

    const files = (Array.isArray(j.files) ? j.files : []);
    for (const [i, f] of files.entries()) {
      const a = await db.addArtifact(S.project.id, {
        kind: 'file', title: f.name, text: '', file_path: j.path + '/out/files/' + f.name,
        file_name: f.name, file_size: f.size || 0, file_mime: '', pos: 90 + i,
      });
      S.artifacts.push(a);
    }
    await db.updateJob(j.id, { status: 'done' });
    renderArtifacts();
    paintSpec();
    if (drawn) toast('kept — the report, the file on the pile, and a drawing of the list');
    else toast(files.length ? 'kept, with ' + files.length + ' file(s) on the pile' : 'kept as a new answer');
  } catch (err) { toast('could not keep it: ' + err.message); }
}

async function dropJob(j) {
  try {
    await db.deleteJob(j.id);
    S.jobs = S.jobs.filter((x) => x.id !== j.id);
    paintJobs();
  } catch (err) { toast('could not drop it: ' + err.message); }
}

/* A job in flight is the only reason to ask again. Nothing polls a settled list. */
function startPolling() {
  clearInterval(startPolling._t);
  const flight = (S.jobs || []).some((j) => j.status === 'queued' || j.status === 'running');
  if (!flight || !S.project) return;
  startPolling._t = setInterval(async () => {
    if (!S.project) return clearInterval(startPolling._t);
    try {
      const fresh = await db.listJobs(S.project.id);
      const changed = JSON.stringify(fresh) !== JSON.stringify(S.jobs);
      S.jobs = fresh;
      if (changed) paintJobs();
      if (!fresh.some((j) => j.status === 'queued' || j.status === 'running')) {
        clearInterval(startPolling._t);
      }
    } catch { /* the desk is not the thing that broke */ }
  }, 6000);
}

/* ── generate ─────────────────────────────────────────────────────── */
$('#gen').onsubmit = (e) => { e.preventDefault(); generate(); };
$('#btn-first-generate').onclick = () => generate();
$('#notes').addEventListener('keydown', (e) => {
  if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') { e.preventDefault(); generate(); }
});

async function generate() {
  if (S.busy || !S.project) return;
  if (S.role !== 'owner') {
    /* the sentence, not a silent return: a press that does nothing is a bug */
    msg('#gen-msg', 'the owner starts a job here — you can edit the pile and the answer', 'bad');
    return;
  }
  const tpl = templateById(S.project.template);
  if (!S.artifacts.length) {
    msg('#gen-msg', 'nothing to read yet — add an input first', 'bad');
    return;
  }
  if (!engine.hasKey()) {
    msg('#gen-msg', 'no model key yet — paste one in the settings', 'bad');
    openAi();
    return;
  }

  const notes = $('#notes').value.trim();
  const messages = engine.buildMessages({
    template: tpl, project: S.project, artifacts: S.artifacts, notes,
  });
  const promptNote = [
    `template: ${tpl.id}`,
    `inputs: ${S.artifacts.map((a) => a.title || a.kind).join(' · ')}`,
    notes ? `notes: ${notes}` : '',
  ].filter(Boolean).join('\n').slice(0, 8000);

  const t0 = Date.now();
  paintBusy(true, t0);
  let run = null;
  try {
    run = await db.startRun(S.project.id, {
      template: tpl.id, model: engine.modelName(), notes, prompt: promptNote,
    });
    const answer = await engine.callModel(messages);
    if (!answer || !answer.trim()) throw new Error('the model answered with nothing');
    await db.finishRun(run.id, { status: 'done', took_ms: Date.now() - t0 });
    const out = await db.addOutput(S.project.id, {
      run_id: run.id, kind: tpl.kind, title: tpl.out, body: answer,
    });
    S.outputs.unshift(out);
    S.current = out.id;
    S.notes = '';
    $('#notes').value = '';
    paintOutput();
    msg('#gen-msg', `written in ${Math.round((Date.now() - t0) / 1000)} s — read it, then change what is not true`, 'ok');
  } catch (err) {
    if (run) {
      await db.finishRun(run.id, {
        status: 'failed', error: String(err.message || err).slice(0, 300),
        took_ms: Date.now() - t0,
      }).catch(() => {});
    }
    if (err.code === engine.NO_KEY) openAi();
    msg('#gen-msg', String(err.message || 'the model did not answer').slice(0, 220), 'bad');
  } finally {
    paintBusy(false);
  }
}

/* ── settings: one component, the same dialog in every app ──────────
 * The list of providers, the tabs, the test call and the theme all live in
 * vendor/settings.js. This file only says where the dialog is and what to
 * repaint after a key changes. */
let AI = null;

/* A browser with no key takes the account's, so the pane is never empty just
 * because this is a different machine. */
async function openAi() { await AI?.open(); }

/* ── sharing ──────────────────────────────────────────────────────── */
/* the dialog is the suite's (vendor/ui.js), wired to this app's shares table */
mountShareDialog({ db, project: () => S.project });

/* ── a guest reads ────────────────────────────────────────────────── */

$('#btn-own').onclick = async () => {
  const code = new URLSearchParams(location.search).get('s');
  if (!S.session) {
    /* the gate is one page away: keep the link, sign in, and the copy is made
     * on the way in, so nobody has to find the link again */
    try { if (code) localStorage.setItem('va.copy', code); } catch { /* private mode */ }
    location.href = location.pathname;
    return;
  }
  try {
    const p = await db.copyToMe(S.project, S.artifacts, S.outputs);
    toast('a copy is yours');
    if (code) history.replaceState({}, '', location.pathname);
    await loadProjects();
    await openJob(p.id);
  } catch (err) { toast(err.message); }
};

/* ── keys a person reaches for ────────────────────────────────────── */
window.addEventListener('keydown', (e) => {
  const typing = /^(INPUT|TEXTAREA|SELECT)$/.test(document.activeElement?.tagName || '');
  if (e.key === 'Escape' && document.body.dataset.rail === 'open') document.body.dataset.rail = '';
  if (!typing && e.key === 'n' && (e.metaKey || e.ctrlKey)) {
    e.preventDefault();
    $('#btn-new').click();
  }
});

boot().catch((err) => {
  console.error(err);
  $('#gate').hidden = false;
  msg('#gate-msg', 'could not start: ' + err.message, 'bad');
});

/* ── the settings dialog, and the dock ─────────────────────────────
 * Same dialog as every other app, same dock. The dock reads what is on
 * screen and answers about it; nothing it writes lands anywhere until a
 * person says so. */
/* The document on the desk is the context; the desk's own body field is where
 * an answer goes, through the same autosave as typing. */

async function mountShell() {
  if (shellMounted) return;
  shellMounted = true;
  const [dock, notices, aiM, engineM, settingsM] = await Promise.all([
    import('./vendor/dock.js'), import('./vendor/notices.js'),
    import('./vendor/ai.js'), import('./vendor/engine.js'), import('./vendor/settings.js'),
  ]);
  ai = aiM; engine = engineM; settings = settingsM;
  ai.setTokenSource(db.currentToken);
  dockMod = dock;
  dock.mountDock({
    app: 'va',
    openSettings: () => AI && AI.set.open(),
    context: dockContext,
    onUse: useFromDock,
  });
  notices.mountNotice({ app: 'va', column: ['#spec', '#welcome'] });
}

/* The rail is a place where words pile up, so its width is the person's
 * to choose; the grip on its edge writes --rail-w and this app's layout
 * already asks for that width. */
mountRail(document.getElementById('projects'), { app: 'va' });
