#!/usr/bin/env node
/* i18n-extract — pull every label the suite shows, into one catalogue.
 *
 * A label is a piece of text a person reads: the text between two tags in an
 * app's HTML, or the words the app itself puts in a button. The key is the
 * English text itself, verbatim, so a translator sees the sentence and the code
 * needs no invented identifiers.
 *
 *   node src/tools/i18n-extract.mjs            # writes src/packages/shell/lang/en.json
 *   node src/tools/i18n-extract.mjs --check    # exit 1 if the catalogue is stale
 *
 * What is skipped: anything inside <script>, <style>, <code>, <pre>; text that
 * looks like a number, a path, a URL, or a single punctuation mark.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const OUT = path.join(ROOT, 'src/packages/shell/lang/en.json');
const APPS = path.join(ROOT, 'src/apps');

const SKIP = new Set(['SCRIPT', 'STYLE', 'CODE', 'PRE']);
const NOISE = /^(https?:|\/|[0-9]+(\.\d+)?|[-–—•·…+*×✓✕]+|[a-z0-9-]+\.[a-z]{2,})$/i;

function labelsFromHtml(file) {
  let s = fs.readFileSync(file, 'utf8');
  s = s.replace(/<!--[\s\S]*?-->/g, ' ');
  // drop the bodies of elements whose text is not a label
  s = s.replace(/<(script|style|code|pre)\b[^>]*>[\s\S]*?<\/\1>/gi, ' ');
  const out = [];
  for (const m of s.matchAll(/>([^<>]+)</g)) {
    const t = m[1].replace(/\s+/g, ' ').trim();
    if (t.length < 2 || t.length > 160) continue;
    if (NOISE.test(t)) continue;
    if (/[{}]|=>|\$\{/.test(t)) continue;   // code from a template literal, not a label
    if (/String\(|\.replace\(/.test(t)) continue;   // still code from the template
    if (!/[a-zA-Zåäöčćđšžüß]/.test(t)) continue;
    out.push(t);
  }
  return out;
}


/* Attributes a person also reads: the placeholder, the hover title, the
 * aria-label. They are not text nodes, so the run above never saw them. */
function labelsFromAttrs(file) {
  let s = fs.readFileSync(file, 'utf8');
  s = s.replace(/<!--[\s\S]*?-->/g, ' ');
  const out = [];
  for (const m of s.matchAll(/(?:placeholder|title|aria-label)\s*=\s*"([^"]+)"/g)) {
    const t = m[1].replace(/\s+/g, ' ').trim();
    if (t.length < 2 || t.length > 160) continue;
    if (NOISE.test(t)) continue;
    if (/[{}]|=>|\$\{/.test(t)) continue;
    if (!/[a-zA-Zåäöčćđšžüß]/.test(t)) continue;
    out.push(t);
  }
  return out;
}

function walk(dir, ext) {
  const r = [];
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) {
      if (e.name === 'node_modules' || e.name === 'test' || e.name === 'vendor') continue;
      r.push(...walk(p, ext));
    } else if (e.name.endsWith(ext)) r.push(p);
  }
  return r;
}

const files = walk(APPS, '.html');
// gate.js draws the sign-in form from a template literal, not from an app's
// HTML — the gate is the same thirty lines in every app, so its labels live here
const shellHtml = [
  path.join(ROOT, 'src/packages/shell/gate.js'),
  // the settings dialog is built in a template literal too — same labels
  path.join(ROOT, 'src/packages/shell/settings.js'),
  // the notices' sentences live in the same kind of literal
  path.join(ROOT, 'src/packages/shell/notices.js'),
];
const set = new Set();
for (const f of [...files, ...shellHtml]) for (const t of labelsFromHtml(f)) set.add(t);
for (const f of [...files, ...shellHtml]) for (const t of labelsFromAttrs(f)) set.add(t);

// sentences a code path produces (words.js) are not in any HTML: they are listed
// in lang/code.json so the catalogue and the translators see them too
const codeFile = path.join(ROOT, 'src/packages/shell/lang/code.json');
if (fs.existsSync(codeFile)) {
  for (const k of Object.keys(JSON.parse(fs.readFileSync(codeFile, 'utf8')))) set.add(k);
}

// a label added by hand (a theme name, a phrase) stays: the catalogue is a
// union, never silently smaller than yesterday
if (fs.existsSync(OUT)) {
  for (const k of Object.keys(JSON.parse(fs.readFileSync(OUT, 'utf8')))) set.add(k);
}
const labels = [...set].sort((a, b) => a.localeCompare(b, 'en'));
const doc = {};
for (const l of labels) doc[l] = l;

const json = JSON.stringify(doc, null, 2) + '\n';
if (process.argv.includes('--check')) {
  const cur = fs.existsSync(OUT) ? fs.readFileSync(OUT, 'utf8') : '';
  if (cur !== json) { console.error('i18n: en.json is stale — run node src/tools/i18n-extract.mjs'); process.exit(1); }
  console.log(`i18n: en.json is current — ${labels.length} labels`);
  process.exit(0);
}
fs.mkdirSync(path.dirname(OUT), { recursive: true });
fs.writeFileSync(OUT, json);
console.log(`i18n: ${labels.length} labels from ${files.length} html files -> ${path.relative(ROOT, OUT)}`);
