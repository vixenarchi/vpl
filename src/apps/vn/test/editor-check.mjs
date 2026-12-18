/* vn — what the editor writes down, and what the zip carries.
 *
 * Three data-fidelity defects an outside tester found in one sitting:
 *
 *   V-1  bold at a word boundary stored `** Bold at start.**` — invalid
 *        markdown, literal asterisks in VIEW and in every export;
 *   V-2  the toolbar's bullet/numbered button left a <ul> inside a <p> in the
 *        contenteditable, and the converter walked it as one run of inline text:
 *        "alpha" and "beta" came out as "alphabeta", bullets gone;
 *   V-3  export started at the note's children: a leaf exported nothing
 *        ("nothing to export") and a parent's own words were left behind.
 *
 *   PORT=8102 VPL_EMAIL=… VPL_PASS=… node editor-check.mjs
 */
import { chromium } from 'playwright';
import * as zip from '../lib/zip.js';

const PORT = process.env.PORT || 8102;
const BASE = process.env.VN_URL || `http://127.0.0.1:${PORT}/`;
const EMAIL = process.env.VPL_EMAIL;
const PASS = process.env.VPL_PASS;
if (!EMAIL || !PASS) {
  console.log('set VPL_EMAIL and VPL_PASS to a test account, e.g.\n' +
    '  VPL_EMAIL=you@example.com VPL_PASS=… node editor-check.mjs');
  process.exit(78);      // not configured: skipped, never green
}

let pass = 0;
let fail = 0;
const check = (ok, label, extra = '') => {
  if (ok) { pass++; console.log(`  ok   ${label}`); return; }
  fail++; console.log(`  FAIL ${label}${extra ? ' — ' + extra : ''}`);
};
const until = async (fn, ms = 15000, step = 150) => {
  const t0 = Date.now();
  for (;;) {
    try { const v = await fn(); if (v) return v; } catch { /* retry */ }
    if (Date.now() - t0 > ms) return false;
    await new Promise((r) => setTimeout(r, step));
  }
};

const browser = await chromium.launch();
const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 }, acceptDownloads: true });
const page = await ctx.newPage();
const errors = [];
page.on('pageerror', (e) => errors.push(e.message));

await page.goto(BASE, { waitUntil: 'networkidle' });
await page.fill('#email', EMAIL);
await page.fill('#pass', PASS);
await page.click('#btn-login');
await page.waitForSelector('#app', { state: 'visible', timeout: 25000 });

/* clear what an interrupted run may have left under these names */
const STAMP = 'probe ' + Date.now();
const made = [];
const purge = async (ids) => {
  if (!ids.length) return;
  await page.evaluate(async (list) => {
    const db = await import('/lib/supabase.js');
    await db.purgeNotes(list).catch(() => {});
  }, ids).catch(() => {});
};

/* ── the converter itself: the two shapes that were destroyed ──────── */
const conv = await page.evaluate(async () => {
  const { htmlToMd } = await import('/lib/editor.js');
  const el = (html) => { const d = document.createElement('div'); d.innerHTML = html; return d; };
  return {
    boldSpaceStart: htmlToMd(el('<p>audit.<strong> Bold at start.</strong></p>')).trim(),
    boldNbsp: htmlToMd(el('<p>audit.<b>\u00a0Bold at start.</b></p>')).trim(),
    boldSpaceEnd: htmlToMd(el('<p><strong>bold at end. </strong>next</p>')).trim(),
    listInP: htmlToMd(el('<p><ul><li>alpha</li><li>beta</li></ul></p>')).trim(),
    olInP: htmlToMd(el('<p><ol><li>one</li><li>two</li></ol></p>')).trim(),
    listPlain: htmlToMd(el('<ul><li>alpha</li><li>beta</li></ul>')).trim(),
    normal: htmlToMd(el('<p>hello <strong>world</strong></p>')).trim(),
  };
});
check(conv.boldSpaceStart === 'audit. **Bold at start.**',
  'V-1 a space at the start of bold is kept outside the markers', JSON.stringify(conv.boldSpaceStart));
check(conv.boldNbsp === 'audit. **Bold at start.**',
  'V-1 the same after a non-breaking space from the editor', JSON.stringify(conv.boldNbsp));
check(conv.boldSpaceEnd === '**bold at end.** next',
  'V-1 and at the end of bold too', JSON.stringify(conv.boldSpaceEnd));
check(conv.listInP === '- alpha\n- beta',
  'V-2 a list held inside a paragraph keeps its bullets and its words apart', JSON.stringify(conv.listInP));
