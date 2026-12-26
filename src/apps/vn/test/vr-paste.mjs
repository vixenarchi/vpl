/* vr — a spreadsheet poured into the sheet.
 *
 *   VR_URL=http://127.0.0.1:8101 node vr-paste.mjs
 *
 * The old world is an .xls with 271 rows. The bridge is a copy-paste: the
 * sentence is the longest cell, a must/optional/wish cell becomes the strength,
 * and the names continue from where the document stopped.
 */
import { chromium } from 'playwright';
import { OWNER, GUEST } from './_account.mjs';

const B = process.env.VR_URL || 'http://127.0.0.1:8101';
let pass = 0, fail = 0;
const ok = (cond, what) => { cond ? pass++ : fail++; console.log(`  ${cond ? 'ok  ' : 'FAIL'} ${what}`); };
const until = async (fn, ms = 8000, step = 120) => {
  const t0 = Date.now();
  for (;;) {
    try { const v = await fn(); if (v) return v; } catch {}
    if (Date.now() - t0 > ms) return false;
    await new Promise((r) => setTimeout(r, step));
  }
};

const br = await chromium.launch();
const ctx = await br.newContext({ viewport: { width: 1280, height: 900 } });
const pg = await ctx.newPage();
const errors = [];
pg.on('pageerror', (e) => errors.push(e.message));
pg.on('dialog', (d) => d.accept());

await pg.goto(B, { waitUntil: 'networkidle' });
await pg.fill('#email', OWNER.email);
await pg.fill('#pass', OWNER.pass);
await pg.click('#btn-login');
await pg.waitForSelector('#app:not([hidden])');
await pg.waitForTimeout(1200);

/* The first snapshot of an empty sheet is held in flight: if the project opens
 * before its rows arrive, typing a row and pressing Enter must not be erased
 * when the empty snapshot lands. */
let releaseHeld;
const held = new Promise((resolve) => { releaseHeld = resolve; });
let releaseCreate;
const createHeld = new Promise((resolve) => { releaseCreate = resolve; });
await pg.route('**/rest/v1/vr_projects?*', async (route) => {
  if (route.request().method() !== 'POST') return route.continue();
  try {
    const resp = await route.fetch();
    await new Promise((r) => setTimeout(r, 700));
    // the page may have moved on while the answer was held: a route already
    // handled by a navigation is not a failure of the thing under test
    await route.fulfill({ response: resp }).catch(() => {});
  } finally {
    releaseCreate();
  }
});
await pg.route('**/rest/v1/vr_reqs?*', async (route) => {
  if (route.request().method() !== 'GET') return route.continue();
  try {
    const resp = await route.fetch();
    await new Promise((r) => setTimeout(r, 3500));
    await route.fulfill({ response: resp }).catch(() => {});
  } finally {
    releaseHeld();
  }
});
await pg.click('#btn-new');
await pg.waitForSelector('#req-add', { state: 'visible' });
await pg.fill('#proj-title', 'vr-paste test');
await pg.waitForTimeout(300);

// one row first, so the pasted names must not start at 001 again
await pg.fill('#req-add', 'The sheet shall keep a name it was given.');
await pg.press('#req-add', 'Enter');
ok(await until(async () => (await pg.locator('#rows tr[data-id]').count()) === 1, 25000),
  'a row typed on a new sheet is still there after the first load lands');
await held;
await createHeld;
await pg.unroute('**/rest/v1/vr_reqs?*');
await pg.unroute('**/rest/v1/vr_projects?*');
await pg.waitForTimeout(600);

await pg.click('#btn-paste');
await pg.waitForTimeout(300);
await pg.fill('#paste-text', [
  'Vrsta zahtjeva\tKategorija zahtjeva\tOpis zahtjeva',
  '\t\tThe hut shall stand for two winters without a repair.',
  'must\tthe visit\tThe door shall open and close with one hand.',
  'optional\t\tthe hut could carry a name plate',
  'wish\tthe visit\tThe hut could get a name plate someday.',
].join('\n'));
await pg.waitForTimeout(300);
ok((await pg.textContent('#paste-msg')).includes('4 rows'), 'the preview counts four usable rows');
await pg.click('#paste-do');
/* the rows come back from the database; a fixed 1.4 s read four of them under
 * the gate's load and reported a lost row */
let pasted = 0;
for (let i = 0; i < 120; i++) {
  pasted = await pg.locator('#rows tr[data-id]').count();
  if (pasted === 5) break;
  await pg.waitForTimeout(250);
}
ok(pasted === 5, 'five rows: one typed, four pasted', String(pasted));

const refs = await pg.locator('#rows tr[data-id]').evaluateAll((rows) => rows.map((r) => r.dataset.ref));
ok(refs.join(',') === 'VR-001,VR-002,VR-003,VR-004,VR-005', 'names continue instead of restarting: ' + refs.join(' '));

const rows = await pg.locator('#rows tr[data-id]').evaluateAll((trs) => trs.map((tr) => ({
  text: tr.textContent.replace(/\s+/g, ' ').trim(),
  strength: tr.querySelector('.c-strength .chip-value').textContent.replace(/\s+/g, ''),
  theme: (tr.querySelector('.c-theme select')?.selectedOptions[0]?.textContent
    || tr.querySelector('.c-theme').textContent).trim(),
})));
if (rows.length < 5) {
  ok(false, 'five rows came back with their cells', `${rows.length} rows read`);
} else {
ok(rows[1].text.includes('two winters') && rows[1].strength === '■must', 'the bare sentence becomes a must');
ok(rows[2].strength === '■must' && rows[2].theme === 'the visit', 'a short cell becomes the theme, the sentence stays the sentence');
ok(rows[3].strength === '◆optional', 'optional is read from the cell');
ok(rows[4].strength === '◇wish' && rows[4].text.includes('name plate'), 'wish is read too');
}

// the header row did not become a requirement
ok(!(await pg.textContent('#rows')).includes('Vrsta zahtjeva'), 'a spreadsheet header is not a requirement');

// commas work as well as tabs, and quoted commas stay in one cell
await pg.click('#btn-paste');
await pg.fill('#paste-text', 'Two bunks shall fit inside, "says the child", she said.');
await pg.click('#paste-do');
await pg.waitForTimeout(1200);
ok((await pg.locator('#rows tr[data-id]').count()) === 6, 'a comma separated line adds one row');
ok((await pg.textContent('#rows')).includes('says the child'), 'a quoted comma survives');

ok(errors.length === 0, 'no page errors' + (errors.length ? ': ' + errors[0] : ''));

await pg.locator('.proj-row.on .kill').click();
await pg.waitForTimeout(1200);

console.log(`\n${pass} passed, ${fail} failed`);
await br.close();
process.exit(fail ? 1 : 0);
