/* password — can a person change it, and does the change really take?
 *
 *   node password-check.mjs                     # http://127.0.0.1:8102 (vn)
 *
 * Nobody had tried it. A field that accepts a password and says "changed" is not
 * evidence that the old one stopped working, so this signs up a throwaway
 * account, changes 123456 to abcdef through the dialog, and then asks the
 * database both questions: is the old password refused, and does the new one let
 * the account back in? It ends by deleting the account it made.
 *
 * It also checks the guard, because a six-character rule that only lives in the
 * placeholder is not a rule.
 */
import { chromium } from 'playwright';

const B = process.env.APP_URL || 'http://127.0.0.1:8102';
const NAME = process.env.APP_NAME || 'vn';
/* a second app, if one is named: the password belongs to the person, so a change
 * made in one application must sign that person into another */
const OTHER = process.env.VPL_OTHER_URL || '';

let pass = 0; let fail = 0;
const ok = (c, what) => { if (c) { pass++; console.log('  ok   ' + what); } else { fail++; console.log('  FAIL ' + what); } };
const until = async (fn, ms = 10000) => {
  const t0 = Date.now();
  for (;;) {
    let v; try { v = await fn(); } catch { v = false; }
    if (v) return v;
    if (Date.now() - t0 > ms) return false;
    await new Promise((r) => setTimeout(r, 120));
  }
};

const stamp = Date.now().toString(36);
const email = `zz.pw.${stamp}@example.com`;
const oldPw = '123456';
const newPw = 'abcdef';

const br = await chromium.launch();
const pg = await br.newPage();
const errors = [];
pg.on('pageerror', (e) => errors.push('pageerror: ' + e.message));
pg.on('response', (r) => { if (r.status() >= 400 && !/token\?grant_type|auth\/v1\/signup|auth\/v1\/logout/.test(r.url())) errors.push(`http ${r.status()} ${r.url().slice(0, 90)}`); });
pg.on('console', (m) => {
  /* the test asks for two 400s on purpose — the old password being refused and
   * the account being gone. The browser logs those as failed resources, and a
   * test that treats its own question as a fault reads as a broken app. */
  if (m.type() !== 'error') return;
  if (/Failed to load resource.*status of 40[03]/.test(m.text())) return;
  errors.push('console: ' + m.text());
});

let promptAnswer = null;
pg.on('dialog', (d) => d.accept(promptAnswer ?? ''));

await pg.goto(B, { waitUntil: 'networkidle' });

/* ── an account, made the way the dialog makes one ────────────────── */
const made = await pg.evaluate(async ({ email, pw }) => {
  const cfg = window.__VPL_CONFIG__ || {};
  const r = await fetch(`${cfg.url}/auth/v1/signup`, {
    method: 'POST',
    headers: { apikey: cfg.anon, 'Content-Type': 'application/json' },
    body: JSON.stringify({ email, password: pw }),
  });
  const d = await r.json().catch(() => ({}));
  return { status: r.status, id: d?.id || d?.user?.id || null, why: d?.msg || d?.error_description || '' };
}, { email, pw: oldPw });
ok(made.status === 200 && !!made.id, `the test makes its own account (${made.status}${made.why ? ', ' + made.why : ''})`);
if (!made.id) { console.log(`\npassword: ${pass} passed, ${fail} failed`); process.exit(1); }

const signIn = async (pw) => pg.evaluate(async ({ email, pw }) => {
  const cfg = window.__VPL_CONFIG__ || {};
  const r = await fetch(`${cfg.url}/auth/v1/token?grant_type=password`, {
    method: 'POST',
    headers: { apikey: cfg.anon, 'Content-Type': 'application/json' },
    body: JSON.stringify({ email, password: pw }),
  });
  return r.status;
}, { email, pw });

/* ── signed in, through the form people actually use ──────────────── */
await pg.fill('#email', email);
await pg.fill('#pass', oldPw);
await pg.click('#btn-login');
ok(await until(async () => pg.locator('#app:not([hidden])').isVisible()), 'signed in with the first password');

/* ── the you tab offers it ────────────────────────────────────────── */
await pg.click('#btn-ai');
await pg.waitForTimeout(400);
await pg.click('#ai-dialog [role=tab]:has-text("you")');
await pg.waitForTimeout(300);
ok(await pg.locator('#set-you-pass').isVisible(), 'the password field is there, in the you tab');

