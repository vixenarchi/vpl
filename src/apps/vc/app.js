/* vpl · vc — compliance. Rules and proofs in, a verdict for every control out.
 *
 * The same desk as vd, with two piles instead of one: *standardi* (the rule)
 * and *proofs* (the proof). The report is text a person can edit; above it a
 * strip counts the verdict lines — number and word together, never colour
 * alone. The engine is vendor/engine.js; this file owns the two piles and the
 * strip, nothing else.
 */

import { mountVote } from './vendor/vote.js';
import * as db from './lib/db.js';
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
import { TEMPLATES, DEFAULT_TEMPLATE, templateById, nounsFor } from './templates.js';

/* Loaded in `mountShell()` (after sign-in), not with the page: the model, the
 * settings dialog and the engine are not needed to show a sign-in screen. They
 * are the app's variables; the desk mounts them and reaches them through these
 * accessors. */
let ai = null, engine = null, settings = null, AI = null;
const shell = {
  get ai() { return ai; }, set ai(v) { ai = v; },
  get engine() { return engine; }, set engine(v) { engine = v; },
  get settings() { return settings; }, set settings(v) { settings = v; },
  get AI() { return AI; }, set AI(v) { AI = v; },
  get dock() { return dockMod; }, set dock(v) { dockMod = v; },
  get mounted() { return shellMounted; }, set mounted(v) { shellMounted = v; },
};

const S = {
  session: null,
  projects: [],
  project: null,
  artifacts: [],       // the check's own pile (rules, and shared proofs)
  tArtifacts: [],      // the selected row's own proofs
  targets: [],         // the batch: one row is one check
  /* A run covers everything unless a person says otherwise, so the sets start
   * empty and an empty set means "all". Selecting is how a subset is said. */
  selT: new Set(),     // rows chosen for the run
  selStd: new Set(),   // rules chosen for the run
  selEv: new Set(),    // proofs chosen for the run
  targetBin: [],
  target: null,        // which row is on the desk; null is the check itself
  batch: false,        // a run is in flight (stop is the only verb)
  bin: [],             // inputs in the recycle bin
  binMode: false,
  jobBin: false,
  jobsBinned: 0,
  outputs: [],
  role: null,          // owner | edit | view | null
  guest: null,         // null | 'share'
  current: null,       // the output on the desk
  artDraft: null,      // the input open in the dialog
  lib: [],             // the standards this person keeps
  libBin: [],          // standards in the bin
  libShowBin: false,
  libDraft: null,      // the standard open in the library editor
  notes: '',
  busy: false,
  lastMs: 0,
};

/* ── the screen and the desk (vendor/desk.js, vendor/jobdesk.js) ─────
 * The two need each other's functions: the desk opens a job, the job desk
 * paints the rail and the bin. The job desk's functions are poured into one
 * holder, which the desk reads when it calls them.
 *
 * vc is the same desk with two piles: how the piles are drawn (renderArtifacts,
 * openArtifact) stays here; the bin, the jobs list, the guest page and the
 * dock's context come from the job desk with "check" wording and the batch of
 * targets switched on. */
const H = {
  loadJob,
  aiHooks: { onSaved: () => paintSpec() },
  /* the person's own templates are rows (vpl_templates, app 'vc'); the
   * built-ins in templates.js stay, and a row borrows the default nouns */
  beforeProjects: async () => {
    const rows = await db.listTemplates().catch(() => []);
    const nouns = TEMPLATES[0]?.nouns;
    for (const r of rows) if (!TEMPLATES.some((x) => x.id === r.id)) TEMPLATES.push({ ...r, nouns });
  },
  /* the library drawer is small and private: it comes with the account, so an
   * input can always say which standard it was copied from */
  afterWireAi: () => { loadLibrary().catch(() => {}); },
  /* the paper: two piles, a tally per row, and the findings strip */
  meta: specMeta,
  beforePiles: (tpl) => paintNouns(tpl),
  afterArtifacts: () => paintTargets(),
  afterPaint: () => { $('#btn-from-lib').hidden = S.role !== 'owner'; },
  pile: () => [...S.artifacts.filter((a) => a.kind === 'standard'), ...evRows()],
  promptExtra: () => (S.target ? `target: ${S.targets.find((t) => t.id === S.target)?.name || S.target}` : ''),
  runExtra: () => ({ targetId: S.target }),
  outExtra: () => ({ target_id: S.target }),
  afterAnswer,
  emptyOutput: () => { $('#findings').hidden = true; },
  afterOutput: (o) => paintFindings(o.body),
  voteKind: 'vc_output',
};
const D = deskScreen({
  S, db,
  app: 'vc',
  thing: 'check',
  emptyLine: 'nothing checked yet. one check is one set of rules held against one set of proofs.',
  purgeExtra: ' it takes its proofs and reports with it.',
  shareIntro: 'A guest who <b>can read</b> reads the standards, the evidence and'
    + ' the report. A guest who <b>can write</b> may add to all three and'
    + ' generate. The name, the template and the sharing stay with you.',
  TEMPLATES, DEFAULT_TEMPLATE, templateById,
  tplLabel: (t) => t.label,
  shell,
  hooks: H,
});
const { boot, enterApp, renderRail, openJob, mountShell, openAi, paintSpec, paintOutput, generate, start } = D;
Object.assign(H, jobDesk({
  S, db,
  engine: () => engine,
  thing: 'check',
  targets: true,
  inputWord: 'thing',
  intro: 'vpl · vc, a compliance desk: standards and evidence in, a report '
    + 'out that says PASS, FAIL or UNKNOWN for each line.',
  noJob: 'No job is open.',
  hooks: {
    paintSpec, renderRail, openJob, mountShell,
    lastField: D.lastField, putInto: D.putInto, renderArtifacts, openArtifact,
  },
}));
const {
  fmtSize, growBrief, binRowHTML, paintBin, paintJobBin, paintBusy, toggleBin,
  restoreInput, purgeInput, emptyBin, scrollBinIntoView, loadProjects, copyFromCode,
  openGuest, useFromDock, dockContext, currentOutput, fillPrintDoc, renderWelcome,
  showGate, wireApp,
} = H;

