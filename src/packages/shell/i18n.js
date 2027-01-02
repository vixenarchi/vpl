/* i18n.js — the suite's languages.
 *
 * A label is its own key. src/tools/i18n-extract.mjs reads every visible piece
 * of text out of the apps' HTML into lang/en.json (key === English sentence),
 * and lang/hr.json, lang/de.json hold the same keys with the words translated.
 * Nothing is renamed: the sentence a person reads is the sentence that is
 * looked up, so a translator sees what she is translating.
 *
 * The choice is kept in localStorage under `vpl.lang` (the browser's memory,
 * the same place the theme lives) and, when the person is signed in, in
 * `public.user_settings` — one row per account, RLS `auth.uid() = user_id`.
 * The row is the truth: a second browser starts in the language the first one
 * chose. A person who never chose has no row and reads English.
 *
 * English is the default and needs no file: `dict` stays empty and every
 * lookup returns the text it was given.
 */

export const LANGUAGES = [
  { id: 'en', label: 'English' },
  { id: 'hr', label: 'hrvatski' },
  { id: 'de', label: 'Deutsch' },
  { id: 'ru', label: 'русский' },
  { id: 'pl', label: 'polski' },
];

export const LANG_KEY = 'vpl.lang';

let dict = Object.create(null);
let cur = 'en';

/* A cookie on the parent domain: the apps are separate origins and localStorage
 * is per origin, so the language and the theme were only right once the account
 * answered — the next app showed English and paper for a moment. */
function shareCookie(name, value) {
  try {
    const h = location.hostname;
    if (!h.endsWith('terg.hr')) return;
    document.cookie = `${name}=${encodeURIComponent(value)}; path=/; domain=.terg.hr; max-age=31536000; SameSite=Lax`;
  } catch { /* private mode */ }
}

function readCookie(name) {
  try {
    const m = document.cookie.match(new RegExp('(?:^|;\\s*)' + name + '=([^;]+)'));
    return m ? decodeURIComponent(m[1]) : '';
  } catch { return ''; }
}

export function currentLang() {
  try {
    const l = localStorage.getItem(LANG_KEY) || readCookie('vpl_lang') || 'en';
    return LANGUAGES.some((x) => x.id === l) ? l : 'en';
  } catch { return 'en'; }
}

export async function loadLang(id = currentLang()) {
  cur = LANGUAGES.some((x) => x.id === id) ? id : 'en';
  dict = Object.create(null);
  if (cur === 'en') return cur;
  try {
    const r = await fetch(new URL(`vendor/lang/${cur}.json`, document.baseURI));
    if (r.ok) dict = await r.json();
  } catch { /* offline, or an old deploy without the file: English */ }
  return cur;
}

/** The words for one label; anything without a translation stays English. */
export function t(text) {
  const k = String(text ?? '').replace(/\s+/g, ' ').trim();
  return dict[k] ?? text;
}

const SKIP = new Set(['SCRIPT', 'STYLE', 'CODE', 'PRE', 'TEXTAREA']);

/* The English key of a text node, remembered the first time it is translated:
 * once the node says “postavke” the dict can no longer tell that it was
 * “settings” — and a second language (de after hr) then found nothing to
 * translate, which is the mixture the settings dialog showed. */
const ORIG_KEY = new WeakMap();
const ORIG_ATTR = new WeakMap();

