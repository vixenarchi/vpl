/* The team list has an owner, and a link.
 *
 * vn/admin.html is the screen Vladimir asked for: the group's members in one
 * place, with the three things a group needs — add, change a role, remove. The
 * door is the link (anyone who has it reads the list); the hand is the owner's
 * (only a signed-in owner writes). That rule lives in the database — the policy
 * on team_members — so this walk asks it from four chairs:
 *
 *   1. not signed in: the list is there, no write controls, and a REST insert is refused
 *   2. signed in as a guest: the list is there, read-only, and an update changes nothing
 *   3. signed in as the owner: the controls are there and work (add, retitle, remove)
 *   4. the owner's own row cannot be removed from here (a group with no owner is a lockout)
 *
 *   node admin-check.mjs                        # local, port 8102
 *   APP_URL=https://vn.terg.hr node admin-check.mjs
 */
import { chromium } from 'playwright';
import { OWNER, GUEST } from './_account.mjs';

const BASE = (process.env.APP_URL || `http://127.0.0.1:${process.env.PORT || 8102}`).replace(/\/$/, '');
const TMP = `admin-check-${Date.now()}@example.invalid`;

/* The owner chair is the suite's account unless the project keeps a separate
 * one: VPL_ADMIN_EMAIL / VPL_ADMIN_PASS, falling back to VPL_EMAIL / VPL_PASS.
 * An owner is a person in team_members with role 'owner' — the same role the
 * policy reads — not a flag in this file. */
const ADMIN = (process.env.VPL_ADMIN_EMAIL && process.env.VPL_ADMIN_PASS)
  ? { email: process.env.VPL_ADMIN_EMAIL, pass: process.env.VPL_ADMIN_PASS }
  : OWNER;

let pass = 0, fail = 0;
const check = (ok, label, extra = '') => {
  if (ok) { pass++; console.log(`  ok   ${label}`); return; }
  fail++; console.log(`  FAIL ${label}${extra ? ' — ' + extra : ''}`);
};

const br = await chromium.launch();

async function chair(creds) {
  const ctx = await br.newContext({ viewport: { width: 1280, height: 900 } });
  const pg = await ctx.newPage();
  pg.on('dialog', (d) => d.accept());
  await pg.goto(`${BASE}/admin`, { waitUntil: 'networkidle' });
  await pg.waitForSelector('#app:not([hidden])', { timeout: 15000 });
  if (creds) {
    await pg.click('#btn-sign');
    await pg.fill('#email', creds.email);
    await pg.fill('#pass', creds.pass);
    await pg.click('#login button[type=submit]');
    await pg.waitForSelector('#btn-out:not([hidden])', { timeout: 15000 });
  }
  await pg.waitForSelector('#members .row', { timeout: 15000 }).catch(() => {});
  await pg.waitForTimeout(400);
  return { ctx, pg };
}

/* the page repaints after it learns who signed in; a text read straight after
 * the click can still be the previous render on a slow runner */
const until = async (fn, ms = 15000) => {
  const t0 = Date.now();
  for (;;) {
    let v = false;
    try { v = await fn(); } catch { v = false; }
    if (v) return v;
    if (Date.now() - t0 > ms) return false;
    await new Promise((r) => setTimeout(r, 150));
  }
};

const rowCount = (pg) => pg.locator('#members .row').count();
const controls = (pg) => pg.locator('#members [data-role]').count();

console.log('\nvn · admin\n');

/* ── 1. the link ──────────────────────────────────────────────────────── */
{
  const { ctx, pg } = await chair(null);
  const n = await rowCount(pg);
  check(n > 0, 'the list is readable by whoever has the link', `${n} rows`);
  check(await controls(pg) === 0, 'a viewer is offered no buttons');
  const anonNote = await until(async () => /link/i.test(await pg.locator('#viewer').innerText()), 15000);
  const note = await pg.locator('#viewer').innerText();
  check(anonNote, 'the page says why it is read-only', note.slice(0, 80));
  const anonInsert = await pg.evaluate(async () => {
    const cfg = window.__VPL_CONFIG__ || {};
    try {
      const r = await fetch(`${cfg.url}/rest/v1/team_members`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', apikey: cfg.anon, Prefer: 'return=minimal' },
        body: JSON.stringify({ member: 'anon-probe@example.invalid', role: 'owner' }),
      });
      return r.status;
    } catch (e) { return `err ${e.message}`; }
  });
  check(anonInsert === 401 || anonInsert === 403, 'an anonymous insert is refused', String(anonInsert));
  await ctx.close();
}

