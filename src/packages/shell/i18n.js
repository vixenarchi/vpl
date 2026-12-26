/* i18n.js — the suite's languages.
 *
 * A label is its own key. src/tools/i18n-extract.mjs reads every visible piece
 * of text out of the apps' HTML into lang/en.json (key === English sentence),
 * and lang/hr.json, lang/de.json hold the same keys with the words translated.
 * Nothing is renamed: the sentence a person reads is the sentence that is
 * looked up, so a translator sees what she is translating.
 *
 * The choice is kept in localStorage under `vpl.lang` — per browser, per
 * person, the same place the theme lives. When a person signs in from a
 * second browser the theme is theirs again; a language row in the profile
 * table is the next step (the settings dialog already has the tab).
 *
 * English is the default and needs no file: `dict` stays empty and every
 * lookup returns the text it was given.
 */

export const LANGUAGES = [
  { id: 'en', label: 'English' },
  { id: 'hr', label: 'hrvatski' },
  { id: 'de', label: 'Deutsch' },
];

export const LANG_KEY = 'vpl.lang';

let dict = Object.create(null);
let cur = 'en';

export function currentLang() {
  try {
    const l = localStorage.getItem(LANG_KEY) || 'en';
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

/** Swap the labels already on the page; returns how many changed. */
export function applyI18n(root = document.body) {
  if (!root || cur === 'en' || !Object.keys(dict).length) return 0;
  let n = 0;
  const walk = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  const hits = [];
  for (let node = walk.nextNode(); node; node = walk.nextNode()) {
    const el = node.parentElement;
    if (!el || SKIP.has(el.tagName)) continue;
    const raw = node.nodeValue || '';
    const key = raw.replace(/\s+/g, ' ').trim();
    if (!key || dict[key] === undefined) continue;
    hits.push([node, raw, key]);
  }
  for (const [node, raw, key] of hits) {
    const lead = (raw.match(/^\s*/) || [''])[0];
    const tail = (raw.match(/\s*$/) || [''])[0];
    node.nodeValue = lead + dict[key] + tail;
    n++;
  }
  for (const el of root.querySelectorAll('[placeholder],[title],[aria-label]')) {
    for (const at of ['placeholder', 'title', 'aria-label']) {
      const v = el.getAttribute(at);
      if (v && dict[v] !== undefined) { el.setAttribute(at, dict[v]); n++; }
    }
  }
  document.documentElement.lang = cur;
  return n;
}

/** Pick a language: remember it, load its file, repaint the labels. */
export async function setLang(id) {
  cur = LANGUAGES.some((x) => x.id === id) ? id : 'en';
  try { localStorage.setItem(LANG_KEY, cur); } catch { /* private mode */ }
  await loadLang(cur);
  return applyI18n();
}

/** At boot: load the remembered language and repaint what is already there. */
export async function initI18n() {
  await loadLang();
  return applyI18n();
}

/* When this file is loaded as its own module (the apps' index.html does that,
 * as a script with src — an inline one is refused by the CSP), the language is
 * applied before the app paints. Imported from settings.js it is already
 * initialised, and a second call is harmless. */
if (typeof document !== 'undefined') initI18n();
