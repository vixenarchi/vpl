/* vpl · shell — the job desk: the pile of inputs, the bin, the guest page.
 *
 * vd and va are the same desk with a different document behind it; these are
 * the screen parts they each carried a copy of (and vc shares the shape, with
 * its own wording). The module keeps no state: it is handed the app's S and
 * db, the engine as a getter (it loads with the dock, after sign-in) and the
 * few hooks that are the app's own — paintSpec, renderRail, openJob,
 * mountShell, and the dock's lastField and putInto.
 */
import { $, esc, msg, toast, displayName } from './ui.js';
import * as who from './who.js';
import { guestLine } from './words.js';

export function jobDesk({
  S, db, engine: getEngine,
  /* what this app calls the thing on the desk ("job" in vd and va, "check" in
   * vc), what it calls a row of the pile, and whether it carries vc's batch of
   * targets beside its inputs */
  thing = 'job', targets = false, inputWord = 'input',
  /* vc opens the dock's context with a line of its own, and says when no job
   * is open rather than leaving the line out */
  intro = '', noJob = '',
  hooks = {},
}) {
  /* the engine arrives with the dock; the desk is drawn before and after it */
  const ew = (s) => getEngine().countWords(s);

function fmtSize(n) {
  if (!n) return '';
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(0)} kB`;
  return `${(n / 1024 / 1024).toFixed(1)} MB`;
}

function growBrief(el) {
  el.style.height = 'auto';
  /* +2 because scrollHeight rounds up over the padding: without it the last
   * line sits one pixel under the edge and the box clips its own text */
  el.style.height = Math.max(24, el.scrollHeight + 2) + 'px';
}

function binRowHTML(a) {
  const n = ew(a.text);
  const line = a.file_name
    ? `${a.file_name} · ${fmtSize(a.file_size)}`
    : n ? `${n.toLocaleString()} words` : 'no text';
  return `<li class="art in-bin" data-id="${a.id}">
      <span class="kind">${esc(a.kind)}</span>
      <span class="what"><span class="name">${esc(a.title || 'untitled input')}</span>
        <span class="line">${esc(line)}</span></span>
      <span class="tools">
        <button class="row-restore" type="button" data-back title="put it back">restore</button>
        <button class="del" type="button" data-purge title="delete it for good">✕</button>
      </span>
    </li>`;
}

function paintBin() {
  const n = S.bin.length + (targets ? S.targetBin.length : 0);
  const btn = $('#btn-bin');
  /* a chip in the rail, so it carries a word and a number and not a sentence:
   * the banner inside the list names the place once you are in it */
  btn.hidden = !S.project;
  btn.classList.toggle('on', S.binMode);
  btn.setAttribute('aria-pressed', String(S.binMode));
  btn.title = S.binMode ? 'close the recycle bin and go back to the inputs'
    : n ? `the recycle bin of inputs (${n})` : 'the recycle bin of inputs is empty';
  btn.setAttribute('aria-label', btn.title);
  $('#bin-count').textContent = n ? String(n) : '';
  $('#bin-banner').hidden = !S.binMode;
  $('#bin-banner-note').textContent = n
    ? `${n} ${inputWord}${n === 1 ? '' : 's'} in the bin — restore one, or delete it for good`
    : 'nothing in it — a removed input waits here';
  $('#btn-bin-empty').hidden = !S.binMode || !n;
}

function paintJobBin() {
  const btn = $('#btn-job-bin');
  if (!btn) return;
  const n = S.jobsBinned || 0;
  btn.setAttribute('aria-pressed', String(S.jobBin));
  btn.classList.toggle('on', S.jobBin);
  btn.title = S.jobBin ? `back to the ${thing}s` : `the recycle bin of ${thing}s (` + n + ')';
  $('#job-bin-count').textContent = n ? String(n) : '';
  $('#job-bin-banner').hidden = !S.jobBin;
  $('#job-bin-note').textContent = S.jobBin
    ? (n ? `${n} ${thing}${n === 1 ? '' : 's'} binned — restore one, or delete it for good`
         : `nothing in it — a deleted ${thing} waits here`)
    : '';
  $('#proj-list').classList.toggle('bin-mode', S.jobBin);
}

/* vc draws two piles (standards and evidence) and keeps that drawing to
 * itself; the rest of the desk calls whichever one is in force */
const renderArtifacts = hooks.renderArtifacts || function () {
  const list = $('#artifacts');
  list.innerHTML = '';
  list.classList.toggle('bin-mode', S.binMode);
  if (S.binMode) {
    for (const a of S.bin) list.insertAdjacentHTML('beforeend', binRowHTML(a));
    $('#art-none').hidden = S.bin.length > 0;
    $('#art-none-text').textContent = S.bin.length ? '' : 'the recycle bin is empty — a removed input waits here';
    $('#empty-add-text').hidden = true;
    $('#art-count').textContent = S.bin.length ? String(S.bin.length) : '';
    paintBin();
    return;
  }
  for (const a of S.artifacts) {
    const li = document.createElement('li');
    li.className = 'art';
    li.dataset.id = a.id;
    const n = ew(a.text);
    const line = a.file_name
      ? `${a.file_name} · ${fmtSize(a.file_size)}`
      : n ? `${n.toLocaleString()} words` : 'no text';
    li.innerHTML = `<span class="kind">${esc(a.kind)}</span>`
      + `<span class="what"><button class="name" type="button">${esc(a.title || 'untitled input')}</button>`
      + `<span class="line">${esc(line)}</span></span>`
      + `<span class="tools w-only">`
      + (a.file_path ? '<button class="dl" type="button" title="download the original">↓</button>' : '')
      + '<button class="del" type="button" title="remove from this job">✕</button></span>';
    list.append(li);
  }
  $('#art-none').hidden = S.artifacts.length > 0;
  $('#art-none-text').textContent = 'nothing to read yet. paste a text or bring a file.';
  $('#empty-add-text').hidden = S.role === 'view' || S.artifacts.length > 0;
  $('#art-count').textContent = S.artifacts.length ? `${S.artifacts.length}` : '';
  paintBin();
};

const openArtifact = hooks.openArtifact || function (a) {
  S.artDraft = a ? { ...a } : { kind: 'text', title: '', text: '' };
  $('#art-head').textContent = a ? 'input' : 'a new input';
  $('#art-title').value = S.artDraft.title || '';
  $('#art-text').value = S.artDraft.text || '';
  const cold = S.role === 'view';
  $('#art-title').readOnly = cold;
  $('#art-text').readOnly = cold;
  $('#art-del').hidden = !a;
  const f = $('#art-file');
  f.hidden = !a?.file_name;
  if (a?.file_name) f.textContent = `original: ${a.file_name} · ${fmtSize(a.file_size)}`;
  msg('#art-dlg-msg', '');
  $('#art-dialog').showModal();
  setTimeout(() => (a ? $('#art-text') : $('#art-title')).focus(), 60);
};

function paintBusy(on, t0 = 0) {
  S.busy = on;
  $('#btn-generate').disabled = on;
  if (targets) $('#btn-run-all').disabled = on || S.role === 'view' || !S.targets.length;
  $('#btn-generate').textContent = on ? 'thinking…' : 'generate';
  clearInterval(paintBusy._t);
  if (!on) return;
  const tick = () => {
    const s = Math.round((Date.now() - t0) / 1000);
    msg('#gen-msg', `thinking — ${s}s. a long tender takes a minute.`, 'busy');
  };
  tick();
  paintBusy._t = setInterval(tick, 1000);
}

async function toggleBin() {
  if (!S.project) return;
  S.binMode = !S.binMode;
  if (S.binMode) {
    try { S.bin = await db.listArtifacts(S.project.id, { bin: true }); } catch { S.bin = []; }
    if (targets) {
      try { S.targetBin = await db.listTargets(S.project.id, { bin: true }); } catch { S.targetBin = []; }
    }
  }
  renderArtifacts();
  paintBin();
  if (S.binMode) scrollBinIntoView();
}

async function restoreInput(a) {
  try {
    await db.restoreArtifact(a.id);
    S.bin = S.bin.filter((x) => x.id !== a.id);
    S.artifacts = [...S.artifacts, { ...a, deleted_at: null }];
    if (targets && a.target_id && S.target === a.target_id) {
      S.tArtifacts = [...S.tArtifacts, { ...a, deleted_at: null }];
    }
    renderArtifacts();
    hooks.paintSpec();
    toast('“' + (a.title || 'the input') + '” is back');
  } catch (err) { toast('could not restore it: ' + err.message); }
}

async function purgeInput(a) {
  try {
    await db.deleteArtifact(a.id);
    S.bin = S.bin.filter((x) => x.id !== a.id);
    renderArtifacts();
  } catch (err) { toast('could not delete it: ' + err.message); }
}

async function emptyBin() {
  if (!S.bin.length && !(targets && S.targetBin.length)) return;
  const n = S.bin.length + (targets ? S.targetBin.length : 0);
  try {
    if (targets) for (const t of S.targetBin) await db.deleteTarget(t.id);
    await db.emptyBin(S.project.id);
    S.bin = [];
    if (targets) S.targetBin = [];
    renderArtifacts();
    toast(`${n} ${inputWord}${n === 1 ? '' : 's'} deleted for good`);
  } catch (err) { toast(err.message); }
}

function scrollBinIntoView() {
  requestAnimationFrame(() => {
    const b = document.querySelector('.bin-banner');
    if (b) b.scrollIntoView({ block: 'start', behavior: 'smooth' });
  });
}

async function loadProjects() {
  S.projects = await db.listProjects({ bin: S.jobBin });
  /* the grants addressed to my address feed the rail's `shared with me` banner;
   * an app whose database surface has no such reader simply skips it */
  S.grants = db.listMyGrants
    ? await db.listMyGrants().catch(() => S.grants || [])
    : (S.grants || []);
  /* the count on the switch is how a person knows there is a way back, so it is
   * read whether the bin is open or not — one small query, and only when shut */
  S.jobsBinned = S.jobBin
    ? S.projects.length
    : await db.listProjects({ bin: true }).then((r) => r.length).catch(() => S.jobsBinned || 0);
  hooks.renderRail();
  paintJobBin();
}

async function copyFromCode(code) {
  const data = await db.readShare(code).catch(() => null);
  if (!data) return toast('that link no longer opens anything');
  const p = await db.copyToMe(data.project, data.artifacts || [], data.outputs || []);
  toast('the shared job is now a copy in your list');
  await loadProjects();
  await hooks.openJob(p.id);
}

async function openGuest(code) {
  /* a guest reads a shared thing: the dock and the model come with the shell */
  await hooks.mountShell().catch(() => {});
  S.guest = 'share';
  S.session = await db.session().catch(() => null);
  const data = await db.readShare(code).catch(() => null);
  $('#gate').hidden = true;
  $('#app').hidden = false;
  if (!data) {
    document.body.dataset.guest = '1';
    $('#spec').hidden = false;
    $('#welcome').hidden = true;
    $('#proj-title').value = 'that link does not open anything';
    $('#proj-title').readOnly = true;
    $('#brief').value = 'the link may have been revoked, or the job deleted.';
    return;
  }
  S.project = data.project;
  S.artifacts = data.artifacts || [];
  S.outputs = data.outputs || [];
  S.role = 'view';
  S.current = S.outputs[0]?.id || null;
  document.body.dataset.guest = '1';
  document.body.dataset.role = 'view';
  $('#who').textContent = S.session ? displayName(S.session) : 'a guest';
  who.chip($('#who'));
  $('#welcome').hidden = true;
  $('#spec').hidden = false;
  $('#btn-share').hidden = true;
  $('#guest-banner').hidden = false;
  $('#guest-banner').textContent = guestLine({ thing, signedIn: !!S.session });
  $('#btn-own').hidden = false;
  $('#btn-own').textContent = 'copy to mine';
  hooks.paintSpec();
}

function useFromDock(text) {
  if (S.role === 'view') return 'this job is read-only for you';
  const body = document.getElementById('out-body');
  const field = (body && !body.hidden && S.current) ? body : hooks.lastField();
  if (!field) return 'open a document first — there is nothing to write into';
  return hooks.putInto(field, text, null) ? '' : 'that field will not take it';
}

function dockContext() {
  const o = currentOutput();
  const parts = [];
  if (intro) parts.push(intro);
  if (S.project) parts.push('Job: ' + (S.project.title || S.project.name || 'untitled'));
  else if (noJob) parts.push(noJob);
  if (o) parts.push('The document on the desk' + (o.kind ? ` (${o.kind})` : '') + ':\n' + (o.body || ''));
  else {
    const brief = document.getElementById('brief');
    if (brief && brief.value.trim()) parts.push('The brief:\n' + brief.value.trim());
  }
  const field = hooks.lastField();
  const sel = field && field.selectionEnd > field.selectionStart
    ? field.value.slice(field.selectionStart, field.selectionEnd) : '';
  return { text: parts.join('\n\n'), selection: sel };
}

function currentOutput() {
  return S.outputs.find((o) => o.id === S.current) || S.outputs[0] || null;
}

function fillPrintDoc() {
  const o = currentOutput();
  $('#print-doc').textContent = `${S.project?.title || ''}\n\n${o?.body || ''}`;
}

function renderWelcome() {
  $('#spec').hidden = true;
  $('#welcome').hidden = false;
}

function showGate() {
  $('#gate').hidden = false;
  $('#app').hidden = true;
  $('#email').focus();
}

function wireApp() {
  $('#btn-out').onclick = async () => {
    await db.signOut();
    location.reload();
  };
}
  return {
    fmtSize, growBrief, binRowHTML, paintBin, paintJobBin, renderArtifacts, openArtifact,
    paintBusy, toggleBin, restoreInput, purgeInput, emptyBin, scrollBinIntoView,
    loadProjects, copyFromCode, openGuest, useFromDock, dockContext, currentOutput,
    fillPrintDoc, renderWelcome, showGate, wireApp,
  };
}
