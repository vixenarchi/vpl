/* vr — one document, two people.
 *
 *   VR_URL=http://127.0.0.1:8101 node vr-share.mjs
 *
 * A public link (read-only, no account) and a personal grant (may write text,
 * never decides). The last check is the important one: it asks the database
 * directly, because a rule that only lives in the screen is a wish.
 */
import { chromium } from 'playwright';
import { readFileSync } from 'node:fs';
import { OWNER, GUEST } from './_account.mjs';

const B = process.env.VR_URL || 'http://127.0.0.1:8101';
const cfg = readFileSync(new URL('../../vr/config.local.js', import.meta.url), 'utf8');
const URL_ = /url:\s*'([^']+)'/.exec(cfg)[1];
const KEY = /anon:\s*'([^']+)'/.exec(cfg)[1];

let pass = 0, fail = 0;
const ok = (cond, what, extra = '') => { cond ? pass++ : fail++; console.log(`  ${cond ? 'ok  ' : 'FAIL'} ${what}${!cond && extra ? ' — ' + extra : ''}`); };
/* A click on this app lands on a delegated handler, so it does not need the
 * element to be scrolled to, hovered and stable first. On the runner that
 * dance is where 116 retries of 'element is not visible' come from: the chip
 * and the row are drawn and then repainted, and the actionability check keeps
 * losing the race. Try the real click, fall back to dispatching it. */
const tap = async (loc, ms = 8000) => {
  const one = loc.first();
  try { await one.click({ timeout: ms }); return true; }
  catch {
    /* dispatched, and never longer than ms: a locator that is not there at all
     * must fail like a check, not hang like a walk */
    return Promise.race([
      one.evaluate((el) => { el.click(); return true; }).catch(() => false),
      new Promise((r) => setTimeout(() => r(false), ms)),
    ]);
  }
};

const until = async (fn, ms = 8000, step = 150) => {
  const t0 = Date.now();
  for (;;) {
    try { const v = await fn(); if (v) return v; } catch {}
    if (Date.now() - t0 > ms) return false;
    await new Promise((r) => setTimeout(r, step));
  }
};

/* the second account exists for tests; created once, harmless afterwards */
async function ensureGuest() {
  const r = await fetch(`${URL_}/auth/v1/signup`, {
    method: 'POST', headers: { apikey: KEY, 'Content-Type': 'application/json' },
    body: JSON.stringify({ email: GUEST.email, password: GUEST.pass }),
  });
  if (!r.ok && r.status !== 422) console.log('  note: could not create the guest account', r.status);
  const t = await fetch(`${URL_}/auth/v1/token?grant_type=password`, {
    method: 'POST', headers: { apikey: KEY, 'Content-Type': 'application/json' },
    body: JSON.stringify({ email: GUEST.email, password: GUEST.pass }),
  });
  return (await t.json()).access_token;
}

const guestToken = await ensureGuest();
if (!guestToken) { console.log('no second account; cannot test the personal grant'); process.exit(1); }

const br = await chromium.launch();
const owner = await br.newContext({ viewport: { width: 1280, height: 900 } });
const pg = await owner.newPage();
const errors = [];
pg.on('pageerror', (e) => errors.push(e.message));
pg.on('dialog', (d) => d.accept());

await pg.goto(B, { waitUntil: 'networkidle' });
await pg.fill('#email', OWNER.email);
await pg.fill('#pass', OWNER.pass);
await tap(pg.locator('#btn-login'));
await pg.waitForSelector('#app:not([hidden])');
await pg.waitForTimeout(1200);
/* The rail keeps whatever an interrupted run left behind: seven live
 * "vr-share test" documents were still there after a few crashes, and a lookup
 * by that name could pick a stranger's row. A run names its own document. */
const TITLE = 'vr-share ' + Date.now();
await tap(pg.locator('#btn-new'));
await pg.waitForTimeout(1200);
await pg.fill('#proj-title', TITLE);
await pg.waitForTimeout(800);

await tap(pg.locator('.brief summary'));
await pg.fill('#brief-text', 'a small hut, for the sharing test');
await tap(pg.locator('#brief-save'));
await pg.waitForTimeout(700);
await pg.fill('#req-add', 'The hut shall stand in the garden.');
await pg.press('#req-add', 'Enter');
await pg.waitForTimeout(800);
await tap(pg.locator('#btn-glossary'));
await pg.fill('#term-word', 'hut');
await pg.fill('#term-mean', 'the small wooden thing this document is about');
await tap(pg.locator('#term-add-b'));
await pg.waitForTimeout(700);
await tap(pg.locator('#glossary-x'));

