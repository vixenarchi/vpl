/* THE TREE CARRIES A PREVIEW, NOT THE NOTES.
 *
 * Opening vn used to fetch every note with its whole body: measured on an
 * account holding the real docs.zip (1.02 MB of markdown, 143 files), that was
 * 1363 KB of JSON and 537 KB on the wire before the first click. It is the price
 * of a click being instant, and it grows with the size of what you wrote rather
 * than with how much of it there is.
 *
 * The list now selects `preview` (the first 200 characters, a generated column)
 * and the pane asks for the one body it is about to show. These assertions are
 * about that split, because it is the kind that quietly undoes itself: somebody
 * adds `body` back to the list to fix an unrelated complaint, everything still
 * works, and the next person to import a folder of documentation pays for it.
 *
 *   node payload-check.mjs            (needs ../src/serve running on PORT)
 */
import { chromium } from 'playwright';

const PORT = process.env.PORT || 8099;
const BASE = `http://127.0.0.1:${PORT}/`;
const EMAIL = process.env.VPL_EMAIL;
const PASS = process.env.VPL_PASS;
if (!EMAIL || !PASS) {
  console.log('set VPL_EMAIL and VPL_PASS to a test account, e.g.\n' +
    '  VPL_EMAIL=you@example.com VPL_PASS=… node payload-check.mjs');
  process.exit(78);      // not configured: skipped, never green
}

let pass = 0;
let fail = 0;
const check = (ok, label, extra = '') => {
  if (ok) { pass++; console.log(`  ok   ${label}`); return; }
  fail++; console.log(`  FAIL ${label}${extra ? ' — ' + extra : ''}`);
};

const browser = await chromium.launch();
const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 } });
const page = await ctx.newPage();

/* What the list actually carries is a question about the wire, so the answer is
 * read from the wire. `content-length` is absent under gzip; the decoded body is
 * what matters for memory and the encoded length is what matters for time, and
 * the assertion below is about the first. */
const listCalls = [];
page.on('response', async (r) => {
  if (!r.url().includes('/rest/v1/vn_notes') || r.request().method() !== 'GET') return;
  const url = r.url();
  const body = await r.body().catch(() => null);
  listCalls.push({ url, bytes: body?.length || 0 });
});

try {
  await page.goto(BASE, { waitUntil: 'networkidle' });
  await page.fill('#email', EMAIL);
  await page.fill('#pass', PASS);
  await page.click('#btn-login');
  await page.waitForSelector('#app:not([hidden])', { timeout: 25000 });
  await page.waitForTimeout(3500);

  const boot = listCalls.filter((c) => !c.url.includes('id=eq.'));
  const bootBytes = boot.reduce((s, c) => s + c.bytes, 0);

  if (!boot.length) {
    console.log('  skip: no list call was seen');
    process.exit(78);
  }

  /* the list is drawn after the answer lands; on a slow runner 3.5 s is a
   * guess, and an empty screen here would read as "this account has no notes" */
  let rows = 0;
  for (let i = 0; i < 100 && !rows; i++) {
    rows = await page.$$eval('#list-items button[data-id]', (bs) => bs.length).catch(() => 0);
    if (!rows) await page.waitForTimeout(200);
  }
  if (!rows) {
    console.log('  skip: the test account has no notes');
    process.exit(78);
  }

  /* ── 1. the list does not ask for bodies in words ───────────────── */
  const selects = boot.map((c) => decodeURIComponent(c.url.split('select=')[1]?.split('&')[0] || ''));
  const askedForBody = selects.some((s) => s.split(',').includes('body'));
  check(!askedForBody, 'the list query does not ask for `body`',
    `select=${selects[0] || '(none)'}`);
  check(selects.every((s) => s.split(',').includes('preview')),
    'the list query asks for `preview` instead',
    `select=${selects[0] || '(none)'}`);

  /* ── 2. and the bytes prove it ──────────────────────────────────── */
  const perRow = bootBytes / Math.max(rows, 1);
  check(perRow < 1200,
    'a row in the tree costs well under a kilobyte',
    `${perRow.toFixed(0)} B/row, ${(bootBytes / 1024).toFixed(0)} KB for ${rows} rows`);

  /* ── 3. the tree still shows a hint under the title ─────────────── */
  const hint = await page.evaluate(() => {
    const li = document.querySelector('#list-items li');
    return {
      title: li?.querySelector('.li-title')?.textContent || '',
      hint: li?.querySelector('.li-hint')?.textContent || '',
    };
  });
  check(!!hint.hint && hint.hint !== 'empty',
    'the row still shows the beginning of the note', JSON.stringify(hint).slice(0, 80));

  /* ── 4. opening a note asks for that one note ───────────────────── */
  const before = listCalls.length;
  await page.evaluate(() => document.querySelectorAll('#list-items button[data-id]')[0]?.click());
  await page.waitForTimeout(2000);

  const opened = listCalls.slice(before);
  check(opened.length === 1,
    'opening a note asks for exactly that note', `${opened.length} requests`);
  if (opened.length) {
    check(opened[0].url.includes('id=eq.'), 'and it asks by id', opened[0].url.slice(-60));
  }

  /* ── 5. the body is what the pane shows ─────────────────────────── */
  const shown = await page.evaluate(() => {
    const y = document.getElementById('editable');
    return { title: document.getElementById('title')?.value || '', words: (y?.innerText || '').length };
  });
  check(!!shown.title, 'the pane shows the note it asked for', JSON.stringify(shown).slice(0, 60));

  /* ── 6. and typing keeps the preview in step ────────────────────── */
  /* Type at the start of the note, not wherever the click lands: the first row
   * is whatever note another suite last touched (one run found "a chapter" with
   * thirty Q's), and a word typed at the end of it falls past the 40 characters
   * the hint shows — a failure about the fixture, not about the preview. */
  const typed = 'payloadcheck';
  await page.click('#editable');
  await page.keyboard.press('Control+Home');
  await page.keyboard.type(typed);
  await page.waitForTimeout(1500);
  const hintAfter = await page.evaluate(() => {
    /* the open row is marked with aria-current, not a class */
    const on = document.querySelector('#list-items button[aria-current="true"] .li-hint');
    return on?.textContent || '';
  });
  check(hintAfter.includes(typed),
    'typing updates the tree hint without a reload', JSON.stringify(hintAfter.slice(-40)));

  /* leave the note as it was: remove the marker we typed */
  for (let i = 0; i < typed.length; i++) await page.keyboard.press('Backspace');
  await page.waitForTimeout(1200);
} finally {
  await browser.close();
}

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
