/* vpl · vd — documents. Inputs in, one document out.
 *
 * The screen is a desk: the pile you were given on the left, the paper you
 * will send on the right. The model is behind one button, and what it writes
 * lands in a textarea, not in the database's idea of truth — the person edits
 * it, and what is written is theirs.
 *
 * The machine is vendor/engine.js, copied from the suite's shell. This file
 * owns only the desk: which template, which inputs, which output is open.
 */

import * as db from './lib/db.js';
import { mountVote } from './vendor/vote.js';
import { $, esc, toast, msg, debounce } from '../vendor/ui.js';
import { jobDesk } from '../vendor/jobdesk.js';
import { deskScreen } from '../vendor/desk.js';
/* ── what the sign-in screen does not need ───────────────────────────
 * The dock (with the model's own `ai.js` behind it) and the notice banner are
 * for the signed-in screen: a person on the gate has nothing to ask about and no
 * notice to read. Both used to be static imports, so their bytes travelled
 * before a password was typed. They are fetched in `mountShell()`, called from
 * the place where the app shows itself. */
let shellMounted = false, dockMod = null;
/* The shell modules that arrive after sign-in (ai, engine, settings, the dock)
 * are the app's variables; the desk mounts them and reads and sets them
 * through these accessors. `engine` is the one the app's own code calls. */
let ai = null, engine = null, settings = null, AI = null;
const shell = {
  get ai() { return ai; }, set ai(v) { ai = v; },
  get engine() { return engine; }, set engine(v) { engine = v; },
  get settings() { return settings; }, set settings(v) { settings = v; },
  get AI() { return AI; }, set AI(v) { AI = v; },
  get dock() { return dockMod; }, set dock(v) { dockMod = v; },
  get mounted() { return shellMounted; }, set mounted(v) { shellMounted = v; },
};
import { TEMPLATES, DEFAULT_TEMPLATE, templateById } from './templates.js';

const S = {
  session: null,
  projects: [],
  project: null,
  artifacts: [],
  bin: [],             // inputs in the recycle bin
  binMode: false,
  jobBin: false,
  jobsBinned: 0,
  outputs: [],
  role: null,          // owner | edit | view | null
  guest: null,         // null | 'share'
  current: null,       // the output on the desk
  artDraft: null,      // the input open in the dialog
  notes: '',
  busy: false,
  lastMs: 0,
};

/* ── the screen and the desk (vendor/desk.js, vendor/jobdesk.js) ─────
 * The two need each other's functions: the desk opens a job, the job desk
 * paints the rail and the bin. The job desk's functions are poured into one
 * holder, which the desk reads when it calls them. */
const H = {
  loadJob,
  /* VOTE-01: the answer on the desk can be voted on */
  afterOutput: (o) => { mountVote(document.querySelector('#out-vote'), { kind: 'vd_output', target: o.id }).catch(() => {}); },
  aiHooks: { onSaved: () => paintSpec() },
  /* the person's own templates arrive as rows (vpl_templates, app 'vd'); the
   * three built-ins in templates.js stay where they are */
  beforeProjects: async () => {
    const rows = await db.listTemplates().catch(() => []);
    for (const r of rows) if (!TEMPLATES.some((x) => x.id === r.id)) TEMPLATES.push({ ...r });
  },
};
const D = deskScreen({
  S, db,
  app: 'vd',
  thing: 'job',
  emptyLine: 'no jobs yet. one job is one document you have to write.',
  TEMPLATES, DEFAULT_TEMPLATE, templateById,
  tplLabel: (t) => t.label,
  screen: {
    pickExtra: `<button id="tpl-add" class="ghost tpl-btn" type="button"
                title="write your own template — a name and a prompt" aria-label="new template">＋</button>
        <button id="tpl-del" class="ghost tpl-btn" type="button" hidden
                title="remove this template from the list" aria-label="delete this template">✕</button>`,
    word: 'documents',
    railLabel: 'jobs',
    briefPlaceholder: 'what is asked of this job — a sentence is enough',
    briefAria: 'what is asked of this job',
    inputsNote: 'tender papers, minutes, notes, a pdf — what the model reads.',
    answerHead: 'the answer',
    outNone: "the document appears here. read it, change it, print it — what is written is yours, not the model's.",
    welcome: {
      title: 'inputs in, a document out',
      paragraph: 'A job is a pile of papers and the thing you have to write from them: an offer out of a tender, a summary out of a contract, a plan out of minutes. The model reads the pile and proposes; you keep what is true.',
      start: 'start a job',
      fine: 'every figure must come from your papers — a number the model made up is the one thing this app cannot catch for you.',
    },
  },
  shell,
  hooks: H,
});
const { boot, enterApp, renderRail, openJob, mountShell, openAi, paintSpec, paintOutput, generate, start } = D;
Object.assign(H, jobDesk({
  S, db,
  engine: () => engine,
  hooks: {
    paintSpec, renderRail, openJob, mountShell,
    lastField: D.lastField, putInto: D.putInto,
  },
}));
const {
  fmtSize, growBrief, binRowHTML, paintBin, paintJobBin, renderArtifacts, openArtifact,
  paintBusy, toggleBin, restoreInput, purgeInput, emptyBin, scrollBinIntoView,
  loadProjects, copyFromCode, openGuest, useFromDock, dockContext, currentOutput,
  fillPrintDoc, renderWelcome, showGate, wireApp,
} = H;

