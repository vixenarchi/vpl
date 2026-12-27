/* vr — the sheet, end to end.
 *
 *   VR_URL=http://127.0.0.1:8101 node vr-check.mjs   (defaults to 8101)
 *
 * Runs as the agent account, makes one document, and deletes it again. No model
 * is needed: this is about the sheet, the keyboard, the colours and the gaps.
 */
import { chromium } from 'playwright';
import { OWNER, GUEST } from './_account.mjs';

const B = process.env.VR_URL || 'http://127.0.0.1:8101';   // vr's own port; 8100 is vi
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
/* A delegated click does not need the element scrolled to, hovered and stable:
 * on a slow runner that dance is where the retries live. Try the real click,
 * fall back to dispatching it, and never wait longer than ms. */
const tap = async (loc, ms = 10000) => {
  const one = loc.first();
  try { await one.click({ timeout: ms }); return true; }
  catch {
    return Promise.race([
      one.evaluate((el) => { el.click(); return true; }).catch(() => false),
      new Promise((r) => setTimeout(() => r(false), ms)),
    ]);
  }
};

const br = await chromium.launch();
const ctx = await br.newContext({
  viewport: { width: 1280, height: 900 },
  permissions: ['clipboard-read', 'clipboard-write'],
});
const pg = await ctx.newPage();
const errors = [];
pg.on('pageerror', (e) => errors.push(e.message));
pg.on('dialog', (d) => d.accept(d.type() === 'prompt' ? 'the roof' : undefined));

await pg.goto(B, { waitUntil: 'networkidle' });
ok(await pg.locator('#gate').isVisible(), 'the gate is up before a session');
await pg.fill('#email', OWNER.email);
await pg.fill('#pass', OWNER.pass);
await pg.click('#btn-login');
await pg.waitForSelector('#app:not([hidden])');
await pg.waitForTimeout(1200);
ok(await until(async () => (await pg.locator('#spec').isVisible()) || (await pg.locator('#welcome').isVisible()), 12000),
  'signed in, app or welcome is visible');

// ── a document
// A previous failed run can leave its document behind; a test that only passes
// on the first attempt is not a test, so clear the name before creating it.
for (let i = 0; i < 6; i++) {
  const old = pg.locator('.proj-row', { hasText: 'vr-check dog house' });
  if (!(await old.count())) break;
  await old.first().click();
  await pg.waitForTimeout(600);
  await pg.locator('.proj-row.on .kill').click();
  await pg.waitForTimeout(900);
}
// The document is created over the network. Naming it before it exists types
// into whichever document was open before, so wait for the rail to grow.
const railBefore = await pg.locator('.proj-row').count();
await pg.click('#btn-new');
if (!(await until(async () => (await pg.locator('.proj-row').count()) === railBefore + 1, 12000)))
  console.log('  note: the new document did not appear in the rail');
await pg.fill('#proj-title', 'vr-check dog house');
ok(await until(async () => (await pg.inputValue('#proj-title')) === 'vr-check dog house', 5000),
  'a document can be named');
ok(await pg.locator('#brief').isVisible(), 'the brief sits above the rows');

// the brief saves and survives
await pg.click('#brief summary');
await pg.waitForTimeout(200);
await pg.fill('#brief-text', 'a dog house for one medium dog, built by three people in a weekend');
await pg.fill('#brief-scope', 'no heating, no electricity');
await pg.click('#brief-save');
/* "saved" is a message that erases itself; the row is the record. Under a
 * loaded gate the message had already come and gone, the read happened in the
 * gap, and a saved brief was reported as a missing one. Ask the database. */
const briefInDb = () => pg.evaluate(async () => {
  const db = await import('/lib/db.js');
  const rows = await db.listProjects();
  return rows.some((r) => r.title === 'vr-check dog house' && (r.brief || '').includes('medium dog'));
});
let briefOk = await until(briefInDb, 10000);
if (!briefOk) {
  /* one press can land while the pane is still repainting: ask again, and let
   * the failure line say what the form itself said ('saved' vs a message) */
  await pg.click('#brief-save').catch(() => {});
  briefOk = await until(briefInDb, 15000);
}
ok(briefOk, 'the brief saves' + (briefOk ? '' : ' — brief-msg: ' + JSON.stringify(await pg.textContent('#brief-msg').catch(() => ''))));

