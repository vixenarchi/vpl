/* A shared job can wait in your bin (desk apps: vd, vc, va).
 *
 *   VD_URL=http://127.0.0.1:8104 node desk-share-bin.mjs
 *
 * The shared route is the desk shell's: remove puts the grant in the addressee's
 * bin, restore brings it back, and ✕ from the bin removes only that addressee's
 * link — the owner's job stays. Checked through the real screen (renderDesk).
 */
import { chromium } from 'playwright';
import { OWNER, GUEST } from './_account.mjs';

const B = process.env.VD_URL || 'http://127.0.0.1:8104';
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

const br = await chromium.launch();
const errors = [];
const TITLE = 'desk-bin ' + Date.now();
let ownerCtx, guestCtx;

try {
  ownerCtx = await br.newContext({ viewport: { width: 1280, height: 900 } });
  const op = await ownerCtx.newPage();
  op.on('pageerror', (e) => errors.push('owner: ' + e.message));
  await login(op, OWNER);
  const guestEmail = GUEST.email;
  const made = await op.evaluate(async ([title, email]) => {
    const db = await import('/lib/db.js');
    const p = await db.createProject(title);
    const s = await db.shareWith(p.id, email, 'view');
    return { id: p.id, shared: !!s };
  }, [TITLE, guestEmail]);
  const id = made.id;
  ok(!!id && made.shared, 'the owner has a job to share, addressed to the guest');

  guestCtx = await br.newContext({ viewport: { width: 1280, height: 900 } });
  const gp = await guestCtx.newPage();
  const dialogs = [];
  gp.on('pageerror', (e) => errors.push('guest: ' + e.message));
  gp.on('dialog', (d) => { dialogs.push(d.message()); d.accept(); });
  await login(gp, GUEST);

  ok(await until(async () => !!(await rowId(gp, TITLE)), 20000),
    'the shared job is in the guest rail');
  let row = await rowId(gp, TITLE);
  await gp.locator(`#proj-list .proj-row[data-id="${row}"] .leave`).click();
  ok(await until(async () => !(await rowId(gp, TITLE)), 12000),
    'remove takes the shared job out of the live rail');
  const inBin = await gp.evaluate(async (title) => {
    const db = await import('/lib/db.js');
    const rows = await db.listProjects({ bin: true });
    const p = rows.find((x) => x.title === title);
    return p ? { found: true, binned: !!p.binned_at, shared: p.user_id !== null } : { found: false };
  }, TITLE);
  ok(inBin.found && inBin.binned, 'the grant waits in the guest\'s bin', JSON.stringify(inBin));

  await gp.click('#btn-job-bin');
  row = await until(async () => rowId(gp, TITLE), 12000);
  ok(!!row, 'the bin shows the shared row');
  const binRow = gp.locator(`#proj-list .proj-row.bin-row[data-id="${row}"]`);
  ok((await binRow.locator('.shared-mark').count()) === 1, 'the bin row says shared');
  ok((await binRow.locator('[data-back]').count()) === 1 && (await binRow.locator('[data-purge]').count()) === 1,
    'and offers restore and ✕');
  await binRow.locator('[data-back]').click();
  ok(await until(async () => {
    const r = await gp.evaluate(async (title) => {
      const db = await import('/lib/db.js');
      const bin = await db.listProjects({ bin: true });
      const live = await db.listProjects();
      return { bin: bin.some((p) => p.title === title), live: live.some((p) => p.title === title) };
    }, TITLE);
    return !r.bin && r.live;
  }, 15000), 'restore takes it out of the bin and back into the live rail');
  ok(await until(async () => {
    const r = await gp.evaluate(async (tid) => {
      const db = await import('/lib/db.js');
      return (await db.listShares(tid)).find((s) => s.email) || null;
    }, id);
    return !r?.binned_at;
  }, 12000), 'and clears binned_at on the grant');

  row = await rowId(gp, TITLE);
  await gp.locator(`#proj-list .proj-row[data-id="${row}"] .leave`).click();
  ok(await until(async () => !(await rowId(gp, TITLE)), 12000), 'remove again to the bin');
  await gp.click('#btn-job-bin');
  row = await until(async () => rowId(gp, TITLE), 12000);
  await gp.locator(`#proj-list .proj-row.bin-row[data-id="${row}"] [data-purge]`).click();
  ok(await until(async () => dialogs.some((m) => /stays theirs/i.test(m)), 8000),
    '✕ from the bin asks and says it stays theirs', dialogs.slice(-2).join(' | '));
  ok(await until(async () => !(await rowId(gp, TITLE)), 12000),
    'and removes the shared row from the bin for good');

  const ownerSide = await op.evaluate(async ([tid, email]) => {
    const db = await import('/lib/db.js');
    const live = await db.listProjects();
    const shares = await db.listShares(tid);
    return {
      ownerStill: live.some((p) => p.id === tid),
      grantGone: !shares.some((s) => s.email && s.email.toLowerCase() === email.toLowerCase()),
    };
  }, [id, guestEmail]);
  ok(ownerSide.ownerStill, 'the owner still has the job — removing the link is not deleting');
  ok(ownerSide.grantGone, 'and the guest\'s grant is gone for good');

  const guestLive = await gp.evaluate(async (title) => {
    const db = await import('/lib/db.js');
    return (await db.listProjects()).some((p) => p.title === title);
  }, TITLE);
  ok(guestLive === false, 'the guest can no longer see it');

  /* tidy: the owner deletes the test job */
  await op.evaluate(async (tid) => {
    const db = await import('/lib/db.js');
    await db.deleteProject(tid);
  }, id);
  ok(errors.length === 0, 'no page errors', errors.slice(0, 3).join(' | '));
} finally {
  await ownerCtx?.close().catch(() => {});
  await guestCtx?.close().catch(() => {});
  await br.close();
}
console.log(`\ndesk-share-bin: ${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
