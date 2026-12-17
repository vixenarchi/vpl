/* vpl · shell — the screen vd, va and vc share: the sign-in gate, the rail of
 * jobs, opening one, and the shell that comes with a signed-in person (dock,
 * notices, model, settings).
 *
 * The three apps are one desk with different paper. What differs arrives in
 * options: what the app calls a job (`thing`), how it names a template
 * (`tplLabel`), the sentence under an empty list, what has to be fetched when
 * a job opens (`hooks.loadJob`), and what repaints after.
 *
 * The desk keeps no state of its own. The app owns S and db; the shell modules
 * that arrive after sign-in (ai, engine, settings, dock) are the app's
 * variables too, handed over as accessors so the desk can read and set them
 * while the app's own code keeps saying `engine.countWords(...)`.
 */
import {
  $, esc, toast, msg, applyTheme, lowerField, displayName,
  wireGate, wireAuth, wireAi, mountShareDialog,
} from './ui.js';
import * as who from './who.js';
import { mountRail } from './rail.js';

export function deskScreen({
  S, db, app, thing = 'job', emptyLine = '', purgeExtra = '', shareIntro = '',
  TEMPLATES, DEFAULT_TEMPLATE, templateById, tplLabel = (t) => t.label,
  /* what the shell brings after sign-in, read and set through the app's own
   * variables: ai, engine, settings, AI, dock, mounted */
  shell,
  hooks = {},
}) {
  let _loadSeq = 0;
  const key = (what) => app + '.' + what;
  const lastField = (...a) => shell.dock?.lastField(...a) ?? null;
  const putInto = (...a) => shell.dock?.putInto(...a) ?? false;

  /* ── boot ─────────────────────────────────────────────────────────── */
  async function boot() {
    $('#gate-theme').onclick = applyTheme;
    lowerField($('#email'));
    wireGate({ db, state: S, enter: enterApp });
    hooks.wireApp();
    wireAuth({ db, session: () => S.session, ai: shell.ai });

    const params = new URLSearchParams(location.search);
    const code = params.get('s');
    if (code) return hooks.openGuest(code);

    S.session = await db.session().catch(() => null);
    if (!S.session) { hooks.showGate(); return; }
    await enterApp();
  }

  async function enterApp() {
    await mountShell();   /* the dock, the notices, the model and the settings */
    /* the account's model key arrives with the person, once (see vn) */
    shell.ai.adoptAccountAi().catch(() => {});
    $('#gate').hidden = true;
    $('#app').hidden = false;
    $('#who').textContent = displayName(S.session);
    who.chip($('#who'));
    $('#who').title = S.session?.user?.email || '';
    shell.AI = wireAi({
      db, settings: shell.settings, engine: shell.engine, ai: shell.ai,
      ...(hooks.aiHooks || {}),
    });
    if (hooks.afterWireAi) hooks.afterWireAi();
    const seqAtBoot = _loadSeq;
    if (hooks.beforeProjects) await hooks.beforeProjects();
    await hooks.loadProjects();
    const bring = localStorage.getItem(key('copy'));
    if (bring) {
      localStorage.removeItem(key('copy'));
      await hooks.copyFromCode(bring);
      return;
    }
    /* a person can open a job while the list is still in flight; whoever
     * touched the desk last wins (see va) */
    if (_loadSeq !== seqAtBoot) return;
    const last = localStorage.getItem(key('last'));
    const open = S.projects.find((p) => p.id === last) || S.projects[0];
    if (open) await openJob(open.id);
    else hooks.renderWelcome();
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
        ? `<span class="pick bin-row-name">${esc(p.title || 'untitled ' + thing)}</span>`
          + `<span class="tpl" title="${esc(tplLabel(tpl))}">${esc(tpl.id)}</span>`
          + '<span class="tools">'
          + '<button class="row-restore" type="button" data-back title="put it back">restore</button>'
          + '<button class="kill" type="button" data-purge title="delete it for good">✕</button>'
          + '</span>'
        : `<button class="pick" type="button">${esc(p.title || 'untitled ' + thing)}</button>`
          + `<span class="tpl" title="${esc(tplLabel(tpl))}">${esc(tpl.id)}</span>`
          + (mine ? '' : '<span class="shared-mark" title="shared with you — not yours to rename">shared</span>')
          /* the bin is the owner's decision, so a shared row gets no ✕ — but the
           * grant addressed to you is yours to give back, or it sits here for ever */
          + (mine
            ? '<button class="kill" type="button" title="move it to the recycle bin">✕</button>'
            : '<button class="leave" type="button" title="remove it from your list — it stays theirs">leave</button>');
      list.append(li);
    }
    $('#proj-none').hidden = S.projects.length > 0;
    $('#proj-none').textContent = S.jobBin ? 'nothing in the bin.' : emptyLine;
  }

  function wireRail() {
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
        await hooks.loadProjects();
        await openJob(id).catch(() => {});
        toast('“' + (p?.title || 'the ' + thing) + '” is back');
        return;
      }
      if (purge) {
        const p = S.projects.find((x) => x.id === id);
        if (!confirm(`delete “${p?.title || 'this ' + thing}” for good?${purgeExtra}`)) return;
        await db.deleteProject(id);
        await hooks.loadProjects();
        return;
      }
      if (leave) {
        const p = S.projects.find((x) => x.id === id);
        if (!confirm(`Remove “${p?.title || 'this'}” from your list? It stays theirs.`)) return;
        try {
          await db.leaveShare(id);
          if (S.project?.id === id) { S.project = null; }
          await hooks.loadProjects();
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
        await hooks.loadProjects();
        if (S.projects[0]) await openJob(S.projects[0].id);
        else hooks.renderWelcome();
        toast('“' + (p?.title || 'the ' + thing) + '” is in the recycle bin');
        return;
      }
      await openJob(id);
    });

    /* The bin in the rail: a switch, a count, a sentence, and an emptying that
     * asks with a number in it. */
    $('#btn-job-bin').onclick = async () => {
      S.jobBin = !S.jobBin;
      await hooks.loadProjects();
    };

    $('#btn-new').onclick = async () => {
      const p = await db.createProject('untitled job', DEFAULT_TEMPLATE);
      await hooks.loadProjects();
      await openJob(p.id);
      $('#proj-title').focus();
      $('#proj-title').select();
      document.body.dataset.rail = '';
    };

    $('#btn-first').onclick = () => $('#btn-new').click();

    $('#btn-projects').onclick = () => {
      document.body.dataset.rail = document.body.dataset.rail === 'open' ? '' : 'open';
    };
  }

  /* ── a job on the desk ────────────────────────────────────────────── */
  async function openJob(id) {
    /* The job already on the desk is not fetched again: clicking your own row is
     * how a person says "I am here", not a request for fresh data. The sequence
     * moves even on that path, because a slow open still in the air must not be
     * allowed to land afterwards and take the screen back. */
    const seq = ++_loadSeq;
    if (S.project?.id === id) { document.body.dataset.rail = ''; return; }
    const p = S.projects.find((x) => x.id === id) || null;
    if (!p) { S.project = null; return hooks.renderWelcome(); }
    localStorage.setItem(key('last'), id);
    /* the answers are gathered first and adopted at the end: a superseded open
     * used to set S.project on its way in, so the desk could show one job while
     * every save went to another (see va) */
    const loaded = await hooks.loadJob(id, p);
    if (seq !== _loadSeq) return;             // only the last answer counts
    S.project = p;
    Object.assign(S, loaded.state);
    S.role = loaded.role;
    S.current = S.outputs[0]?.id || null;
    document.body.dataset.role = S.role || 'view';
    document.body.dataset.guest = '';
    $('#welcome').hidden = true;
    $('#spec').hidden = false;
    $('#btn-own').hidden = S.role === 'owner' || !S.role;
    $('#guest-banner').hidden = true;
    renderRail();
    paintSpec();
    if (hooks.afterOpen) hooks.afterOpen();
  }

  /* ── settings, dock, notices: what a signed-in person brings ───────── */
  async function openAi() { await shell.AI?.open(); }

  async function mountShell() {
    if (shell.mounted) return;
    shell.mounted = true;
    const [dock, notices, aiM, engineM, settingsM] = await Promise.all([
      import('./dock.js'), import('./notices.js'),
      import('./ai.js'), import('./engine.js'), import('./settings.js'),
    ]);
    shell.ai = aiM; shell.engine = engineM; shell.settings = settingsM;
    aiM.setTokenSource(db.currentToken);
    shell.dock = dock;
    dock.mountDock({
      app,
      openSettings: () => shell.AI && shell.AI.set.open(),
      context: hooks.dockContext,
      onUse: hooks.useFromDock,
    });
    notices.mountNotice({ app, column: ['#spec', '#welcome'] });
  }

  /* ── what the page does once, when it opens ───────────────────────── */
  function wireScreen() {
    /* the dialog is the suite's (vendor/ui.js), wired to this app's shares table */
    mountShareDialog({ db, project: () => S.project, thing, intro: shareIntro });

    /* a guest copies a shared thing into their own list; a signed-out one is
     * sent to the gate first, and the copy is made on the way in, so nobody has
     * to find the link again */
    $('#btn-own').onclick = async () => {
      const code = new URLSearchParams(location.search).get('s');
      if (!S.session) {
        try { if (code) localStorage.setItem(key('copy'), code); } catch { /* private mode */ }
        location.href = location.pathname;
        return;
      }
      try {
        const p = await db.copyToMe(S.project, S.artifacts, S.outputs);
        toast('a copy is yours');
        if (code) history.replaceState({}, '', location.pathname);
        await hooks.loadProjects();
        await openJob(p.id);
      } catch (err) { toast(err.message); }
    };

    /* ── keys a person reaches for ──────────────────────────────────── */
    window.addEventListener('keydown', (e) => {
      const typing = /^(INPUT|TEXTAREA|SELECT)$/.test(document.activeElement?.tagName || '');
      if (e.key === 'Escape' && document.body.dataset.rail === 'open') document.body.dataset.rail = '';
      if (!typing && e.key === 'n' && (e.metaKey || e.ctrlKey)) {
        e.preventDefault();
        $('#btn-new').click();
      }
    });

    /* The rail is a place where words pile up, so its width is the person's to
     * choose; the grip on its edge writes --rail-w and the layout asks for it. */
    mountRail(document.getElementById('projects'), { app });
  }

  function start() {
    wireRail();
    wireScreen();
    boot().catch((err) => {
      console.error(err);
      $('#gate').hidden = false;
      msg('#gate-msg', 'could not start: ' + err.message, 'bad');
    });
  }

  /* ── the paper: what is on the desk, and the one button that writes it ──
   * What is the app's own arrives as hooks: how the template picker is built
   * (va's own rows), the meta line (vc counts rules and proofs), the pile the
   * model reads (vc's rules and the proofs of the row on the desk), what a
   * finished answer also writes (vc's verdict tally), and what repaints beside
   * the paper (va's drawing, vc's findings). */
  function paintSpec() {
    const p = S.project;
    if (!p) return hooks.renderWelcome();
    /* never write into a field the person is typing in: a late repaint must not
     * eat the words between two keystrokes */
    const title = $('#proj-title');
    if (document.activeElement !== title && title.value !== p.title) title.value = p.title;
    title.readOnly = S.role !== 'owner';
    const brief = $('#brief');
    if (document.activeElement !== brief && brief.value !== (p.brief || '')) brief.value = p.brief || '';
    hooks.growBrief(brief);

    const sel = $('#template');
    const chosen = p.template || DEFAULT_TEMPLATE;
    if (hooks.fillTemplates) hooks.fillTemplates(sel, chosen);
    else {
      if (!sel.options.length || sel.dataset.for !== 'x') {
        sel.innerHTML = TEMPLATES.map((t) => `<option value="${t.id}">${esc(t.label)}</option>`).join('');
        sel.dataset.for = 'x';
      }
      sel.value = chosen;
    }
    const tpl = templateById(chosen);
    const about = [];
    if (tpl.about) about.push(tpl.about);
    if (tpl.needs) about.push('expects: ' + tpl.needs);
    $('#template-about').textContent = about.length ? '— ' + about.join('. ') + '.' : '';

    if (hooks.meta) $('#proj-meta').textContent = hooks.meta(tpl);
    else {
      const words = S.artifacts.reduce((n, a) => n + shell.engine.countWords(a.text), 0);
      $('#proj-meta').textContent = [
        `${S.artifacts.length} input${S.artifacts.length === 1 ? '' : 's'}`,
        words ? `${words.toLocaleString()} words to read` : 'nothing to read yet',
        shell.engine.hasKey() ? shell.engine.modelName() : 'no model key yet',
      ].join(' · ');
    }

    if (hooks.beforePiles) hooks.beforePiles(tpl);
    hooks.renderArtifacts();
    if (hooks.afterArtifacts) hooks.afterArtifacts(tpl);
    paintOutput();
    $('#btn-first-generate').hidden = S.role === 'view';
    if (hooks.afterPaint) hooks.afterPaint(tpl);
  }

  function paintOutput() {
    const o = hooks.currentOutput();
    const body = $('#out-body');
    const none = $('#out-none');
    const versions = $('#out-versions');

    if (!o) {
      none.hidden = false;
      body.hidden = true;
      versions.hidden = true;
      $('#out-meta').textContent = '';
      body.value = '';
      if (hooks.emptyOutput) hooks.emptyOutput();
      return;
    }
    none.hidden = true;
    body.hidden = hooks.bodyHidden ? hooks.bodyHidden() : false;
    if (body.value !== o.body) body.value = o.body;
    body.readOnly = S.role === 'view';

    versions.hidden = S.outputs.length < 2;
    versions.innerHTML = S.outputs.map((x, i) => {
      const label = hooks.versionLabel
        ? hooks.versionLabel(x, i)
        : (i === 0 ? 'just now' : shell.engine.when(x.created_at));
      return `<option value="${x.id}">${esc(label)} · ${shell.engine.countWords(x.body)} words</option>`;
    }).join('');
    versions.value = o.id;
    $('#out-meta').textContent = `${shell.engine.countWords(o.body).toLocaleString()} words · ${shell.engine.when(o.created_at)}`;
    if (hooks.afterOutput) hooks.afterOutput(o);
  }

  async function generate() {
    if (S.busy || !S.project) return;
    if (hooks.deny ? hooks.deny() : S.role === 'view') return;
    const tpl = templateById(S.project.template);
    const pile = hooks.pile ? hooks.pile() : S.artifacts;
    if (!pile.length) {
      msg('#gen-msg', 'nothing to read yet — add an input first', 'bad');
      return;
    }
    if (!shell.engine.hasKey()) {
      msg('#gen-msg', 'no model key yet — paste one in the settings', 'bad');
      openAi();
      return;
    }

    const notes = $('#notes').value.trim();
    const messages = shell.engine.buildMessages({
      template: tpl, project: S.project, artifacts: pile, notes,
    });
    const promptNote = [
      `template: ${tpl.id}`,
      hooks.promptExtra ? hooks.promptExtra() : '',
      `inputs: ${pile.map((a) => a.title || a.kind).join(' · ')}`,
      notes ? `notes: ${notes}` : '',
    ].filter(Boolean).join('\n').slice(0, 8000);

    const t0 = Date.now();
    hooks.paintBusy(true, t0);
    let run = null;
    try {
      run = await db.startRun(S.project.id, {
        template: tpl.id, model: shell.engine.modelName(), notes, prompt: promptNote,
        ...(hooks.runExtra ? hooks.runExtra() : {}),
      });
      const answer = await shell.engine.callModel(messages);
      if (!answer || !answer.trim()) throw new Error('the model answered with nothing');
      await db.finishRun(run.id, { status: 'done', took_ms: Date.now() - t0 });
      const out = await db.addOutput(S.project.id, {
        run_id: run.id, kind: tpl.kind, title: tpl.out, body: answer,
        ...(hooks.outExtra ? hooks.outExtra() : {}),
      });
      S.outputs.unshift(out);
      S.current = out.id;
      if (hooks.afterAnswer) await hooks.afterAnswer(answer);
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
      if (err.code === shell.engine.NO_KEY) openAi();
      msg('#gen-msg', String(err.message || 'the model did not answer').slice(0, 220), 'bad');
    } finally {
      hooks.paintBusy(false);
    }
  }

  return {
    boot, enterApp, renderRail, wireRail, openJob, mountShell, openAi, wireScreen, start,
    paintSpec, paintOutput, generate,
    lastField, putInto,
  };
}