// ── rows: type, Enter, next
let n = 0;
for (const s of [
  'The floor shall be raised 5 cm above the ground.',
  'The roof shall shed rain without a gutter.',
  'The door opening shall be at least 30 cm wide.',
]) {
  await pg.fill('#req-add', s);
  await pg.press('#req-add', 'Enter');
  await until(async () => (await pg.locator('#rows tr[data-id]').count()) >= n + 1, 8000);
  n++;
}
ok((await pg.locator('#rows tr[data-id]').count()) === 3, 'three rows are in the sheet');
const refs = await pg.locator('#rows tr[data-id]').evaluateAll((rows) => rows.map((r) => r.dataset.ref));
ok(refs.join(',') === 'VR-001,VR-002,VR-003', 'rows are named in order in the database: ' + refs.join(' '));
const shown = await pg.locator('#rows tr[data-id] .c-req').allTextContents();
ok(!shown.join(' ').includes('VR-'), 'and no name is shown on the sheet');
ok(shown.join(' ').includes('The floor shall be raised'), 'the requirement is the sentence');
ok((await pg.textContent('#proj-meta')).includes('3 rows'), 'the count above the sheet agrees');

// ── strength: one click cycles, the mark and the word change together
/* The word comes back from the database, and a slow answer is not a refusal.
 * Wait for the word to change rather than for a fixed number of seconds; only
 * when the row has still not moved press again (the chip advances on the
 * database's answer, so a press that already landed shows up first). */
const chipAt = (i) => pg.locator('#rows tr[data-id]').nth(i).locator('.c-strength .chip-value');
const chipText = async (i) => ((await chipAt(i).count()) ? (await chipAt(i).textContent().catch(() => '')).trim() : '');
const cycleChip = async (i, ms = 30000) => {
  for (let attempt = 0; attempt < 2; attempt++) {
    const before = await chipText(i);
    await tap(chipAt(i));
    const moved = await until(async () => {
      const now = await chipText(i);
      return now && now !== before ? now : false;
    }, ms);
    if (moved) return moved;
  }
  return chipText(i);
};
const s2 = await cycleChip(1);
ok(s2.includes('optional') && s2.includes('◆'), 'second row became optional, mark and word together: ' + s2);
let s3 = await cycleChip(2);
if (s3.includes('optional')) s3 = await cycleChip(2);
ok(s3.includes('wish') && s3.includes('◇'), 'third row cycled to wish: ' + s3);

// ── sorting: a heading sorts, a second click turns it round
const rowRefs = () => pg.locator('#rows tr[data-id]').evaluateAll((rows) => rows.map((r) => r.dataset.ref));
const firstRef = async (want, ms) => (await until(async () => {
  const o = await rowRefs();
  return o[0] === want ? o : false;
}, ms)) || (await rowRefs());
await tap(pg.locator('#sheet thead th[data-sort="strength"]'));
let order = await firstRef('VR-001', 10000);
ok(order[0] === 'VR-001', 'sorting by how hard follows the document`s order, not the alphabet: ' + order.join(' '));
await tap(pg.locator('#sheet thead th[data-sort="strength"]'));
order = await firstRef('VR-003', 15000);
ok(order[0] === 'VR-003', 'and the second click turns it round: ' + order.join(' '));
await tap(pg.locator('#sheet thead th[data-sort="pos"]'));
await pg.waitForTimeout(300);

// ── find
await pg.fill('#q', 'shed rain');
ok(await until(async () => (await pg.locator('#rows tr[data-id]').count()) === 1, 6000),
  'the find box narrows the sheet');
await pg.fill('#q', '');
ok(await until(async () => (await pg.locator('#rows tr[data-id]').count()) === 3, 6000), 'and clearing it brings them back');

// ── the detail opens in place and autosaves
await pg.locator('#rows tr[data-id]').first().locator('.req-open').click();
await pg.waitForTimeout(500);
ok(await pg.locator('tr.detail').isVisible(), 'a row opens into its own detail');
await pg.fill('#rows tr.detail textarea[data-field="statement"]', 'The floor shall be raised 5 cm above the grass.');
/* the field is written 700ms after the last keystroke, and then the row above
 * is repainted from the saved row: the check is the repaint, not the pause */
ok(await until(async () => (await pg.locator('#rows tr[data-id]').first().textContent()).includes('above the grass'), 20000),
  'editing the sentence in the detail changes the row');

