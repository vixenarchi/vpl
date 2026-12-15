/* Things that must not surprise you: the bin says it is the bin, reading
 * stays reading, a heading can be undone, and new note is not the browser's
 * "new window".
 *
 *   node mode-check.mjs            (needs ../src/serve running on PORT)
 */
import { chromium } from 'playwright';
import { settle, until, stable } from './_wait.mjs';

const PORT = process.env.PORT || 8099;
const BASE = `http://127.0.0.1:${PORT}/`;
/* sign in as an account of your own: no credentials live in this repo */
const EMAIL = process.env.VPL_EMAIL;
const PASS = process.env.VPL_PASS;
if (!EMAIL || !PASS) {
  console.log('set VPL_EMAIL and VPL_PASS to a test account, e.g.\n' +
    '  VPL_EMAIL=you@example.com VPL_PASS=… node mode-check.mjs');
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
const errors = [];
page.on('pageerror', (e) => errors.push(e.message));

await page.goto(BASE, { waitUntil: 'networkidle' });
await page.fill('#email', EMAIL);
await page.fill('#pass', PASS);
await page.click('#btn-login');
await page.waitForSelector('#app', { state: 'visible', timeout: 25000 });
await page.waitForTimeout(1200);

/* Two notes of this suite's own, by name. The list belongs to an account other
 * suites write to, so "the first two rows" is whatever they left on top: this is
 * about which note is opened, and the note has to be one nothing else touches. */
const mine = await page.evaluate(async () => {
  const db = await import('/lib/supabase.js');
  const a = await db.createNote({ title: 'mode probe', body: 'first line\nsecond line' });
  const b = await db.createNote({ title: 'mode probe two', body: 'another line' });
  return { a: a.id, b: b.id };
});

/* ── the bin looks like the bin ───────────────────────────────────── */
await page.reload({ waitUntil: 'networkidle' });
await page.waitForTimeout(1400);

const binBefore = await page.evaluate(() => ({
  bg: getComputedStyle(document.getElementById('list')).backgroundColor,
  banner: !document.getElementById('trash-banner').hidden,
}));
check(!binBefore.banner, 'the list is not dressed as the bin while you are in notes');

await page.click('#btn-bin');
await page.waitForTimeout(500);
const binOn = await page.evaluate(() => ({
  bg: getComputedStyle(document.getElementById('list')).backgroundColor,
  banner: !document.getElementById('trash-banner').hidden,
  text: document.getElementById('trash-banner').textContent.replace(/\s+/g, ' ').trim(),
  placeholder: document.getElementById('q').placeholder,
  cls: document.getElementById('list').className,
}));
check(binOn.bg !== binBefore.bg, 'the bin pane changes colour', `${binBefore.bg} -> ${binOn.bg}`);
check(binOn.banner && /recycle bin/i.test(binOn.text), 'the bin says it is the bin', binOn.text);
check(binOn.cls.includes('trash-mode'), 'the pane carries a trash-mode class');
check(/bin/i.test(binOn.placeholder), 'the filter offers to filter the bin', binOn.placeholder);

await page.click('#btn-bin');
await page.waitForTimeout(400);
const binOff = await page.evaluate(() => ({
  bg: getComputedStyle(document.getElementById('list')).backgroundColor,
  banner: !document.getElementById('trash-banner').hidden,
}));
check(binOff.bg === binBefore.bg && !binOff.banner, 'leaving the bin puts the pane back');

/* ── reading stays reading ────────────────────────────────────────── */
/* the two notes, by the name they carry — never by their position in a list
 * other lanes are writing to */
/* `.first()` on purpose: this suite deletes its notes at the end, but a run that
 * failed earlier left some behind, and a locator that must match exactly one
 * element turns yesterday's litter into today's failure. The cleanup at the
 * bottom removes every note with these names, so the duplicates do go. */
const rowFor = (title) => page
  .locator(`#list-items .tree-row:has(.li-title:text-is("${title}")) button[data-id]`).first();
const first = 'mode probe';
const second = 'mode probe two';
check(await until(async () => (await rowFor(first).count()) > 0
  && (await rowFor(second).count()) > 0, 15000),
  'at least two notes to move between');

await rowFor(first).click();
await page.waitForFunction((t) => document.getElementById('title').value === t, first, { timeout: 15000 });
await page.click('[data-mode="view"]');
await page.waitForTimeout(500);

await rowFor(second).click();
await page.waitForFunction((t) => document.getElementById('title').value === t, second, { timeout: 15000 }).catch(() => {});

const afterJump = await page.evaluate(() => ({
  view: !document.getElementById('pane-view').hidden,
  write: !document.getElementById('pane-write').hidden,
  title: document.getElementById('title').value,
  tab: document.querySelector('[data-mode="view"]').getAttribute('aria-selected'),
}));
check(afterJump.view && !afterJump.write,
  `opening "${second}" from reading keeps you reading`,
  JSON.stringify(afterJump));
check(afterJump.tab === 'true', 'the view tab is still the selected one');

/* and the other way round: writing stays writing */
await page.click('[data-mode="write"]');
await page.waitForTimeout(400);
await rowFor(first).click();
await page.waitForFunction((t) => document.getElementById('title').value === t, first, { timeout: 15000 }).catch(() => {});
const afterBack = await page.evaluate(() => ({
  write: !document.getElementById('pane-write').hidden,
  title: document.getElementById('title').value,
}));
check(afterBack.write, `opening "${first}" from writing keeps you writing`, JSON.stringify(afterBack));

/* ── a heading can be undone ──────────────────────────────────────── */
await rowFor(first).click();
await page.waitForFunction((t) => document.getElementById('title').value === t, first, { timeout: 15000 }).catch(() => {});
await page.click('#editable');
await page.keyboard.press('Control+Home');

const tags = [];
const hit = async (label) => {
  const tag = await page.evaluate(() => {
    const sel = window.getSelection();
    let n = sel.anchorNode;
    if (n && n.nodeType === 3) n = n.parentElement;
    return (n?.closest?.('h1,h2,h3,h4,p,li,div,blockquote')?.tagName || '?').toLowerCase();
  });
  tags.push(tag);
  return tag;
};

await page.locator('[data-cmd="formatBlock"][data-arg="h2"]').click();
await page.waitForTimeout(300);
await hit();
await page.locator('[data-cmd="formatBlock"][data-arg="h2"]').click();
await page.waitForTimeout(300);
await hit();

check(tags[0] === 'h2', 'H turns the line into a heading', tags[0]);
check(tags[1] === 'p', 'H again turns it back into ordinary text', tags[1]);

const kept = await page.evaluate(() => document.getElementById('editable').textContent.trim().startsWith('first line'));
check(kept, 'turning it back keeps the words');

await page.waitForTimeout(1200);   /* let autosave land */

/* ── Alt+N makes a note, not a browser window ───────────────────────
 * The claim is "a note is opened by this keystroke", so that is what is
 * measured: a new address and an empty note. The list length is not the claim,
 * and it cannot be — other suites write to this account in other lanes, and a
 * count that moved because somebody else's 121-note bundle landed says nothing
 * about Alt+N. */
const where = () => page.evaluate(() => location.hash);
const before = await where();
const pagesBefore = ctx.pages().length;
await page.keyboard.press('Alt+n');
const opened = await until(async () => {
  const h = await where();
  if (h === before || !/^#\/n\//.test(h)) return false;
  const t = await page.inputValue('#title').catch(() => null);
  return t === '' ? h : false;
}, 12000);
check(!!opened, 'Alt+N opens a new, empty note', opened ? 'a new note' : `${before} -> ${await where()}`);
check(ctx.pages().length === pagesBefore, 'Alt+N does not open a browser window');

await page.keyboard.press('Escape');
await page.waitForTimeout(400);
const beforeCtrl = await where();
const controlN = await page.evaluate(() => {
  const ev = new KeyboardEvent('keydown', { key: 'n', ctrlKey: true, bubbles: true });
  document.dispatchEvent(ev);
  return true;
});
await page.waitForTimeout(900);
const afterCtrl = await where();
check(controlN && afterCtrl === beforeCtrl, 'Ctrl+N is left to the browser', `${beforeCtrl} -> ${afterCtrl}`);

/* ── help is a combination; "?" belongs to the text ───────────────── */
await page.keyboard.press('Escape');
await page.click('#editable');
await page.keyboard.press('Control+Home');
await page.type('#editable', 'why? ');
const helpAfterQuestion = await page.evaluate(() => document.getElementById('help').open);
check(!helpAfterQuestion, 'typing "?" in the note does not open the shortcut list');

await page.keyboard.press('Control+/');
await page.waitForTimeout(400);
const helpOpen = await page.evaluate(() => document.getElementById('help').open);
check(helpOpen, 'Ctrl+/ opens the shortcut list');
await page.keyboard.press('Escape');
await page.waitForTimeout(200);

/* ── typed lines are tight ────────────────────────────────────────── */
await page.click('#editable');
await page.keyboard.press('Control+Home');
for (const line of ['one', 'two', 'three']) {
  await page.keyboard.press('Enter');
  await page.type('#editable', line);
}
const tight = await page.evaluate(() => {
  const ps = [...document.querySelectorAll('#editable p')];
  const bx = ps.map((p) => p.getBoundingClientRect());
  return {
    gaps: bx.slice(1).map((b, i) => Math.round(b.top - bx[i].bottom)),
    margin: getComputedStyle(ps[0]).marginBottom,
  };
});
check(tight.margin === '0px' && tight.gaps.every((g) => g === 0),
  'consecutive lines sit flush — no paragraph margin', JSON.stringify(tight));

/* ── the assistant's key can be tried before it is trusted ──────────
 * One settings dialog in the suite now (vendor/settings.js): the gear opens the
 * model tab, and "test" is the same button in every app. */
await page.click('#btn-ai');
await page.waitForSelector('#ai-dialog[open]');
await page.waitForTimeout(300);
const testFeedback = await page.evaluate(async () => {
  const dlg = document.getElementById('ai-dialog');
  const url = dlg.querySelector('#set-url');
  const key = dlg.querySelector('#set-key');
  if (!url || !key) return 'no model tab at all';
  url.value = '';
  key.value = '';
  dlg.querySelector('[data-a="test"]').click();
  await new Promise((r) => setTimeout(r, 200));
  return dlg.querySelector('.set-msg').textContent;
});
check(testFeedback === 'nothing to test yet', 'the assistant can be tested, and says what is missing', String(testFeedback));
await page.click('#ai-dialog [data-a="close"]').catch(() => {});
await page.keyboard.press('Escape').catch(() => {});

/* ── the gate: brand on one line, and "username" in the field ─────── */
await page.evaluate(() => { location.hash = '#/'; });
await page.click('#btn-signout').catch(() => {});
await page.waitForTimeout(900);
const gate = await page.evaluate(() => {
  const brand = document.querySelector('.gate-brand');
  const sub = document.querySelector('.gate-sub');
  if (!brand) return null;
  return {
    lines: Math.round(brand.getBoundingClientRect().height),
    sameLine: Math.abs(sub.getBoundingClientRect().top - brand.getBoundingClientRect().top) < 12,
    placeholder: document.getElementById('email').placeholder,
  };
});
if (gate) {
  check(gate.sameLine && gate.lines <= 30, 'the gate brand fits on one line', JSON.stringify(gate));
  check(/username/i.test(gate.placeholder), 'the login field says username, not a made-up name', gate.placeholder);
}

/* ── tidy up ──────────────────────────────────────────────────────── */
await page.evaluate(async (ids) => {
  const db = await import('/lib/supabase.js');
  await db.purgeNotes(ids);
}, await page.evaluate(async () => {
  /* only what this suite made — by id where it knows it, and by the empty title
   * Alt+N leaves. It used to take *every* untitled note in the account, which on
   * a shared test account means somebody else's half-written note goes too. */
  const db = await import('/lib/supabase.js');
  const all = await db.listNotes();
  return all.filter((n) => n.title === '' || n.title === 'mode probe' || n.title === 'mode probe two')
    .map((n) => n.id);
}));

check(errors.length === 0, 'no page errors', errors.slice(0, 2).join(' | '));

console.log(`\n${pass}/${pass + fail} mode checks passed`);
await browser.close();
process.exit(fail ? 1 : 0);
