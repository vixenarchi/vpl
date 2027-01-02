/* vpl · the settings dialog, one component for every app.
 *
 * Copied into src/apps/<name>/vendor/ by src/tools/stage.sh, like ai.js and engine.js —
 * an app published alone still owns its copy. What it is, is one dialog: four
 * tabs about the model (model, search, key, theme), one row of buttons (test,
 * forget, save), and no per-app variants. An app that invents its own settings
 * is an app whose settings nobody can find twice.
 *
 * A fifth tab, **you**, is the account itself — the name we call you, your
 * password, and (in the app that owns the data) deleting it. It appears only
 * when the app passes `account` hooks, because a tab that cannot do what it
 * says is worse than a tab that is not there. vn used to keep a second dialog
 * for exactly these three fields; it was the same person in two places.
 *
 * It talks to ai.js for the keys and to nothing else. The theme is a
 * `data-theme` attribute on <html>, so a theme is a palette in tokens.css and
 * not code in an app.
 */

import {
  PROVIDERS, SEARCH_PROVIDERS, aiEndpoint, providerFor, needsKey, refusal, coldRetry,
  isLocalUrl, localCall,
  readAi, writeAi, readSearch, writeSearch, forgetKeys,
  accountAi, saveAccountAi, forgetAccountAi, proxyFetch,
} from './ai.js';
import { LANGUAGES, currentLang, setLang, initI18n, saveLangToProfile, saveThemeToProfile } from './i18n.js';
import { client as shellClient, session as shellSession } from './db.js';
import { showHelp } from './help.js';

/* The language is a setting like the theme: chosen once, remembered per person.
 * settings.js is the one module every app imports, so the boot call lives here
 * and a new app gets it by importing the dialog it already imports. */
if (typeof document !== 'undefined') initI18n();

export const THEMES = [
  { id: 'light', label: 'paper', note: 'the default' },
  { id: 'dark', label: 'ink', note: 'for a dark room' },
  { id: 'vi', label: 'comic', note: 'vi\'s poster paper, everywhere' },
];

export const THEME_KEY = 'vpl.theme';

export function currentTheme() {
  const t = readTheme();
  return THEMES.some((x) => x.id === t) ? t : 'light';
}

function readTheme() {
  try { return localStorage.getItem(THEME_KEY) || 'light'; } catch { return 'light'; }
}

export function applyTheme(id) {
  const t = THEMES.some((x) => x.id === id) ? id : 'light';
  const root = document.documentElement;
  if (t === 'light') delete root.dataset.theme;
  else root.dataset.theme = t;
  try { localStorage.setItem(THEME_KEY, t); } catch { /* private mode */ }
  /* the same theme in every app: it rides with the account */
  try { saveThemeToProfile(t).catch(() => {}); } catch { /* signed out */ }
  return t;
}