/* ── the paper's own counts, and the tally a report leaves ─────────── */
/* the meta line: how many rules, how many proofs of the row on the desk, and
 * how many rows in the batch. Croatian counts the genitive plural after any
 * number but one: 1 standard, 2 standards — the same noun cannot serve both,
 * so the pack carries both. */
function specMeta(tpl) {
  const n = tpl.nouns;
  const pile = evRows();
  const words = [...S.artifacts, ...pile].reduce((k, a) => k + engine.countWords(a.text), 0);
  const nStd = S.artifacts.filter((a) => a.kind === 'standard').length;
  const nEv = pile.length;
  return [
    `${nStd} ${nStd === 1 ? n.rule : n.ruleCount}`,
    `${nEv} ${nEv === 1 ? n.proof : n.proofCount}`,
    S.targets.length ? `${S.targets.length} ${S.targets.length === 1 ? n.target : n.targetCount}` : '',
    words ? `${words.toLocaleString()} words to read` : 'nothing to read yet',
    engine.hasKey() ? engine.modelName() : 'no model key yet',
  ].filter(Boolean).join(' · ');
}

/* a row that has a report has a tally: the list sorts by what was found */
async function afterAnswer(answer) {
  if (!S.target) return;
  const c = countVerdicts(answer);
  const row = S.targets.find((t) => t.id === S.target);
  try {
    const upd = await db.updateTarget(S.target, {
      status: 'done', n_pass: c.pass, n_fail: c.fail, n_unknown: c.unknown, error: '',
    });
    if (row) Object.assign(row, upd);
    paintTargets();
  } catch { /* the report is written; a tally that failed is not a lost report */ }
}

/* what has to be fetched when a check opens: the rules, the batch, the proofs
 * of the row on the desk, the bin, the reports and whether this person may act */
async function loadJob(id, p) {
  const artifacts = await db.listArtifacts(id);
  const targets = await db.listTargets(id).catch(() => []);
  /* a queue never survives a page: nobody is watching a row that says it is
   * running, so it is queued again, in its own place */
  if (targets.some((t) => t.status === 'running')) db.requeueRunning(id).catch(() => {});
  const target = targets[0]?.id || null;
  const tArtifacts = target ? await db.listArtifacts(id, { targetId: target }) : [];
  const bin = await db.listArtifacts(id, { bin: true }).catch(() => []);
  const outputs = await db.listOutputs(id, { targetId: target });
  const role = await db.roleOn(p);
  return {
    role,
    state: {
      artifacts, targets, targetBin: [], target,
      selT: new Set(), selStd: new Set(), selEv: new Set(),
      tArtifacts, bin, outputs,
    },
  };
}

/* ── what to make: your own templates ─────────────────────────────── */
let tplOwn = [];

function tplOwners() { return new Set(tplOwn.map((t) => t.id)); }

function paintTplDel() {
  const el = $('#tpl-del');
  if (!el) return;
  const id = S.project?.template || $('#template')?.value || '';
  el.hidden = !(S.role === 'owner' && tplOwners().has(id));
}

async function refreshTemplates() {
  const rows = await db.listTemplates().catch(() => []);
  const nouns = TEMPLATES[0]?.nouns;
  tplOwn = rows;
  for (const r of rows) if (!TEMPLATES.some((x) => x.id === r.id)) TEMPLATES.push({ ...r, nouns });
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

/* ── window dressing ──────────────────────────────────────────────── */

/* ── a job on the desk ────────────────────────────────────────────── */

/* Every noun on this screen comes from the template pack, so a job ad does not
 * read like an audit. One place, so the head, the button and the empty line
 * agree with each other. */
function paintNouns(tpl) {
  const n = tpl.nouns;
  $('#std-head').textContent = n.rules;
  $('#ev-head').textContent = n.proofs;
  $('#tgt-head').textContent = n.targets;
  $('#btn-add-standard').textContent = '＋ ' + n.rule;
  $('#btn-add-evidence').textContent = '＋ ' + n.proof;
  $('#btn-add-target').textContent = '＋ ' + n.target;
  $('#btn-add-target').title = S.targets.length >= MAX_TARGETS
    ? `${MAX_TARGETS} is the cap — one call each, and somebody has to read them`
    : 'add one more';
  $('#std-note').textContent = `the rules — a policy, a checklist, a law's paragraph.`;
  $('#ev-note').textContent = S.target
    ? `what proves it for this ${n.target} — this pile is only theirs.`
    : `what proves it — minutes, a configuration, a screenshot, a pdf.`;
  const who = S.targets.find((t) => t.id === S.target);
  $('#ev-who').hidden = !who;
  if (who) {
    $('#ev-who').innerHTML = `<button type="button" class="ev-clear" title="back to the whole check">${esc(who.name || 'unnamed')} ✕</button>`;
  }
}

/* Which proofs belong to the desk: the selected row's own, or the check's. */
function evRows() {
  return S.target ? S.tArtifacts : S.artifacts.filter((a) => a.kind !== 'standard');
}

/* title and brief save themselves; a job with no name is a job you lose */
const saveProject = debounce(async () => {
  if (!S.project || S.role !== 'owner') return;
  const title = $('#proj-title').value.trim() || 'untitled check';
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
    toast('the next document follows the new template');
  } catch (err) { msg('#gen-msg', err.message, 'bad'); }
});

/* ── the two piles ────────────────────────────────────────────────── */
/* ── the recycle bin ───────────────────────────────────────────────
 * Four signals, none of them colour alone: the banner names the place and
 * counts it, each list is tinted with a mark strip, the button under the lists
 * is filled, and every row says *restore* instead of the usual tools. */

/* ── the batch ─────────────────────────────────────────────────────── */
/* Fifty offers, or one job ad and a pile of CVs. One row is one check: its own
 * proofs, its own report, its own counts. The queue moves because a person
 * pressed a button and stops when they leave — there is no scheduler here. */
const MAX_TARGETS = 50;
const TGT_WORD = { queued: 'waiting', running: 'running', done: 'done', failed: 'failed' };

