/* Removing a share is reversible, and only ever yours to remove.
 *
 * A shared note goes to your recycle bin first (the grant addressed to you
 * learns `binned_at`; the owner's note is never touched). From the bin it can
 * come back, or its link can be removed for good — and even then only your
 * access goes, the note stays its owner's.
 *
 * Checked, each something a person would notice:
 *
 *   1. a stranger cannot delete somebody else's grant, nor bin it
 *   2. the addressee's remove puts the grant in their bin, not out of existence
 *   3. the note leaves their tree and waits in the bin; restore brings it back
 *   4. removing the link for good from the bin ends only their access — the
 *      owner's grant row and note are still there
 */
import { chromium } from 'playwright';
import { readFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { join } from 'node:path';

const ROOT = new URL('..', import.meta.url).pathname.replace(/\/$/, '');
const PORT = 8095;
const MIME = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml' };

const srv = createServer((q, r) => {
  const u = new URL(q.url, 'http://x').pathname;
  const name = u === '/' ? '/index.html' : u;
  try {
    const body = readFileSync(join(ROOT, name));
    r.writeHead(200, { 'content-type': MIME[name.slice(name.lastIndexOf('.'))] || 'text/plain' });
    r.end(body);
  } catch { r.writeHead(404).end('not found'); }
});
await new Promise((ok) => srv.listen(PORT, '127.0.0.1', ok));

let pass = 0, fail = 0;
const until = async (fn, ms = 10000, step = 150) => {
  const t0 = Date.now();
  for (;;) {
    try { if (await fn()) return true; } catch { /* retry */ }
    if (Date.now() - t0 > ms) return false;
    await new Promise((r) => setTimeout(r, step));
  }
};
const check = (name, ok, detail = '') => {
  if (ok) { pass++; console.log('  ok   ' + name + (detail ? ' — ' + detail : '')); }
  else { fail++; console.log('  FAIL ' + name + (detail ? ' — ' + detail : '')); }
};

const BASE = `http://127.0.0.1:${PORT}/`;
const stamp = Date.now();
const owner = `lown-${stamp}@example.com`;
const friend = `lfr-${stamp}@example.com`;
const stranger = `lstr-${stamp}@example.com`;

const browser = await chromium.launch();
const errors = [];
async function newPage() {
  const page = await (await browser.newContext({ viewport: { width: 1400, height: 900 } })).newPage();
  page.on('pageerror', (e) => errors.push('pageerror: ' + e.message));
  page.on('console', (m) => {
    if (m.type() === 'error' && !/Failed to load resource/.test(m.text())) errors.push('console: ' + m.text());
  });
  return page;
}

async function makeAccount(email) {
  const p = await newPage();
  await p.goto(BASE);
  await p.fill('#email', email);
  await p.fill('#pass', 'secret123');
  await p.click('#btn-register');
  await p.waitForSelector('#app', { state: 'visible', timeout: 20000 });
  const gateUp = () => p.waitForSelector('#gate-form', { state: 'visible', timeout: 8000 })
    .then(() => true).catch(() => false);
  let out = false;
  for (let i = 0; i < 4 && !out; i++) {
    await p.click('#btn-out', { timeout: 5000 }).catch(() => {});
    out = await gateUp();
  }
  if (!out) throw new Error('could not sign out');
  await p.close();
  return true;
}

async function logIn(page, email) {
  await page.goto(BASE);
  await page.fill('#email', email);
  await page.fill('#pass', 'secret123');
  await page.click('#btn-login');
  await page.waitForSelector('#app', { state: 'visible', timeout: 20000 });
}

/* The other two accounts must exist before anything is shared with them. */
await makeAccount(friend);
await makeAccount(stranger);

/* ── owner: one note, shared with `friend` ─────────────────────────── */
const op = await newPage();
await op.goto(BASE);
await op.fill('#email', owner);
await op.fill('#pass', 'secret123');
await op.click('#btn-register');
await op.waitForSelector('#app', { state: 'visible', timeout: 20000 });
await op.click('#btn-new');
await op.waitForFunction(() => location.hash.startsWith('#/n/'), null, { timeout: 10000 });
const sharedTitle = 'the shared chapter ' + stamp;
await op.fill('#title', sharedTitle);
await op.waitForTimeout(900);

const noteId = await op.evaluate(() => location.hash.replace('#/n/', ''));
check('the owner has a note to share', !!noteId, noteId.slice(0, 8));

await op.click('#btn-share');
await op.waitForSelector('#share[open]', { timeout: 5000 });
await op.fill('#share-email', friend);
await op.selectOption('#share-role', 'view');
await op.click('#share-add button[type="submit"]');
await op.waitForTimeout(1200);
await op.click('#share-close');

const grant = await op.evaluate(async (id) => {
  const { listShares } = await import('/lib/supabase.js');
  const all = await listShares();
  return all.find((g) => g.note_id === id && g.email) || null;
}, noteId);
check('the grant exists, addressed to the friend', !!grant, grant?.email || 'none');

/* ── a stranger must not be able to bin or delete it ──────────────── */
const sp = await newPage();
await logIn(sp, stranger);
const strangerDelete = await sp.evaluate(async (id) => {
  const { removeShare } = await import('/lib/supabase.js');
  try { await removeShare(id); return 'DELETED'; }
  catch (e) { return e.message || String(e); }
}, grant.id);
const strangerBin = await sp.evaluate(async (noteId) => {
  const { binShare } = await import('/lib/supabase.js');
  try { const row = await binShare(noteId, true); return 'BINNED ' + JSON.stringify(row); }
  catch (e) { return e.message || String(e); }
}, noteId);
const stillThere = await op.evaluate(async (id) => {
  const { listShares } = await import('/lib/supabase.js');
  const row = (await listShares()).find((g) => g.id === id);
  return row ? { present: true, binned: !!row.binned_at } : { present: false };
}, grant.id);
/* Two separate claims, because they fail apart: the row is still in the
 * database, AND the app says so rather than reporting a removal that did not
 * happen. A delete RLS refuses returns no error and no rows. */
check('a stranger cannot delete the grant', stillThere.present);
check('a stranger cannot put somebody else\'s grant in their bin',
  stillThere.present && !stillThere.binned && !/^BINNED/.test(strangerBin), strangerBin);
check('and the app says so instead of "removed"', !/DELETED/.test(strangerDelete),
  'delete said: ' + strangerDelete);
await sp.close();

/* ── the friend sees it, and removes it to their bin ──────────────── */
const fp = await newPage();
await logIn(fp, friend);
await fp.waitForTimeout(1500);

const inFriendTree = await fp.locator(`#list-items .li-title:text-is("${sharedTitle}")`).count();
check('the shared note is in the friend\'s tree', inFriendTree === 1);

await fp.locator(`#list-items .li-title:text-is("${sharedTitle}")`).click();
await fp.waitForFunction((t) => document.getElementById('title').value === t, sharedTitle, { timeout: 8000 });

const shareVisible = await fp.evaluate(() => !document.getElementById('btn-share').hidden);
check('the friend gets a share button (to remove by)', shareVisible);

await fp.click('#btn-share');
await fp.waitForSelector('#share[open]', { timeout: 5000 });
const leaveShown = await fp.evaluate(() => !document.getElementById('share-leave').hidden);
const ownerPartsHidden = await fp.evaluate(() =>
  document.getElementById('share-owner-link').hidden && document.getElementById('share-owner-people').hidden);
check('the dialog offers removing, not sharing', leaveShown && ownerPartsHidden);

await fp.click('#share-leave-go');
await fp.waitForTimeout(1800);

/* Without a reload. The tree is painted from memory and the database only stops
 * returning this note on the next read, so this is the half that a check after a
 * reload cannot see: a row that stays on screen and can no longer be opened. */
const stillOnScreen = await fp.locator(`#list-items .li-title:text-is("${sharedTitle}")`).count();
check('the row leaves the tree at once, not on the next load', stillOnScreen === 0,
  stillOnScreen + ' still shown');

const binnedGrant = await fp.evaluate(async (id) => {
  const { listShares } = await import('/lib/supabase.js');
  const all = await listShares();
  return { present: all.some((g) => g.id === id), binned: !!all.find((g) => g.id === id)?.binned_at };
}, grant.id);
check('the grant is still there — only put in the bin', binnedGrant.present && binnedGrant.binned,
  JSON.stringify(binnedGrant));

/* The bin holds a shared row of its own, read-only, with restore and remove-for-good. */
await fp.click('#btn-bin');
const binRow = fp.locator('#list-items li', { hasText: sharedTitle }).first();
check('the shared note waits in the friend\'s recycle bin with a restore button',
  await until(async () => (await binRow.count()) > 0 && (await binRow.locator('.row-restore').count()) === 1, 10000));
check('and the bin row still says it is somebody else\'s',
  ((await binRow.textContent()) || '').toLowerCase().includes('shared'));
await binRow.locator('.row-restore').click();
await fp.waitForTimeout(1600);
check('restoring takes the grant out of the bin', await fp.evaluate(async (id) => {
  const { listShares } = await import('/lib/supabase.js');
  return !(await listShares()).find((g) => g.id === id)?.binned_at;
}, grant.id));
check('and the shared row leaves the bin',
  await until(async () => (await fp.locator('#list-items li', { hasText: sharedTitle }).count()) === 0, 8000));

await fp.click('#btn-bin');
await fp.waitForTimeout(400);
check('the note is back in the friend\'s tree',
  (await fp.locator(`#list-items .li-title:text-is("${sharedTitle}")`).count()) === 1);

/* ── remove again, then remove the link for good from the bin ─────── */
await fp.locator(`#list-items .li-title:text-is("${sharedTitle}")`).click();
await fp.waitForFunction((t) => document.getElementById('title').value === t, sharedTitle, { timeout: 8000 });
await fp.click('#btn-share');
await fp.waitForSelector('#share[open]', { timeout: 5000 });
await fp.click('#share-leave-go');
await fp.waitForTimeout(1800);
await fp.goto(BASE);
await fp.waitForSelector('#app', { state: 'visible', timeout: 20000 });
await fp.waitForTimeout(1800);
const afterReload = await fp.locator(`#list-items .li-title:text-is("${sharedTitle}")`).count();
check('after a reload the note is gone from the friend\'s tree', afterReload === 0);

await fp.click('#btn-bin');
const binRow2 = fp.locator('#list-items li', { hasText: sharedTitle }).first();
await until(async () => (await binRow2.count()) > 0 && (await binRow2.locator('.row-purge').count()) === 1, 10000);
await binRow2.locator('.row-purge').click();
await fp.waitForSelector('#purge[open]', { timeout: 5000 });
const purgeSaid = (await fp.textContent('#purge-text')) || '';
check('the bin\'s remove-for-good says the note stays theirs', /stays theirs/i.test(purgeSaid), purgeSaid.trim());
await fp.click('#purge-go');
await fp.waitForTimeout(1600);
check('the shared row leaves the bin for good',
  await until(async () => (await fp.locator('#list-items li', { hasText: sharedTitle }).count()) === 0, 8000));

/* ── the link went, for both people; the note stayed the owner's ──── */
const afterFriend = await fp.evaluate(async (id) => {
  const { listShares } = await import('/lib/supabase.js');
  return (await listShares()).some((g) => g.id === id);
}, grant.id);
check('the grant is gone from the friend\'s side', afterFriend === false);

const afterOwner = await op.evaluate(async (id) => {
  const { listShares } = await import('/lib/supabase.js');
  return (await listShares()).some((g) => g.id === id);
}, grant.id);
check('the owner\'s share list no longer has it (one row, one truth)', afterOwner === false);

const ownerStillHas = await op.evaluate(async (id) => {
  const { listNotes } = await import('/lib/supabase.js');
  const all = await listNotes();
  return all.some((n) => n.id === id && n.title);
}, noteId);
check('the owner still has the note — removing the link is not deleting', ownerStillHas);
const friendSeesNothing = await fp.evaluate(async (id) => {
  const { listNotes } = await import('/lib/supabase.js');
  return (await listNotes()).some((n) => n.id === id);
}, noteId);
check('and the friend can no longer see it', friendSeesNothing === false);

check('no page or console errors', errors.length === 0, errors.slice(0, 3).join(' | '));

await browser.close();
srv.close();
console.log(`\nleave-check: ${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