/** Swap the labels already on the page; returns how many changed. */
export function applyI18n(root = document.body) {
  if (!root) return 0;
  const has = Object.keys(dict).length > 0;
  let n = 0;
  const walk = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  for (let node = walk.nextNode(); node; node = walk.nextNode()) {
    const el = node.parentElement;
    if (!el || SKIP.has(el.tagName)) continue;
    const raw = node.nodeValue || '';
    let key = ORIG_KEY.get(node);
    if (!key) {
      const k = raw.replace(/\s+/g, ' ').trim();
      if (!k || !has || dict[k] === undefined) continue;
      ORIG_KEY.set(node, k);
      key = k;
    }
    const lead = (raw.match(/^\s*/) || [''])[0];
    const tail = (raw.match(/\s*$/) || [''])[0];
    const want = cur === 'en' ? key : (dict[key] ?? key);
    const next = lead + want + tail;
    if (node.nodeValue !== next) { node.nodeValue = next; n++; }
  }
  for (const el of root.querySelectorAll('[placeholder],[title],[aria-label]')) {
    let seen = ORIG_ATTR.get(el);
    if (!seen) { seen = {}; ORIG_ATTR.set(el, seen); }
    for (const at of ['placeholder', 'title', 'aria-label']) {
      const v = el.getAttribute(at);
      if (!v) continue;
      if (seen[at] === undefined) {
        if (!has || dict[v] === undefined) continue;
        seen[at] = v;
      }
      const want = cur === 'en' ? seen[at] : (dict[seen[at]] ?? seen[at]);
      if (v !== want) { el.setAttribute(at, want); n++; }
    }
  }
  document.documentElement.lang = cur;
  return n;
}

/** Pick a language: remember it, load its file, repaint the labels. */
export async function setLang(id) {
  cur = LANGUAGES.some((x) => x.id === id) ? id : 'en';
  try { localStorage.setItem(LANG_KEY, cur); } catch { /* private mode */ }
  shareCookie('vpl_lang', cur);
  await loadLang(cur);
  return applyI18n();
}

/* ── the person's own language, in the database ─────────────────────────── */

function _cfg() { return (typeof window !== 'undefined' && window.__VPL_CONFIG__) || {}; }

function _token() {
  try {
    for (const k of Object.keys(localStorage)) {
      if (!k.startsWith('sb-') || !k.endsWith('-auth-token')) continue;
      const s = JSON.parse(localStorage.getItem(k) || 'null');
      const tk = s?.access_token || s?.currentSession?.access_token;
      if (tk) return tk;
    }
  } catch { /* private mode */ }
  return null;
}

function _uid(tok) {
  try {
    const p = tok.split('.')[1].replace(/-/g, '+').replace(/_/g, '/');
    return JSON.parse(atob(p)).sub || '';
  } catch { return ''; }
}

/** The language this account saved in the database, or null if none / signed out. */
export async function langFromProfile() {
  const { url, anon } = _cfg();
  const tok = _token();
  if (!url || !anon || !tok) return null;
  try {
    const r = await fetch(`${url}/rest/v1/user_settings?select=lang&limit=1`, {
      headers: { apikey: anon, Authorization: 'Bearer ' + tok },
    });
    if (!r.ok) return null;
    const rows = await r.json();
    const l = rows && rows[0] && rows[0].lang;
    return LANGUAGES.some((x) => x.id === l) ? l : null;
  } catch { return null; }
}

/** Save this account's language (upsert). Does nothing when signed out. */
export async function saveLangToProfile(id) {
  const { url, anon } = _cfg();
  const tok = _token();
  const uid = tok ? _uid(tok) : '';
  if (!url || !anon || !tok || !uid || !LANGUAGES.some((x) => x.id === id)) return false;
  try {
    const r = await fetch(`${url}/rest/v1/user_settings`, {
      method: 'POST',
      headers: {
        apikey: anon, Authorization: 'Bearer ' + tok, 'Content-Type': 'application/json',
        Prefer: 'resolution=merge-duplicates,return=minimal',
      },
      body: JSON.stringify({ user_id: uid, lang: id, updated_at: new Date().toISOString() }),
    });
    return r.ok;
  } catch { return false; }
}

/** The theme this account saved in the database, or null (light/dark/vi). */
export async function themeFromProfile() {
  const { url, anon } = _cfg();
  const tok = _token();
  if (!url || !anon || !tok) return null;
  try {
    const r = await fetch(`${url}/rest/v1/user_settings?select=theme&limit=1`, {
      headers: { apikey: anon, Authorization: 'Bearer ' + tok },
    });
    if (!r.ok) return null;
    const rows = await r.json();
    const t = rows && rows[0] && rows[0].theme;
    return (t === 'light' || t === 'dark' || t === 'vi') ? t : null;
  } catch { return null; }
}