function targetRow(t, i) {
  const on = t.id === S.target;
  const c = { pass: t.n_pass, fail: t.n_fail, unknown: t.n_unknown };
  const tally = t.status === 'done'
    ? `<span class="verdict pass"><b>${c.pass}</b> pass</span>`
      + `<span class="verdict fail"><b>${c.fail}</b> fail</span>`
      + `<span class="verdict unknown"><b>${c.unknown}</b> unknown</span>`
    : t.error ? `<span class="tgt-why">${esc(t.error.slice(0, 80))}</span>`
      : '';
  const chosen = S.selT.has(t.id);
  return `<li class="tgt st-${t.status}${on ? ' on' : ''}${chosen ? ' chosen' : ''}" data-id="${t.id}">
      <button class="tgt-pick" type="button" aria-pressed="${chosen}"
              title="${chosen ? 'leave this row out of the run' : 'put this row in the run'}"><span class="pos">${chosen ? '✓' : i + 1}</span></button>
      <input class="tgt-name" type="text" value="${esc(t.name || '')}"
             aria-label="name of this row" spellcheck="false"${S.role === 'view' ? ' readonly' : ''}>
      <span class="tgt-state">${t.status === 'queued' ? 'not run yet' : (TGT_WORD[t.status] || esc(t.status))}</span>
      <span class="tgt-tally">${tally}</span>
      <button class="tgt-run" type="button" title="run just this one" aria-label="run just this one"
              ${S.role === 'view' || S.batch ? 'disabled' : ''}>▶</button>
      <button class="tgt-del" type="button" title="remove — it waits in the recycle bin"
              ${S.role === 'view' ? 'hidden' : ''}>✕</button>
    </li>`;
}

function targetBinRows() {
  return S.targetBin.map((t) => `<li class="art in-bin tgt-bin" data-id="${t.id}" data-tgt="1">
      <span class="kind">row</span>
      <span class="what"><span class="name">${esc(t.name || 'unnamed row')}</span>
        <span class="line">its own ${esc(nounsFor(S.project?.template).proofs)} and report</span></span>
      <span class="tools">
        <button class="row-restore" type="button" data-back title="put it back">restore</button>
        <button class="del" type="button" data-purge title="delete it for good">✕</button>
      </span>
    </li>`).join('');
}

function paintTargets() {
  const tpl = templateById(S.project?.template);
  const n = tpl.nouns;
  const wrap = $('#targets-wrap');
  const show = !!n.batch || S.targets.length > 0;
  wrap.hidden = !show;
  if (!show) return;
  $('#tgt-count').textContent = S.targets.length ? String(S.targets.length) : '';
  $('#btn-add-target').disabled = S.targets.length >= MAX_TARGETS || S.role === 'view';
  /* a repaint that rebuilds the list must give the caret back to the field it
   * took it from: a change of selection is not a reason to stop typing */
  const live = document.activeElement;
  const keep = live?.classList?.contains('tgt-name') ? live.closest('.tgt')?.dataset.id : null;
  let caret = null;
  try { caret = keep ? [live.selectionStart, live.selectionEnd] : null; } catch { caret = null; }
  $('#targets').innerHTML = S.targets.map((t, i) => targetRow(t, i)).join('');
  if (keep) {
    const inp = $(`#targets .tgt[data-id="${keep}"] .tgt-name`);
    if (inp) {
      inp.focus();
      try { inp.setSelectionRange(caret[0] ?? inp.value.length, caret[1] ?? inp.value.length); } catch { /* readonly */ }
    }
  }
  const chosen = chosenTargets();
  const calls = chosen.length;
  const run = $('#btn-run-all');
  run.disabled = S.batch || S.role === 'view' || !calls;
  run.textContent = S.batch ? 'running…'
    : (S.selT.size ? `run ${calls} chosen` : `run all ${calls || ''}`).trim();
  run.title = S.batch ? 'one at a time — stop finishes the one in flight'
    : `${calls} call${calls === 1 ? '' : 's'}, one after another`;
  $('#btn-stop').hidden = !S.batch;
  $('#btn-tgt-all').disabled = !S.targets.length || S.batch;
  $('#btn-tgt-none').disabled = !S.selT.size || S.batch;
  if (!S.batch && !$('#tgt-run-msg').dataset.keep) {
    $('#tgt-run-msg').textContent = S.targets.length
      ? (S.selT.size ? `${calls} of ${S.targets.length} chosen · ${calls} × 1 call` : `${calls} × 1 call`)
      : '';
  }
}

async function selectTarget(id) {
  S.target = id || null;
  const projectId = S.project?.id;
  if (!projectId) return;
  S.tArtifacts = S.target ? await db.listArtifacts(projectId, { targetId: S.target }) : [];
  S.outputs = await db.listOutputs(projectId, { targetId: S.target });
  S.current = S.outputs[0]?.id || null;
  paintNouns(templateById(S.project.template));
  renderArtifacts();
  paintTargets();
  paintOutput();
}

async function addTargetRow() {
  if (S.role === 'view' || !S.project) return;
  const n = nounsFor(S.project.template);
  if (S.targets.length >= MAX_TARGETS) {
    return toast(`${MAX_TARGETS} is the cap — one call each`);
  }
  try {
    const t = await db.addTarget(S.project.id, `${n.target} ${S.targets.length + 1}`);
    S.targets.push(t);
    await selectTarget(t.id);
    const inp = $(`#targets .tgt[data-id="${t.id}"] .tgt-name`);
    if (inp) { inp.focus(); inp.select(); }
  } catch (err) { toast('could not add it: ' + err.message); }
}

async function binTargetRow(t) {
  try {
    await db.binTarget(t.id);
    S.targets = S.targets.filter((x) => x.id !== t.id);
    S.targetBin = [{ ...t, deleted_at: new Date().toISOString() }, ...S.targetBin];
    if (S.target === t.id) await selectTarget(S.targets[0]?.id || null);
    else { renderArtifacts(); paintTargets(); }
    toast('“' + (t.name || 'the row') + '” is in the recycle bin');
  } catch (err) { toast('could not remove it: ' + err.message); }
}

async function restoreTarget(t) {
  try {
    await db.restoreTarget(t.id);
    S.targetBin = S.targetBin.filter((x) => x.id !== t.id);
    S.targets = await db.listTargets(S.project.id);
    renderArtifacts();
    paintTargets();
    toast('“' + (t.name || 'the row') + '” is back');
  } catch (err) { toast('could not restore it: ' + err.message); }
}