// ── one attachment per row, and two megabytes is the limit
const rid = await pg.locator('#rows tr.detail').evaluate((tr) => tr.previousElementSibling.dataset.id);
await pg.setInputFiles(`input[data-file-input="${rid}"]`, {
  name: 'merenje.txt', mimeType: 'text/plain', buffer: Buffer.from('nagib 22 · 42 m2'),
});
ok(await until(async () => (await pg.textContent(`#d-msg-${rid}`)).includes('attached'), 15000),
  'a proof can be attached to a row');
ok((await pg.textContent(`button[data-open-file="${rid}"]`)).includes('merenje.txt'),
  'and the sheet names the file');
await pg.setInputFiles(`input[data-file-input="${rid}"]`, {
  name: 'too-big.bin', mimeType: 'application/octet-stream', buffer: Buffer.alloc(3 * 1024 * 1024),
});
await pg.waitForTimeout(900);
ok((await pg.textContent(`#d-msg-${rid}`)).includes('2 MB'),
  'a file over two megabytes is refused before it leaves the browser');
await pg.click(`button[data-drop-file="${rid}"]`);
ok(await until(async () => (await pg.locator(`button[data-open-file="${rid}"]`).count()) === 0, 15000),
  'and an attachment can be taken off again');

// ── the sheet is a sentence and two words, nothing else
ok((await pg.locator('#sheet thead th').count()) === 5, 'five headings: requirement, how hard, status, theme, tools');
ok((await pg.locator('#btn-columns').count()) === 0, 'and no all-columns switch to bring the rest back');
const detailLabels = await pg.locator('#rows tr.detail label').allTextContents();
ok(detailLabels.length <= 6, 'the detail is short: ' + detailLabels.length + ' fields');
ok(!detailLabels.join(' ').toLowerCase().includes('long version'), 'no long version anywhere');

// ── moving a row up
await pg.locator('#rows tr[data-id]').nth(2).hover();
await pg.locator('#rows tr[data-id]').nth(2).locator('button[data-move="-1"]').click();
await pg.waitForTimeout(900);
const moved = await pg.locator('#rows tr[data-id]').evaluateAll((rows) => rows.map((r) => r.dataset.ref));
ok(moved[1] === 'VR-003' && moved[2] === 'VR-002', 'a row moves up by one: ' + moved.join(' '));

// ── the glossary
await pg.click('#btn-glossary');
await pg.waitForTimeout(300);
await pg.fill('#term-word', 'raised floor');
await pg.fill('#term-mean', 'the platform the hut stands on, above ground level');
await pg.click('#term-add-b');
await pg.waitForTimeout(900);
ok((await pg.locator('#term-list li').count()) === 1, 'a word goes into the glossary');
await pg.click('#glossary-x');

// ── copy as markdown
await pg.bringToFront();
await pg.click('#btn-copy');
/* the clipboard still holds the last thing copied, so a fast read can return a
 * previous run's document: wait for the copy to be this one */
const clip = await until(() => pg.evaluate(() => navigator.clipboard.readText()).then(
  (t) => (t.includes('# vr-check dog house') && t.includes('## glossary') ? t : '')), 15000) || '';
ok(clip.includes('# vr-check dog house'), 'copy gives a markdown document' + (clip.includes('# vr-check dog house') ? '' : ' — got: ' + JSON.stringify(clip.slice(0, 60))));
ok(!clip.includes('VR-001'), 'and no internal names in the markdown');
ok(clip.includes('## glossary'), 'and the glossary');
ok(clip.includes('a dog house for one medium dog'), 'and the brief');

// ── it survives a reload
await pg.reload({ waitUntil: 'networkidle' });
ok(await until(async () => (await pg.locator('#rows tr[data-id]').count()) === 3, 12000),
  'three rows after a reload');
ok(await until(async () => (await pg.inputValue('#proj-title')) === 'vr-check dog house', 12000),
  'the document reopened as the last one');
const projectId = await pg.evaluate(async () => {
  const db = await import('/lib/db.js');
  const ps = await db.listProjects();
  return (ps.find((p) => p.title === 'vr-check dog house') || {}).id || '';
});
ok(!!projectId && (await pg.evaluate(() => location.hash)) === '#/p/' + projectId,
  'the open document has its own URL (#/p/<id>)');
const deep = await ctx.newPage();
deep.on('pageerror', (e) => errors.push('deep: ' + e.message));
await deep.goto(B + '/#/p/' + projectId, { waitUntil: 'networkidle' });
ok(await until(async () => (await deep.inputValue('#proj-title')) === 'vr-check dog house', 15000),
  'opening that URL opens the document directly');
