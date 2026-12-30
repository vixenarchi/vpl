/* vpl · the dock — a chat line at the bottom of every app.
 *
 * The suite has one shape: the bar on top says who you are and where the
 * settings are, the rail on the left is the project, the middle is the work,
 * and the dock on the bottom is the model. Every app gets the same dock, because
 * "ask about what is on screen" is not a feature of one of them.
 *
 * Three rules it keeps:
 *   - it is given the text the person is working on, not a scrape of the page,
 *     so it can answer about the note, not about the weather;
 *   - when it is asked for a change it answers with the changed text only,
 *     because that answer is going into a document;
 *   - nothing it writes lands in a document on its own. The answer sits in the
 *     dock until a person presses *replace* (there is a selection) or *use it*
 *     (there is not), and the app decides what that means.
 *
 * The transcript is a layer above the line, three rows tall and no taller: a
 * conversation that grows the page upward is a conversation that takes the work
 * area hostage.
 *
 * Copied into src/apps/<name>/vendor/ by src/tools/stage.sh.
 */

import { readAi, aiEndpoint, refusal, needsKey, coldRetry, isLocalUrl, localCall, proxyFetch,
  readContext, saveContext, clearContext } from './ai.js';

/* `proxy` in config.local.js is this deployment's shared door. With none, the
 * dock uses the app's own /api/chat and says so if that is missing too. */
const PROXY = ((typeof window !== 'undefined' && window.__VPL_CONFIG__) || {}).proxy || '';
const LIMIT = 12000;
const KEEP = 4;              // two exchanges of history, so "shorter still" works

/* The suite's nine doors, in one place: the app switcher in the dock reads
 * this list. Local ports are the dev servers from test-chrome.sh; everywhere
 * else the public names answer. */