async function purgeTarget(t) {
  try {
    await db.deleteTarget(t.id);
    S.targetBin = S.targetBin.filter((x) => x.id !== t.id);
    renderArtifacts();
    paintTargets();
  } catch (err) { toast('could not delete it: ' + err.message); }
}

/* What a batch needs from the model is a fraction of what a chat needs: the
 * rules do not change between rows, so the rules are sent once per row anyway —
 * one request per row keeps a failure to one row. */
async function runRow(row, tpl, rules) {
  const projectId = S.project.id;
  await db.updateTarget(row.id, { status: 'running', error: '' });
  row.status = 'running';
  paintTargets();
  const all = await db.listArtifacts(projectId, { targetId: row.id });
  /* one choice covers the whole batch: the rows you ticked in proofs are the
   * proofs every row is measured against, and an empty tick means all of them */
  const proofs = S.selEv.size ? all.filter((a) => S.selEv.has(a.id)) : all;
  const messages = engine.buildMessages({
    template: tpl, project: S.project, artifacts: [...rules, ...proofs], notes: '',
  });
  const t0 = Date.now();
  const run = await db.startRun(projectId, {
    template: tpl.id, model: engine.modelName(), notes: '',
    prompt: `template: ${tpl.id}\ntarget: ${row.name || row.id}\ninputs: ${proofs.map((a) => a.title || a.kind).join(' · ')}`,
    targetId: row.id,
  });
  const answer = await engine.callModel(messages);
  if (!answer || !answer.trim()) throw new Error('the model answered with nothing');
  await db.finishRun(run.id, { status: 'done', took_ms: Date.now() - t0 });
  const out = await db.addOutput(projectId, {
    run_id: run.id, kind: tpl.kind, title: tpl.out, body: answer, target_id: row.id,
  });
  const c = countVerdicts(answer);
  const upd = await db.updateTarget(row.id, {
    status: 'done', n_pass: c.pass, n_fail: c.fail, n_unknown: c.unknown, error: '',
  });
  Object.assign(row, upd);
  return out;
}

/* An empty set means "all of them": a person who has not chosen anything asked
 * for the whole list, and a person who has chosen something asked for that. */
function chosenTargets() {
  return S.selT.size ? S.targets.filter((t) => S.selT.has(t.id)) : [...S.targets];
}
function chosenRules() {
  const all = S.artifacts.filter((a) => a.kind === 'standard');
  return S.selStd.size ? all.filter((a) => S.selStd.has(a.id)) : all;
}

let STOP_BATCH = false;

async function runBatch(only = null) {
  if (S.batch || !S.project || S.role === 'view') return;
  const tpl = templateById(S.project.template);
  const n = tpl.nouns;
  if (!engine.hasKey()) {
    const why = 'no model key yet — paste one in the settings, then run again';
    msg('#tgt-run-msg', why, 'bad');
    openAi(why);
    return;
  }
  const rules = chosenRules();
  if (!rules.length) {
    msg('#tgt-run-msg', `no ${n.rules} yet — each row needs something to be measured against`, 'bad');
    return;
  }
  const queue = only ? [only] : chosenTargets();
  if (!queue.length) {
    msg('#tgt-run-msg', 'no rows chosen', 'bad');
    return;
  }
  if (queue.length > MAX_TARGETS) {
    msg('#tgt-run-msg', `${MAX_TARGETS} is the cap`, 'bad');
    return;
  }
  S.batch = true;
  STOP_BATCH = false;
  paintTargets();
  paintBusy(true, Date.now());
  let done = 0;
  let failed = 0;
  try {
    for (const row of queue) {
      if (STOP_BATCH) break;
      $('#tgt-run-msg').dataset.keep = '1';
      msg('#tgt-run-msg', `${done + failed + 1} of ${queue.length} — ${row.name || 'row'}`, 'busy');
      try {
        const out = await runRow(row, tpl, rules);
        if (row.id === S.target) {
          S.outputs.unshift(out);
          S.current = out.id;
          paintOutput();
        }
        done += 1;
      } catch (err) {
        failed += 1;
        row.status = 'failed';
        row.error = String(err.message || err).slice(0, 200);
        db.updateTarget(row.id, { status: 'failed', error: row.error }).catch(() => {});
        if (err.code === engine.NO_KEY) { STOP_BATCH = true; openAi('the model key was refused or is missing — check it in settings, then run again'); }
      }
      paintTargets();
    }
  } finally {
    S.batch = false;
    paintBusy(false);
    delete $('#tgt-run-msg').dataset.keep;
    paintTargets();
  }
  const stopped = STOP_BATCH && done + failed < queue.length;
  msg('#tgt-run-msg',
    `done: ${done} of ${queue.length}${failed ? `, ${failed} failed` : ''}`
    + (stopped ? ' — stopped after the one in flight' : ''),
    failed ? 'bad' : 'ok');
}

/* ── the bin, closing over both kinds of row ───────────────────────── */

/* Opening the bin from halfway down a long list used to show a tinted list and
 * nothing else: the banner that names the place was above the fold. The place
 * announces itself when you enter it. */

function artRow(a) {
  const li = document.createElement('li');
  li.className = 'art';
  li.dataset.id = a.id;
  const n = engine.countWords(a.text);
  const line = a.file_name
    ? `${a.file_name} · ${fmtSize(a.file_size)}`
    : n ? `${n.toLocaleString()} words` : 'no text';
  const picked = (a.kind === 'standard' ? S.selStd : S.selEv).has(a.id);
  li.className = 'art' + (picked ? ' chosen' : '');
  li.innerHTML = `<button class="pick${picked ? ' on' : ''}" type="button"
      aria-pressed="${picked}" title="${picked ? 'leave this out of the run' : 'put this in the run'}"
      >${picked ? '✓' : '·'}</button>`
    + `<span class="kind">${esc(a.kind)}</span>`
    + `<span class="what"><button class="name" type="button">${esc(a.title || 'untitled input')}</button>`
    + `<span class="line">${esc(line)}</span></span>`
    + `<span class="tools w-only">`
    + (a.file_path ? '<button class="dl" type="button" title="download the original">↓</button>' : '')
    + '<button class="del" type="button" title="remove">✕</button></span>';
  return li;
}