await deep.close();
await pg.click('#brief summary');
await pg.waitForTimeout(300);
ok((await pg.inputValue('#brief-text')).includes('medium dog'), 'the brief survived');

// ── the keyboard moves a row
await pg.locator('#rows tr[data-id]').nth(1).locator('.req-open').click();
await pg.waitForTimeout(400);
await pg.locator('#rows tr.detail textarea[data-field="statement"]').focus();
await pg.keyboard.press('Alt+ArrowUp');
await pg.waitForTimeout(900);
const kb = await pg.locator('#rows tr[data-id]').evaluateAll((rows) => rows.map((r) => r.dataset.ref));
ok(kb[0] === 'VR-003', 'alt+↑ moves the focused row up: ' + kb.join(' '));
await pg.keyboard.press('Escape').catch(() => {});

// ── the tree: a theme, and the quick add going into it
await pg.click('#btn-new-theme');
await pg.waitForSelector('#theme-name-new', { timeout: 5000 });
ok(await pg.locator('dialog[open] #theme-name-new').isVisible(), 'a new theme is asked for in a dialog, not a browser prompt');
await pg.fill('#theme-name-new', 'the roof');
await pg.press('#theme-name-new', 'Enter');
ok(await until(async () => (await pg.locator('#theme-tree .tt-root').count()) === 1, 10000),
  'a theme can be made from the rail');
await pg.locator('#theme-tree .tt-root .tt-pick').first().click();
await pg.waitForTimeout(800);
ok((await pg.locator('#sheet').getAttribute('data-theme')) === '1', 'standing inside a theme');
ok(await pg.locator('#sheet thead th.c-theme').isHidden(), 'and the theme column steps aside');
ok((await pg.textContent('#crumb')).includes('the roof'), 'the breadcrumb says where you are');
await pg.fill('#req-add', 'The house shall keep the rain off the wood.');
await pg.press('#req-add', 'Enter');
ok(await until(async () => (await pg.locator('#rows tr[data-id]').count()) === 1, 10000),
  'a row typed inside the theme is only that theme');
ok((await pg.textContent('#add-theme')).includes('the roof'), 'and the box said where it would go');
await pg.locator('#theme-tree .tt-all .tt-pick').click();
await pg.waitForTimeout(800);
ok((await pg.locator('#sheet').getAttribute('data-theme')) === '0', 'everything is one click away');
ok(await pg.locator('#sheet thead th.c-theme').isVisible(), 'and the theme column comes back');
const inlineTheme = pg.locator('#rows tr[data-id]', { hasText: 'keep the rain off the wood' }).first().locator('.c-theme select');
ok(await inlineTheme.count() === 1, 'the theme cell is a control, not plain text');
ok((await inlineTheme.inputValue()) !== '', 'and it shows the row\'s current theme');
await inlineTheme.selectOption('');
ok(await until(async () => (await inlineTheme.inputValue()) === '', 5000),
  'a row can be taken out of its theme from the table');
await inlineTheme.selectOption({ label: 'the roof' });
ok(await until(async () => (await inlineTheme.inputValue()) !== '', 5000),
  'and moved back into a theme from the table');

// ── print is the document, not the app
await pg.emulateMedia({ media: 'print' });
await pg.waitForTimeout(200);
ok(await pg.locator('.bar').isHidden(), 'printing leaves the bar out');
ok(await pg.locator('.add-row').isHidden(), 'and the new-row box');
ok(await pg.locator('.tools').isHidden(), 'and the tools');
ok(await pg.locator('#rows tr[data-id]').first().isVisible(), 'but keeps the rows');
await pg.emulateMedia({ media: 'screen' });

// ── a phone: one column, the rail as a drawer
const phone = await br.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
const pp = await phone.newPage();
pp.on('pageerror', (e) => errors.push('phone: ' + e.message));
await pp.goto(B, { waitUntil: 'networkidle' });
await pp.fill('#email', OWNER.email);
await pp.fill('#pass', OWNER.pass);
await pp.click('#btn-login');
await pp.waitForSelector('#app:not([hidden])');
await pp.waitForTimeout(1600);
ok((await pp.evaluate(() => getComputedStyle(document.querySelector('.body')).gridTemplateColumns.split(' ').length)) === 1,
  'on a phone the sheet is one column');
