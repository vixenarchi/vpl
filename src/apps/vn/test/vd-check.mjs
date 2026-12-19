/* vd — documents check. A job, its inputs, a mocked model, a shared link and a
 * phone. Leaves nothing behind.
 *
 *   node vd-check.mjs                        # http://127.0.0.1:8104
 *   VD_URL=https://vd.terg.hr node vd-check.mjs
 */
import { chromium } from 'playwright';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { OWNER, GUEST } from './_account.mjs';

const B = process.env.VD_URL || 'http://127.0.0.1:8104';
const STAMP = Math.random().toString(36).slice(2, 6);

let pass = 0; let fail = 0;
const ok = (cond, what) => {
  if (cond) { pass++; console.log('  ok   ' + what); } else { fail++; console.log('  FAIL ' + what); }
};
const errors = [];
async function until(fn, ms = 12000) {
  const t0 = Date.now();
  for (;;) {
    let v; try { v = await fn(); } catch { v = false; }
    if (v) return v;
    if (Date.now() - t0 > ms) return false;
    await new Promise((r) => setTimeout(r, 80));
  }
}
async function login(pg, who) {
  await pg.goto(B, { waitUntil: 'networkidle' });
  await pg.fill('#email', who.email);
  await pg.fill('#pass', who.pass);
  await pg.click('#btn-login');
  await pg.waitForSelector('#app:not([hidden])');
  await pg.waitForTimeout(1000);
}

const ANSWER = `# Ponuda — mreža i podrška

## Što se traži
Održavanje mreže i podrška za 40 korisnika.

## Cijena
[cijena — nije u ulazima]

## Pretpostavke
- Radno vrijeme 08–16, [assumption] bez dežurstva noću.
`;

const KEY = JSON.stringify({ url: 'https://generativelanguage.googleapis.com/v1beta/openai',
  key: 'test-key-not-real', model: 'gemini-3.1-flash-lite' });

const br = await chromium.launch();
const ctx = await br.newContext({ viewport: { width: 1400, height: 950 },
  permissions: ['clipboard-read', 'clipboard-write'] });
await ctx.addInitScript((k) => { try { localStorage.setItem('vpl.ai', k); } catch {} }, KEY);
const pg = await ctx.newPage();
pg.on('pageerror', (e) => errors.push('pageerror: ' + e.message));
pg.on('console', (m) => { if (m.type() === 'error') errors.push('console: ' + m.text()); });
pg.on('dialog', (d) => d.accept());

/* the model is mocked at the suite's own door, so nothing is spent and the
 * request body can be read: the notes a person adds must reach the model */
let lastUser = '';
async function mockModel(ctxPage) {
  await ctxPage.route('**/chat', async (route) => {
    const req = route.request();
    const cors = {
      'access-control-allow-origin': '*',
      'access-control-allow-methods': 'POST, OPTIONS',
      'access-control-allow-headers': 'content-type, authorization, apikey',
    };
    if (req.method() === 'OPTIONS') return route.fulfill({ status: 204, headers: cors, body: '' });
    try {
      const body = JSON.parse(req.postData() || '{}');
      lastUser = body.messages?.find((m) => m.role === 'user')?.content || '';
    } catch { lastUser = ''; }
    await new Promise((r) => setTimeout(r, 250));
    return route.fulfill({
      status: 200, headers: { ...cors, 'content-type': 'application/json' },
      body: JSON.stringify({ choices: [{ message: { content: ANSWER } }] }),
    });
  });
}

await mockModel(pg);
await login(pg, OWNER);
ok(await pg.locator('#app').isVisible(), 'signed in, the desk is up');

/* ── a job ───────────────────────────────────────────────────────── *
 * A job of this run's own, and named before anything is shared. "untitled job"
 * is the name every freshly created job has, so waiting for it says nothing; and
 * the name saves itself on a debounce, so a pause was not the write. When the
 * share was made first, the document travelled nameless and the guest's copy
 * arrived as "untitled job (copy)" — the test then looked for a row with a name
 * that did not exist. */