function renderArtifacts() {
  /* In the bin both lists are one drawer: a standard and a proof are the same
   * kind of thing to lose, and the row's kind word says which it was. */
  if (S.binMode) {
    $('#standards').classList.add('bin-mode');
    $('#evidence').classList.remove('bin-mode');
    /* a binned row of a batch is one thing to lose too: it says `target` and
     * takes its proofs with it when it is destroyed */
    $('#standards').innerHTML = targetBinRows() + S.bin.map((a) => binRowHTML(a)).join('');
    $('#evidence').innerHTML = '';
    const many = S.bin.length + S.targetBin.length;
    $('#std-none').hidden = many > 0;
    $('#std-none').textContent = many ? '' : 'the recycle bin is empty — a removed input waits here';
    $('#ev-none').hidden = true;
    $('#std-count').textContent = many ? String(many) : '';
    $('#ev-count').textContent = '';
    paintBin();
    return;
  }
  $('#standards').classList.remove('bin-mode');
  const std = S.artifacts.filter((a) => a.kind === 'standard');
  const ev = evRows();
  for (const [sel, rows] of [['#standards', std], ['#evidence', ev]]) {
    const ul = $(sel);
    ul.innerHTML = '';
    for (const a of rows) ul.append(artRow(a));
  }
  $('#std-none').hidden = std.length > 0;
  $('#std-none').textContent = 'no rules yet — without them there is nothing to check against.';
  $('#ev-none').hidden = ev.length > 0;
  $('#ev-none').textContent = S.target
    ? 'nothing here yet — this row is checked against the rules and nothing else.'
    : 'no evidence yet. a report will be honest and useless.';
  const say = (set, rows) => (set.size ? `${set.size} of ${rows.length}` : rows.length ? String(rows.length) : '');
  $('#std-count').textContent = say(S.selStd, std);
  $('#ev-count').textContent = say(S.selEv, ev);
  paintBin();
}