/* what has to be fetched when a job opens: the pile, the bin, the answers and
 * whether this person may act on it. Adopting them is the desk's (desk.js). */
async function loadJob(id, p) {
  const artifacts = await db.listArtifacts(id).catch(() => []);
  const bin = await db.listArtifacts(id, { bin: true }).catch(() => []);
  const outputs = await db.listOutputs(id).catch(() => []);
  const role = await db.roleOn(p);
  return { role, state: { artifacts, bin, outputs } };
}

/* ── window dressing ──────────────────────────────────────────────── */

/* ── a job on the desk ────────────────────────────────────────────── */

/* title and brief save themselves; a job with no name is a job you lose */
/* Capture the job id and its loaded stamp when the keystroke happens: the
 * debounce may fire after the person has switched to another job. Writing the
 * open text box into whichever job happens to be open then was a real bug. */
const saveProject = debounce(async (id, title, brief, before) => {
  if (!id) return;
  try {
    const saved = await db.updateProject(id, { title, brief }, before);
    if (S.project?.id === id) S.project = saved;
    const row = S.projects.find((p) => p.id === id);
    if (row) Object.assign(row, saved);
    renderRail();
  } catch (err) {
    if (err.code === 'STALE') {
      if (S.project?.id === id) await refreshProject();
      toast('this job changed somewhere else — reloaded the saved copy');
    } else toast(err.message);
  }
});
function queueSaveProject() {
  if (!S.project || S.role !== 'owner') return;
  const title = $('#proj-title').value.trim() || 'untitled job';
  const brief = $('#brief').value;
  saveProject(S.project.id, title, brief, S.project.updated_at);
}

async function refreshProject() {
  if (!S.project) return;
  const active = document.activeElement;
  if (active && (active.id === 'proj-title' || active.id === 'brief')) return;
  const rows = await db.listProjects().catch(() => []);
  const fresh = rows.find((p) => p.id === S.project.id);
  if (!fresh) return;
  S.project = fresh;
  const row = S.projects.find((p) => p.id === fresh.id);
  if (row) Object.assign(row, fresh);
  const t = $('#proj-title'); if (t) t.value = fresh.title || '';
  const b = $('#brief'); if (b) b.value = fresh.brief || '';
  const sel = $('#template'); if (sel && fresh.template) sel.value = fresh.template;
  renderRail(); paintSpec();
}
window.addEventListener('focus', () => { if (S.project && S.role === 'owner') refreshProject().catch(() => {}); });
document.addEventListener('visibilitychange', () => { if (!document.hidden && S.project && S.role === 'owner') refreshProject().catch(() => {}); });

$('#proj-title').addEventListener('input', queueSaveProject);
$('#brief').addEventListener('input', () => { growBrief($('#brief')); queueSaveProject(); });

$('#template').addEventListener('change', async () => {
  if (S.role !== 'owner' || !S.project) return;
  try {
    S.project = await db.updateProject(S.project.id, { template: $('#template').value });
    const row = S.projects.find((p) => p.id === S.project.id);
    if (row) Object.assign(row, S.project);
    renderRail();
    paintSpec();
    paintTplDel();
    toast('the next document follows the new template');
  } catch (err) { msg('#gen-msg', err.message, 'bad'); }
});

/* ── what to make: your own templates ───────────────────────────────
 * A template is a name and a prompt (plus an optional shape and voice), so it
 * is the person's to write and to share. The built-ins stay in code. */
let tplOwn = [];   // the rows this screen added to TEMPLATES (to mark + delete)

function tplOwners() {
  return new Set(tplOwn.map((t) => t.id));
}

/* the ✕ belongs to a row of your own, never to a built-in */
function paintTplDel() {
  const el = $('#tpl-del');
  if (!el) return;
  const id = S.project?.template || $('#template')?.value || '';
  el.hidden = !(S.role === 'owner' && tplOwners().has(id));
}

async function refreshTemplates() {
  const rows = await db.listTemplates().catch(() => []);
  tplOwn = rows;
  for (const r of rows) if (!TEMPLATES.some((x) => x.id === r.id)) TEMPLATES.push({ ...r });
  const sel = $('#template');
  if (sel) sel.dataset.for = '';
  paintSpec();
  paintTplDel();
}