const railBefore = await pg.locator('#proj-list .proj-row').count();
if (await pg.locator('#welcome').isVisible()) await pg.click('#btn-first');
else await pg.click('#btn-new');
await until(async () => (await pg.locator('#proj-list .proj-row').count()) > railBefore, 20000);
const JOB = 'vd-check ' + STAMP;
await pg.fill('#proj-title', JOB);
ok(await until(() => pg.evaluate(async (t) => {
  const db = await import('/lib/db.js');
  const rows = await db.listProjects();
  return rows.some((r) => r.title === t);
}, JOB).catch(() => false), 25000), 'the job has the name this run gave it');
ok((await pg.textContent('#proj-meta')).includes('0 inputs'), 'a new job has no inputs');
ok(await pg.locator('#out-none').isVisible(), 'the output pane says what will happen here');
ok((await pg.inputValue('#proj-title')).includes('vd-check'), 'the job has a name');

/* ── one input pasted ───────────────────────────────────────────── */
await pg.click('#btn-add-text');
await pg.waitForSelector('#art-dialog[open]');
await pg.fill('#art-title', 'natječaj ' + STAMP);
await pg.fill('#art-text', 'Traži se održavanje mreže i podrška za 40 korisnika. Rok: 30 dana. Ponuda mora sadržavati cijenu.');
await pg.click('#art-save');
await until(async () => (await pg.locator('#artifacts .art').count()) === 1);
ok((await pg.locator('#artifacts .art').count()) === 1, 'the pasted input is on the pile');
ok((await pg.textContent('#artifacts .line')).includes('words'), 'it reports how much there is to read');
ok((await pg.textContent('#proj-meta')).includes('1 input'), 'the meta line counts one input');

/* ── one file, and its text ─────────────────────────────────────── */
const dir = mkdtempSync(join(tmpdir(), 'vd-'));
const txt = join(dir, 'uslovi.txt');
writeFileSync(txt, 'Uslovi: plaćanje 30 dana od isporuke. Garancija 24 mjeseca.');
await pg.setInputFiles('#file-input', txt);
ok(await until(async () => (await pg.locator('#artifacts .art').count()) === 2), 'a file becomes a second input');
await pg.locator('#artifacts .name').nth(1).click();
await pg.waitForSelector('#art-dialog[open]');
ok((await pg.inputValue('#art-text')).includes('plaćanje 30 dana'), 'the text was taken out of the file');
ok((await pg.textContent('#art-file')).includes('uslovi.txt'), 'the original is named, and kept');
await pg.click('#art-x2');

/* ── the template is a decision and it persists ─────────────────── */
await pg.selectOption('#template', 'summary');
/* the change is a row written first and the pane repainted after it: wait for
 * the pane, not for a guess at how long a round trip takes */
const sumAbout = await until(async () => (await pg.textContent('#template-about')).includes('one page'), 15000);
ok(sumAbout, 'the template explains itself in words');
await pg.reload({ waitUntil: 'networkidle' });
await pg.waitForFunction(() => {
  const s = document.getElementById('template');
  return s && s.value === 'summary' && !document.getElementById('spec').hidden;
}, null, { timeout: 20000 }).catch(() => {});
ok((await pg.inputValue('#template')) === 'summary', 'the template survives a reload');
await pg.selectOption('#template', 'offer');
await until(async () => (await pg.textContent('#template-about')).includes('tender papers'), 15000);

/* ── generate, with the model mocked at the shared door ─────────── */
await pg.click('#btn-generate');
ok(await until(async () => (await pg.locator('#out-body').isVisible())), 'the document appears on the desk');
ok((await pg.inputValue('#out-body')).includes('# Ponuda'), 'it is the answer the model gave');
ok((await pg.textContent('#gen-msg')).includes('read it'), 'the app says it is a draft to read');
ok(lastUser.includes('natječaj ' + STAMP) && lastUser.includes('Uslovi:'), 'every input was sent to the model');
ok(lastUser.includes('tender'), 'the template reached the model as a task');

/* ── notes change the next answer ───────────────────────────────── */
await pg.fill('#notes', 'cijena ide u eurima, bez PDV-a');
await pg.click('#btn-generate');
ok(await until(async () => (await pg.locator('#out-versions option').count()) === 2), 'a second answer keeps the first as a version');
ok(lastUser.includes('cijena ide u eurima'), 'the notes were sent with the inputs');
ok(await pg.locator('#out-versions').isVisible(), 'earlier versions are one pick away');
await pg.selectOption('#out-versions', { index: 1 });
await pg.waitForTimeout(300);
await pg.selectOption('#out-versions', { index: 0 });
await pg.waitForTimeout(300);

