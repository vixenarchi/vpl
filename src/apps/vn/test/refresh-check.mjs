/* The tree is a live view: refresh it, and keep the badges honest.
 *
 * Reported after using vn with another person: a share that was changed elsewhere
 * stayed on screen until a manual page reload, and an owner's unshare left the
 * SHARED badge on the root row because the list signature did not include the
 * share state. The top bar now has a force-refresh button; a click away from the
 * tree, a window focus, or a tab becoming visible refreshes it quietly.
 *
 * Also checks the scrollbar on a long note: the main pane must show a real
 * scrollbar in Chrome, not the hidden overlay bar that made a long page look
 * like it had no way down.
 */
import { chromium } from 'playwright';
import { OWNER, GUEST } from './_account.mjs';

const BASE = process.env.BASE_URL || `http://127.0.0.1:${process.env.PORT || 8102}`;
let pass = 0, fail = 0;
const ok = (cond, what, got) => {
  if (cond) { pass++; console.log('  ok   ' + what); }
  else { fail++; console.log('  FAIL ' + what + (got === undefined ? '' : ' — ' + got)); }
};
const until = async (fn, ms = 10000, step = 150) => {
  const t0 = Date.now();
  for (;;) {
    try { if (await fn()) return true; } catch {}
    if (Date.now() - t0 > ms) return false;
    await new Promise((r) => setTimeout(r, step));
  }
};

const br = await chromium.launch();
const errors = [];
const watch = (p, tag) => {
  p.on('pageerror', (e) => errors.push(tag + ': ' + e.message));
  p.on('console', (m) => { if (m.type() === 'error') errors.push(tag + ': ' + m.text()); });
  return p;
};
async function login(page, who) {
  await page.goto(BASE, { waitUntil: 'networkidle' });
  await page.fill('#email', who.email);
  await page.fill('#pass', who.pass);
  await page.click('#btn-login');
  await page.waitForSelector('#app:not([hidden])', { timeout: 30000 });
  await page.waitForTimeout(1200);
}
const rowTitle = (page, title) => page.locator(`#list-items .li-title:text-is("${title}")`);
const badge = (page, title) => page.locator(`#list-items li:has(.li-title:text-is("${title}")) .share-badge`);

const op = watch(await (await br.newContext({ viewport: { width: 1400, height: 900 } })).newPage(), 'owner');
await login(op, OWNER);
/* clean up a previous interrupted run */
await op.evaluate(async () => {
  const db = await import('/lib/supabase.js');
  const all = await db.listNotes();
  const hits = all.filter((n) => /^refresh-(share|long|deep) /.test(n.title || ''));
  if (hits.length) await db.purgeNotes(hits.map((n) => n.id));
}).catch(() => {});

const stamp = Date.now();
const title = 'refresh-share ' + stamp;
const longTitle = 'refresh-long ' + stamp;
const deepRoot = 'refresh-deep root ' + stamp;
const deepChild = 'refresh-deep child ' + stamp;

const noteId = await op.evaluate(async ({ title, guest }) => {
  const db = await import('/lib/supabase.js');
  const n = await db.createNote({ title, body: 'a note for the refresh check' });
  await db.addEmailShare(n.id, guest, 'view', false);
  return n.id;
}, { title, guest: GUEST.email });

await op.reload({ waitUntil: 'networkidle' });
await op.waitForTimeout(1000);
ok(await until(async () => await badge(op, title).count() === 1, 8000),
  'the owner tree marks the shared note');

/* ── owner unshare: the SHARED badge goes without a reload ─────────── */
await op.goto(BASE + '/#/n/' + noteId, { waitUntil: 'networkidle' });
await op.waitForFunction((t) => document.getElementById('title').value === t, title, { timeout: 10000 });
await op.click('#btn-share');
await op.waitForSelector('#share[open]', { timeout: 5000 });
ok(await until(async () => (await op.locator('.share-person .share-remove').count()) === 1, 8000),
  'the owner dialog lists the person');
await op.locator('.share-person .share-remove').first().click();
ok(await until(async () => await badge(op, title).count() === 0, 8000),
  'unsharing clears the SHARED badge at once, no reload');
ok(!/shared/i.test(await op.textContent('#note-vis')),
  'the open note header is no longer marked shared');
await op.click('#share-close');

/* ── and the guest can force the tree to pick up a new share ───────── */
const gp = watch(await (await br.newContext({ viewport: { width: 1400, height: 900 } })).newPage(), 'guest');
await login(gp, GUEST);
ok(await until(async () => await rowTitle(gp, title).count() === 0, 8000),
  'the guest does not have the note before it is shared again');
ok(await gp.locator('#btn-refresh').count() === 1, 'the top bar has a refresh button');
ok(await gp.locator('#btn-refresh svg').count() === 1, 'the refresh button carries an icon');

/* owner shares again from the dialog */
await op.click('#btn-share');
await op.waitForSelector('#share[open]', { timeout: 5000 });
await op.fill('#share-email', GUEST.email);
await op.selectOption('#share-role', 'view');
await op.click('#share-add button[type="submit"]');
await op.waitForTimeout(1200);
await op.click('#share-close');
await gp.click('#btn-refresh');
ok(await until(async () => await rowTitle(gp, title).count() === 1, 10000),
  'the force-refresh button brings the new share into the guest tree');

/* ── owner unshares; a click away from the tree refreshes the guest ── */
await op.click('#btn-share');
await op.waitForSelector('#share[open]', { timeout: 5000 });
await op.locator('.share-person .share-remove').first().click();
await op.waitForTimeout(1000);
await op.click('#share-close');
await gp.waitForTimeout(2300);           // quiet refresh is throttled to 2 s
await gp.click('#main');
ok(await until(async () => await rowTitle(gp, title).count() === 0, 10000),
  'a click away from the tree removes a share that was taken back elsewhere');