/** Save this account's theme (upsert). Does nothing when signed out. */
export async function saveThemeToProfile(id) {
  const { url, anon } = _cfg();
  const tok = _token();
  const uid = tok ? _uid(tok) : '';
  if (!url || !anon || !tok || !uid || !['light', 'dark', 'vi'].includes(id)) return false;
  try {
    const r = await fetch(`${url}/rest/v1/user_settings`, {
      method: 'POST',
      headers: {
        apikey: anon, Authorization: 'Bearer ' + tok, 'Content-Type': 'application/json',
        Prefer: 'resolution=merge-duplicates,return=minimal',
      },
      body: JSON.stringify({ user_id: uid, theme: id, updated_at: new Date().toISOString() }),
    });
    return r.ok;
  } catch { return false; }
}

function applyProfileTheme(t) {
  if (!t) return;
  try { localStorage.setItem('vpl.theme', t); } catch {}
  shareCookie('vpl_theme', t);
  if (t === 'light') delete document.documentElement.dataset.theme;
  else document.documentElement.dataset.theme = t;
}

/** One press in an app's own corner: dark and light, remembered here and, when
 *  signed in, on the account as well — so the next app opens the same way.
 *  Every app carried its own two lines and none of them saved it. */
export function flipTheme() {
  const now = document.documentElement.dataset.theme;
  const next = (now === 'dark' || now === 'vi') ? 'light' : 'dark';
  applyProfileTheme(next);
  try { saveThemeToProfile(next).catch(() => {}); } catch { /* no session yet */ }
  return next;
}

/** At boot: load the remembered language, repaint, then let the account's own
 *  row win when there is a session. */
/* One answer from the account: the language and the theme, with a few retries
 * — a single failed fetch left an app on the browser's old memory while its
 * neighbours had already moved (the "it changes by itself" the person saw). */
export async function applyProfileFromAccount(retries = 4) {
  const l = await langFromProfile().catch(() => null);
  if (l) {
    if (l !== cur) await setLang(l);
    else shareCookie('vpl_lang', l);
  }
  const t = await themeFromProfile().catch(() => null);
  if (t) applyProfileTheme(t);
  if (!l && retries > 0) setTimeout(() => { applyProfileFromAccount(retries - 1); }, 2500);
  return { lang: l, theme: t };
}

export async function initI18n() {
  await loadLang();
  const n = applyI18n();
  applyProfileFromAccount().catch(() => {});
  /* …and this runs before the person has signed in, so there is no token yet.
   * Wait for the session to appear and ask again, or the account's theme never
   * reaches the screen in the app that was just opened. */
  if (typeof document !== 'undefined' && !_token()) {
    let tries = 0;
    const wait = setInterval(() => {
      tries += 1;
      if (tries > 40) { clearInterval(wait); return; }
      if (!_token()) return;
      clearInterval(wait);
      applyProfileFromAccount().catch(() => {});
    }, 800);
  }
  return n;
}

/* When this file is loaded as its own module (the apps' index.html does that,
 * as a script with src — an inline one is refused by the CSP), the language is
 * applied before the app paints. Imported from settings.js it is already
 * initialised, and a second call is harmless. */
if (typeof document !== 'undefined') {
  initI18n();
  /* The gate, dialogs and anything a screen paints after boot arrive as new
   * text nodes — the boot pass never saw them, so a Croatian screen showed
   * "LOZINKA" beside "E-MAIL OR USERNAME". Watch for additions and repaint
   * (debounced; a pass with nothing to translate changes nothing). */
  if (typeof MutationObserver !== 'undefined') {
    let t = null;
    new MutationObserver(() => {
      if (t || !Object.keys(dict).length) return;
      t = setTimeout(() => { t = null; applyI18n(); }, 60);
    }).observe(document.documentElement, {
      childList: true, subtree: true,
      attributes: true, attributeFilter: ['placeholder', 'title', 'aria-label'],
    });
  }
}