// ── the proof travels with the document
await tap(pg.locator('#rows tr[data-id]').first().locator('.req-open'));
await pg.waitForTimeout(600);
const proofId = await pg.locator('#rows tr.detail').evaluate((tr) => tr.previousElementSibling.dataset.id);
await pg.setInputFiles(`input[data-file-input="${proofId}"]`, {
  name: 'merenje.txt', mimeType: 'text/plain', buffer: Buffer.from('nagib 22 · 42 m2'),
});
ok(await until(async () => (await pg.textContent(`#d-msg-${proofId}`)).includes('attached'), 15000),
  'the owner attaches a proof to the row');
await tap(pg.locator('button[data-close]').first());
await pg.waitForTimeout(400);

// ── the link
await tap(pg.locator('#btn-share'));
await pg.waitForTimeout(400);
await tap(pg.locator('#share-make'));
ok(await until(async () => /\?s=\w{10,}/.test(await pg.inputValue('#share-link')), 15000),
  'the link field fills in');
const link = await pg.inputValue('#share-link');
ok(/^http.*\?s=\w{10,}$/.test(link), 'a public link is minted');
ok(!(await pg.locator('#share-list li').first().textContent()).includes('write'), 'a link is read, never write');

const guest = await br.newContext({ viewport: { width: 1280, height: 900 } });
const gp = await guest.newPage();
gp.on('pageerror', (e) => errors.push('guest: ' + e.message));
await gp.goto(link, { waitUntil: 'networkidle' });
await gp.waitForTimeout(1800);
ok(!(await gp.locator('#spec').isHidden()), 'the link opens the document without an account');
ok((await gp.evaluate(() => document.body.dataset.role)) === 'view', 'and it is read only');
ok(/shared (document|spec)/i.test(await gp.textContent('#guest-banner')), 'the banner says it is a shared document');
ok((await gp.locator('#rows tr[data-id]').count()) === 1, 'the rows came with it');
ok(await gp.locator('#add-row, .add-row').first().isHidden(), 'a reader has no row to type in');
ok(await gp.locator('#btn-share').isHidden(), 'a reader cannot share it on');
ok(await gp.locator('#projects').isHidden(), 'and has no rail of documents');

// a strength click must do nothing for a reader
await tap(gp.locator('#rows tr[data-id]').first().locator('.c-strength .chip-value'));
await gp.waitForTimeout(600);
ok((await gp.locator('#rows tr[data-id]').first().locator('.c-strength .chip-value').textContent()).includes('must'),
  'a reader cannot change how hard a row is');
await tap(gp.locator('#btn-glossary'));
await gp.waitForTimeout(300);
ok((await gp.inputValue('#term-list li input')).includes('small wooden thing'), 'the glossary travels too');
await tap(gp.locator('#glossary-x'));

// ── one person, with a role
await pg.fill('#share-email', 'VPL-Guest@Terg.hr');   // case is not an identity
await pg.selectOption('#share-role', 'edit');
await tap(pg.locator('#share-add'));
ok(await until(async () => (await pg.textContent('#share-msg')).includes('shared'), 15000),
  'the document is shared with an address: ' + (await pg.textContent('#share-msg')).trim());

// the guest signs in and finds it in the rail
const gs = await br.newContext({ viewport: { width: 1280, height: 900 } });
const sp = await gs.newPage();
sp.on('pageerror', (e) => errors.push('guest2: ' + e.message));
sp.on('dialog', (d) => d.accept());
await sp.goto(B, { waitUntil: 'networkidle' });
await sp.fill('#email', GUEST.email);
await sp.fill('#pass', GUEST.pass);
await tap(sp.locator('#btn-login'));
await sp.waitForSelector('#app:not([hidden])');
await sp.waitForTimeout(2200);
let found = false;
await until(async () => {
  const rows = sp.locator('.proj-row .pick');
  for (let i = 0; i < await rows.count(); i++) {
    if ((await rows.nth(i).textContent()).includes(TITLE)) {
      await tap(rows.nth(i));
      found = true;
      return true;
    }
  }
  return false;
}, 20000);
ok(found, 'the shared document is in the guest rail');
/* the row may have been clicked before its document was the one on screen:
 * ask for the role, and if it is not there, open the row again by name */