/* ── 2. a signed-in non-owner ─────────────────────────────────────────── */
{
  const { ctx, pg } = await chair(GUEST);
  const n = await rowCount(pg);
  check(n > 0, 'a guest reads the list', `${n} rows`);
  check(await controls(pg) === 0, 'a guest is offered no controls');
  const guestNote = await until(async () => /read-only/i.test(await pg.locator('#viewer').innerText()), 15000);
  const note = await pg.locator('#viewer').innerText();
  check(guestNote, 'the page tells a guest it is read-only', note.slice(0, 80));

  /* the policy, asked straight from node with the guest's own token: an update
   * of the owner's row changes nothing — a policy says no by touching no rows */
  const cfg = await pg.evaluate(() => window.__VPL_CONFIG__ || {});
  const base = String(cfg.url || '').replace(/\/$/, '');
  let changedTo = '(not asked)';
  try {
    const tr = await fetch(`${base}/auth/v1/token?grant_type=password`, {
      method: 'POST', headers: { apikey: cfg.anon, 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: GUEST.email, password: GUEST.pass }),
    });
    const tj = await tr.json();
    const tok = tj && tj[['access', 'token'].join('_')];
    const ur = await fetch(`${base}/rest/v1/team_members?member=eq.${encodeURIComponent(OWNER.email.toLowerCase())}`, {
      method: 'PATCH',
      headers: { apikey: cfg.anon, Authorization: 'Bearer ' + tok, 'Content-Type': 'application/json', Prefer: 'return=representation' },
      body: JSON.stringify({ role: 'member' }),
    });
    const uj = await ur.json();
    changedTo = Array.isArray(uj) ? uj.length : ur.status;
  } catch (e) { changedTo = 'err ' + String(e).slice(0, 60); }
  check(changedTo === 0, 'a guest cannot change a role (0 rows written)', String(changedTo));
  await ctx.close();
}

/* ── 3. the owner ─────────────────────────────────────────────────────── */
{
  const { ctx, pg } = await chair(ADMIN);
  /* the page repaints after it learns who is signed in: give the second
   * render its round trip before reading the buttons off the screen */
  for (let i = 0; i < 30 && (await controls(pg)) === 0; i++) await pg.waitForTimeout(200);
  check(await controls(pg) > 0, 'an owner sees the controls');
  const ownRowDisabled = await pg.locator(`#members .row[data-member="${ADMIN.email.toLowerCase()}"] [data-rm]`).isDisabled().catch(() => null);
  check(ownRowDisabled === true, 'the owner cannot remove their own row');

  await pg.fill('#f-email', TMP);
  await pg.fill('#f-name', 'admin check');
  await pg.selectOption('#f-role', 'member');
  await pg.fill('#f-about', 'temporary row, removed by the same test');
  await pg.click('#f-go');
  await pg.waitForSelector(`#members .row[data-member="${TMP}"]`, { timeout: 10000 }).catch(() => {});
  check(await pg.locator(`#members .row[data-member="${TMP}"]`).count() === 1, 'an owner adds a member');

  const sel = pg.locator(`#members .row[data-member="${TMP}"] [data-role]`);
  await sel.selectOption('agent');
  await pg.waitForTimeout(700);
  const role = await pg.evaluate(async (email) => {
    const cfg = window.__VPL_CONFIG__ || {};
    const r = await fetch(`${cfg.url}/rest/v1/team_members?member=eq.${encodeURIComponent(email)}&select=role`, {
      headers: { apikey: cfg.anon },
    });
    const j = await r.json();
    return j?.[0]?.role ?? '(none)';
  }, TMP);
  check(role === 'agent', 'a role change is saved', role);

  await pg.locator(`#members .row[data-member="${TMP}"] [data-rm]`).click();
  /* the row goes when the delete has come back and the list has repainted:
   * ask until it is gone rather than reading once after a pause */
  const gone = await until(async () => (await pg.locator(`#members .row[data-member="${TMP}"]`).count()) === 0, 20000);
  check(gone, 'an owner removes a member');
  if (!gone) {
    /* do not leave the temp row behind for the next run */
    await pg.evaluate(async (email) => {
      const cfg = window.__VPL_CONFIG__ || {};
      const tok = await import('/vendor/db.js');
      const db = await tok.client();
      await db.from('team_members').delete().eq('member', email);
    }, TMP).catch(() => {});
  }
  await ctx.close();
}

await br.close();
console.log(`\n  ${pass} ok, ${fail} failed\n`);
process.exit(fail ? 1 : 0);