/* ── the person's edit is what is kept ──────────────────────────── */
const edited = (await pg.inputValue('#out-body')).replace('## Cijena', '## Cijena (EUR, bez PDV-a)');
await pg.fill('#out-body', edited + '\n\n— pregledao ' + STAMP);
await pg.waitForTimeout(1100);
await pg.reload({ waitUntil: 'networkidle' });
await pg.waitForTimeout(1600);
ok((await pg.inputValue('#out-body')).includes('pregledao ' + STAMP), 'the edit is saved without a button');
ok((await pg.inputValue('#out-body')).includes('EUR, bez PDV-a'), 'and the changed heading stayed changed');

/* ── copy, print plumbing ───────────────────────────────────────── */
await pg.click('#btn-copy');
await pg.waitForTimeout(200);
const clip = await pg.evaluate(() => navigator.clipboard.readText());
ok(clip.includes('pregledao ' + STAMP), 'copy puts the document on the clipboard');

/* ── an input leaves ────────────────────────────────────────────── */
await pg.locator('#artifacts .art').nth(1).locator('.del').click();
ok(await until(async () => (await pg.locator('#artifacts .art').count()) === 1), 'an input can be removed');
ok((await pg.textContent('#proj-meta')).includes('1 input'), 'and the count follows');

/* ── a link, and a guest who reads ──────────────────────────────── */
await pg.click('#btn-share');
await pg.waitForSelector('#share-dialog[open]');
await pg.click('#share-make');
ok(await until(async () => (await pg.inputValue('#share-link')).includes('?s=')), 'a read-only link is made');
const link = await pg.inputValue('#share-link');
await pg.fill('#share-email', GUEST.email);
await pg.selectOption('#share-role', 'view');
await pg.click('#share-add');
ok(await until(async () => (await pg.locator('#share-list li').count()) >= 1), 'one person is on the list');
await pg.click('#share-x');

const gctx = await br.newContext({ viewport: { width: 1200, height: 900 } });
const gp = await gctx.newPage();
gp.on('pageerror', (e) => errors.push('guest pageerror: ' + e.message));
gp.on('dialog', (d) => d.accept());
gp.on('console', (m) => console.log('  gp[' + m.type() + ']', m.text()));
await mockModel(gp);
await gp.goto(link, { waitUntil: 'networkidle' });
/* the reader's page is drawn when the share comes back from the database */
await until(async () => (await gp.inputValue('#proj-title')).trim() !== '', 20000);
const gtitle = await gp.inputValue('#proj-title');
const gbody = await gp.inputValue('#out-body');
if (!gtitle.includes('vd-check') || !gbody.includes(STAMP)) console.log('  guest saw:', JSON.stringify(gtitle), JSON.stringify(gbody.slice(0, 60)));
ok(gtitle.includes(JOB), 'a guest sees the job');
ok(await gp.locator('#guest-banner').isVisible(), 'and is told it is shared');
ok((await gp.inputValue('#out-body')).includes('pregledao ' + STAMP), 'the guest reads the document');
ok(await gp.getAttribute('#proj-title', 'readonly') !== null, 'the title is really read-only for a reader');
await gp.locator('#artifacts .art').first().click();
await gp.waitForSelector('#art-dialog[open]');
ok(await gp.locator('#art-save').isHidden(), 'keep it is hidden for a reader');
/* even a programmatic press must answer in words, never a raw backend error */
await gp.evaluate(() => document.getElementById('art-save').click());
await gp.waitForTimeout(400);
const roMsg = await gp.textContent('#art-dlg-msg');
ok(/read-only/i.test(roMsg) && !/row-level security|42501/i.test(roMsg),
  'a reader pressing keep it gets a sentence, not a backend error: ' + JSON.stringify(roMsg));
await gp.click('#art-x2');
ok(!(await gp.locator('#btn-generate').isVisible()), 'a reader has no generate button');
ok((await gp.locator('#artifacts .art').count()) === 1, 'the inputs are there to read');

/* ── a copy becomes the guest's, then is thrown away ─────────────── */
await gp.click('#btn-own');
await gp.waitForSelector('#gate:not([hidden])');
await gp.fill('#email', GUEST.email);
await gp.fill('#pass', GUEST.pass);
await gp.click('#btn-login');
await gp.waitForSelector('#app:not([hidden])');
ok(await until(async () => (await gp.inputValue('#proj-title')).includes('(copy)'), 25000), 'signing in makes the copy on the way');
ok(await until(async () => (await gp.inputValue('#out-body')).includes('pregledao ' + STAMP), 15000), 'the copy carries the document');