for (const sel of ['#standards', '#evidence']) $(sel).addEventListener('click', async (e) => {
  const li = e.target.closest('.art');
  if (!li) return;
  /* the drawer holds rows of a batch next to the inputs, so ✕ and restore look
   * at which of the two this row is before it looks at anything else */
  if (li.dataset.tgt) {
    const t = S.targetBin.find((x) => x.id === li.dataset.id)
      || S.targets.find((x) => x.id === li.dataset.id);
    if (!t) return;
    if (e.target.closest('[data-back]')) return restoreTarget(t);
    if (e.target.closest('[data-purge]')) return purgeTarget(t);
    return;
  }
  const a = S.binMode
    ? S.bin.find((x) => x.id === li.dataset.id)
    : [...S.artifacts, ...S.tArtifacts].find((x) => x.id === li.dataset.id);
  if (!a) return;

  if (e.target.closest('[data-back]')) return restoreInput(a);
  if (e.target.closest('[data-purge]')) return purgeInput(a);

  /* the tick narrows the run: rules and proofs both, one choice for the batch */
  if (e.target.closest('.pick')) {
    const set = a.kind === 'standard' ? S.selStd : S.selEv;
    if (set.has(a.id)) set.delete(a.id); else set.add(a.id);
    renderArtifacts();
    paintTargets();
    return;
  }

  if (e.target.closest('.del')) {
    /* ✕ removes it from the job, not from the world: the words go to the bin */
    await db.binArtifact(a.id);
    S.artifacts = S.artifacts.filter((x) => x.id !== a.id);
    S.tArtifacts = S.tArtifacts.filter((x) => x.id !== a.id);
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

function openArtifact(a, kind = 'evidence') {
  S.artDraft = a ? { ...a } : { kind, title: '', text: '' };
  $('#art-head').textContent = a
    ? (a.kind === 'standard' ? 'standard' : 'proof')
    : (kind === 'standard' ? 'a new standard' : 'a new proof');
  $('#art-title').value = S.artDraft.title || '';
  $('#art-text').value = S.artDraft.text || '';
  const cold = S.role === 'view';
  $('#art-title').readOnly = cold;
  $('#art-text').readOnly = cold;
  $('#art-del').hidden = !a;
  const f = $('#art-file');
  f.hidden = !a?.file_name;
  paintFrom(a);
  if (a?.file_name) f.textContent = `original: ${a.file_name} · ${fmtSize(a.file_size)}`;
  msg('#art-dlg-msg', '');
  $('#art-dialog').showModal();
  setTimeout(() => (a ? $('#art-text') : $('#art-title')).focus(), 60);
}

$('#btn-bin').onclick = toggleBin;
$('#btn-bin-empty').onclick = emptyBin;

$('#btn-add-standard').onclick = () => openArtifact(null, 'standard');
$('#btn-add-evidence').onclick = () => openArtifact(null, 'evidence');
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
      const j = S.tArtifacts.findIndex((x) => x.id === d.id);
      if (j >= 0) S.tArtifacts[j] = row;
    } else {
      /* a new proof belongs to the row that is on the desk; a standard belongs
       * to the check, because a rule is the same rule for every row */
      const row = await db.addArtifact(S.project.id, {
        kind: d.kind || 'text', title, text,
        file_path: d.file_path, file_name: d.file_name,
        file_size: d.file_size, file_mime: d.file_mime,
        target_id: d.kind === 'standard' ? null : S.target,
      });
      if (row.target_id) S.tArtifacts.push(row);
      else S.artifacts.push(row);
    }
    $('#art-dialog').close();
    msg('#art-dlg-msg', '');
    try { renderArtifacts(); paintSpec(); } catch (e) { console.error(e); }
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

/* Did this input come from the library? Provenance, not a link: the text is a
 * copy, and a standard that was replaced or binned does not touch it. */
function paintFrom(a) {
  const line = $('#art-from');
  if (!a?.from_standard) { line.hidden = true; line.textContent = ''; return; }
  const from = S.lib.find((x) => x.id === a.from_standard)
    || S.libBin.find((x) => x.id === a.from_standard);
  line.hidden = false;
  line.textContent = from
    ? 'copied from the library — ' + (from.title || 'a standard without a name')
    : 'copied from the library — that standard is no longer there';
}

/* ── the library: a law you keep, so you stop pasting it ────────────
 * Private to the person, never shared, never pointed at. "add" copies the text
 * into this check and remembers which library row it came from. A law replaced
 * next year cannot change a report written today. */
const LIB_KIND = ['law', 'standard', 'policy', 'terms', 'job-ad'];

function charsLine(st) {
  const n = (st?.text || '').length;
  if (!n) return 'no text yet';
  return n.toLocaleString() + (n === 1 ? ' character' : ' characters');
}

async function loadLibrary() {
  [S.lib, S.libBin] = await Promise.all([
    db.listStandards().catch(() => []),
    db.listStandards({ bin: true }).catch(() => []),
  ]);
}

function libRow(st) {
  const bin = S.libShowBin;
  return `<li class="lib-item" data-id="${esc(st.id)}">`
    + `<span class="kind">${esc(st.kind)}</span>`
    + `<span class="what"><button class="name" type="button">${esc(st.title || 'a standard without a name')}</button>`
    + `<span class="line">${esc(charsLine(st))}${st.source_url ? ' · linked' : ''}${st.visibility === 'team' && st.user_id !== S.session?.user?.id ? ' · team' : ''}</span></span>`
    + '<span class="tools">'
    + (bin
      ? '<button class="back" type="button" title="back into the library">back</button>'
        + '<button class="del" type="button" title="delete for good">✕</button>'
      : '<button class="add" type="button" title="copy it into this check">add</button>'
        + '<button class="del" type="button" title="put it in the bin">✕</button>')
    + '</span></li>';
}

function renderLibrary() {
  const rows = S.libShowBin ? S.libBin : S.lib;
  $('#lib-list').innerHTML = rows.map(libRow).join('');
  $('#lib-none').hidden = rows.length > 0;
  $('#lib-none').textContent = S.libShowBin
    ? 'the bin is empty — nothing was removed.'
    : 'nothing kept yet — a law, a policy, a job ad.';
  const n = S.libBin.length;
  const line = $('#lib-bin-line');
  line.hidden = n === 0;
  line.textContent = '';
  if (n) {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'ghost';
    b.textContent = S.libShowBin
      ? 'back to the library'
      : `${n} in the bin — show ${n === 1 ? 'it' : 'them'}`;
    b.onclick = () => { S.libShowBin = !S.libShowBin; renderLibrary(); };
    line.append(b);
  }
}

function showLibEditor(st) {
  S.libDraft = st ? { ...st } : { kind: 'law', title: '', text: '' };
  /* one thing at a time: the list steps aside while a standard is open, so the
   * row above and the field below cannot both claim to be the same document */
  for (const sel of ['#lib-list', '#lib-none', '#lib-bin-line', '#lib-new']) $(sel).hidden = true;
  $('#lib-edit').hidden = false;
  $('#lib-title').value = S.libDraft.title || '';
  $('#lib-kind').value = LIB_KIND.includes(S.libDraft.kind) ? S.libDraft.kind : 'law';
  $('#lib-text').value = S.libDraft.text || '';
  $('#lib-url').value = S.libDraft.source_url || '';
  if ($('#lib-team')) $('#lib-team').checked = S.libDraft.visibility === 'team';
  $('#lib-chars').textContent = charsLine(S.libDraft);
  paintLibFile(S.libDraft);
  msg('#lib-src-msg', '');
  msg('#lib-msg', '');
  $('#lib-del').hidden = !st?.id;
  $('#lib-add').hidden = !st?.id;
  setTimeout(() => $('#lib-title').focus(), 50);
}

/* A standard's original: named, sized, and openable — the person may want page
 * 47 even when the text is already in the drawer. */
function paintLibFile(st) {
  const line = $('#lib-file-line');
  if (!st?.file_name) { line.hidden = true; line.textContent = ''; return; }
  line.hidden = false;
  line.innerHTML = 'original: <a href="#" id="lib-file-open">' + esc(st.file_name) + '</a> · '
    + esc(fmtSize(st.file_size) || '');
  const a = $('#lib-file-open');
  if (a) {
    a.onclick = async (e) => {
      e.preventDefault();
      try {
        const url = await db.fileUrl(st.file_path);
        window.open(url, '_blank', 'noopener');
      } catch (err) { msg('#lib-src-msg', err.message, 'bad'); }
    };
  }
}

/* The fetch door is the model door's sibling: same address, different name.
 * Local development answers /api/fetch; a Pages deployment without functions
 * falls back to the suite's shared proxy, exactly as /api/chat does. */
function fetchDoor() {
  const door = String(engine.PROXY || '');
  return door ? door.replace(/\/chat\/?$/, '/fetch') : '';
}

async function fetchLaw(raw) {
  const url = String(raw || '').trim();
  if (!/^https:\/\//i.test(url)) return msg('#lib-src-msg', 'a link starts with https://', 'bad');
  const send = (to) => fetch(to, {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ url }),
  });
  msg('#lib-src-msg', 'reading the page…', 'busy');
  try {
    let res = await send('/api/fetch');
    if (res.status === 404 || res.status === 405) {
      const door = fetchDoor();
      if (door) res = await send(door);
    }
    const data = await res.json().catch(() => null);
    if (!res.ok || !data?.text) {
      const why = data?.error || ('the door answered ' + res.status);
      msg('#lib-src-msg', String(why).slice(0, 220), 'bad');
      if (data?.isPdf) $('#lib-file-btn').focus();
      return;
    }
    $('#lib-text').value = data.text;
    $('#lib-url').value = data.url || url;
    $('#lib-chars').textContent = charsLine({ text: data.text });
    msg('#lib-src-msg',
      'read ' + data.chars.toLocaleString() + ' characters'
      + (data.title ? ' from “' + String(data.title).slice(0, 60) + '”' : '') + ' — keep it to save',
      'ok');
  } catch (err) {
    msg('#lib-src-msg', 'could not reach the door: ' + String(err.message || err).slice(0, 160), 'bad');
  }
}

/* A pdf becomes text in the browser and the original goes to the bucket. A
 * standard has to exist before its file has somewhere to live, so a file chosen
 * in a fresh draft keeps the standard first, then fills it. */
async function readStandardFile(file) {
  if (!file) return;
  let st = S.libDraft;
  msg('#lib-src-msg', 'reading ' + file.name + '…', 'busy');
  try {
    if (!st?.id) {
      st = await db.addStandard({
        title: $('#lib-title').value.trim() || file.name,
        kind: $('#lib-kind').value, text: '',
      });
      S.lib = [st, ...S.lib];
      S.libDraft = { ...st };
      $('#lib-title').value = st.title;
      $('#lib-del').hidden = false;
      $('#lib-add').hidden = false;
      renderLibrary();
    }
    const stored = await db.uploadStandardFile(st.id, file);
    const got = await engine.extract(file, (page, pages) => {
      msg('#lib-src-msg', file.name + ' — page ' + page + ' of ' + pages, 'busy');
    });
    const row = await db.updateStandard(st.id, {
      title: $('#lib-title').value.trim() || st.title,
      text: got.text || st.text || '',
      file_path: stored.path, file_name: stored.name,
      file_size: stored.size, file_mime: stored.mime,
    });
    const i = S.lib.findIndex((x) => x.id === row.id);
    if (i >= 0) S.lib[i] = row;
    S.libDraft = { ...row };
    $('#lib-text').value = row.text || '';
    $('#lib-chars').textContent = charsLine(row);
    paintLibFile(row);
    msg('#lib-src-msg', got.text
      ? (got.note || 'text taken from ' + file.name)
      : (got.note || 'the file is kept, but there is no text in it to read'),
      got.text ? 'ok' : '');
  } catch (err) {
    msg('#lib-src-msg', String(err.message || err).slice(0, 200), 'bad');
  }
}

function hideLibEditor() {
  S.libDraft = null;
  $('#lib-edit').hidden = true;
  $('#lib-new').hidden = false;
  $('#lib-list').hidden = false;
  msg('#lib-msg', '');
  renderLibrary();
}

async function openLibrary() {
  if (S.role !== 'owner') return toast('the library is yours alone');
  $('#lib-dialog').showModal();
  hideLibEditor();
  S.libShowBin = false;
  renderLibrary();
  try {
    await loadLibrary();
    renderLibrary();
  } catch (err) { msg('#lib-msg', err.message, 'bad'); }
}

$('#btn-from-lib').onclick = () => openLibrary();
$('#lib-x').onclick = () => $('#lib-dialog').close();
$('#lib-cancel').onclick = hideLibEditor;
$('#lib-new').onclick = () => showLibEditor(null);
$('#lib-fetch').onclick = () => fetchLaw($('#lib-url').value);
$('#lib-file-btn').onclick = () => $('#lib-file').click();
$('#lib-file').addEventListener('change', async (e) => {
  const file = e.target.files?.[0];
  e.target.value = '';
  await readStandardFile(file);
});
$('#lib-text').addEventListener('input', () => {
  $('#lib-chars').textContent = charsLine({ text: $('#lib-text').value });
});

async function addFromLibrary(st) {
  if (!S.project) return toast('open a check first — a standard belongs to one');
  try {
    const row = await db.addArtifact(S.project.id, {
      kind: 'standard', title: st.title || 'a standard', text: st.text || '',
      from_standard: st.id,
    });
    S.artifacts.push(row);
    renderArtifacts();
    paintSpec();
    $('#lib-dialog').close();
    toast('“' + (st.title || 'the standard') + '” is in this check — the text is a copy');
  } catch (err) { msg('#lib-msg', err.message, 'bad'); }
}

$('#lib-add').onclick = async () => {
  const st = S.libDraft;
  if (!st?.id) return;
  /* what is on screen is what gets copied: a person who edited the text and
   * pressed add means the words they just wrote */
  const text = $('#lib-text').value;
  const title = $('#lib-title').value.trim();
  const source_url = $('#lib-url').value.trim() || null;
  if (text !== (st.text || '') || title !== (st.title || '') || source_url !== (st.source_url || null)) {
    try {
      const kept = await db.updateStandard(st.id, { text, title, kind: $('#lib-kind').value, source_url });
      const i = S.lib.findIndex((x) => x.id === kept.id);
      if (i >= 0) S.lib[i] = kept;
      S.libDraft = { ...kept };
    } catch (err) { return msg('#lib-msg', err.message, 'bad'); }
  }
  return addFromLibrary({ ...(S.libDraft || st), text, title });
};

$('#lib-save').onclick = async () => {
  const title = $('#lib-title').value.trim();
  const text = $('#lib-text').value;
  const kind = $('#lib-kind').value;
  if (!title) return msg('#lib-msg', 'a name first, so you can find it again', 'bad');
  if (!text.trim()) return msg('#lib-msg', 'and the text you are held to', 'bad');
  const btn = $('#lib-save');
  btn.disabled = true;
  msg('#lib-msg', 'keeping…', 'busy');
  try {
    const d = S.libDraft;
    const source_url = $('#lib-url').value.trim() || null;
    if (d?.id) {
      const row = await db.updateStandard(d.id, { title, text, kind, source_url,
        visibility: $('#lib-team')?.checked ? 'team' : 'private' });
      const i = S.lib.findIndex((x) => x.id === row.id);
      if (i >= 0) S.lib[i] = row;
      S.libDraft = { ...row };
      hideLibEditor();
      renderLibrary();
      toast('kept — press add to put it in this check');
    } else {
      const row = await db.addStandard({ title, text, kind, source_url, visibility: $('#lib-team')?.checked ? 'team' : 'private' });
      S.lib = [row, ...S.lib];
      hideLibEditor();
      renderLibrary();
      toast('kept — press add to put it in this check');
    }
  } catch (err) { msg('#lib-msg', err.message, 'bad'); }
  finally { btn.disabled = false; }
};

$('#lib-del').onclick = async () => {
  const d = S.libDraft;
  if (!d?.id) return;
  try {
    await db.binStandard(d.id);
    const gone = S.lib.find((x) => x.id === d.id);
    if (gone) S.libBin = [{ ...gone, deleted_at: new Date().toISOString() }, ...S.libBin];
    S.lib = S.lib.filter((x) => x.id !== d.id);
    hideLibEditor();
    renderLibrary();
    toast('“' + (gone?.title || 'the standard') + '” is in the bin');
  } catch (err) { msg('#lib-msg', err.message, 'bad'); }
};

$('#lib-list').addEventListener('click', async (e) => {
  const li = e.target.closest('.lib-item');
  if (!li) return;
  const st = (S.libShowBin ? S.libBin : S.lib).find((x) => x.id === li.dataset.id);
  if (!st) return;

  if (e.target.closest('.add')) return addFromLibrary(st);

  if (e.target.closest('.del')) {
    if (!S.libShowBin) {
      try {
        await db.binStandard(st.id);
        S.lib = S.lib.filter((x) => x.id !== st.id);
        S.libBin = [{ ...st, deleted_at: new Date().toISOString() }, ...S.libBin];
        renderLibrary();
        toast('“' + (st.title || 'the standard') + '” is in the bin');
      } catch (err) { msg('#lib-msg', err.message, 'bad'); }
      return;
    }
    /* a second press, in the bin, is the only one that destroys */
    try {
      await db.deleteStandard(st.id);
      S.libBin = S.libBin.filter((x) => x.id !== st.id);
      renderLibrary();
      toast('gone for good');
    } catch (err) { msg('#lib-msg', err.message, 'bad'); }
    return;
  }

  if (e.target.closest('.back')) {
    try {
      const row = await db.restoreStandard(st.id);
      S.libBin = S.libBin.filter((x) => x.id !== st.id);
      S.lib = [row, ...S.lib];
      /* taking the last one back leaves nothing to look at in the bin: go back
       * to the library, or the restored standard looks like it vanished */
      S.libShowBin = S.libBin.length > 0;
      renderLibrary();
      toast('back in the library');
    } catch (err) { msg('#lib-msg', err.message, 'bad'); }
    return;
  }

  if (e.target.closest('.name')) {
    if (S.libShowBin) return;
    showLibEditor(st);
  }
});

/* ── the output on the desk ───────────────────────────────────────── */

const VERDICT = /^-\s*(PASS|FAIL|UNKNOWN)\b/i;

function countVerdicts(body) {
  const c = { pass: 0, fail: 0, unknown: 0 };
  for (const line of String(body || '').split('\n')) {
    const m = VERDICT.exec(line.trim());
    if (m) c[m[1].toLowerCase()] += 1;
  }
  return c;
}

/* The strip is the only place this app knows more than a text editor: it reads
 * the report's own lines. Number and word together — colour is never alone. */
function paintFindings(body) {
  const c = countVerdicts(body);
  const total = c.pass + c.fail + c.unknown;
  $('#findings').hidden = total === 0;
  $('#n-pass').textContent = String(c.pass);
  $('#n-fail').textContent = String(c.fail);
  $('#n-unknown').textContent = String(c.unknown);
  $('#findings-note').textContent = total
    ? `${total} control${total === 1 ? '' : 's'} on the report`
    : 'no verdict line yet — a report says PASS, FAIL or UNKNOWN per line';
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

$('#out-body').addEventListener('input', () => {
  paintFindings($('#out-body').value);
  saveOutput();
});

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
$('#btn-add-target').onclick = () => addTargetRow();
$('#btn-run-all').onclick = () => runBatch();
$('#btn-stop').onclick = () => {
  STOP_BATCH = true;
  if (!S.batch) return;
  msg('#tgt-run-msg', 'stopping after the one in flight…', 'busy');
};
/* the row is a name you can change in place: no second dialog for one word */
$('#targets').addEventListener('click', async (e) => {
  const li = e.target.closest('.tgt');
  if (!li) return;
  const t = S.targets.find((x) => x.id === li.dataset.id);
  if (!t) return;
  if (e.target.closest('.tgt-del')) return binTargetRow(t);
  /* three verbs on one row, and the button says which: the number ticks it for
   * the run, ▶ runs it alone, and the rest of the row puts it on the desk */
  if (e.target.closest('.tgt-run')) return runBatch(t);
  if (e.target.closest('.tgt-pick')) {
    if (S.selT.has(t.id)) S.selT.delete(t.id); else S.selT.add(t.id);
    paintTargets();
    return;
  }
  if (S.target !== t.id) await selectTarget(t.id);
});

$('#btn-tgt-all').onclick = () => {
  S.selT = new Set(S.targets.map((t) => t.id));
  paintTargets();
};
$('#btn-tgt-none').onclick = () => {
  S.selT = new Set();
  paintTargets();
};
$('#targets').addEventListener('change', async (e) => {
  const inp = e.target.closest('.tgt-name');
  if (!inp) return;
  const id = inp.closest('.tgt').dataset.id;
  const row = S.targets.find((x) => x.id === id);
  if (!row) return;
  const name = inp.value.trim();
  if (name === (row.name || '')) return;
  try {
    Object.assign(row, await db.updateTarget(id, { name }));
    if (S.target === id) paintNouns(templateById(S.project.template));
  } catch (err) { msg('#tgt-run-msg', 'could not rename it: ' + err.message, 'bad'); }
});
$('#ev-who').addEventListener('click', (e) => {
  if (!e.target.closest('.ev-clear')) return;
  if (S.targets.length) void selectTarget(S.targets[0].id);
  else void selectTarget(null);
});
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

$('#btn-refresh').onclick = async () => {
  const btn = $('#btn-refresh');
  if (btn.dataset.busy === '1') return;
  btn.dataset.busy = '1';
  btn.disabled = true; btn.setAttribute('aria-busy', 'true');
  try { await loadProjects(); }
  finally {
    btn.dataset.busy = '';
    btn.disabled = false; btn.removeAttribute('aria-busy');
  }
};

/* the page is wired and started once every function above exists */
start();

/* VOTE-01 — the vote box follows the answer on the desk (the desk repaints the
 * output through more than one path, so watch the id instead of a hook) */
setInterval(() => {
  const o = currentOutput();
  const box = document.querySelector('#out-vote');
  if (!o || !box || box.dataset.for === o.id) return;
  box.dataset.for = o.id;
  mountVote(box, { kind: 'vc_output', target: o.id }).catch(() => {});
}, 800);