let gRole = await until(async () => (await sp.evaluate(() => document.body.dataset.role)) === 'edit', 15000);
if (!gRole) {
  const again = await until(async () => {
    const rows = sp.locator('.proj-row .pick');
    for (let i = 0; i < await rows.count(); i++) {
      if ((await rows.nth(i).textContent() || '').includes(TITLE)) { await tap(rows.nth(i)); return true; }
    }
    return false;
  }, 10000);
  if (again) gRole = await until(async () => (await sp.evaluate(() => document.body.dataset.role)) === 'edit', 15000);
}
ok(gRole, 'the grant says: may write — role read: ' + (await sp.evaluate(() => document.body.dataset.role)));
/* the line is painted when the rows of the document arrive, and on a slow
 * connection that can be a long way after the role is known */
ok(await until(async () => (await sp.textContent('#proj-meta')).includes('you may write, not decide'), 60000),
  'the sheet says what that means: ' + (await sp.textContent('#proj-meta').catch(() => '')).trim());

// text is theirs
const GUEST_ROW = 'The guest shall be allowed to add a sentence.';
await sp.fill('#req-add', GUEST_ROW);
await sp.press('#req-add', 'Enter');
/* the box is emptied when the row is saved. If it still holds the sentence the
 * press was lost (the sheet was still being painted over it), not refused:
 * press again, and only while the sentence is still in the box. */
let added = await until(async () => (await sp.locator('#rows tr[data-id]').count()) === 2, 25000);
for (let i = 0; !added && i < 2; i++) {
  if ((await sp.inputValue('#req-add').catch(() => '')).trim() !== GUEST_ROW) break;
  await sp.press('#req-add', 'Enter');
  added = await until(async () => (await sp.locator('#rows tr[data-id]').count()) === 2, 25000);
}
ok(added,
  'an editor may add a row: ' + (await sp.locator('#rows tr[data-id]').count()) + ' rows');

// decisions are not
/* The click is on the chip's own handler (a document-level listener), so it is
 * dispatched rather than aimed: a click that Playwright must scroll to and
 * hover is a click that times out on a slow runner for reasons that have
 * nothing to do with the guard being tested. What is asserted is the outcome:
 * the chip still says must. */
const gchip = sp.locator('#rows tr[data-id]').first().locator('.c-strength .chip-value');
const gbefore = (await gchip.count()) ? (await gchip.textContent()).trim() : '(no chip in the row)';
if (await gchip.count()) await gchip.first().evaluate((el) => el.click());
await sp.waitForTimeout(700);
const gafter = (await gchip.count()) ? (await gchip.textContent()).trim() : '(no chip in the row)';
ok(gafter.includes('must'), 'an editor cannot change the strength on screen', `${gbefore} → ${gafter}`);

// ── and the database says the same thing, in its own words
/* The shared document, by name — not "the first row the guest can see". A guest
 * who has documents of their own may see one of those first, and an editor *may*
 * change their own: the PATCH below would then succeed, and a working guard would
 * be reported as a missing one. */
const proj = await (await fetch(`${URL_}/rest/v1/vr_projects?select=id,title&title=eq.${encodeURIComponent(TITLE)}`, {
  headers: { apikey: KEY, Authorization: 'Bearer ' + guestToken },
})).json();
const projId = (proj && proj[0] && proj[0].id) || '';
const r = await fetch(`${URL_}/rest/v1/vr_reqs?select=id,project_id,strength&project_id=eq.${projId}&limit=1`, {
  headers: { apikey: KEY, Authorization: 'Bearer ' + guestToken },
});
const [row] = await r.json();
const bad = await fetch(`${URL_}/rest/v1/vr_reqs?id=eq.${row.id}`, {
  method: 'PATCH',
  headers: { apikey: KEY, Authorization: 'Bearer ' + guestToken, 'Content-Type': 'application/json' },
  body: JSON.stringify({ strength: 'wish' }),
});
const body = await bad.text();
/* a refusal is a 400 with a sentence in it; on a busy connection the body can
 * arrive empty, and `JSON.parse('')` throws — which reads as a broken test rather
 * than a passing one. Name what came back instead of assuming it parses. */
let said = '';
try { said = JSON.parse(body).message || JSON.parse(body).code || ''; } catch { said = body.slice(0, 60); }
ok(bad.status === 400 && /only the owner/.test(body),
  'the database refuses a decision by an editor: ' + (said || bad.status));