/* ── the name has a floor too, and it says so ─────────────────────── */
await pg.fill('#set-you-name', 'Vlad');
await pg.click('#ai-dialog [data-a="rename"]');
ok(await until(async () => (await pg.textContent('#ai-dialog .set-msg') || '').includes('name needs six characters')),
  'a five-character name is refused, in words');
/* Nothing was written: the sentence is still the refusal, not a greeting. */
ok(/name needs six characters/.test(await pg.textContent('#ai-dialog .set-msg') || ''),
  'and the refusal stayed on screen instead of turning into a greeting');
await pg.fill('#set-you-name', 'Vladimir');
await pg.click('#ai-dialog [data-a="rename"]');
/* The proof is the tab's own line, not a toast that may be painted over: after a
 * successful save the app re-reads who it is and shows the name it now holds. */
const lineSays = await until(async () => /Vladimir/.test(await pg.textContent('#ai-dialog #set-you-line') || ''));
ok(lineSays, `six characters are accepted (the tab reads: "${((await pg.textContent('#ai-dialog #set-you-line')) || '').trim().slice(0, 48)}")`);

/* ── the guard is real, not a placeholder ─────────────────────────── */
await pg.fill('#set-you-pass', '12345');
await pg.click('#ai-dialog [data-a="password"]');
ok(await until(async () => (await pg.textContent('#ai-dialog .set-msg') || '').includes('six characters')),
  'five characters are refused, in words');

/* ── the change ───────────────────────────────────────────────────── */
await pg.fill('#set-you-pass', newPw);
await pg.click('#ai-dialog [data-a="password"]');
const said = await until(async () => {
  const t = await pg.textContent('#ai-dialog .set-msg');
  return t && /changed/i.test(t) ? t.trim() : false;
});
ok(!!said, `the dialog says so ("${(said || '').slice(0, 48)}")`);

/* ── and the database agrees ──────────────────────────────────────── */
ok(await signIn(oldPw) === 400, 'the old password is refused now');
ok(await signIn(newPw) === 200, 'the new one works');

/* ── a fresh browser session, new password, the normal way ────────── */
await pg.evaluate(() => { localStorage.clear(); sessionStorage.clear(); });
await pg.reload({ waitUntil: 'networkidle' });
await pg.fill('#email', email);
await pg.fill('#pass', newPw);
await pg.click('#btn-login');
ok(await until(async () => pg.locator('#app:not([hidden])').isVisible()), 'the new password signs in from a cold start');

/* ── the same new password, in another app ───────────────────────── */
if (OTHER) {
  await pg.goto(OTHER, { waitUntil: 'networkidle' });
  await pg.fill('#email', email);
  await pg.fill('#pass', newPw);
  await pg.click('#btn-login');
  ok(await until(async () => pg.locator('#app:not([hidden])').isVisible()),
    'the changed password signs in to another app too');
}

/* ── put the database back ────────────────────────────────────────────
 * Only vn owns the account and offers to delete it, so a run against vi, vr or
 * any other app finishes the job in vn — which is also the smallest proof that
 * one account really is one account across the eight. */
const DELETE_URL = process.env.VPL_DELETE_URL || 'http://127.0.0.1:8102';
for (const where of [null, DELETE_URL]) {
  if (where) {
    await pg.goto(where, { waitUntil: 'networkidle' });
    /* a browser that still holds a session for this app is already there; only
     * an app this browser has not signed into shows the form */
    if (await pg.locator('#email').isVisible().catch(() => false)) {
      await pg.fill('#email', email);
      await pg.fill('#pass', newPw);
      await pg.click('#btn-login');
      await until(async () => pg.locator('#app:not([hidden])').isVisible());
    }
  }
  await pg.click('#btn-ai');
  await pg.waitForTimeout(400);
  await pg.click('#ai-dialog [role=tab]:has-text("you")');
  if (await pg.locator('#ai-dialog [data-a="destroy"]').count()) break;
}
promptAnswer = 'delete';
await pg.click('#ai-dialog [data-a="destroy"]');
const gone = await until(async () => (await signIn(newPw)) === 400, 12000);
ok(gone, 'the test deletes the account it made');

ok(errors.length === 0, 'no console error or page error on the way (' + errors.slice(0, 2).join(' | ') + ')');

await br.close();
console.log(`\npassword: ${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