const SUITE_APPS = [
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
const LOCAL_PORTS = { vn: 8102, vi: 8100, vr: 8101, vz: 8103, vd: 8104, vc: 8105, vp: 8106, va: 8107, vf: 8109 };
function appUrl(id) {
  const host = typeof location !== 'undefined' ? location.hostname : '';
  if (host === '127.0.0.1' || host === 'localhost') {
    return `${location.protocol}//${host}:${LOCAL_PORTS[id] || ''}/`;
  }
  return (SUITE_APPS.find((a) => a.id === id) || {}).url || `https://${id}.terg.hr/`;
}
function currentApp(app) {
  if (app && SUITE_APPS.some((a) => a.id === app)) return app;
  const host = typeof location !== 'undefined' ? location.hostname : '';
  if (host === '127.0.0.1' || host === 'localhost') {
    const port = Number(location.port);
    return Object.keys(LOCAL_PORTS).find((k) => LOCAL_PORTS[k] === port) || '';
  }
  return String(host).split('.')[0] || '';
}

/* ── the bottom bar: the phone's way between the nine doors ───────────
 * On a desk the rail and the bar answer "where am I, where can I go"; on a
 * phone the top bar is a name, the rail is a drawer and the dock button opens
 * a dialog, which is three taps for one door. So the phone gets a strip at the
 * thumb: the nine apps, the current one filled in, and a slot on the left that
 * rail.js fills with the drawer's ☰.
 *
 * It is built here, never in markup, and mobile.css is the only file that
 * shows it (`display: none` until 430 px), so a desk is unchanged by a pixel.
 * The list is SUITE_APPS, the same nine as the switcher: one list, two faces.
 */
function mountBar(app) {
  if (typeof document === 'undefined' || document.getElementById('vpl-bar')) return;
  const here = currentApp(app);
  const bar = document.createElement('nav');
  bar.id = 'vpl-bar';
  bar.className = 'vpl-bar';
  bar.setAttribute('aria-label', 'the suite');
  bar.innerHTML = '<span id="vpl-bar-rail" class="vpl-bar-rail"></span>'
    + '<div class="vpl-bar-strip">'
    + SUITE_APPS.map((a) => `<a class="vpl-tab${a.id === here ? ' on' : ''}" href="${esc(appUrl(a.id))}"`
      + ` data-app="${esc(a.id)}" title="${esc(a.name)}"`
      + (a.id === here ? ' aria-current="page"' : '') + `>${esc(a.id)}</a>`).join('')
    + '</div>';
  document.body.append(bar);
  /* a strip of nine in 360 px scrolls; the one you are in must not be the one
   * that is off the edge */
  bar.querySelector('.vpl-tab.on')?.scrollIntoView({ inline: 'center', block: 'nearest' });
  return bar;
}

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => (
  { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

/* ── two hands the apps share ────────────────────────────────────────
 * Writing into a document is the same job in every app: put the words where
 * the caret is, or over the words that were selected. Doing it five different
 * ways is how one app learns to lose the selection and another does not. */

/** The last selection somebody made inside `root`, remembered while it exists.
 *  Asking a question means clicking the dock's input, and that click ends the
 *  selection — so a remembered range is the only way "replace" can mean what it
 *  says. */
export function textKeeper(root) {
  let kept = null;
  document.addEventListener('selectionchange', () => {
    const host = typeof root === 'function' ? root() : root;
    const sel = window.getSelection();
    if (!host || !sel || !sel.rangeCount || sel.isCollapsed) return;
    const r = sel.getRangeAt(0);
    if (!host.contains(r.commonAncestorContainer)) return;
    const text = r.toString();
    if (!text.trim()) return;
    kept = { range: r.cloneRange(), text };
  });
  return {
    get() { return kept; },
    clear() { kept = null; },
    /** the remembered range, if it still points at the same words */
    range() {
      if (!kept) return null;
      try { return kept.range.toString() === kept.text ? kept.range : null; } catch { return null; }
    },
  };
}

/* The last field somebody typed in, inside #app. Every app is built from
 * textareas; this one finds the one that holds the caret's history without
 * asking each app to remember it. */
if (typeof document !== 'undefined') {
  document.addEventListener('focusin', (e) => {
    const t = e.target;
    if (!t || !(t.tagName === 'TEXTAREA' || t.isContentEditable)) return;
    if (!document.getElementById('app')?.contains(t)) return;
    window.__vplLastField = t;
  });
}

export function lastField() {
  const f = typeof window !== 'undefined' ? window.__vplLastField : null;
  if (!f || !f.isConnected || f.disabled || f.readOnly || f.hidden) return null;
  return f;
}

/** Put `text` into a field: over the remembered range if there is one, else at
 *  the caret, else at the end. Fires `input`, which is what every app's
 *  autosave already listens to. Returns true when it landed. */
export function putInto(field, text, range) {
  if (!field || field.readOnly || field.disabled) return false;
  const value = String(text ?? '');
  field.focus();

  if (field.tagName === 'TEXTAREA' || field.tagName === 'INPUT') {
    let a = field.selectionStart ?? field.value.length;
    let b = field.selectionEnd ?? a;
    const sel = range ? range.toString() : '';
    if (sel) {
      const at = field.value.indexOf(sel);
      if (at >= 0) { a = at; b = at + sel.length; }
    }
    const before = field.value.slice(0, a);
    const after = field.value.slice(b);
    const glue = before && !/\n$/.test(before) ? '\n' : '';
    field.value = before + glue + value + after;
    const caret = (before + glue + value).length;
    field.setSelectionRange(caret, caret);
    field.dispatchEvent(new Event('input', { bubbles: true }));
    return true;
  }

  if (field.isContentEditable) {
    const sel = window.getSelection();
    if (range) { sel.removeAllRanges(); sel.addRange(range); }
    else if (!field.contains(sel?.anchorNode || null)) {
      const r = document.createRange();
      r.selectNodeContents(field);
      r.collapse(false);
      sel.removeAllRanges();
      sel.addRange(r);
    }
    const landed = document.execCommand('insertText', false, value);
    if (!landed) field.append(document.createTextNode(value));
    field.dispatchEvent(new Event('input', { bubbles: true }));
    return true;
  }
  return false;
}

export function mountDock({ app = 'this app', context, onUse, placeholder, openSettings } = {}) {
  const el = document.createElement('section');
  el.id = 'dock';
  el.className = 'dock';
  el.innerHTML = `
    <div class="dock-line">
      <button type="button" class="dock-switch" data-a="switch" aria-haspopup="true" aria-expanded="false"
              title="switch app (Ctrl+K)" aria-label="switch app">apps</button>
      <button type="button" class="dock-badge" data-a="toggle" aria-expanded="false"
              aria-keyshortcuts="Alt+A" title="ask about what is on screen (Alt+A)">✎</button>
      <form class="dock-form" autocomplete="off">
        <input class="dock-input" type="text" spellcheck="false"
               placeholder="${esc(placeholder || 'ask about what is on screen…')}" aria-label="ask about what is on screen">
        <button class="dock-go" type="submit">ask</button>
      </form>
      <button type="button" class="dock-x" data-a="hide" title="put the transcript away" hidden>▾</button>
      <button type="button" class="dock-context" data-a="context" title="what this suite carries between apps">context</button>
    </div>
    <div class="dock-log" hidden>
      <div class="dock-thread" aria-live="polite"></div>
      <p class="dock-msg"></p>
    </div>
    <div class="dock-context-panel" hidden>
      <div class="dock-context-body"></div>
      <button type="button" class="dock-context-forget" data-a="context-forget">forget</button>
    </div>
    <div class="app-switch" hidden role="dialog" aria-label="switch app">
      <input class="app-switch-input" type="search" placeholder="type to find an app…"
             aria-label="find an app" autocomplete="off" spellcheck="false">
      <ul class="app-switch-list" role="list"></ul>
      <p class="app-switch-hint">Ctrl+K switches app · Alt+A asks here</p>
    </div>`;
  /* The dock lives inside the app, under the work area, so the page gives it
   * room instead of hiding behind it: every app is a column — bar, work, dock.
   * If an app has no #app to hang it on, it falls back to a fixed strip. */
  const host = document.getElementById('app') || document.body;
  el.classList.toggle('in-flow', host.id === 'app');
  host.append(el);

  mountBar(app);

  const input = el.querySelector('.dock-input');
  const form = el.querySelector('.dock-form');
  const log = el.querySelector('.dock-log');
  const thread = el.querySelector('.dock-thread');
  const msgEl = el.querySelector('.dock-msg');
  const hideBtn = el.querySelector('[data-a=hide]');
  const toggle = el.querySelector('[data-a=toggle]');
  const contextBtn = el.querySelector('[data-a=context]');
  const contextPanel = el.querySelector('.dock-context-panel');
  const contextBody = el.querySelector('.dock-context-body');
  let busy = false;
  const history = [];

  /* ── the app switcher ─────────────────────────────────────────────
   * One list of the nine apps, opened from the dock. The current app is
   * marked; typing two letters narrows the list and Enter follows the first
   * match. Ctrl/Cmd+K opens it from any app (inside vn's editor it stays the
   * browser's link command). */
  const swBtn = el.querySelector('.dock-switch');
  const swPanel = el.querySelector('.app-switch');
  const swInput = el.querySelector('.app-switch-input');
  const swList = el.querySelector('.app-switch-list');
  const here = currentApp(app);
  function paintSwitch(query = '') {
    const q = query.trim().toLowerCase();
    swList.replaceChildren();
    for (const a of SUITE_APPS) {
      const hay = `${a.id} ${a.name}`.toLowerCase();
      if (q && !hay.includes(q)) continue;
      const li = document.createElement('li');
      const link = document.createElement('a');
      link.className = 'app-switch-item' + (a.id === here ? ' on' : '');
      link.dataset.app = a.id;
      link.href = appUrl(a.id);
      if (a.id === here) link.setAttribute('aria-current', 'page');
      link.innerHTML = `<span class="app-mark">${esc(a.id)}</span>`
        + `<span class="app-name">${esc(a.name)}</span>`
        + (a.id === here ? '<span class="app-here">current</span>' : '');
      li.append(link);
      swList.append(li);
    }
    if (!swList.children.length) {
      const li = document.createElement('li');
      li.className = 'app-switch-empty';
      li.textContent = 'no app matches that';
      swList.append(li);
    }
  }
  function openSwitch() {
    paintSwitch(swInput.value);
    swPanel.hidden = false;
    swBtn.setAttribute('aria-expanded', 'true');
    swInput.focus();
    swInput.select();
  }
  function closeSwitch() {
    swPanel.hidden = true;
    swBtn.setAttribute('aria-expanded', 'false');
  }
  swBtn.addEventListener('click', () => (swPanel.hidden ? openSwitch() : closeSwitch()));
  swInput.addEventListener('input', () => paintSwitch(swInput.value));
  swInput.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') { e.preventDefault(); closeSwitch(); swBtn.focus(); return; }
    if (e.key === 'Enter') {
      e.preventDefault();
      const first = swList.querySelector('.app-switch-item');
      if (first && first.dataset.app !== here) location.href = first.href;
      else if (first) closeSwitch();
    }
  });
  document.addEventListener('click', (e) => {
    if (!swPanel.hidden && !el.contains(e.target)) closeSwitch();
  });
  document.addEventListener('keydown', (e) => {
    if ((e.ctrlKey || e.metaKey) && !e.altKey && (e.key === 'k' || e.key === 'K')) {
      /* in vn's editor Ctrl+K is the browser's link command; leave that alone */
      if (e.target instanceof HTMLElement && e.target.isContentEditable) return;
      e.preventDefault();
      if (swPanel.hidden) openSwitch(); else { swInput.focus(); swInput.select(); }
      return;
    }
    /* Alt+A: the line is one keystroke away, in every app, and it is the one
     * shortcut the dock prints in its own switcher. Alt, not Ctrl, because
     * Ctrl+A is every text field's own key. */
    if (e.altKey && !e.ctrlKey && !e.metaKey && (e.key === 'a' || e.key === 'A')
        && document.activeElement !== input) {
      e.preventDefault();
      show(true);
      return;
    }
    if (e.key === 'Escape' && !swPanel.hidden) closeSwitch();
  }, true);

  const say = (text, state = '') => {
    msgEl.textContent = text || '';
    msgEl.dataset.state = state;
  };

  async function paintContext() {
    let c = null;
    try { c = await readContext(); } catch { /* signed out is not an error here */ }
    contextPanel.hidden = false;
    contextBody.textContent = c?.text
      ? `carried from ${c.app || 'another app'}${c.item ? ' — ' + c.item : ''}\n\n${c.text}`
      : 'nothing is carried between apps right now.';
    contextPanel.querySelector('.dock-context-forget').hidden = !c;
  }
  contextBtn.addEventListener('click', paintContext);
  contextPanel.querySelector('[data-a=context-forget]').addEventListener('click', async () => {
    try { await clearContext(); await paintContext(); }
    catch (e) { say('could not forget the context: ' + e.message, 'bad'); }
  });

  function show(open) {
    log.hidden = !open;
    hideBtn.hidden = !open;
    toggle.setAttribute('aria-expanded', String(open));
    el.classList.toggle('open', open);
    if (open) {
      thread.scrollTop = thread.scrollHeight;
      input.focus();
    }
  }

  /* What the app is willing to show: a string, or { text, selection }. The
   * selection is the words a *replace* would change, and it is read before the
   * question is sent — by the time the answer arrives the caret may be
   * somewhere else. */
  function scene() {
    let out = { text: '', selection: '' };
    try {
      const got = context ? context() : '';
      if (got && typeof got === 'object') out = { text: String(got.text || ''), selection: String(got.selection || '') };
      else out.text = String(got || '');
    } catch { /* an app that throws tells the model nothing, and says nothing */ }

    if (!out.text.trim()) {
      const area = document.querySelector('main, .work, .spec, .board, .pane')
        || document.getElementById('app');
      if (area) {
        const copy = area.cloneNode(true);
        copy.querySelectorAll('#dock, header, .bar, script, style').forEach((n) => n.remove());
        out.text = String(copy.textContent || '').replace(/[ \t]+/g, ' ').replace(/\n{3,}/g, '\n\n').trim();
      }
    }
    if (out.text.length > LIMIT) out.text = out.text.slice(0, LIMIT) + '\n…';
    return out;
  }

  function bubble(role, text, opts = {}) {
    const row = document.createElement('div');
    row.className = 'dock-row ' + role;
    row.innerHTML = `<div class="dock-text">${esc(text)}</div>`;

    if (opts.use) {
      const acts = document.createElement('div');
      acts.className = 'dock-acts';
      const use = document.createElement('button');
      use.type = 'button';
      use.className = 'ghost';
      use.dataset.use = '';
      /* the label says what will happen, because the two are different verbs */
      use.textContent = opts.replace ? 'replace selection' : 'use it';
      const drop = document.createElement('button');
      drop.type = 'button';
      drop.className = 'link';
      drop.dataset.drop = '';
      drop.textContent = 'drop';
      acts.append(use, drop);
      row.append(acts);

      use.onclick = async () => {
        /* an app may refuse — "open a note you can edit first" — and it says so
         * in the dock instead of looking like it did something */
        let refusal = '';
        try { refusal = (await (onUse ? onUse(text, opts) : '')) || ''; } catch (e) { refusal = e.message || String(e); }
        if (refusal) { say(refusal, 'bad'); return; }
        acts.innerHTML = '<span class="dock-used">used</span>';
        say('');
      };
      drop.onclick = () => { row.remove(); };
    }

    thread.append(row);
    thread.scrollTop = thread.scrollHeight;
    return row;
  }

  async function ask(question) {
    if (busy) return;
    const ai = readAi();
    show(true);
    bubble('me', question);
    if ((!ai.key && needsKey(ai.url)) || !ai.url) {
      say('no model key yet — open settings and paste one', 'bad');
      if (openSettings) openSettings();
      return;
    }

    /* read the scene before the request: the selection is where the person
     * asked from, and the answer is meant to land there */
    const here = scene();
    const hasSelection = !!here.selection.trim();
    /* Read the context before saving this view: otherwise app B would carry
     * app B to itself and the handoff from app A would disappear. */
    let carried = null;
    try { carried = await readContext(); } catch { /* no context is normal */ }
    if (here.text.trim()) {
      try { await saveContext({ app, item: here.text.split('\n')[0].slice(0, 80), text: here.text }); }
      catch { /* the prompt must still work when context storage is unavailable */ }
    }

    busy = true;
    toggle.disabled = true;
    say('thinking…', 'busy');

    const rules = [
      `You are the assistant inside ${app}, one app of a small suite. The person is working on the text below.`,
      'When they ask for a change — rewrite, shorten, fix the grammar, translate, continue, make it clearer — answer with ONLY the new text, ready to be put into their document. No preamble, no quotation marks around it, no code fences, no "here is".',
      'When they ask a question, answer in as few words as will do, in their own language.',
      'If what is on screen does not contain the answer, say what is missing instead of inventing it.',
      'Context carried from another app is a note for continuity, not part of the current document; use it only when the question needs it and never present it as the current text.',
      'Plain text in answers that will be inserted: no headings, no bullet lists, no bold.',
    ].join(' ');

    const parts = [];
    if (carried?.text && carried.app !== app) {
      parts.push('Context carried from ' + (carried.app || 'another app') +
        (carried.item ? ' (' + carried.item + ')' : '') + ':\n\n' + carried.text);
    }
    if (here.text.trim()) parts.push('What is on screen:\n\n' + here.text);
    if (hasSelection) {
      parts.push('They selected exactly this, and "replace selection" will put your answer in its place:\n\n'
        + here.selection);
    }
    parts.push('Question: ' + question);

    const messages = [{ role: 'system', content: rules }, ...history,
      { role: 'user', content: parts.join('\n\n') }];

    try {
      const body = JSON.stringify({
        url: aiEndpoint(ai.url), key: ai.key, model: ai.model || 'gpt-4o-mini',
        /* A reasoning model spends max_tokens thinking first, and a budget
         * that suits an ordinary model leaves it with nothing to say: the
         * answer comes back as `content: null` with finish_reason 'length'.
         * The extra room is for the thinking, not for a longer answer. */
        messages, max_tokens: 900 + 1800, temperature: 0.2,
      });
      /* A model on this computer is called by the page itself: our proxy is on
       * Cloudflare's edge, where localhost is Cloudflare's machine. */
      const res = isLocalUrl(ai.url)
        ? await localCall(ai.url, { key: ai.key, model: ai.model || 'gpt-4o-mini',
            messages, max_tokens: 900 + 1800, temperature: 0.2 })
        /* one retry when the edge closed a cold GPU's first answer (see coldRetry) */
        : await coldRetry(async () => {
            const r = await proxyFetch('/api/chat', { method: 'POST', headers: { 'content-type': 'application/json' }, body });
            if ((r.status === 404 || r.status === 405) && PROXY) {
              return proxyFetch(PROXY, { method: 'POST', headers: { 'content-type': 'application/json' }, body });
            }
            return r;
          });
      if (res.status === 404 || res.status === 405) {
        say('this page has no /api/chat and no shared proxy. Add one in tools, or deploy src/apps/api.', 'bad');
        return;
      }
      const text = await res.text();
      let data = null;
      try { data = JSON.parse(text); } catch { /* not json */ }
      if (!res.ok) {
        /* A door that refuses answers in its own shape, and the shape carries no
         * `error` key for Cloud Run (where this suite's own relay lives) — so the
         * old line fell through to the raw body and put a screenful of JSON in a
         * chat bubble. Worse, it never named the host, which is the fact a person
         * needs when they changed the model and not the address. */
        say(refusal(res.status, text, { url: ai.url, model: ai.model }), 'bad');
        return;
      }
      const choice = data?.choices?.[0];
      const answer = String(choice?.message?.content ?? data?.content ?? '').trim();
      if (!answer) {
        return say(choice?.finish_reason === 'length'
          ? 'the model ran out of room while thinking — ask something shorter'
          : 'the model answered with nothing', 'bad');
      }
      say('');

      /* a little memory, so "shorter still" is a sentence with a subject */
      history.push({ role: 'user', content: question }, { role: 'assistant', content: answer });
      while (history.length > KEEP) history.shift();

      bubble('it', answer, { use: !!onUse, replace: hasSelection, selection: here.selection });
    } catch (e) {
      say('could not reach the model: ' + (e.message || e), 'bad');
    } finally {
      busy = false;
      toggle.disabled = false;
    }
  }

  form.addEventListener('submit', (e) => {
    e.preventDefault();
    const q = input.value.trim();
    if (!q) return input.focus();
    input.value = '';
    void ask(q);
  });

  el.addEventListener('click', (e) => {
    const a = e.target.closest('[data-a]');
    if (!a) return;
    if (a.dataset.a === 'toggle') show(log.hidden);
    if (a.dataset.a === 'hide') show(false);
  });

  /* Escape puts the transcript away without touching the document. */
  el.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') show(false);
  });

  return {
    open: () => show(true),
    close: () => show(false),
    ask,
    /* An answer that was worked out elsewhere — a summary of a 1000-page
     * document takes many calls, so the app makes them and hands the finished
     * text here. It is shown exactly like an answer to a question, because to
     * the person that is what it is. */
    tell(question, answer) {
      show(true);
      if (question) bubble('me', question);
      bubble('it', answer);
    },
    /* a line in the dock's own status, for work that takes minutes */
    say,
    /* `open` above is the verb; this is the adjective. They were the same name
     * once, and a getter silently wins over a method in an object literal — so
     * `dock.open()` was a boolean being called, in every app, and nobody had
     * called it yet. */
    get isOpen() { return !log.hidden; },
  };
}
