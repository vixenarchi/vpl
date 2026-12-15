/* A visit to a note and back must not rebuild the list.
 *
 * Reported as "3.3 GB in one vn tab". The heap itself was flat — 3.4 MB with
 * forced GC, no leak — but the *renderer's node count* climbed by ~12,000 for
 * every return to the list: `route()` painted all 1,250 rows again to arrive at
 * the same picture, and the old ones waited for a collection that a busy machine
 * with fourteen tabs may postpone for a long time. Ten thousand nodes per click
 * is how a tab reaches gigabytes without a single byte being retained.
 *
 * Two promises, both measured in the browser's own counters:
 *   1. going back and forth does not grow the node count;
 *   2. opening the note that is already open does not rebuild the editor.
 */
import { chromium } from 'playwright';
import { OWNER } from './_account.mjs';

const BASE = process.env.BASE_URL || 'http://127.0.0.1:8102';
let pass = 0; let fail = 0;
const ok = (cond, what, got) => {
  if (cond) { pass++; console.log('  ok   ' + what); }
  else { fail++; console.log('  FAIL ' + what + (got === undefined ? '' : ' — ' + got)); }
};

const br = await chromium.launch();
const ctx = await br.newContext({ viewport: { width: 1280, height: 900 } });
const pg = await ctx.newPage();
const cdp = await ctx.newCDPSession(pg);
await cdp.send('Performance.enable');

const nodes = async () => (await cdp.send('Performance.getMetrics')).metrics
  .find((m) => m.name === 'Nodes').value;

await pg.goto(BASE, { waitUntil: 'networkidle' });
await pg.fill('#email', OWNER.email); await pg.fill('#pass', OWNER.pass);
await pg.click('#btn-login');
await pg.waitForSelector('#app:not([hidden])', { timeout: 40000 });
await pg.waitForTimeout(2500);

const count = await pg.evaluate(async () => {
  const db = await import('/lib/supabase.js');
  return (await db.listNotes()).length;
});
ok(count > 50, 'this account has enough notes that a repaint is visible', String(count));

const id = await pg.evaluate(async () => {
  const db = await import('/lib/supabase.js');
  const all = await db.listNotes();
  return all.find((n) => (n.preview || '').length > 100)?.id || all[0].id;
});

const start = await nodes();
ok(start > 0, 'the renderer reports a node count', String(start));

/* 1. three round trips: note → list → note */
for (let i = 0; i < 3; i++) {
  await pg.evaluate((x) => { location.hash = '#/n/' + x; }, id);
  await pg.waitForTimeout(700);
  await pg.evaluate(() => { location.hash = '#/'; });
  await pg.waitForTimeout(600);
}
const after = await nodes();
const grew = after - start;
ok(grew < start * 0.15, 'three visits to a note and back do not rebuild the list',
  `${start} → ${after} (+${grew}, ${Math.round((grew / start) * 100)}%)`);

/* 2. pressing the open note again does not re-render the editor */
await pg.evaluate((x) => { location.hash = '#/n/' + x; }, id);
await pg.waitForTimeout(800);
const beforeAgain = await nodes();
await pg.evaluate((x) => { location.hash = '#/'; });
await pg.waitForTimeout(400);
await pg.evaluate((x) => { location.hash = '#/n/' + x; }, id);
await pg.waitForTimeout(800);
const afterAgain = await nodes();
ok(afterAgain - beforeAgain < 500, 'coming back to the same note does not rebuild the editor',
  `${beforeAgain} → ${afterAgain} (+${afterAgain - beforeAgain})`);

/* 3. the document itself stays bounded — the growth above must not be live rows */
const inDoc = await pg.evaluate(() => document.querySelectorAll('*').length);
ok(inDoc < start, 'the page on screen stays the size it started', `${inDoc} elements`);

const errs = [];
pg.on('pageerror', (e) => errs.push(e.message));
ok(errs.length === 0, 'no page errors', errs.slice(0, 2).join(' · '));

await br.close();
console.log(`\n  ${pass} passed, ${fail} failed\n`);
process.exit(fail ? 1 : 0);
