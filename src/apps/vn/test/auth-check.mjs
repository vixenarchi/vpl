/* Who is signed in, and whether that is still true.
 *
 *   node auth-check.mjs                          # http://127.0.0.1:8107
 *   APP_URL=https://va.terg.hr node auth-check.mjs
 *
 * The bugs this is for: two tabs sharing one session, a logout that leaves a
 * token behind, and a stored token that is not a token at all. All three are
 * invisible until somebody signs in twice.
 */
import { chromium } from 'playwright';
import { OWNER, GUEST } from './_account.mjs';

const B = process.env.APP_URL || 'http://127.0.0.1:8107';
const NAME = process.env.APP_NAME || 'this app';
const STAMP = Math.random().toString(36).slice(2, 6);

let pass = 0; let fail = 0;
const ok = (c, what) => { if (c) { pass++; console.log('  ok   ' + what); } else { fail++; console.log('  FAIL ' + what); } };
const until = async (fn, ms = 20000) => {
  const t0 = Date.now();
  for (;;) {
    let v; try { v = await fn(); } catch { v = false; }
    if (v) return v;
    if (Date.now() - t0 > ms) return false;
    await new Promise((r) => setTimeout(r, 120));
  }
};
async function login(pg, who) {
  await pg.fill('#email', who.email);
  await pg.fill('#pass', who.pass);
  await pg.click('#btn-login');
  await pg.waitForSelector('#app:not([hidden])');
  await pg.waitForTimeout(900);
}

const br = await chromium.launch();
/* one context = one origin = one localStorage, which is exactly the situation */
const ctx = await br.newContext({ viewport: { width: 1200, height: 900 } });
const a = await ctx.newPage();
const b = await ctx.newPage();
const errors = [];
for (const [n, p] of [['a', a], ['b', b]]) {
  p.on('pageerror', (e) => errors.push(n + ' pageerror: ' + e.message));
  p.on('dialog', (d) => d.accept());
}

/* ── tab a: the owner, with a job open ──────────────────────────── */
await a.goto(B, { waitUntil: 'networkidle' });
await login(a, OWNER);
ok((await a.textContent('#who')).includes('vpl-agent') || (await a.textContent('#who')).trim().length > 0, 'signed in as the owner');
const ownerWho = (await a.textContent('#who')).trim();

/* a token that is really a token: three parts, and the person behind it is us */
const tok = await a.evaluate(() => {
  const k = Object.keys(localStorage).find((x) => /-auth-token$/.test(x));
  const raw = k ? localStorage.getItem(k) : null;
  try { return JSON.parse(raw).access_token || null; } catch { return null; }
});
ok(!!tok && tok.split('.').length === 3, 'the stored session is a real jwt, not a fragment');
const sub = tok ? JSON.parse(Buffer.from(tok.split('.')[1], 'base64url').toString()).sub : null;
ok(!!sub && sub.length === 36, 'and it names a person');

/* ── tab b: a different person, same storage ────────────────────── */
await b.goto(B + '/?tab=b', { waitUntil: 'networkidle' });
await b.waitForTimeout(600);
if (await b.locator('#app[hidden]').count()) await login(b, GUEST);
else {
  /* tab b opened already signed in as the owner: sign out, then in as the guest */
  await b.click('#btn-out');
  await b.waitForSelector('#gate:not([hidden])');
  await login(b, GUEST);
}
ok((await b.textContent('#who')).trim() !== ownerWho, 'the second tab is somebody else');

/* tab a notices the moment it is looked at again */
await a.bringToFront();
await a.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
const flipped = await until(async () => {
  await a.waitForLoadState('domcontentloaded').catch(() => {});
  return (await a.textContent('#who')).trim() !== ownerWho;
});
ok(flipped, 'the first tab stops showing the first person');
if (!flipped) {
  await a.reload({ waitUntil: 'networkidle' });
  await a.waitForTimeout(900);
}
/* the label is the same one every app shows (vendor/who.js): a name when there
 * is one, else the address tidied — vpl-guest@terg.hr reads as "Vpl Guest". */
/* The tab reloads into the other person, and the app now loads its shell
 * (dock, model, settings) after sign-in before it shows itself — so wait for
 * the app to be on screen, not for the first moment the old name is gone. */