/* The copy opens as soon as it exists, and the rail is repainted after that.
 * Two things to get right: wait for the row we mean, and mean *this run's* row —
 * the guest account keeps whatever copies earlier runs left behind, and "the
 * first row that says (copy)" was then somebody else's, so the ✕ tidied up a
 * stranger and this run's copy stayed. */
const copyRow = gp.locator('#proj-list .proj-row', { hasText: JOB + ' (copy)' }).first();
ok(await until(async () => (await copyRow.count()) === 1
  && (await copyRow.getAttribute('class') || '').includes('on'), 15000),
  'the copy is the open row in the guest rail');
await copyRow.locator('.kill').click();
/* This run's copy, by its name. The guest account keeps whatever earlier runs
 * left, and "(copy)" anywhere in the rail was then a stranger's row: the ✕ had
 * done its job and the check still said it had not. */
ok(await until(async () => (await gp.textContent('#proj-list')).indexOf(JOB + ' (copy)') === -1, 20000),
  'the guest tidies up after themselves');
ok((await gp.textContent('#proj-list')).includes(JOB), 'the shared job stays in the guest list, without a delete');

/* ── a phone: one column, nothing sideways ──────────────────────── */
await pg.setViewportSize({ width: 390, height: 844 });
await pg.waitForTimeout(500);
const wide = await pg.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
ok(wide === 0, 'a phone does not scroll sideways (' + wide + ' px)');
await pg.screenshot({ path: '/home/vergovic/vixen/src/.shots/vd-phone.png', fullPage: false });
const cols = await pg.evaluate(() => getComputedStyle(document.querySelector('.work')).gridTemplateColumns);
ok(!/\d+px \d+px/.test(cols), 'inputs and output sit one under the other');
await pg.setViewportSize({ width: 1400, height: 950 });
await pg.waitForTimeout(400);
await pg.screenshot({ path: '/home/vergovic/vixen/src/.shots/vd-desktop.png', fullPage: false });

/* ── tidy: the owner's job goes, and so does the guest's ────────── */
await pg.click('#proj-list .proj-row.on .kill');
await pg.waitForTimeout(1200);
ok(await until(async () => !(await pg.textContent('#proj-list')).includes(JOB), 20000), 'the job is deleted');

/* ✕ must not be final: the job goes to the bin in the rail, comes back, and
 * only a second, named question ends it. */
ok(await until(async () => ((await pg.textContent('#job-bin-count')) || '').trim().length > 0, 8000),
  '✕ puts the job in the bin in the rail, and the button counts it');
await pg.click('#btn-job-bin');
ok(await until(async () => pg.evaluate(() => document.querySelector('#btn-job-bin').getAttribute('aria-pressed') === 'true'), 6000),
  'the bin opens as a place, and says so');
ok(await until(async () => /binned|nothing in it/.test(await pg.textContent('#job-bin-note')), 6000),
  'a sentence at the top names it and counts what is in it');
ok(await until(async () => (await pg.textContent('#proj-list')).includes(STAMP), 8000),
  'the binned job is there to restore');
await pg.locator('#proj-list [data-back]').first().click();
ok(await until(async () => ((await pg.inputValue('#proj-title')) || '').includes(STAMP), 10000),
  'restoring opens the thing it brought back');
ok(await until(async () => pg.evaluate(() => document.querySelector('#btn-job-bin').getAttribute('aria-pressed') === 'false'), 8000),
  'restoring leaves the bin and opens what came back');
/* and the way out of the bin for good: bin it again, purge it */
await pg.locator('#proj-list .proj-row.on .kill').click({ force: true });
await pg.waitForTimeout(900);
await pg.click('#btn-job-bin');
await until(async () => pg.locator('#proj-list [data-purge]').count(), 6000);
await pg.locator('#proj-list [data-purge]').first().click();
ok(await until(async () => !(await pg.textContent('#proj-list')).includes(STAMP), 8000),
  'deleting for good takes it out of the bin');

ok(errors.length === 0, 'no console or page errors');
if (errors.length) console.log(errors.slice(0, 4).join('\n'));

await br.close();
console.log(`\nvd: ${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