/** The bar's ◐ is a shortcut, not a second opinion: it walks the same list. */
export function cycleTheme() {
  const now = currentTheme();
  const i = THEMES.findIndex((t) => t.id === now);
  return applyTheme(THEMES[(i + 1) % THEMES.length].id);
}

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => (
  { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

/* ── the component ───────────────────────────────────────────────────
 * mountSettings({ dialog, proxy, appName }) → { open, close, refresh }
 * The dialog is an empty <dialog id="ai-dialog"> in the page; this fills it. */
export function mountSettings({ dialog, proxy, onSaved, account, team } = {}) {
  /* the address a test call goes through: this deployment's `proxy`, if it has
   * one. A test with nowhere to go says exactly that instead of hanging. */
  proxy = proxy ?? ((window.__VPL_CONFIG__ || {}).proxy || '');
  if (!dialog) throw new Error('mountSettings needs the dialog element');
  let tab = 'model';
  let note = '';
  let busy = false;

  dialog.classList.add('settings');
  dialog.innerHTML = `
    <div class="set-head">
      <h2>settings</h2>
      <button class="set-mode" type="button" data-a="help" aria-label="what is this?" title="what is this?">?</button>
      <button class="set-mode" type="button" data-a="mode" aria-label="dark or normal"
              title="dark or normal — one press (the theme tab has all three)">◐</button>
      <button class="dialog-x" type="button" data-a="close" aria-label="close">✕</button>
    </div>

    <div class="set-tabs" role="tablist" aria-label="settings sections">
      <button type="button" role="tab" data-tab="model">model</button>
      <button type="button" role="tab" data-tab="search">search</button>
      <button type="button" role="tab" data-tab="key">key</button>
      <button type="button" role="tab" data-tab="theme">theme</button>
      ${account ? '<button type="button" role="tab" data-tab="you">you</button>' : ''}
      ${team ? '<button type="button" role="tab" data-tab="team">team</button>' : ''}
      ${account ? '<button type="button" role="tab" data-tab="apps">apps</button>' : ''}
    </div>

    <div class="set-panels">
    <section class="set-panel" data-panel="model">
      <div class="set-row">
        <label for="set-provider">provider</label>
        <select id="set-provider"></select>
      </div>
      <div class="set-row">
        <label for="set-url">address</label>
        <input id="set-url" type="text" spellcheck="false" autocapitalize="none"
               autocomplete="off" placeholder="https://api.openai.com/v1">
      </div>
      <div class="set-row">
        <label for="set-model">model</label>
        <input id="set-model" type="text" spellcheck="false" autocapitalize="none"
               autocomplete="off" list="set-models" placeholder="gpt-4o-mini">
        <datalist id="set-models"></datalist>
      </div>
      <div class="set-row">
        <label for="set-key">key</label>
        <input id="set-key" type="password" spellcheck="false" autocapitalize="none"
               autocomplete="off" placeholder="sk-…">
      </div>
      <p class="set-note" id="set-door"></p>
      <p class="set-note">the key goes from this browser to the address above, and nowhere else.</p>
    </section>

    <section class="set-panel" data-panel="search">
      <div class="set-row">
        <label for="set-search">search</label>
        <select id="set-search">
          ${SEARCH_PROVIDERS.map((p) => `<option value="${esc(p.id)}">${esc(p.label)}</option>`).join('')}
        </select>
      </div>
      <div class="set-row">
        <label for="set-search-key">key</label>
        <input id="set-search-key" type="password" spellcheck="false" autocapitalize="none"
               autocomplete="off" placeholder="tvly-… or a Serper key">
      </div>
      <p class="set-note">evidence for “find facts”. optional, and works without it.</p>
    </section>

    <section class="set-panel" data-panel="key">
      <p class="set-note"><b>what this is:</b> the model key the apps use when a screen asks the model
        something. it is held by your account, not by this browser, so the same key works in all
        eleven apps and on every machine you sign in on.</p>
      <p class="set-note" id="set-acc-line">sign in and one key follows you into every browser, on every address.</p>
      <div class="set-acc" id="set-acc"></div>
      <p class="set-note"><b>how to use it:</b> press <i>save to my account</i> — from then on every app
        fills it in by itself. <i>replace</i> swaps it, <i>use the account's key here</i> keeps it on
        this browser only, and <i>forget</i> wipes this browser. nothing here is ever shown again.</p>
    </section>

    <section class="set-panel" data-panel="theme">
      <div class="set-themes" id="set-themes">
        ${THEMES.map((t) => `<button type="button" class="set-theme" data-theme="${esc(t.id)}">
            <span class="set-theme-name">${esc(t.label)}</span>
            <span class="set-theme-note">${esc(t.note)}</span>
          </button>`).join('')}
      </div>
      <p class="set-note">a theme is a palette; it changes colour, never a button's meaning.</p>
      <div class="set-row">
        <label for="set-lang">language</label>
        <select id="set-lang">
          ${LANGUAGES.map((l) => `<option value="${esc(l.id)}">${esc(l.label)}</option>`).join('')}
        </select>
      </div>
      <div class="set-row">
        <label for="set-chat-alert">chat messages in the bar</label>
        <input id="set-chat-alert" type="checkbox">
      </div>
      <p class="set-note">a message sent to you in chat is said once at the top of every app. untick and it stays quiet.</p>
    </section>

    ${account ? `
    <section class="set-panel" data-panel="you">
      <p class="set-note" id="set-you-line">…</p>
      ${account.rename ? `
      <div class="set-row">
        <label for="set-you-name">name</label>
        <input id="set-you-name" type="text" autocomplete="name"
               placeholder="at least 6 characters">
        <button type="button" class="set-act" data-a="rename">save the name</button>
      </div>` : ''}
      ${account.password ? `
      <div class="set-row">
        <label for="set-you-pass">new password</label>
        <input id="set-you-pass" type="password" autocomplete="new-password"
               placeholder="at least 6 characters">
        <button type="button" class="set-act" data-a="password">change the password</button>
      </div>` : ''}
      ${account.destroy ? `
      <div class="set-danger">
        <p class="set-note" id="set-you-what"></p>
        <button type="button" class="set-act danger" data-a="destroy">delete my account</button>
      </div>` : ''}
    </section>` : ''}
    ${team ? `
    <section class="set-panel" data-panel="team">
      <p class="set-note" id="set-team-line">\u2026</p>
      <ul id="set-team" class="set-team"></ul>
    </section>` : ''}
    ${account ? `<section class="set-panel" data-panel="apps">
      <p class="set-note"><b>what this is:</b> an AI client of yours — Codex, Claude Code, Klica, any
        MCP client — can work in this account with a <b>token of its own</b>. the door is
        <code>https://api.terg.hr/mcp</code> and the client sends it as
        <code>Authorization: Bearer</code>. tools: whoami, notes_list, notes_search, notes_read, notes_write.</p>
      <div class="set-row">
        <label for="set-apps-name">name</label>
        <input id="set-apps-name" type="text" spellcheck="false" autocomplete="off" placeholder="my laptop">
        <button type="button" class="set-act" data-a="apps-add">connect</button>
      </div>
      <p class="set-note"><b>how to use it:</b> name the client, press <i>connect</i>, copy the token that
        appears (it is shown once) into the client's MCP settings, and it can read and write your notes.
        <i>revoke</i> ends it at once; a revoked token answers 401.</p>
      <pre id="set-apps-token" class="set-apps-token" hidden></pre>
      <ul id="set-apps" class="set-apps-list"></ul>
    </section>` : ''}
    </div>

    <p class="set-msg" aria-live="polite"></p>
    <div class="set-foot">
      <button type="button" class="ghost" data-a="test">test</button>
      <button type="button" class="ghost danger" data-a="forget">forget</button>
      <button type="button" class="primary" data-a="save">save</button>
    </div>`;

  const $ = (sel) => dialog.querySelector(sel);
  const provider = $('#set-provider');
  const url = $('#set-url');
  const model = $('#set-model');
  const key = $('#set-key');
  const models = $('#set-models');
  const search = $('#set-search');
  const searchKey = $('#set-search-key');

  provider.innerHTML = PROVIDERS.map((p) => `<option value="${esc(p.id)}">${esc(p.label)}</option>`).join('');

  function setTab(next) {
    tab = next;
    dialog.querySelectorAll('[data-tab]').forEach((b) => {
      b.setAttribute('aria-selected', String(b.dataset.tab === tab));
    });
    /* Every panel keeps its place and its height, and the one that is not
     * showing is made invisible instead of removed: a dialog that resized
     * itself on every tab weighed the settings, not the setting. */
    if (tab === 'apps') paintApps().catch(() => {});
    dialog.querySelectorAll('[data-panel]').forEach((p) => {
      const active = p.dataset.panel === tab;
      /* not the `hidden` attribute: that one is `display: none !important` in
       * the tokens, and a tab that leaves the layout is a dialog that resizes */
      p.classList.toggle('off', !active);
      p.setAttribute('aria-hidden', String(!active));
      if ('inert' in p) p.inert = !active;
    });
    if (tab === 'key') void paintAccount();
    if (tab === 'theme') paintThemes();
    if (tab === 'you') void paintYou();
    if (tab === 'team') void paintTeam();
    paintMode();
  }

  /* SHARE-01: who is on the team, in every app. Read-only here; the admin
   * page (vn/admin) is where a role changes. */
  let teamRows = null;
  async function paintTeam() {
    const line = $('#set-team-line');
    const list = $('#set-team');
    if (!line || !list) return;
    if (!teamRows) {
      try { teamRows = await team(); } catch (e) {
        line.textContent = String(e?.message || e); return;
      }
    }
    line.textContent = `the people on this team (${teamRows.length}) \u2014 roles change on the admin page`;
    list.innerHTML = teamRows.map((m) => `<li><strong>${esc(m.name || m.member)}</strong>`
      + (m.name ? ` <small>${esc(m.member)}</small>` : '')
      + ` <span class="role">${esc(m.role || 'member')}</span></li>`).join('');
  }

  function paintModels() {
    const p = PROVIDERS.find((x) => x.id === provider.value);
    models.innerHTML = (p?.models || []).map((m) => `<option value="${esc(m.id)}">`).join('');
    paintDoor();
  }

  /* Where these fields actually send the request, in one sentence.
   *
   * A model name and an address are two separate fields, and nothing stopped a
   * person from changing one and not the other: type "granite" into the model and
   * the request still leaves for NVIDIA, which then answers "no such model". From
   * the outside that looks like the app ignoring what was saved. So the door is
   * said out loud, and it follows the address rather than the model. */
  function paintDoor() {
    const box = $('#set-door');
    if (!box) return;
    const raw = url.value.trim().replace(/\/+$/, '');
    let host = '';
    try { host = raw ? new URL(aiEndpoint(raw)).host : ''; } catch { host = ''; }
    const name = (providerFor(raw) || {}).label || '';
    const m = model.value.trim();
    const keyless = !needsKey(raw);
    const local = isLocalUrl(raw);
    box.textContent = !raw
      ? 'no address yet — nothing will be sent anywhere.'
      : `this goes to ${name && name !== 'somewhere else' ? name + ' at ' : ''}${host || raw}`
        + `${m ? ', asking for “' + m + '”' : ''}.`
        + (local
          ? ' The page calls it directly — it never passes through the suite\'s door, and needs no key.'
            + ' Ollama answers only origins it was told about, so start it with'
            + ' OLLAMA_ORIGINS=' + location.origin + ' (or *).'
          : keyless ? ' No key is needed — the suite\'s own door holds the token for it.' : '');
    key.placeholder = keyless ? 'not needed for this one' : 'sk-…';
  }

  /* one press: dark or normal. It writes the same palette the tab writes, so
   * the two can never disagree — the button is a shortcut, not a second state. */
  function toggleMode() {
    applyTheme(currentTheme() === 'light' ? 'dark' : 'light');
    paintThemes();
    paintMode();
    say(currentTheme() === 'dark' ? 'ink, for a dark room.' : 'paper, the default.');
  }

  /* The icon is the same ◐ the bar used to carry: half-filled is "there is a
   * dark side", and pressing it walks between them. The palette tab underneath
   * is where the three named themes live. */
  function paintMode() {
    const b = $('[data-a=mode]');
    if (!b) return;
    const dark = currentTheme() !== 'light';
    b.textContent = dark ? '☀' : '◐';
    b.setAttribute('aria-pressed', String(dark));
    b.title = dark ? 'back to paper' : 'ink, for a dark room';
  }

  function paintThemes() {
    const cur = currentTheme();
    dialog.querySelectorAll('.set-theme').forEach((b) => {
      const on = b.dataset.theme === cur;
      b.setAttribute('aria-pressed', String(on));
      b.classList.toggle('on', on);
    });
    const lang = dialog.querySelector('#set-lang');
    if (lang) lang.value = currentLang();
    const ca = dialog.querySelector('#set-chat-alert');
    if (ca) ca.checked = localStorage.getItem('vpl.chatalert') !== 'off';
  }

  dialog.addEventListener('change', (e) => {
    if (e.target && e.target.id === 'set-chat-alert') {
      localStorage.setItem('vpl.chatalert', e.target.checked ? 'on' : 'off');
      say(e.target.checked ? 'chat messages will be shown' : 'chat messages stay quiet', 'ok');
      return;
    }
    if (e.target && e.target.id === 'set-lang') {
      setLang(e.target.value)
        .then(() => saveLangToProfile(e.target.value))
        .then(() => say('language: ' + e.target.value, 'ok'));
    }
  });

  function say(text, state = '') {
    note = text;
    const el = $('.set-msg');
    const s = String(text ?? '');
    el.textContent = s;
    el.dataset.state = state;
    clearTimeout(el._vplMsg);
    if (s && state !== 'busy') {
      el._vplMsg = setTimeout(() => {
        if (el.textContent === s && el.dataset.state === state) {
          el.textContent = '';
          el.dataset.state = '';
        }
      }, state === 'bad' ? 12000 : 6000);
    }
  }

  function fillForm() {
    const ai = readAi();
    const s = readSearch();
    provider.value = (providerFor(ai.url) || {}).id || (ai.url ? 'custom' : 'gemini');
    if (!provider.value) provider.value = 'gemini';
    url.value = ai.url || (PROVIDERS.find((p) => p.id === provider.value)?.url || '');
    model.value = ai.model || (PROVIDERS.find((p) => p.id === provider.value)?.models[0]?.id || '');
    key.value = ai.key || '';
    paintModels();
    search.value = s.provider || '';
    searchKey.value = s.key || '';
  }

  async function paintAccount() {
    const line = $('#set-acc-line');
    const box = $('#set-acc');
    const row = await accountAi().catch(() => null);
    const signedIn = signedInNow();
    if (!signedIn) {
      line.textContent = 'sign in and one key follows you into every browser, on every address.';
      box.innerHTML = '';
      return;
    }
    if (!row?.key) {
      line.textContent = 'no key on your account yet. save the one from the model tab and it follows you.';
      box.innerHTML = '<button type="button" class="ghost" data-acc="save">save to my account</button>';
    } else {
      line.textContent = 'on your account — every app, every browser, on this account.';
      box.innerHTML = `
        <button type="button" class="ghost" data-acc="save">replace it on my account</button>
        <button type="button" class="ghost" data-acc="use">use the account's key here</button>
        <button type="button" class="ghost danger" data-acc="remove">remove from my account</button>`;
    }
    box.querySelectorAll('[data-acc]').forEach((b) => { b.onclick = () => accountAct(b.dataset.acc); });
  }

  /* Who you are, in one line, and only the fields this app can actually act on.
   * `who` may say nothing (signed out) — then the tab says so instead of
   * showing a name box that would fail. */
  /* `known` is a name this tab wrote a moment ago. Asking the server again is a
   * second round trip and it can answer with an older person (a cached session,
   * a 429 under load), which used to turn a saved name back into "no name yet"
   * one line under "hello, Vladimir.". What this tab just wrote is a fact. */
  async function paintYou(known = '') {
    if (!account) return;
    const line = $('#set-you-line');
    let who = null;
    try { who = await account.who?.(); } catch { who = null; }
    if (!who) {
      line.textContent = 'not signed in — this tab is empty until you are.';
      return;
    }
    const name = (who.name || '').trim() || known;
    line.textContent = [name || 'no name yet', who.email || '',
      who.google ? 'name from Google' : ''].filter(Boolean).join(' · ');
    if (account.rename && document.activeElement !== $('#set-you-name')) {
      $('#set-you-name').value = name;
    }
    if (account.destroy) {
      let what = '';
      try { what = await account.what?.() || ''; } catch { what = ''; }
      $('#set-you-what').textContent = what;
    }
  }

  async function renameMe() {
    const name = ($('#set-you-name')?.value || '').trim();
    /* A name shorter than six characters is a half-typed name: the field is
     * saved on a button press, and "Ana" in the bar is usually somebody who meant
     * "Anastasia" and stopped. Empty is not short — it is the deliberate way to
     * clear a name, and it keeps its own sentence. */
    if (name && name.length < 6) return say('a name needs six characters', 'bad');
    try {
      await account.rename(name);
      say(name ? `hello, ${name}.` : 'the name was cleared.', 'ok');
      /* the line is repainted from what was just written, and the re-read only
       * fills in what it did not know (the email, whether Google named them) */
      await paintYou(name);
      /* every app paints the corner from the same session: tell it now */
      if (onSaved) onSaved();
    } catch (e) {
      say(e.message || 'the name did not save', 'bad');
    }
  }


  async function changeMyPassword() {
    const field = $('#set-you-pass');
    const pw = field.value;
    if (pw.length < 6) return say('a password needs six characters', 'bad');
    try {
      await account.password(pw);
      field.value = '';
      say('changed — use the new one the next time you sign in', 'ok');
    } catch (e) {
      say(e.message || 'the password did not change', 'bad');
    }
  }

  /* Deleting the account is typed, not clicked: the word is the only thing
   * between a tired person and every note they have. */
  async function destroyMe() {
    const typed = 'delete';
    const yes = window.prompt(
      'This deletes the account and everything in it, with no backup.\n' +
      'Type ' + typed + ' to confirm.');
    if (yes === null) return;
    if (yes.trim().toLowerCase() !== typed) return say('nothing was deleted.', '');
    say('deleting…', 'busy');
    try {
      await account.destroy();
      say('the account is gone.', 'ok');
      await account.after?.();
    } catch (e) {
      say(e.message || 'nothing was deleted', 'bad');
    }
  }

  function signedInNow() {
    try {
      const c = window.__VPL_CONFIG__ || {};
      const ref = (String(c.url || '').match(/^https?:\/\/([^.]+)/) || [])[1];
      if (!ref) return false;
      return Object.keys(localStorage).some((k) => k.startsWith(`sb-${ref}-auth-token`) && localStorage.getItem(k));
    } catch { return false; }
  }

  function formValues() {
    return {
      url: url.value.trim(),
      model: model.value.trim(),
      key: key.value.trim() || readAi().key,
    };
  }

  async function accountAct(what) {
    try {
      if (what === 'save') {
        const v = formValues();
        if (!v.url || (!v.key && needsKey(v.url))) return say('an address and a key first, please', 'bad');
        await saveAccountAi(v);
        writeAi(v);
        say('saved to your account, and in this browser', 'ok');
      }
      if (what === 'use') {
        const row = await accountAi();
        if (!row?.key) return say('nothing on the account', 'bad');
        writeAi({ url: row.url, model: row.model, key: row.key });
        fillForm();
        say('the account\'s key is in this browser now', 'ok');
      }
      if (what === 'remove') {
        await forgetAccountAi();
        say('gone from your account; this browser keeps its key until you forget it', 'ok');
      }
      if (onSaved) onSaved();
    } catch (e) {
      say(e.message || 'that did not work', 'bad');
    }
    await paintAccount();
  }

  async function save() {
    const v = formValues();
    if (!v.url || (!v.key && needsKey(v.url))) return say('a key and an address, then save', 'bad');
    writeAi(v);
    writeSearch({ provider: search.value, key: searchKey.value.trim() });
    applyTheme(currentTheme());
    say('saved in this browser', 'ok');
    if (onSaved) onSaved();
  }

  /* Test is a real call, one short one, through this app's own door: it proves
   * the key, the address, the model and the proxy in one go. Anything less is a
   * form that says "looks fine".
   *
   * Two attempts, cheapest first. A plain model answers "ok" in a handful of
   * tokens; a reasoning model is charged for thinking out of the same budget
   * and comes back with `content: null` and finish_reason 'length' — a perfect
   * 200 that says nothing. So the first try is small and the second is only
   * made when the first came back cut off, which keeps the common case cheap
   * and still proves a reasoning model works. */
  async function testOnce(v, budget) {
    const body = JSON.stringify({
      url: aiEndpoint(v.url), key: v.key, model: v.model || 'gpt-4o-mini',
      messages: [{ role: 'user', content: 'reply with the single word: ok' }],
      max_tokens: budget, temperature: 0,
    });
    /* A model on this computer is called by the page itself: our proxy is on
     * Cloudflare's edge, where localhost is Cloudflare's machine. */
    const res = isLocalUrl(v.url)
      ? await localCall(v.url, { key: v.key, model: v.model || 'gpt-4o-mini',
          messages: [{ role: 'user', content: 'reply with the single word: ok' }],
          max_tokens: budget, temperature: 0 })
      /* one retry when the edge closed a cold GPU's first answer (see coldRetry) */
      : await coldRetry(async () => {
          const r = await proxyFetch('/api/chat', {
            method: 'POST', headers: { 'content-type': 'application/json' }, body,
          });
          if ((r.status === 404 || r.status === 405) && proxy) {
            return proxyFetch(proxy, {
              method: 'POST', headers: { 'content-type': 'application/json' }, body,
            });
          }
          return r;
        });
    const text = await res.text();
    let data = null;
    try { data = JSON.parse(text); } catch { /* not json */ }
    if (!res.ok) {
      return { refused: refusal(res.status, text, { url: v.url, model: v.model }) };
    }
    const choice = data?.choices?.[0];
    const answer = String(choice?.message?.content ?? data?.content ?? '').trim();
    return { answer, cut: choice?.finish_reason === 'length' };
  }

  async function test() {
    const v = formValues();
    if (!v.url || (!v.key && needsKey(v.url))) return say('nothing to test yet', 'bad');
    if (busy) return;
    busy = true;
    say('asking the model…', 'busy');
    try {
      let got = await testOnce(v, 16);
      if (got.refused) return say('the model said no: ' + got.refused, 'bad');

      /* it thought instead of answering: give it the room a reasoning model
       * actually needs, once, and say so if that still is not enough */
      if (!got.answer && got.cut) {
        say('a reasoning model, so this needs a longer budget — asking again…', 'busy');
        got = await testOnce(v, 3000);
        if (got.refused) return say('the model said no: ' + got.refused, 'bad');
      }

      if (got.answer) say('it answered: “' + got.answer.slice(0, 40) + '”', 'ok');
      else if (got.cut) {
        say('the model spent the whole budget thinking and never answered — it works, '
          + 'but this one needs a bigger max_tokens than the suite sends', 'bad');
      } else say('it answered, with nothing to say', 'ok');
    } catch (e) {
      say('could not reach the door: ' + (e.message || e), 'bad');
    } finally {
      busy = false;
    }
  }

  function forget() {
    forgetKeys();
    key.value = '';
    searchKey.value = '';
    say('forgotten in this browser; the account\'s key is untouched', 'ok');
    if (onSaved) onSaved();
  }

  provider.addEventListener('change', () => {
    const p = PROVIDERS.find((x) => x.id === provider.value);
    if (!p || !p.url) { url.focus(); return; }
    url.value = p.url;
    if (!model.value || !p.models.some((m) => m.id === model.value)) model.value = p.models[0]?.id || '';
    paintModels();
  });

  url.addEventListener('blur', () => {
    const p = providerFor(url.value);
    if (p) { provider.value = p.id; paintModels(); }
    else paintDoor();
  });
  url.addEventListener('input', paintDoor);
  model.addEventListener('input', paintDoor);

  /* Clicks land on whatever is under the finger — the label inside a button,
   * the mark inside a tab — so every branch asks for the nearest element that
   * carries the attribute. And the theme branch asks for `.set-theme`, not for
   * `[data-theme]`: <html> itself carries data-theme once a theme is applied,
   * so `closest('[data-theme]')` matched the page for every click in the dialog
   * and swallowed save, forget and close. */
  /* ── connected apps: a token an AI client (Codex, Claude Code, any MCP
   * client) uses against https://api.terg.hr/mcp, in this account's name.
   * The token is shown once; the database keeps its sha256. */
  const hex = (buf) => [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, '0')).join('');

  async function appsDb() {
    const db = await shellClient();
    const s = await shellSession().catch(() => null);
    return { db, uid: s && s.user ? s.user.id : null };
  }

  async function paintApps() {
    const ul = dialog.querySelector('#set-apps');
    if (!ul) return;
    const { db, uid } = await appsDb();
    if (!db || !uid) { ul.innerHTML = '<li class="muted">sign in to connect a client</li>'; return; }
    const { data, error } = await db.from('vpl_mcp_tokens')
      .select('id,name,created_at,last_used_at').is('revoked_at', null).order('created_at', { ascending: false });
    if (error) { ul.innerHTML = '<li class="muted">could not read the list</li>'; return; }
    ul.innerHTML = (data || []).map((r) => `<li data-id="${esc(r.id)}">
      <span>${esc(r.name)}</span>
      <span class="muted">${r.last_used_at ? 'used ' + esc(String(r.last_used_at).slice(0, 10)) : 'never used'}</span>
      <button type="button" class="set-act danger" data-apps-revoke="${esc(r.id)}">revoke</button>
    </li>`).join('') || '<li class="muted">no clients connected yet</li>';
    for (const b of ul.querySelectorAll('[data-apps-revoke]')) {
      b.onclick = async () => {
        await db.from('vpl_mcp_tokens').update({ revoked_at: new Date().toISOString() }).eq('id', b.dataset.appsRevoke);
        await paintApps();
      };
    }
  }

  async function addApp() {
    const { db, uid } = await appsDb();
    if (!db || !uid) return say('sign in first', 'bad');
    const name = (dialog.querySelector('#set-apps-name')?.value || '').trim() || 'my client';
    const bytes = new Uint8Array(20);
    crypto.getRandomValues(bytes);
    const token = 'vplmcp_' + hex(bytes);
    const hash = hex(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(token)));
    const { error } = await db.from('vpl_mcp_tokens').insert({ user_id: uid, name, token_hash: hash });
    if (error) return say('could not make the token: ' + error.message, 'bad');
    const pre = dialog.querySelector('#set-apps-token');
    if (pre) {
      pre.hidden = false;
      pre.textContent = `token (shown once):\n${token}\n\ndoor: https://api.terg.hr/mcp\nheader: Authorization: Bearer ${token}`;
    }
    dialog.querySelector('#set-apps-name').value = '';
    await paintApps();
  }

    dialog.addEventListener('click', (e) => {
    const tabHit = e.target.closest('[data-tab]');
    if (tabHit) return setTab(tabHit.dataset.tab);
    const themeHit = e.target.closest('.set-theme');
    if (themeHit) {
      applyTheme(themeHit.dataset.theme);
      paintThemes();
      say('theme: ' + themeHit.dataset.theme, 'ok');
      return;
    }
    const aHit = e.target.closest('[data-a]');
    const a = aHit ? aHit.dataset.a : '';
    if (!a) return;
    if (a === 'close') return dialog.close();
    if (a === 'help') return showHelp('settings/' + tab, dialog.querySelector('[data-a=help]'));
    if (a === 'mode') return toggleMode();
    if (a === 'save') return save();
    if (a === 'test') return test();
    if (a === 'forget') return forget();
    if (a === 'rename') return renameMe();
    if (a === 'password') return changeMyPassword();
    if (a === 'destroy') return destroyMe();
    if (a === 'apps-add') return addApp();
  });

  return {
    /* a caller may have a reason to open a particular tab — "find facts" sends
     * a person to the search key, not to the model key, and making them find it
     * is the same as not telling them where it is */
    open(tab = 'model', reason = '') {
      fillForm();
      setTab(['model', 'search', 'key', 'theme', 'you'].includes(tab) ? tab : 'model');
      say(reason || '', reason ? 'bad' : '');
      dialog.showModal();
      /* who is signed in can have changed since this dialog was built: a page
       * that was signed out at load and signed in a second later would show a
       * stale "sign in and one key follows you" for the rest of the session. */
      void paintAccount();
      void paintYou();
    },
    close: () => dialog.close(),
    /* an app may have something to say in this dialog ("no key yet — paste one
     * here"), and it should say it in the same place as everything else */
    say: (text, state = '') => say(text, state),
    refresh: () => fillForm(),
    get tab() { return tab; },
  };
}
