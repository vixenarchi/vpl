/* A shared project waits in your bin (rails of vi and vz).
 *
 *   APP=vi VI_URL=http://127.0.0.1:8100 node rail-share-bin.mjs
 *   APP=vz VZ_URL=http://127.0.0.1:8103 node rail-share-bin.mjs
 */
import { chromium } from 'playwright';
import { OWNER, GUEST } from './_account.mjs';

const APP = process.env.APP || 'vi';
const B = process.env[`${APP.toUpperCase()}_URL`] || (APP === 'vi' ? 'http://127.0.0.1:8100' : 'http://127.0.0.1:8103');
let pass = 0, fail = 0;
const ok = (cond, what, extra = '') => {
  if (cond) { pass++; console.log('  ok   ' + what); }
  else { fail++; console.log('  FAIL ' + what + (extra ? ' — ' + extra : '')); }
};
const until = async (fn, ms = 15000, step = 150) => {
  const t0 = Date.now();
  for (;;) {
    let v; try { v = await fn(); } catch { v = false; }
    if (v) return v;
    if (Date.now() - t0 > ms) return false;
    await new Promise((r) => setTimeout(r, step));
  }
};
async function login(page, who) {
  await page.goto(B, { waitUntil: 'networkidle' });
  if (await page.locator('#gate').isVisible()) {
    await page.fill('#email', who.email);
    await page.fill('#pass', who.pass);
    await page.click('#btn-login');
  }
  await page.waitForSelector('#app:not([hidden])', { timeout: 25000 });
  await page.waitForTimeout(800);
}
async function rowId(page, title) {
  return page.evaluate((t) => {
    const row = [...document.querySelectorAll('#proj-list .proj-row')]
      .find((r) => r.querySelector('.pick, .bin-row-name')?.textContent.trim() === t);
    return row?.dataset.id || '';
  }, title);
}
/* vz has no data-id on its rail rows; find by exact pick text instead. */
function rowLocator(page, title, bin = false) {
  return page.locator(`#proj-list .proj-row${bin ? '.bin-mode .proj-row, .proj-row' : ''}`)
    .filter({ has: page.locator('.pick, .bin-row-name', { hasText: new RegExp('^' + title.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '$') }) })
    .first();
}
async function hasRow(page, title) {
  return page.evaluate((t) => [...document.querySelectorAll('#proj-list .proj-row')]
    .some((r) => r.querySelector('.pick, .bin-row-name')?.textContent.trim() === t), title);
}
const br = await chromium.launch();
const errors = [];
const TITLE = `${APP}-rail-bin ${Date.now()}`;
const ownerCtx = await br.newContext({ viewport: { width: 1280, height: 900 } });
const guestCtx = await br.newContext({ viewport: { width: 1280, height: 900 } });
try {
  const op = await ownerCtx.newPage();
  op.on('pageerror', (e) => errors.push('owner: ' + e.message));
  await login(op, OWNER);
  const id = await op.evaluate(async ([title, email]) => {
    const db = await import('/lib/db.js');
    const p = await db.createProject(title);
    await db.shareWith(p.id, email, 'view');
    return p.id;
  }, [TITLE, GUEST.email]);
  ok(!!id, 'the owner has a project to share');

  const gp = await guestCtx.newPage();
  const dialogs = [];
  gp.on('pageerror', (e) => errors.push('guest: ' + e.message));
  gp.on('dialog', (d) => { dialogs.push(d.message()); d.accept(); });
  await login(gp, GUEST);
  ok(await until(async () => hasRow(gp, TITLE), 20000), 'the shared project is in the guest rail');
  await rowLocator(gp, TITLE).locator('.leave').click();
  ok(await until(async () => !(await hasRow(gp, TITLE)), 12000),
    'remove takes the shared project out of the live rail');
  const inBin = await gp.evaluate(async (title) => {
    const db = await import('/lib/db.js');
    const rows = await db.listProjects({ bin: true });
    const p = rows.find((x) => x.title === title);
    return !!p && !!p.binned_at;
  }, TITLE);
  ok(inBin, 'the grant waits in the guest\'s bin');

  await gp.click('#btn-job-bin');
  ok(await until(async () => hasRow(gp, TITLE), 12000), 'the bin shows the shared row');
  const binRow = rowLocator(gp, TITLE, true);
  ok((await binRow.locator('.shared-mark').count()) === 1, 'the bin row says shared');
  ok((await binRow.locator('.row-restore').count()) === 1 && (await binRow.locator('.kill').count()) === 1,
    'and offers restore and ✕');
  await binRow.locator('.row-restore').click();
  ok(await until(async () => {
    const r = await gp.evaluate(async (title) => {
      const db = await import('/lib/db.js');
      const bin = await db.listProjects({ bin: true });
      const live = await db.listProjects();
      return { bin: bin.some((p) => p.title === title), live: live.some((p) => p.title === title) };
    }, TITLE);
    return !r.bin && r.live;
  }, 15000), 'restore brings it back out of the bin');
  ok(await until(async () => {
    const rows = await gp.evaluate(async (tid) => {
      const db = await import('/lib/db.js');
      return db.listShares(tid);
    }, id);
    return !rows.find((s) => s.email)?.binned_at;
  }, 12000), 'and clears binned_at on the grant');

  await rowLocator(gp, TITLE).locator('.leave').click();
  ok(await until(async () => !(await hasRow(gp, TITLE)), 12000), 'remove again to the bin');
  await gp.click('#btn-job-bin');
  await until(async () => hasRow(gp, TITLE), 12000);
  await rowLocator(gp, TITLE, true).locator('.kill').click();
  ok(await until(async () => dialogs.some((m) => /stays theirs/i.test(m)), 8000),
    '✕ from the bin asks and says it stays theirs', dialogs.slice(-2).join(' | '));
  ok(await until(async () => !(await hasRow(gp, TITLE)), 12000),
    'and removes the shared row from the bin for good');

  const ownerSide = await op.evaluate(async ([tid, email]) => {
    const db = await import('/lib/db.js');
    const live = await db.listProjects();
    const shares = await db.listShares(tid);
    return {
      ownerStill: live.some((p) => p.id === tid),
      grantGone: !shares.some((s) => s.email && s.email.toLowerCase() === email.toLowerCase()),
    };
  }, [id, GUEST.email]);
  ok(ownerSide.ownerStill, 'the owner still has the project — removing the link is not deleting');
  ok(ownerSide.grantGone, 'and the guest\'s grant is gone for good');
  ok(!(await hasRow(gp, TITLE)), 'and the guest no longer has it in the rail');
  await op.evaluate(async (tid) => {
    const db = await import('/lib/db.js');
    await db.deleteProject(tid);
  }, id);
  ok(errors.length === 0, 'no page errors', errors.slice(0, 3).join(' | '));
} finally {
  await ownerCtx.close().catch(() => {});
  await guestCtx.close().catch(() => {});
  await br.close();
}
console.log(`\nrail-share-bin (${APP}): ${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