check(conv.olInP === '1. one\n2. two',
  'V-2 a numbered list held inside a paragraph too', JSON.stringify(conv.olInP));
check(conv.listPlain === '- alpha\n- beta', 'V-2 a plain list still converts as before', JSON.stringify(conv.listPlain));
check(conv.normal === 'hello **world**', 'V-1 plain bold is unchanged', JSON.stringify(conv.normal));

/* ── numbered lists across the N/M switch ─────────────────────────────
 * A loose markdown list (blank line between items) used to become three
 * one-item <ol>s, so every item displayed "1." and the numbers were lost when
 * saved back. One list, its start kept. */
const lists = await page.evaluate(async () => {
  const { mdToHtml, htmlToMd } = await import('/lib/editor.js');
  const box = (html) => { const d = document.createElement('div'); d.innerHTML = html; return d; };
  const loose = box(mdToHtml('1. one\n\n2. two\n\n3. three'));
  const started = box(mdToHtml('3. third\n4. fourth'));
  return {
    looseOls: loose.querySelectorAll('ol').length,
    looseItems: loose.querySelectorAll('li').length,
    looseMd: htmlToMd(loose).trim(),
    startAttr: started.querySelector('ol')?.getAttribute('start'),
    startMd: htmlToMd(started).trim(),
  };
});
check(lists.looseOls === 1 && lists.looseItems === 3,
  'a loose numbered list stays one list of three', JSON.stringify(lists));
check(lists.looseMd === '1. one\n2. two\n3. three',
  'and keeps its numbers through the rich editor', JSON.stringify(lists.looseMd));
check(lists.startAttr === '3' && lists.startMd === '3. third\n4. fourth',
  'a list that starts at three stays at three', JSON.stringify(lists.startMd));

/* ── the same through the screen: a note, the toolbar, the markdown ── */
const mkNote = async (patch) => page.evaluate(async (p) => {
  const db = await import('/lib/supabase.js');
  const n = await db.createNote({ title: p.title, body: p.body || '', parent_id: p.parent_id || null });
  if (p.body) await db.updateNote(n.id, { body: p.body });
  return n.id;
}, patch);
const openNote = async (id, title) => {
  await page.reload({ waitUntil: 'networkidle' });
  await page.waitForSelector('#app', { state: 'visible', timeout: 25000 });
  await page.waitForSelector(`[data-id="${id}"]`, { timeout: 20000 });
  await page.locator(`[data-id="${id}"]`).click();
  await page.waitForFunction((t) => document.getElementById('title')?.value === t,
    title, { timeout: 15000 }).catch(() => {});
  await page.waitForSelector('#editable', { state: 'visible', timeout: 15000 });
  await page.waitForTimeout(250);
};
/* ── switching to md mode must not throw you to the end ──────────────
 * Assigning a textarea's value and focusing it scrolled a long note to its
 * last line; coming back to the rich surface scrolled to the top. The same
 * share of the note must be on screen in both directions. */
const longTitle = STAMP + ' long';
const longBody = Array.from({ length: 80 }, (_, i) =>
  `Paragraph ${i}: ` + 'lorem ipsum dolor sit amet '.repeat(5)).join('\n\n');
const longId = await mkNote({ title: longTitle, body: longBody });
made.push(longId);
await openNote(longId, longTitle);
const writeRatio = await page.evaluate(() => {
  const m = document.querySelector('.main');
  m.scrollTop = Math.round((m.scrollHeight - m.clientHeight) * 0.3);
  return m.scrollTop / Math.max(1, m.scrollHeight - m.clientHeight);
});
await page.click('#btn-src');
await page.waitForTimeout(350);
const mdView = await page.evaluate(() => {
  const s = document.getElementById('md-source');
  const max = Math.max(1, s.scrollHeight - s.clientHeight);
  return { ratio: s.scrollTop / max, caret: s.value.length ? s.selectionStart / s.value.length : 0, hidden: s.hidden };
});
check(!mdView.hidden && Math.abs(mdView.ratio - writeRatio) < 0.08,
  'switching to md mode keeps your place, not the end of the note',
  `was ${writeRatio.toFixed(2)}, now ${mdView.ratio.toFixed(2)}`);
check(mdView.caret < 0.95,
  'and the caret is not parked at the last character', mdView.caret.toFixed(2));
await page.click('#btn-src');
await page.waitForTimeout(350);
const backRatio = await page.evaluate(() => {
  const m = document.querySelector('.main');
  return { ratio: m.scrollTop / Math.max(1, m.scrollHeight - m.clientHeight), focus: document.activeElement?.id };
});
check(Math.abs(backRatio.ratio - writeRatio) < 0.08,
  'coming back to ordinary text keeps the place too',
  `was ${writeRatio.toFixed(2)}, now ${backRatio.ratio.toFixed(2)}`);