const good = await fetch(`${URL_}/rest/v1/vr_reqs?id=eq.${row.id}`, {
  method: 'PATCH',
  headers: { apikey: KEY, Authorization: 'Bearer ' + guestToken, 'Content-Type': 'application/json' },
  body: JSON.stringify({ theme: 'the garden' }),
});
ok(good.ok, 'but the database accepts text from the same editor');

/* AUD-05: an editor may bin its own row, but may not destroy it — not while
 * live and not from the bin. The row the guest typed above is the one to ask. */
const guestRow = await until(async () => {
  const q = await fetch(`${URL_}/rest/v1/vr_reqs?select=id,deleted_at,user_id&project_id=eq.${projId}&statement=eq.${encodeURIComponent('The guest shall be allowed to add a sentence.')}`, {
    headers: { apikey: KEY, Authorization: 'Bearer ' + guestToken },
  });
  return (await q.json())[0] || false;
}, 10000);
ok(!!guestRow, 'the guest-written row is there');
if (guestRow) {
  const binOwn = await fetch(`${URL_}/rest/v1/vr_reqs?id=eq.${guestRow.id}`, {
    method: 'PATCH',
    headers: { apikey: KEY, Authorization: 'Bearer ' + guestToken, 'Content-Type': 'application/json' },
    body: JSON.stringify({ deleted_at: new Date().toISOString() }),
  });
  ok(binOwn.ok, 'an editor may put the row it wrote in the bin');
  const delOwn = await fetch(`${URL_}/rest/v1/vr_reqs?id=eq.${guestRow.id}`, {
    method: 'DELETE',
    headers: { apikey: KEY, Authorization: 'Bearer ' + guestToken },
  });
  const saidOwn = await delOwn.text();
  ok(delOwn.status === 403 && /only the owner/.test(saidOwn),
    'but the editor cannot destroy it for good: ' + (saidOwn || delOwn.status));
  const backOwn = await fetch(`${URL_}/rest/v1/vr_reqs?id=eq.${guestRow.id}`, {
    method: 'PATCH',
    headers: { apikey: KEY, Authorization: 'Bearer ' + guestToken, 'Content-Type': 'application/json' },
    body: JSON.stringify({ deleted_at: null }),
  });
  ok(backOwn.ok, 'and the editor may restore the row it wrote');
}

// ── a shared document can become one of your own
const beforeCopy = await sp.locator('#rows tr[data-id]').count();
await tap(sp.locator('#btn-own'));
const copied = await until(async () => {
  const t = await sp.inputValue('#proj-title').catch(() => '');
  return t.endsWith('(copy)');
}, 40000);
ok(copied, 'an editor can take a copy where the decisions are theirs');
ok((await sp.evaluate(() => document.body.dataset.role)) === 'owner', 'and the copy says: you are the owner');
ok(await until(async () => (await sp.locator('#rows tr[data-id]').count()) === beforeCopy, 40000),
  'every row came with the copy');
await tap(sp.locator('#rows tr[data-id]').first().locator('.req-open'));
await sp.waitForTimeout(800);
/* The name is read inside the loop, not after it: the list repaints while it is
 * being looked at, and an element found once can be gone by the next await —
 * "waiting for the count, then reading the element" is two different moments. */
const proofName = await until(async () => {
  const el = sp.locator('button[data-open-file]').first();
  return (await el.count()) ? (await el.textContent().catch(() => '')) : '';
}, 60000);
ok(!!proofName, 'the attached proof came with the copy too');
ok(String(proofName).includes('merenje.txt'), '...with its name intact: ' + String(proofName).trim());
await tap(sp.locator('button[data-close]').first());
await sp.waitForTimeout(300);
await tap(sp.locator('#rows tr[data-id] .c-strength .chip-value').first());
await sp.waitForTimeout(1200);
/* read inside the wait: the row repaints after the click, and an element found
 * once can be gone by the next await (same lesson as the proof's name above) */
const ownStrength = await until(async () => {
  const el = sp.locator('#rows tr[data-id] .c-strength .chip-value').first();
  return (await el.count()) ? (await el.textContent().catch(() => '')) : '';
}, 20000);
ok(!!ownStrength && !ownStrength.includes('must'), 'in the copy the strength moves: ' + String(ownStrength).trim().slice(0, 20));
await tap(sp.locator('.proj-row.on .kill').first());
await sp.waitForTimeout(1500);