if ($('#tpl-add')) {
  $('#tpl-add').onclick = () => {
    if (S.role !== 'owner') return;
    for (const id of ['#tpl-name', '#tpl-about', '#tpl-task', '#tpl-shape', '#tpl-system']) $(id).value = '';
    if ($('#tpl-team')) $('#tpl-team').checked = false;
    msg('#tpl-msg', '', '');
    $('#tpl-dialog').showModal();
    $('#tpl-name').focus();
  };
  $('#tpl-x').onclick = () => $('#tpl-dialog').close();
  $('#tpl-cancel').onclick = () => $('#tpl-dialog').close();
  $('#tpl-save').onclick = async () => {
    const label = $('#tpl-name').value.trim();
    const task = $('#tpl-task').value.trim();
    if (!label) return msg('#tpl-msg', 'give it a name — the picker has to say something', 'bad');
    if (task.length < 8) return msg('#tpl-msg', 'the task is the prompt: say what the model should do with the pile', 'bad');
    try {
      const row = await db.addTemplate({
        label, about: $('#tpl-about').value, task,
        shape: $('#tpl-shape').value, system: $('#tpl-system').value,
        visibility: $('#tpl-team')?.checked ? 'team' : 'private',
      });
      await refreshTemplates();
      $('#tpl-dialog').close();
      if (S.project) {
        S.project = await db.updateProject(S.project.id, { template: row.id });
        const r = S.projects.find((p) => p.id === S.project.id);
        if (r) Object.assign(r, { template: row.id });
      }
      paintSpec(); renderRail();
      toast('“' + label + '” is in the list, and this job uses it');
    } catch (err) { msg('#tpl-msg', err.message, 'bad'); }
  };
  $('#tpl-del').onclick = async () => {
    const id = S.project?.template;
    if (!id || !tplOwners().has(id) || S.role !== 'owner') return;
    try {
      await db.removeTemplate(id);
      await refreshTemplates();
      S.project = await db.updateProject(S.project.id, { template: DEFAULT_TEMPLATE });
      const r = S.projects.find((p) => p.id === S.project.id);
      if (r) Object.assign(r, { template: DEFAULT_TEMPLATE });
      paintSpec(); renderRail();
      toast('template removed; this job is back to ' + DEFAULT_TEMPLATE);
    } catch (err) { msg('#gen-msg', err.message, 'bad'); }
  };
}

/* ── the pile of inputs ───────────────────────────────────────────── */

/* ── the recycle bin ───────────────────────────────────────────────
 * Four signals, none of them colour alone: the banner names the place and
 * counts it, each list is tinted with a mark strip, the button under the lists
 * is filled, and every row says *restore* instead of the usual tools. */

/* Opening the bin from halfway down a long list used to show a tinted list and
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
  if (S.role === 'view') {
    msg('#art-dlg-msg', 'this shared job is read-only for you — nothing was saved', 'bad');
    return;
  }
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
  } catch (err) {
    const raw = err?.message || String(err);
    msg('#art-dlg-msg', /row-level security|permission denied/i.test(raw)
      ? 'you may read this, not change it — nothing was saved'
      : raw, 'bad');
  }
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

$('#btn-copy').onclick = async () => {
  const o = currentOutput();
  const text = o ? o.body : '';
  if (!text) return toast('nothing to copy yet');
  try {
    await navigator.clipboard.writeText(text);
    toast('the document is on the clipboard');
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

/* ── generate ─────────────────────────────────────────────────────── */
$('#gen').onsubmit = (e) => { e.preventDefault(); generate(); };
$('#btn-first-generate').onclick = () => generate();
$('#notes').addEventListener('keydown', (e) => {
  if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') { e.preventDefault(); generate(); }
});

/* ── the model's door and its key ────────────────────────────────── */
let aiAccount = null;

/* ── who is signed in, and whether it is still who was here ─────────
 * A browser does not promise one person per tab: a second tab can sign in as
 * somebody else and the session in storage is shared. So this tab asks again
 * whenever it becomes visible, and reloads when the answer is not the person
 * whose rows are on screen. Reloading is the honest fix — guessing which row
 * belongs to whom is how one account's data ends up under another's name. */

/* ── settings: one component, the same dialog in every app ──────────
 * The provider list, the tabs, the test call and the theme all live in
 * vendor/settings.js, so two apps cannot drift into two settings dialogs. */

/* ── the settings dialog, and the dock ─────────────────────────────
 * Same dialog as every other app, same dock. The dock reads what is on
 * screen and answers about it; nothing it writes lands anywhere until a
 * person says so. */
/* The document on the desk is the context; the desk's own body field is where
 * an answer goes, through the same autosave as typing. */

/* the page is wired and started once every function above exists */
start();

/* VOTE-01 — the vote box follows the answer on the desk (the desk repaints the
 * output through more than one path, so watch the id instead of a hook) */
setInterval(() => {
  const o = currentOutput();
  const box = document.querySelector('#out-vote');
  if (!o || !box || box.dataset.for === o.id) return;
  box.dataset.for = o.id;
  mountVote(box, { kind: 'vd_output', target: o.id }).catch(() => {});
}, 800);