/* ── the main pane shows a real scrollbar on a long note ───────────── */
const longId = await op.evaluate(async ({ title }) => {
  const db = await import('/lib/supabase.js');
  const body = Array.from({ length: 80 }, (_, i) => `## Section ${i + 1}\n\nThis paragraph is deliberately long so that the note is taller than the window and must scroll. `.repeat(2)).join('\n\n');
  const n = await db.createNote({ title, body });
  return n.id;
}, { title: longTitle });
await op.reload({ waitUntil: 'networkidle' });
await op.goto(BASE + '/#/n/' + longId, { waitUntil: 'networkidle' });
await op.waitForTimeout(1000);
const bar = await op.evaluate(() => {
  const m = document.getElementById('main');
  return { overflow: getComputedStyle(m).overflowY, sh: m.scrollHeight, ch: m.clientHeight, ow: m.offsetWidth, cw: m.clientWidth };
});
ok(bar.sh > bar.ch, 'the long note is taller than the window', `${bar.sh} > ${bar.ch}`);
ok(bar.ow - bar.cw > 0, 'the main pane reserves a visible scrollbar', `${bar.ow} -> ${bar.cw} (${bar.overflow})`);

/* ── a deep link to a shared child opens before shares arrive ──────── */
const deepIds = await op.evaluate(async ({ root, child, guest }) => {
  const db = await import('/lib/supabase.js');
  const r = await db.createNote({ title: root, body: 'root body' });
  const c = await db.createNote({ title: child, body: 'child body', parent_id: r.id });
  await db.addEmailShare(r.id, guest, 'edit', false);
  return { root: r.id, child: c.id };
}, { root: deepRoot, child: deepChild, guest: GUEST.email });
/* Delay only vn_shares, so the note pane paints while S.shares is still empty:
 * the race that hid the one button which could unshare a shared root. */
await gp.route('**/rest/v1/vn_shares*', async (route) => {
  await new Promise((r) => setTimeout(r, 1500));
  await route.continue();
});
await gp.goto(BASE + '/#/n/' + deepIds.child, { waitUntil: 'domcontentloaded' });
/* a new tab at that address is a full load: shares and the note race */
await gp.reload({ waitUntil: 'domcontentloaded' });
await gp.waitForFunction((t) => document.getElementById('title').value === t, deepChild, { timeout: 15000 });
ok(await until(async () => !(await gp.locator('#btn-share').isHidden()), 8000),
  'a deep-linked shared note gets its share/remove button when shares arrive');
await gp.click('#btn-share');
await gp.waitForSelector('#share[open]', { timeout: 5000 });
ok(await gp.evaluate(() => !document.getElementById('share-leave').hidden),
  'and the dialog offers to move it to the bin, not to re-share it');
await gp.click('#share-close');
await gp.unroute('**/rest/v1/vn_shares*');

/* ── VN-TITLE-01: a same-length rename reaches the tree, and refresh keeps it ── */
const renameA = 'refresh-title ' + stamp + ' AAAA';
const renameB = 'refresh-title ' + stamp + ' BBBB';
const renameId = await op.evaluate(async (t) => {
  const db = await import('/lib/supabase.js');
  const n = await db.createNote({ title: t, body: 'a title to rename' });
  return n.id;
}, renameA);
await op.goto(BASE + '/#/n/' + renameId, { waitUntil: 'networkidle' });
await op.waitForFunction((t) => document.getElementById('title').value === t, renameA, { timeout: 10000 });
/* the note was made behind the page's back by the test; bring it into the tree first */
await op.click('#btn-refresh');
let rowArrived = await until(async () => await rowTitle(op, renameA).count() === 1, 8000);
if (!rowArrived) {
  /* the note was made behind the page's back; a refresh pressed while the first
   * list answer is still in flight can be overwritten by it — press again */
  await op.click('#btn-refresh').catch(() => {});
  rowArrived = await until(async () => await rowTitle(op, renameA).count() === 1, 10000);
}
ok(rowArrived, 'the new note is in the tree before the rename');
await op.fill('#title', renameB);
ok(await until(async () => await rowTitle(op, renameB).count() === 1 && await rowTitle(op, renameA).count() === 0, 10000),
  'VN-TITLE-01 a same-length rename repaints the tree');
await op.waitForTimeout(1200);   // let the silent save land
await op.click('#btn-refresh');
ok(await until(async () => await rowTitle(op, renameB).count() === 1, 8000),
  'and the refresh button leaves the new title in the tree');
/* a refresh clicked while the title save is still debouncing must not put the
 * old server title back into the tree or the open note */
const renameC = 'refresh-title ' + stamp + ' CCCC';
await op.fill('#title', renameC);
await op.click('#btn-refresh');
await op.waitForTimeout(1500);
ok(await until(async () => await rowTitle(op, renameC).count() === 1 && (await op.inputValue('#title')) === renameC, 8000),
  'a refresh during the save debounce keeps the new title in the tree and the field');
await op.reload({ waitUntil: 'networkidle' });
ok(await until(async () => (await op.inputValue('#title')) === renameC, 10000),
  'the renamed title survives a reload');

/* cleanup */
await op.evaluate(async (ids) => {
  const db = await import('/lib/supabase.js');
  await db.purgeNotes(ids);
}, [noteId, longId, deepIds.child, deepIds.root, renameId]).catch(() => {});
ok(errors.length === 0, 'no page or console errors', errors.slice(0, 3).join(' | '));

await br.close();
console.log(`\nrefresh-check: ${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
