/* va — architecture check. A job, its pile, a mocked model that answers with a
 * box list, a shared link and a phone. Leaves nothing behind.
 *
 *   node va-check.mjs                        # http://127.0.0.1:8107
 *   VA_URL=https://va.terg.hr node va-check.mjs
 */
import { chromium } from 'playwright';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { OWNER, GUEST } from './_account.mjs';

const B = process.env.VA_URL || 'http://127.0.0.1:8107';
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

const ANSWER = `The system is one notes app for one person: the person writes in a browser,
the page is static, and every row lives in Supabase. Nothing else crosses the
boundary.

\`\`\`yaml
boxes:
  - id: person
    label: Person
    kind: person
    host: ""
    note: [no address] the one user
  - id: vn
    label: vn
    kind: external
    host: vn.terg.hr
    note: the notes app itself
arrows:
  - from: person
    to: vn
    label: https
\`\`\`

## What I checked
- the brief in the pile

## What I did not check
- whether the page talks to Supabase directly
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
 * The new job is a row created over the network. A leftover "untitled job"
 * from an interrupted run already carries that name, so waiting for the title
 * says nothing and can pass on the old job: the title was then typed into a job
 * that the new one replaced a moment later, and everything after — the link,
 * the guest, the bin — was about a job nobody had named. Wait for the rail to
 * grow, and for the desk to be showing the row that made it grow. */
const railBefore = await pg.locator('#proj-list .proj-row').count();
if (await pg.locator('#welcome').isVisible()) await pg.click('#btn-first');
else await pg.click('#btn-new');
/* "at least one more", not "exactly one more": the boot's own repaint can land
 * in the same breath as the click's, and counting the difference turns that
 * into a failure about the number rather than about the job. */
ok(await until(async () => (await pg.locator('#proj-list .proj-row').count()) >= railBefore + 1
  && (await pg.inputValue('#proj-title')) === 'untitled job'
  /* the rail row appears before openJob finishes; its focus on #proj-title is
   * the signal that the new job replaced the old one on the desk */
  && (await pg.evaluate(() => document.activeElement?.id === 'proj-title')), 25000),
  'a new job opens, and it is the new one');
await pg.fill('#proj-title', 'va-check ' + STAMP);
/* The title saves itself on a debounce. A fixed pause is not the round trip:
 * under a loaded gate the write landed after the reload below, the job came
 * back as "untitled job", and every later check was asking about a nameless
 * job. The rail row is repainted from the saved row, so waiting for it is
 * waiting for the write. */
await until(async () => (await pg.textContent('#proj-list')).includes('va-check ' + STAMP), 20000);
ok((await pg.textContent('#proj-meta')).includes('0 inputs'), 'a new job has no inputs');
ok(await pg.locator('#out-none').isVisible(), 'the output pane says what will happen here');
ok((await pg.inputValue('#proj-title')).includes('va-check'), 'the job has a name');

/* ── one input pasted ───────────────────────────────────────────── */
await pg.click('#btn-add-text');
await pg.waitForSelector('#art-dialog[open]');
await pg.fill('#art-title', 'brief ' + STAMP);
await pg.fill('#art-text', 'One notes app for one person: a static page, Supabase for accounts and rows, no other moving parts. Address vn.terg.hr.');
await pg.click('#art-save');
await until(async () => (await pg.locator('#artifacts .art').count()) === 1);
ok((await pg.locator('#artifacts .art').count()) === 1, 'the pasted input is on the pile');
ok((await pg.textContent('#artifacts .line')).includes('words'), 'it reports how much there is to read');
ok((await pg.textContent('#proj-meta')).includes('1 input'), 'the meta line counts one input');

/* ── one file, and its text ─────────────────────────────────────── */
const dir = mkdtempSync(join(tmpdir(), 'va-'));
const txt = join(dir, 'uslovi.txt');
writeFileSync(txt, 'Inventory: api on 10.0.0.5:8080, postgres at 10.0.0.6:5432, no digest pinning.');
await pg.setInputFiles('#file-input', txt);
ok(await until(async () => (await pg.locator('#artifacts .art').count()) === 2), 'a file becomes a second input');
await pg.locator('#artifacts .name').nth(1).click();
await pg.waitForSelector('#art-dialog[open]');
ok((await pg.inputValue('#art-text')).includes('postgres at 10.0.0.6'), 'the text was taken out of the file');
ok((await pg.textContent('#art-file')).includes('uslovi.txt'), 'the original is named, and kept');
await pg.click('#art-x2');

/* ── the template is a decision and it persists ─────────────────── */
await pg.selectOption('#template', 'overview');
ok(await until(async () => (await pg.textContent('#template-about')).includes('components inside')),
  'the template explains itself in words');
/* the template is a row too, and it is written on change: the reload must wait
 * for the write, not for an eighth of a second. The rail's own db module is the
 * honest witness — it reads the row back the way the page will. */
ok(await until(() => pg.evaluate(async (t) => {
  const db = await import('/lib/db.js');
  const rows = await db.listProjects();
  return rows.some((r) => r.title === t && r.template === 'overview');
}, 'va-check ' + STAMP), 20000), "the template is written to the job's row");
await pg.reload({ waitUntil: 'networkidle' });
ok(await until(async () => (await pg.inputValue('#template')) === 'overview', 20000),
  'the template survives a reload');
await pg.selectOption('#template', 'context');
await pg.waitForTimeout(700);

/* ── what to make: the list says something, and it is yours to edit ──
 * The picker asked each template for `label`, which the four never carried —
 * every option rendered empty. And the four were the only choices: a template
 * is a name and a prompt, so a person writes their own and removes it. */
const opts = await pg.$$eval('#template option', (els) => els.map((e) => e.textContent.trim()));
ok(opts.length === 4 && opts.every((t) => t.length > 0) && opts.includes('context') && opts.includes('overview'),
  'what to make lists the four templates in words, not empty rows', JSON.stringify(opts));
ok(await pg.locator('#tpl-del').isHidden(), 'a built-in template carries no delete — it is code, not a row');

await pg.click('#tpl-add');
await pg.waitForSelector('#tpl-dialog[open]');
await pg.fill('#tpl-name', 'risk list ' + STAMP);
await pg.fill('#tpl-about', 'every risk in the inputs, one line each');
await pg.fill('#tpl-task', 'List every risk you can find in the inputs, one per line, with who owns it.');
await pg.fill('#tpl-shape', 'One bullet per risk: what, who, when it hurts.');
await pg.click('#tpl-save');
ok(await until(async () => (await pg.locator('#template option').count()) === 5
  && (await pg.textContent('#template-about')).includes('every risk')),
  'a template you write lands in the list and becomes this job\'s choice');
const tplId = await pg.inputValue('#template');
ok(await until(() => pg.evaluate(async ([id, name]) => {
  const db = await import('/lib/db.js');
  const rows = await db.listTemplates();
  const r = rows.find((x) => x.id === id);
  return !!r && r.name === name && /one per line/.test(r.task) && /one bullet/i.test(r.shape);
}, [tplId, 'risk list ' + STAMP]), 20000), 'and the prompt, the shape and the name are a row on the account');
ok(await pg.locator('#tpl-del').isVisible(), 'your own template carries the delete beside the picker');

await pg.click('#tpl-del');
ok(await until(async () => (await pg.locator('#template option').count()) === 4
  && (await pg.inputValue('#template')) === 'context'),
  'deleting it takes it off the list and puts the job back on context');
ok(await pg.evaluate(async (id) => {
  const db = await import('/lib/db.js');
  const rows = await db.listTemplates();
  const r = rows.find((x) => x.id === id);
  return !r || !!r.deleted_at;
}, tplId), 'the row is dated, not lost — a job that used it still has its name');
await pg.waitForTimeout(500);

/* ── generate, with the model mocked at the shared door ─────────── */
await pg.click('#btn-generate');
ok(await until(async () => (await pg.locator('#out-body').isVisible())), 'the document appears on the desk');
ok((await pg.inputValue('#out-body')).includes('boxes:'), 'the answer carries the box list the template asked for');
ok((await pg.textContent('#gen-msg')).includes('read it'), 'the app says it is a draft to read');
ok(lastUser.includes('brief ' + STAMP) && lastUser.includes('Inventory:'), 'every input was sent to the model');
ok(lastUser.includes('system context'), 'the template reached the model as a task');
/* A-1: with an address in the example shape the model invented hostnames
 * (person.example.com:1234, db.example.com:1432) and the drawing showed them
 * as facts. The shape now says a host is copied from the inputs or left empty. */
ok(/Never invent a hostname/.test(lastUser) && /host: ""/.test(lastUser),
  'A-1 the shape says a host is copied from the inputs, never invented');
ok(!/host: api\.example\.hr/.test(lastUser), 'A-1 and the example no longer carries a made-up address');

/* ── notes change the next answer ───────────────────────────────── */
await pg.fill('#notes', 'no invented addresses — say what is missing');
await pg.click('#btn-generate');
ok(await until(async () => (await pg.locator('#out-versions option').count()) === 2), 'a second answer keeps the first as a version');
ok(lastUser.includes('no invented addresses'), 'the notes were sent with the inputs');
ok(await pg.locator('#out-versions').isVisible(), 'earlier versions are one pick away');
await pg.selectOption('#out-versions', { index: 1 });
await pg.waitForTimeout(300);
await pg.selectOption('#out-versions', { index: 0 });
await pg.waitForTimeout(300);

/* ── the person's edit is what is kept ──────────────────────────── */
const edited = (await pg.inputValue('#out-body')).replace('## What I checked', '## What I checked (by hand)');
await pg.fill('#out-body', edited + '\n\n— pregledao ' + STAMP);
await pg.waitForTimeout(1100);
await pg.reload({ waitUntil: 'networkidle' });
await pg.waitForTimeout(1600);
ok((await pg.inputValue('#out-body')).includes('pregledao ' + STAMP), 'the edit is saved without a button');
ok((await pg.inputValue('#out-body')).includes('by hand'), 'and the changed heading stayed changed');

/* ── copy, print plumbing ───────────────────────────────────────── */
await pg.click('#btn-copy');
await pg.waitForTimeout(200);
const clip = await pg.evaluate(() => navigator.clipboard.readText());
ok(clip.includes('pregledao ' + STAMP), 'copy puts the answer on the clipboard');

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
await gp.waitForTimeout(1200);
const gtitle = await gp.inputValue('#proj-title');
const gbody = await gp.inputValue('#out-body');
if (!gtitle.includes('va-check') || !gbody.includes(STAMP)) console.log('  guest saw:', JSON.stringify(gtitle), JSON.stringify(gbody.slice(0, 60)));
ok(gtitle.includes('va-check ' + STAMP), 'a guest sees the job');
ok(await gp.locator('#guest-banner').isVisible(), 'and is told it is shared');
ok((await gp.inputValue('#out-body')).includes('pregledao ' + STAMP), 'the guest reads the document');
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
/* the copy opens as soon as it exists; its document is fetched after that, so
 * reading the body at the moment the title changes reads an empty field */
const carried = await until(async () => (await gp.inputValue('#out-body')).includes('pregledao ' + STAMP), 15000);
ok(carried, 'the copy carries the document');

/* The copy writes every version in one statement. If it does not carry each
 * version's own timestamp they all land on the same instant, and "the newest
 * document" stops being a fact — the desk opens whichever row the database
 * hands back first. That is what `va_read_share` dropping `created_at` did, and
 * it stayed invisible while a tie was broken by storage order. Two versions with
 * one timestamp is the whole bug, so it is asserted directly. */
const copyTimes = await gp.evaluate(async () => {
  const db = await import('/lib/db.js');
  const ps = await db.listProjects();
  const outs = await db.listOutputs(ps[0].id);
  return { n: outs.length, times: [...new Set(outs.map((o) => o.created_at))].length };
});
ok(copyTimes.n >= 2 ? copyTimes.times === copyTimes.n : true,
  'and each version of it keeps its own time', JSON.stringify(copyTimes));

await gp.click('#proj-list .proj-row.on .kill');
await gp.waitForTimeout(1200);
ok(await until(async () => !(await gp.textContent('#proj-list')).includes('(copy)')), 'the guest tidies up after themselves');
ok((await gp.textContent('#proj-list')).includes('va-check ' + STAMP), 'the shared job stays in the guest list, without a delete');

/* ── a phone: one column, nothing sideways ──────────────────────── */
await pg.setViewportSize({ width: 390, height: 844 });
await pg.waitForTimeout(500);
const wide = await pg.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
ok(wide === 0, 'a phone does not scroll sideways (' + wide + ' px)');
await pg.screenshot({ path: '/home/vergovic/vixen/src/.shots/va-phone.png', fullPage: false });
const cols = await pg.evaluate(() => getComputedStyle(document.querySelector('.work')).gridTemplateColumns);
ok(!/\d+px \d+px/.test(cols), 'inputs and output sit one under the other');
await pg.setViewportSize({ width: 1400, height: 950 });
await pg.waitForTimeout(400);
await pg.screenshot({ path: '/home/vergovic/vixen/src/.shots/va-desktop.png', fullPage: false });

/* ── tidy: the owner's job goes, and so does the guest's ────────── *
 * The viewport just changed, so the rail has been re-laid out and the row's ✕
 * may not be where it was a moment ago. Wait for the row that is actually open
 * to be in the list before pressing its ✕. */
const openRow = pg.locator('#proj-list .proj-row.on');
ok(await until(async () => (await openRow.count()) === 1
  && (await openRow.textContent()).includes(STAMP), 10000), 'the open job is the one in the rail');
await openRow.locator('.kill').click();
ok(await until(async () => !(await pg.textContent('#proj-list')).includes('va-check ' + STAMP), 15000), 'the job is deleted');

/* ✕ must not be final: the job goes to the bin in the rail, comes back, and
 * only a second, named question ends it. */
ok(await until(async () => ((await pg.textContent('#job-bin-count')) || '').trim().length > 0, 8000),
  '✕ puts the job in the bin in the rail, and the button counts it');
await pg.click('#btn-job-bin');
ok(await until(async () => pg.evaluate(() => document.querySelector('#btn-job-bin').getAttribute('aria-pressed') === 'true'), 6000),
  'the bin opens as a place, and says so');
ok(await until(async () => /binned|nothing in it/.test(await pg.textContent('#job-bin-note')), 6000),
  'a sentence at the top names it and counts what is in it');
ok(await until(async () => (await pg.textContent('#proj-list')).includes(STAMP), 15000),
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
console.log(`\nva: ${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
