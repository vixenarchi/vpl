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
  wireGate, wireAuth, wireAi, mountShareDialog, clickAwayRefresh,
} from './ui.js';
import * as who from './who.js';
import { mountRail } from './rail.js';
import { mountVote } from './vote.js';

/* ── the screen the desk apps share (vd, va; vc brings its own) ──────
 * The bar, the rail of jobs, the two sides of the desk and the welcome card
 * were copied into each app's index.html word for word — the largest duplicate
 * block left in the page. One renderer builds them before the app wires
 * anything, from the same options the desk already takes plus what the app
 * calls its paper (`screen`). An app with its own static markup (vc's check
 * with its rows and library) is left alone: `#app` is not empty.
 *
 * Written into the page on purpose: the app owns the ids, the shell owns the
 * shape; tests and CSS still ask for `#proj-title`, `#artifacts`, `#welcome`.
 */
export function renderDesk(options = {}) {
  const host = $('#app');
  if (!host || host.children.length) return false;
  const parts = String(document.title || '').split(' · ');
  const mark = options.mark || parts[0] || '';
  const word = options.word || parts[1] || '';
  const thing = options.thing || 'job';
  const rail = options.railLabel || 'jobs';
  const welcome = options.welcome || {};
  const attr = (v, fallback = '') => esc(String(v ?? fallback));
  const pickAria = options.selectAria ? ` aria-label="${attr(options.selectAria)}"` : '';

  host.innerHTML = `
  <header class="bar">
    <button id="btn-projects" class="icon" type="button" title="${attr(rail)}" aria-label="${attr(rail)}">☰</button>
    <a class="brand" href="#/" title="${attr(mark + (word ? ' · ' + word : ''))}">
      <span class="brand-mark" aria-hidden="true">${attr(mark)}</span>
      <span class="brand-word">${attr(word)}</span>
    </a>
    <button id="btn-new" class="icon" type="button" title="a new ${attr(thing)}" aria-label="a new ${attr(thing)}">＋</button>
    <button id="btn-refresh" class="icon" type="button" title="refresh ${attr(rail)} (force)" aria-label="refresh ${attr(rail)}">
      <svg class="refresh-icon" viewBox="0 0 24 24" width="17" height="17" aria-hidden="true">
        <path d="M20 11a8 8 0 1 0-2.35 6.05" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/>
        <path d="M20 4v7h-7" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/>
      </svg>
    </button>
    <span class="grow"></span>
    <span id="who" class="who"></span>
    <button id="btn-ai" class="icon" type="button" title="settings" aria-label="settings">⚙</button>
    <button id="btn-out" class="ghost" type="button" title="sign out">out</button>
  </header>

  <div class="body">
    <nav id="projects" class="projects" aria-label="${attr(rail)}">
      <div class="proj-head">
        <span>${attr(rail)}</span>
        <span class="grow"></span>
        <button id="btn-bin" class="job-bin" type="button" aria-pressed="false" hidden
                title="the recycle bin of inputs"><span class="bin-mark" aria-hidden="true">🗑️</span><span class="bin-word">inputs</span><span id="bin-count"></span></button>
        <button id="btn-job-bin" class="job-bin" type="button" aria-pressed="false"
                title="${attr(rail)} in the recycle bin"><span class="bin-mark" aria-hidden="true">🗑️</span><span class="bin-word">${attr(rail)}</span><span id="job-bin-count"></span></button>
      </div>
      <div id="job-bin-banner" class="bin-banner" hidden>
        <span class="bin-banner-title">recycle bin · ${attr(rail)}</span>
        <span id="job-bin-note" class="bin-banner-note">nothing in it</span>
      </div>
      <!-- a grant addressed to me is mine: say so once, above the list -->
      <div id="shared-banner" class="shared-banner" hidden>
        <span class="shared-banner-title">shared with me</span>
        <span id="shared-note" class="shared-banner-note">nothing shared yet</span>
      </div>
      <ul id="shared-items" class="shared-items" hidden></ul>
      <ul id="proj-list" class="proj-list"></ul>
      <p id="proj-none" class="proj-none muted">${attr(options.emptyLine)}</p>
    </nav>

    <main id="spec" class="spec" hidden>
      <input id="proj-title" class="title" type="text" placeholder="untitled ${attr(thing)}"
             aria-label="${attr(thing)} title" autocomplete="off" spellcheck="false">
      <textarea id="brief" class="brief w-only" rows="1"
                placeholder="${attr(options.briefPlaceholder, 'what is asked of this ' + thing + ' — a sentence is enough')}"
                aria-label="${attr(options.briefAria, 'what is asked of this ' + thing)}"></textarea>

      <div class="pick-row o-only">
        <label for="template">what to make</label>
        <select id="template"${pickAria}></select>${options.pickExtra || ''}
        <span id="template-about" class="muted"></span>
      </div>

      <div class="spec-tools">
        <p id="proj-meta" class="proj-meta muted"></p>
        <span class="grow"></span>
        <button id="btn-own" class="ghost" type="button" hidden>copy to mine</button>
        <button id="btn-copy" class="ghost" type="button">copy</button>
        <button id="btn-print" class="ghost" type="button" title="ctrl+p">print</button>
        <button id="btn-share" class="ghost" type="button" hidden>share</button>
      </div>
      <p id="guest-banner" class="guest-banner" hidden></p>

      <div class="work">
        <section class="side inputs">
          <div class="side-head">
            <h2>inputs</h2>
            <span id="art-count" class="count muted"></span>
            <span class="grow"></span>
            <button id="btn-add-text" class="ghost w-only" type="button">＋ text</button>
            <button id="btn-add-file" class="ghost w-only" type="button">＋ file</button>
          </div>
          <p class="side-note muted">${options.inputsNote || ''}</p>
          <div id="bin-banner" class="bin-banner" hidden>
            <span class="bin-banner-title">${attr(options.binTitle, 'recycle bin')}</span>
            <span id="bin-banner-note" class="bin-banner-note">nothing in it</span>
            <button id="btn-bin-empty" class="bin-empty" type="button" hidden>empty all</button>
          </div>
          <ul id="artifacts" class="artifacts"></ul>
          <div id="art-none" class="muted" hidden><span id="art-none-text">nothing to read yet. paste a text or bring a file.</span> <button id="empty-add-text" class="primary w-only" type="button">add text</button></div>
          <p id="art-msg" class="msg" aria-live="polite"></p>
          <input id="file-input" type="file" multiple hidden
                 accept=".pdf,.txt,.md,.markdown,.csv,.tsv,.json,.yaml,.yml,.xml,.html,.sql,.log,image/*,text/*">
        </section>

        <section class="side output">
          <div class="side-head">
            <h2>${attr(options.answerHead, 'output')}</h2>
            <span id="out-meta" class="count muted"></span>
            <span id="out-vote" class="vote"></span>
            <span class="grow"></span>
            <select id="out-versions" class="versions" aria-label="earlier versions" hidden></select>${options.outputHeadExtra || ''}
          </div>

          <div id="out-none" class="out-none">
            <p class="muted">${options.outNone || ''}</p>
            <button id="btn-first-generate" class="primary w-only" type="button">generate</button>
          </div>

          <textarea id="out-body" class="doc" spellcheck="true" hidden
                    aria-label="the generated document"></textarea>${options.outputExtra || ''}

          <form id="gen" class="gen w-only" autocomplete="off">
            <input id="notes" class="notes" type="text"
                   placeholder="notes on the last answer — what to change" aria-label="notes on the last answer">
            <button id="btn-generate" class="primary" type="submit">generate</button>
          </form>
          <p id="gen-msg" class="msg gen-msg" aria-live="polite"></p>${options.outputTail || ''}
        </section>
      </div>
    </main>

    <section id="welcome" class="welcome">
      <div class="welcome-card">
        <span class="welcome-mark" aria-hidden="true">v</span>
        <h2>${welcome.title || ''}</h2>
        <p>${welcome.paragraph || ''}</p>
        <button id="btn-first" class="primary" type="button">${attr(welcome.start, 'start a ' + thing)}</button>
        <p class="welcome-fine muted">${welcome.fine || ''}</p>
      </div>
    </section>
  </div>`;

  const extra = options.artFrom ? '<p id="art-from" class="art-from muted" hidden></p>' : '';
  document.body.insertAdjacentHTML('beforeend', `
<dialog id="art-dialog" class="dialog wide">
  <button id="art-x" class="dialog-x" type="button" aria-label="close">✕</button>
  <h2 id="art-head">input</h2>
  <input id="art-title" class="art-title" type="text" placeholder="${attr(options.artPlaceholder, 'what is this — tender, minutes, note')}"
         aria-label="input title" spellcheck="false">
  <p id="art-file" class="art-file" hidden></p>${extra}
  <textarea id="art-text" class="art-text" rows="14" spellcheck="false"
            placeholder="paste the text here"></textarea>
  <p id="art-dlg-msg" class="msg" aria-live="polite"></p>
  <div class="dialog-foot">
    <button id="art-del" class="ghost danger w-only" type="button">remove</button>
    <span class="grow"></span>
    <button id="art-x2" class="ghost" type="button">cancel</button>
    <button id="art-save" class="primary w-only" type="button">keep it</button>
  </div>
</dialog>`);

  const tail = [];
  if (!document.getElementById('ai-dialog')) tail.push('<dialog id="ai-dialog" class="dialog"></dialog>');
  if (!document.getElementById('print-doc')) tail.push('<pre id="print-doc" class="print-doc"></pre>');
  if (!document.getElementById('toast')) tail.push('<div id="toast" role="status" aria-live="polite"></div>');
  if (tail.length) document.body.insertAdjacentHTML('beforeend', tail.join('\n'));
  return true;
}