check(backRatio.focus === 'editable', 'and the caret is back on the rich surface', backRatio.focus);

/* the bullet button on a line, as a person presses it */
const bulletTitle = STAMP + ' bullets';
const bulletId = await mkNote({ title: bulletTitle, body: 'alpha' });
made.push(bulletId);
await openNote(bulletId, bulletTitle);
await page.evaluate(() => {
  const ed = document.getElementById('editable');
  const range = document.createRange();
  const p = ed.querySelector('p') || ed;
  range.selectNodeContents(p);
  range.collapse(false);
  const sel = window.getSelection();
  sel.removeAllRanges();
  sel.addRange(range);
  ed.focus();
});
await page.click('#toolbar button[data-cmd="insertUnorderedList"]');
const afterBullet = await until(async () => {
  await page.waitForTimeout(350);
  const md = await page.evaluate(async () => {
    const { htmlToMd } = await import('/lib/editor.js');
    return htmlToMd(document.getElementById('editable'));
  });
  return /^\s*-\s+alpha/m.test(md) ? md.trim() : '';
}, 6000);
check(afterBullet === '- alpha',
  'V-2 the toolbar bullet writes "- alpha", not "alpha" with no bullet',
  JSON.stringify(afterBullet));

/* bold that began with a space: the DOM the toolbar leaves at a word boundary */
const boldTitle = STAMP + ' bold';
const boldId = await mkNote({ title: boldTitle, body: '' });
made.push(boldId);
await openNote(boldId, boldTitle);
await page.evaluate(() => {
  const ed = document.getElementById('editable');
  ed.innerHTML = '<p>audit.<strong> Bold at start.</strong></p>';
  ed.dispatchEvent(new InputEvent('input', { bubbles: true }));
});
const boldMd = await until(async () => {
  const body = await page.evaluate(async (id) => {
    const db = await import('/lib/supabase.js');
    return (await db.getNote(id))?.body || '';
  }, boldId);
  return /\*\*Bold at start\.\*\*/.test(body) ? body.trim() : '';
}, 8000, 250);
check(boldMd === 'audit. **Bold at start.**',
  'V-1 the note as stored has no space inside the asterisks', JSON.stringify(boldMd));

/* ── the zip: a leaf, and a parent with words of its own ───────────── */
const readZip = async (downloadPromise) => {
  const [dl] = await Promise.all([downloadPromise, page.click('#btn-export')]);
  const file = await dl.path();
  const bytes = new Uint8Array(await (await import('node:fs/promises')).readFile(file));
  const out = {};
  for await (const e of zip.entries(bytes)) out[e.path] = e.body;
  return out;
};

const leafTitle = STAMP + ' leaf';
const leafId = await mkNote({ title: leafTitle, body: 'the leaf has these words' });
made.push(leafId);
await openNote(leafId, leafTitle);
const leafZip = await readZip(page.waitForEvent('download', { timeout: 15000 }));
const leafPath = Object.keys(leafZip)[0] || '';
check(Object.keys(leafZip).length === 1 && leafPath.endsWith('leaf.md'),
  'V-3 a leaf note exports a zip with its own .md', JSON.stringify(Object.keys(leafZip)));
check((leafZip[leafPath] || '').includes('the leaf has these words'),
  'V-3 and the leaf carries its words', JSON.stringify(leafZip[leafPath] || ''));

const parentTitle = STAMP + ' parent';
const childTitle = STAMP + ' child';
const parentId = await mkNote({ title: parentTitle, body: 'parent body words' });
made.push(parentId);
const childId = await mkNote({ title: childTitle, body: 'child body words', parent_id: parentId });
made.push(childId);
await openNote(parentId, parentTitle);
const parentZip = await readZip(page.waitForEvent('download', { timeout: 15000 }));
const paths = Object.keys(parentZip);
check(paths.length === 2,
  'V-3 a parent exports two files: its own words and the child', JSON.stringify(paths));
check(paths.some((p) => p === `${parentTitle}/${parentTitle}.md` && /parent body words/.test(parentZip[p])),
  'V-3 the parent\'s own text is in the zip', JSON.stringify(paths));
check(paths.some((p) => p === `${parentTitle}/${childTitle}.md` && /child body words/.test(parentZip[p])),
  'V-3 and the child came along under it', JSON.stringify(paths));

check(errors.length === 0, 'no page errors', errors.slice(0, 3).join(' | '));

await purge(made);
await browser.close();
console.log(`\neditor: ${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
