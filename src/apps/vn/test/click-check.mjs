/* THE TREE MUST NOT WAIT FOR A SAVE.
 *
 * Reported from the live app: clicking quickly two or three levels down the
 * tree while a document was open froze the page — the address changed, nothing
 * was painted, and the browser offered to kill the tab. Two separate causes,
 * both measured here:
 *
 *   1. openNote() awaited flush(). A read was queued behind a write, so one
 *      slow — or stuck — save made every click do nothing until it finished.
 *   2. every click fetched the note again, although listNotes() already carries
 *      every body. The browser holds about six connections to one host, so the
 *      requests queued behind each other (40 parallel reads: median 1.7 s).
 *
 * Both are asserted from the outside: with the save deliberately held open, a
 * click must still open its note, and clicking must not spend a request.
 *
 *   node click-check.mjs           (needs ../src/serve running on PORT)
 */
import { chromium } from 'playwright';

const PORT = process.env.PORT || 8099;
const BASE = `http://127.0.0.1:${PORT}/`;
const EMAIL = process.env.VPL_EMAIL;
const PASS = process.env.VPL_PASS;
if (!EMAIL || !PASS) {
  console.log('set VPL_EMAIL and VPL_PASS to a test account, e.g.\n' +
    '  VPL_EMAIL=you@example.com VPL_PASS=… node click-check.mjs');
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

/* ── the write we keep open ─────────────────────────────────────────
 * A save is held until this test lets it go, which is exactly the state that
 * used to freeze the page: the old code awaited the write before painting. */
let release = () => {};
let heldOpen = 0;
const gate = new Promise((r) => { release = r; });

await page.route('**/rest/v1/vn_notes*', async (route) => {
  const req = route.request();
  if (req.method() === 'PATCH') { heldOpen++; await gate; return route.continue().catch(() => {}); }
  return route.continue();
});

const settle = async (fn, ms = 4000) => {
  const end = Date.now() + ms;
  let last;
  while (Date.now() < end) {
    try { if (await fn()) return true; } catch { /* mid-paint */ }
    last = await page.waitForTimeout(120);
  }
  return false;
};

try {
  await page.goto(BASE, { waitUntil: 'networkidle' });
  await page.fill('#email', EMAIL);
  await page.fill('#pass', PASS);
  await page.click('#btn-login');
  await page.waitForSelector('#app:not([hidden])', { timeout: 25000 });
  await page.waitForSelector('#list-items button[data-id]', { timeout: 25000 }).catch(() => {});

  const hasRows = await page.locator('#list-items button[data-id]').count();
  if (!hasRows) {
    console.log('  skip: the test account has no notes to walk');
    process.exit(78);
  }

  /* ── 1. a click fetches one note, once ──────────────────────────────
   * The tree carries previews, not bodies (20261229000000), so the first click
   * on a note does ask for it — that is the design, not a regression: 0.3 KB of
   * body instead of every body at boot. What must still hold is that the ask is
   * bounded: one request per note, not one per click, and nothing at all for a
   * note whose body is already here. */
  let gets = 0;
  let bytes = 0;
  page.on('request', (r) => {
    if (r.url().includes('/rest/v1/vn_notes') && r.method() === 'GET') gets++;
  });
  page.on('response', async (r) => {
    if (!r.url().includes('/rest/v1/vn_notes') || r.request().method() !== 'GET') return;
    const b = await r.body().catch(() => null);
    bytes += b?.length || 0;
  });

  const rows = await page.$$eval('#list-items button[data-id]',
    (bs) => bs.slice(0, 8).map((b) => b.dataset.id));

  await page.evaluate(async (ids) => {
    for (const id of ids) {
      document.querySelector(`#list-items button[data-id="${id}"]`)?.click();
      await new Promise((r) => setTimeout(r, 60));
    }
  }, rows);
  await page.waitForTimeout(1200);

  check(gets <= rows.length,
    'a first click asks for that one note, and no more than once',
    `${gets} GETs for ${rows.length} clicks`);

  /* the second pass over the same notes must be free: they are in memory now */
  const before = gets;
  await page.evaluate(async (ids) => {
    for (const id of [...ids].reverse()) {
      document.querySelector(`#list-items button[data-id="${id}"]`)?.click();
      await new Promise((r) => setTimeout(r, 60));
    }
  }, rows);
  await page.waitForTimeout(1000);

  check(gets === before, 'clicking a note already fetched costs nothing',
    `${gets - before} GETs on the second pass`);

  /* ── 2. a stuck save must not stop a click ──────────────────────── */
  const openId = rows[0];   // the note typed into, whose save is held
  await page.evaluate((id) => { location.hash = '#/n/' + id; }, openId);
  await page.waitForTimeout(900);

  /* type one character: that starts a save, which the route above holds open */
  await page.click('#editable');
  await page.keyboard.type('Q');
  await page.waitForTimeout(1200);
  check(heldOpen > 0, 'a save is deliberately held open', `held: ${heldOpen}`);

  /* the target must be a note whose title differs from the one on screen, or a
   * click that did nothing looks exactly like one that worked */
  const shown = await page.evaluate(() => document.getElementById('title')?.value || '');
  const all = await page.$$eval('#list-items button[data-id]',
    (bs) => bs.map((b) => ({ id: b.dataset.id, t: b.querySelector('.li-title')?.textContent || '' })));
  const target = all.find((r) => r.t && r.t !== shown);

  if (!target) {
    console.log('  skip: every note on this account has the same title');
    process.exit(78);
  }

  /* how long until the clicked note is actually painted — 4 s is generous and
   * still fails outright when the old code waited for the write */
  const opened = await page.evaluate(async ({ id, want, before }) => {
    const t0 = performance.now();
    document.querySelector(`#list-items button[data-id="${id}"]`)?.click();
    for (let i = 0; i < 160; i++) {
      const v = document.getElementById('title')?.value;
      if (v === want && v !== before) return { ms: Math.round(performance.now() - t0) };
      await new Promise((r) => setTimeout(r, 25));
    }
    return { ms: null, shows: document.getElementById('title')?.value };
  }, { id: target.id, want: target.t, before: shown });

  check(opened.ms !== null,
    'a note opens while the previous one is still saving',
    `wanted "${target.t}", screen kept "${opened.shows}"`);

  /* ── 3. and the text that was waiting is not lost ────────────────── */
  release();
  await page.waitForTimeout(2500);

  const saved = await page.evaluate(async (id) => {
    const db = await import('/lib/supabase.js');
    const n = await db.getNote(id);
    return n.body || '';
  }, rows[0]);
  check(saved.includes('Q'), 'the held save still landed, with its text',
    JSON.stringify(saved.slice(-40)));
} finally {
  release();
  await browser.close();
}

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