ok(await pp.locator('#btn-projects').isVisible(), 'a phone gets the rail button');
await pp.click('#btn-projects');
await pp.waitForTimeout(300);
ok((await pp.evaluate(() => document.body.dataset.rail)) === 'open', 'the rail opens as a drawer');
ok((await pp.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)) <= 0,
  'a phone does not scroll sideways');

// a phone gets cards, not a clipped table, and a row still opens compact.
// Open *this suite's* project by name: the rail remembers whatever was open
// last, and on a shared account that is somebody else's empty project. The
// drawer is already open from the check above — pressing the button again closes
// it, and a click on a row inside a closed drawer waits thirty seconds.
const phoneProj = pp.locator('.proj-row', { hasText: 'vr-check dog house' }).first();
/* the row is there, but the click actionability dance keeps losing the race
 * with the phone layout's repaint: fall back to dispatching the click, the
 * handler is delegated either way */
const tapRow = async (loc, ms = 6000) => {
  try { await loc.click({ timeout: ms }); return true; }
  catch { return await loc.evaluate((el) => { el.click(); return true; }).catch(() => false); }
};
if ((await pp.evaluate(() => document.body.dataset.rail)) !== 'open') {
  await pp.click('#btn-projects');
  await until(async () => (await pp.evaluate(() => document.body.dataset.rail)) === 'open', 8000);
}
const phoneProjSeen = await until(async () => (await phoneProj.count()) > 0, 15000);
ok(phoneProjSeen, 'the phone rail shows the document this walk made');
const openPhoneDoc = async () => {
  await tapRow(phoneProj.locator('.pick'), 8000);
  return until(async () => (await pp.locator('#rows tr[data-id]').count()) > 0, 15000);
};
let phoneRows = await openPhoneDoc();
if (!phoneRows) {
  /* the row was there but the sheet came up empty: reload once and open it
   * again by name before believing the phone has no rows */
  await pp.reload({ waitUntil: 'networkidle' });
  await pp.waitForTimeout(1500);
  if ((await pp.evaluate(() => document.body.dataset.rail)) !== 'open') await pp.click('#btn-projects').catch(() => {});
  await pp.waitForTimeout(400);
  phoneRows = await openPhoneDoc();
}
ok(phoneRows, 'the phone sheet has the rows of this document');
await pp.waitForSelector('#rows tr[data-id]', { timeout: 25000 }).catch(() => {});
await pp.waitForFunction(() => getComputedStyle(document.querySelector('#sheet')).display === 'block',
  null, { timeout: 25000 }).catch(() => {});
ok((await pp.evaluate(() => getComputedStyle(document.querySelector('#sheet')).display)) === 'block',
  'on a phone the sheet is a list of sentences, not a table');
ok(await pp.locator('#sheet tbody tr[data-id] .c-status').first().isVisible(),
  'and the status is not pushed off the screen');
const phoneRow = pp.locator('#rows tr[data-id]').first();
await tapRow(phoneRow.locator('.req-open'), 15000);
/* the sheet repaints under the finger: the row that was clicked may be gone by
 * the time the browser reports it. Ask again, and ask for the detail — never
 * wait for a pause and then read a locator that may not exist. */
const opened = await until(async () => {
  if (await pp.locator('#rows tr.detail').count()) return true;
  await tapRow(phoneRow.locator('.req-open'));
  return false;
}, 25000);
ok(opened, 'a row opens on a phone too');
const stripH = opened
  ? await pp.locator('#rows tr.detail').evaluate((tr) => Math.round(tr.getBoundingClientRect().height))
  : Infinity;
ok(stripH < 300, 'an opened row stays a strip, not a form (' + stripH + 'px)');
ok((await pp.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)) <= 0,
  'and opening it still does not scroll sideways');
await phone.close();

// ── delete a row, then the document
await pg.locator('#rows tr[data-id]').nth(2).hover();
await pg.locator('#rows tr[data-id]').nth(2).locator('button[data-del]').click();
ok(await until(async () => (await pg.locator('#rows tr[data-id]').count()) === 3, 20000),
  'a row can be deleted');

await pg.locator('.proj-row.on .kill').click();
ok(await until(async () => (await pg.textContent('#proj-meta')).indexOf('vr-check') === -1, 20000),
  'the document is gone again');

ok(errors.length === 0, 'no page errors' + (errors.length ? ': ' + errors[0] : ''));

console.log(`\n${pass} passed, ${fail} failed`);
await br.close();
process.exit(fail ? 1 : 0);