export function deskScreen({
  S, db, app, thing = 'job', emptyLine = '', purgeExtra = '', shareIntro = '',
  TEMPLATES, DEFAULT_TEMPLATE, templateById, tplLabel = (t) => t.label,
  /* how this app's desk differs in looks: what it calls a job, the sentences,
   * the controls only it has (see renderDesk) */
  screen = null,
  /* what the shell brings after sign-in, read and set through the app's own
   * variables: ai, engine, settings, AI, dock, mounted */
  shell,
  hooks = {},
}) {
  renderDesk({ app, thing, emptyLine, ...(screen || {}) });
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
          + (mine ? '' : '<span class="shared-mark" title="shared with you — this is only your link to it">shared</span>')
          + '<span class="tools">'
          + `<button class="row-restore" type="button" data-back title="${mine ? 'put it back' : 'restore it to your list — the link is still live'}">restore</button>`
          + `<button class="kill" type="button" data-purge title="${mine ? 'delete it for good' : 'remove the link for good — it stays theirs'}">✕</button>`
          + '</span>'
        : `<button class="pick" type="button">${esc(p.title || 'untitled ' + thing)}</button>`
          + `<span class="tpl" title="${esc(tplLabel(tpl))}">${esc(tpl.id)}</span>`
          + (mine ? '' : '<span class="shared-mark" title="shared with you — not yours to rename">shared</span>')
          /* a shared row's remove is reversible: it goes to your bin like any
           * other row, and only from there is the link removed for good */
          + (mine
            ? '<button class="kill" type="button" title="move it to the recycle bin">✕</button>'
            : '<button class="leave" type="button" title="remove it from your list — it goes to your recycle bin; it stays theirs">remove</button>');
      list.append(li);
    }
    $('#proj-none').hidden = S.projects.length > 0;
    $('#proj-none').textContent = S.jobBin ? 'nothing in the bin.' : emptyLine;
    paintShared();
  }

  let sharedSeen = new Map();
  /* `shared with me` said once at the top of the rail: a banner with the count,
   * and under it one row per job somebody addressed to me — the row opens the
   * job, the word on its right says whose grant it was. A job put in my bin
   * keeps quiet here: the grant is mine to keep aside, not mine to be reminded
   * of. The rail's own rows carry the word `shared`; the banner says it once,
   * where a person looks first. */
  function paintShared() {
    const banner = $('#shared-banner');
    const items = $('#shared-items');
    if (!banner || !items) return;
    const me = S.session?.user?.id;
    const byProject = new Map((S.grants || [])
      .filter((g) => g.project_id && !g.pending && !g.binned_at)
      .map((g) => [g.project_id, g]));
    const rows = S.projects
      .filter((p) => p.user_id && me && p.user_id !== me && byProject.has(p.id))
      .map((p) => ({ p, grant: byProject.get(p.id) }));
    /* a grant that was here a moment ago and is not any more: the addressee
     * removed the row, and the banner says so instead of just going quiet. */
    if (rows.length === 0 && sharedSeen.size > 0) {
      const gone = [...sharedSeen.values()];
      banner.hidden = false;
      items.hidden = true;
      $('#shared-note').textContent = gone.length === 1
        ? `the grant for \u201c${gone[0]}\u201d was removed`
        : `${gone.length} grants were removed`;
      sharedSeen = new Map();
      return;
    }
    sharedSeen = new Map(rows.map(({ p }) => [p.id, p.title || `untitled ${thing}`]));
    banner.hidden = rows.length === 0;
    items.hidden = rows.length === 0;
    $('#shared-note').textContent = rows.length
      ? `${rows.length} ${thing}${rows.length === 1 ? '' : 's'} left with you`
      : 'nothing shared yet';
    items.innerHTML = '';
    for (const { p, grant } of rows) {
      const li = document.createElement('li');
      const b = document.createElement('button');
      b.className = 'shared-item';
      b.type = 'button';
      const t = document.createElement('span');
      t.className = 'shared-title';
      t.textContent = p.title || `untitled ${thing}`;
      b.append(t);
      const o = document.createElement('span');
      o.className = 'shared-owner';
      const who = grant?.granted_by_email || 'someone';
      const when = grant?.granted_at ? new Date(grant.granted_at).toLocaleDateString('hr-HR') : '';
      o.textContent = when ? `${who} · ${when}` : who;
      o.title = `shared with you by ${who}${when ? ` on ${when}` : ''}`;
      b.append(o);
      b.addEventListener('click', () => openJob(p.id));
      li.append(b);
      items.append(li);
    }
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
      const shared = (p) => !!p && p.user_id !== S.session?.user?.id;
      if (back) {
        const p = S.projects.find((x) => x.id === id);
        /* a shared job's bin is its grant's binned_at; its own row was never touched */
        if (shared(p)) await db.binShare(id, false);
        else await db.restoreProject(id);
        /* restoring leaves the bin and opens what was restored: a job that comes
         * back into a list you are not looking at is a job that came back silently */
        S.jobBin = false;
        await hooks.loadProjects();
        await openJob(id).catch(() => {});
        toast(shared(p)
          ? '“' + (p?.title || 'the ' + thing) + '” is back in your list'
          : '“' + (p?.title || 'the ' + thing) + '” is back');
        return;
      }
      if (purge) {
        const p = S.projects.find((x) => x.id === id);
        if (shared(p)) {
          if (!confirm(`remove the link to “${p?.title || 'this ' + thing}” for good? it stays theirs.`)) return;
          await db.leaveShare(id);
          await hooks.loadProjects();
          toast('the link is gone — it stays theirs');
          return;
        }
        if (!confirm(`delete “${p?.title || 'this ' + thing}” for good?${purgeExtra}`)) return;
        await db.deleteProject(id);
        await hooks.loadProjects();
        return;
      }
      if (leave) {
        const p = S.projects.find((x) => x.id === id);
        try {
          const wasOpen = S.project?.id === id;
          if (wasOpen) S.project = null;
          /* reversible: the grant waits in the bin, only its binned_at changes */
          await db.binShare(id, true);
          await hooks.loadProjects();
          if (wasOpen) {
            if (S.projects[0]) await openJob(S.projects[0].id);
            else hooks.renderWelcome();
          }
          toast('moved to your recycle bin — it stays theirs');
        } catch (err) {
          toast(err.message || 'could not remove');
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
      const btn = $('#btn-new'), first = $('#btn-first');
      if (btn.dataset.busy === '1') return;
      btn.dataset.busy = '1';
      const oldTitle = btn.title;
      const firstText = first ? first.textContent : '';
      btn.disabled = true; btn.setAttribute('aria-busy', 'true'); btn.title = 'creating…';
      if (first) { first.disabled = true; first.setAttribute('aria-busy', 'true'); first.textContent = 'creating…'; }
      try {
        const p = await db.createProject('untitled ' + thing, DEFAULT_TEMPLATE);
        /* Open it before the rail repaint (and make sure the row is in the list
         * the rail reads): a repaint first made the new row visible while the old
         * job was still open, so a fast keystroke could land in the old job. */
        if (!S.projects.some((x) => x.id === p.id)) S.projects.unshift(p);
        await openJob(p.id);
        await hooks.loadProjects();
        $('#proj-title').focus();
        $('#proj-title').select();
        document.body.dataset.rail = '';
      } finally {
        btn.dataset.busy = '';
        btn.disabled = false; btn.removeAttribute('aria-busy'); btn.title = oldTitle;
        if (first) { first.disabled = false; first.removeAttribute('aria-busy'); first.textContent = firstText; }
      }
    };

    $('#btn-refresh').onclick = async () => {
      const btn = $('#btn-refresh');
      if (btn.dataset.busy === '1') return;
      btn.dataset.busy = '1';
      btn.disabled = true; btn.setAttribute('aria-busy', 'true');
      try { await hooks.loadProjects(); }
      finally {
        btn.dataset.busy = '';
        btn.disabled = false; btn.removeAttribute('aria-busy');
      }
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
    const shareBtn = $('#btn-share'); if (shareBtn) shareBtn.hidden = !(S.role === 'owner' || S.role === 'edit');
    $('#guest-banner').hidden = true;
    renderRail();
    paintSpec();
    if (hooks.afterOpen) hooks.afterOpen();
  }

  /* ── settings, dock, notices: what a signed-in person brings ───────── */
  async function openAi(reason = '') { await shell.AI?.open(reason); }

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
    $('#empty-add-text')?.addEventListener('click', () => { $('#btn-add-text')?.click(); });
    clickAwayRefresh({
      roots: ['#projects'],
      run: () => hooks.loadProjects(),
      enabled: () => !!S.session && !S.guest,
    });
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
    brief.readOnly = S.role === 'view';
    hooks.growBrief(brief);

    const sel = $('#template');
    const chosen = p.template || DEFAULT_TEMPLATE;
    if (hooks.fillTemplates) hooks.fillTemplates(sel, chosen);
    else {
      if (!sel.options.length || sel.dataset.for !== 'x') {
        const meId = S.session?.user?.id;
        const mark = (t) => (t.visibility === 'team' && t.owner_id && t.owner_id !== meId ? ' · team' : '');
        sel.innerHTML = TEMPLATES.map((t) => `<option value="${t.id}">${esc(t.label)}${mark(t)}</option>`).join('');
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
      const modelBit = S.role === 'owner'
        ? (shell.engine.hasKey() ? shell.engine.modelName() : 'no model key yet')
        : '';
      $('#proj-meta').textContent = [
        `${S.artifacts.length} input${S.artifacts.length === 1 ? '' : 's'}`,
        words ? `${words.toLocaleString()} words to read` : 'nothing to read yet',
        modelBit,
      ].filter(Boolean).join(' · ');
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
      const vb = document.querySelector('#out-vote');
      if (vb) vb.replaceChildren();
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
    if (hooks.afterOutput) { try { hooks.afterOutput(o); } catch { /* the desk keeps painting */ } }
    /* VOTE-01: a decision on the desk can be voted on */
    if (hooks.vote !== false) {
      mountVote(document.querySelector('#out-vote'), {
        kind: hooks.voteKind || (options.app || 'vpl') + '_output', target: o.id,
      }).catch(() => {});
    }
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
      const why = 'no model key yet — paste a model key here, save, then press generate again';
      msg('#gen-msg', why, 'bad');
      void openAi(why);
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
      if (err.code === shell.engine.NO_KEY) {
        void openAi('the model key was refused or is missing — check the key and address here, then try again');
      }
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