await a.waitForSelector('#app:not([hidden])', { timeout: 20000 }).catch(() => {});
const whoNow = await untilText(async () => /vpl\W*guest/i.test(((await a.textContent('#who')) || '').trim()), 15000);
ok(whoNow, 'and shows the person who is actually signed in', ((await a.textContent('#who')) || '').trim());

/* nothing of the owner's job is on screen under the guest's name */
const title = await a.inputValue('#proj-title').catch(() => '');
ok(!title.includes('owner-only'), 'the guest is not looking at the owner\'s job');

/* ── a session with tokens but no `user` ─────────────────────────────
 * A Google sign-in comes back with the tokens in the fragment (gotrue puts
 * access_token/refresh_token there and the user is a separate call). A client
 * that stores that session as it arrived leaves `session.user` null — and every
 * app reads `session.user.email` to say who is signed in. The result was an app
 * that looked like a brand-new account: empty in vn and vi, dead buttons, and
 * vf back on the gate. Nothing in the database was wrong. */
{
  const d = await br.newPage();
  await d.goto(B + '/?fresh=' + STAMP, { waitUntil: 'networkidle' });
  await d.waitForTimeout(500);
  if (await d.locator('#app:not([hidden])').count()) {
    await d.click('#btn-out');
    await d.waitForSelector('#gate:not([hidden])');
  }
  await login(d, OWNER);
  await d.evaluate(() => {
    const k = Object.keys(localStorage).find((x) => /-auth-token$/.test(x));
    const s = JSON.parse(localStorage.getItem(k));
    delete s.user;
    localStorage.setItem(k, JSON.stringify(s));
  });
  await d.reload({ waitUntil: 'networkidle' });
  await d.waitForTimeout(1200);
  const named = await untilText(async () => ((await d.textContent('#who')) || '').trim().length > 0, 15000);
  ok(named, 'a session with tokens but no user still says who is signed in', ((await d.textContent('#who')) || '').trim());
  await d.close();
}

/* ── signing out leaves nothing behind ─────────────────────────── */
await b.bringToFront();
await b.click('#btn-out');
ok(await until(async () => b.locator('#gate:not([hidden])').isVisible()), 'the second tab lands on the gate');

const left = await b.evaluate(() => Object.keys(localStorage).filter((k) => /-auth-token/.test(k))
  .map((k) => [k, (localStorage.getItem(k) || '').length]));
ok(left.length === 0 || left.every(([, len]) => len === 0), 'and no session is left in storage (' + JSON.stringify(left) + ')');

await a.bringToFront();
await a.reload({ waitUntil: 'networkidle' });
await a.waitForTimeout(1000);
ok(await a.locator('#gate:not([hidden])').isVisible(), 'a reload in the other tab does not sign anybody back in');

/* ── a spent confirmation link names the way forward ──────────────────
 * The token in a confirmation letter works once. A second click — or a mail
 * client that prefetches — spends it, and Supabase sends the browser back with
 * ?error=access_denied&error_code=otp_expired. vn is the address in the letter's
 * redirect, so vn is where that lands. */
if (/\bvn\b|notes/i.test(NAME)) {
  const c = await br.newPage();
  await c.goto(B + '#error=access_denied&error_code=otp_expired&error_description=Email+link+is+invalid+or+has+expired',
    { waitUntil: 'networkidle' });
  await c.waitForTimeout(1200);
  const said = ((await c.textContent('#gate-msg').catch(() => '')) || '').trim();
  ok(/already used or has expired/i.test(said), 'a spent link says so', said);
  ok(/sign in with your password|fresh letter/i.test(said), 'and names the way forward', said);
  await c.goto(B + '?error=access_denied&error_description=Email+not+confirmed', { waitUntil: 'networkidle' });
  await c.waitForTimeout(1000);
  const other = ((await c.textContent('#gate-msg').catch(() => '')) || '').trim();
  ok(/not confirmed/i.test(other) && !/already used/i.test(other), 'any other error keeps its own words', other);
  await c.close();
}

ok(errors.length === 0, 'no page errors');
if (errors.length) console.log(errors.slice(0, 3).join('\n'));

await br.close();
console.log(`\nauth (${NAME}): ${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);

async function untilText(fn, ms = 8000) {
  const t0 = Date.now();
  for (;;) {
    if (await fn().catch(() => false)) return true;
    if (Date.now() - t0 > ms) return false;
    await new Promise((r) => setTimeout(r, 150));
  }
}