// ── removing a shared document is reversible; the bin holds the grant
const openShared = async () => sp.evaluate((title) => {
  const row = [...document.querySelectorAll('.proj-row')]
    .find((r) => r.querySelector('.pick')?.textContent.trim() === title);
  if (!row) return false;
  row.querySelector('.pick').click();
  return true;
}, TITLE);
ok(await openShared(), 'the shared document is still in the guest rail');
ok(await until(async () => (await sp.inputValue('#proj-title').catch(() => '')) === TITLE, 10000),
  'and opens by its own name');
await tap(sp.locator('.proj-row.on .leave'));
ok(await until(async () => !(await sp.evaluate((title) =>
  [...document.querySelectorAll('.proj-row .pick')].some((e) => e.textContent.trim() === title), TITLE)), 10000),
  'remove takes the shared document out of the guest rail');
ok(await until(async () => {
  const rows = await sp.evaluate(async () => {
    const db = await import('/lib/db.js');
    return db.listProjects({ bin: true });
  });
  return rows.some((p) => p.title === TITLE && p.binned_at);
}, 10000), 'the grant waits in the guest\'s bin — the document is untouched');
await tap(sp.locator('#btn-job-bin'));
const sharedBinRow = sp.locator('.proj-row.bin-row', { hasText: TITLE }).first();
ok(await until(async () => (await sharedBinRow.locator('.row-restore').count()) === 1, 8000),
  'the bin row offers restore and ✕');
ok(((await sharedBinRow.textContent()) || '').toLowerCase().includes('shared'),
  'and says it is somebody else\'s');
await tap(sharedBinRow.locator('.row-restore'));
ok(await until(async () => {
  const rows = await sp.evaluate(async () => {
    const db = await import('/lib/db.js');
    return db.listProjects({ bin: true });
  });
  return !rows.some((p) => p.title === TITLE);
}, 10000), 'restoring takes the shared document out of the bin');
ok(await until(async () => (await sp.inputValue('#proj-title').catch(() => '')) === TITLE, 10000),
  'and opens it again');
await tap(sp.locator('.proj-row.on .leave'));
ok(await until(async () => !(await sp.evaluate((title) =>
  [...document.querySelectorAll('.proj-row .pick')].some((e) => e.textContent.trim() === title), TITLE)), 10000),
  'remove again, this time to remove the link for good');
await tap(sp.locator('#btn-job-bin'));
const sharedBinRow2 = sp.locator('.proj-row.bin-row', { hasText: TITLE }).first();
await until(async () => (await sharedBinRow2.locator('.kill').count()) === 1, 8000);
await tap(sharedBinRow2.locator('.kill'));
ok(await until(async () => !(await sp.evaluate((title) =>
  [...document.querySelectorAll('#proj-list .pick, #proj-list .bin-row-name')]
    .some((e) => e.textContent.trim() === title), TITLE)), 10000),
  '✕ from the bin removes the shared row for good');
const afterLinkGone = await pg.evaluate(async (title) => {
  const db = await import('/lib/db.js');
  const live = await db.listProjects();
  const mine = live.find((p) => p.title === title);
  if (!mine) return { ownerStill: false, grantGone: false };
  const shares = await db.listShares(mine.id);
  return {
    ownerStill: true,
    grantGone: !shares.some((s) => s.email && s.email.toLowerCase() === 'vpl-guest@terg.hr'),
  };
}, TITLE);
ok(afterLinkGone.ownerStill, 'the document is still the owner\'s');
ok(afterLinkGone.grantGone, 'and the guest\'s grant is gone for good');
ok(!(await sp.evaluate((title) =>
  [...document.querySelectorAll('#proj-list .pick, #proj-list .bin-row-name')]
    .some((e) => e.textContent.trim() === title), TITLE)),
  'and the guest no longer has it in the rail');

// ── revoking closes the door
await tap(pg.locator('#share-list li button'));
await pg.waitForTimeout(1200);
await gp.goto(link, { waitUntil: 'networkidle' });
await gp.waitForTimeout(1500);
ok(await gp.locator('#spec').isHidden(), 'a revoked link shows the gate, not the document');

ok(errors.length === 0, 'no page errors' + (errors.length ? ': ' + errors[0] : ''));

// ── tidy: the test owns one document
await tap(pg.locator('#share-x'));
await pg.waitForTimeout(300);
await tap(pg.locator('.proj-row.on .kill'));
await pg.waitForTimeout(1400);

console.log(`\n${pass} passed, ${fail} failed`);
await br.close();
process.exit(fail ? 1 : 0);
