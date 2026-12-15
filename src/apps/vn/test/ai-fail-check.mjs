/* When the model refuses, say where it went and stay usable.
 *
 * The report that started this: a request failed with Cloud Run's
 * {"status":400,"title":"Bad Request","detail":"Function id '…': DEGRADED
 * function cannot be invoked"} and afterwards "generate/ask look disconnected".
 * Two separate promises are checked here:
 *
 *   1. the sentence names the model and the host, so "I saved granite and it went
 *      to NVIDIA" can be seen instead of guessed;
 *   2. the button works again on the next press — a refusal is not a dead end.
 */
import { chromium } from 'playwright';
import { OWNER } from './_account.mjs';

const BASE = process.env.BASE_URL || 'http://127.0.0.1:8102';
const DEGRADED = JSON.stringify({
  status: 400, title: 'Bad Request',
  detail: "Function id '9fd8dea3-511e-4771-bafb-e6f207d11cc8': DEGRADED function cannot be invoked",
});

let pass = 0; let fail = 0;
const ok = (cond, what, got) => {
  if (cond) { pass++; console.log('  ok   ' + what); }
  else { fail++; console.log('  FAIL ' + what + (got === undefined ? '' : ' — ' + got)); }
};

const br = await chromium.launch();
const ctx = await br.newContext({ viewport: { width: 1280, height: 900 } });
const pg = await ctx.newPage();

let calls = 0;
let refuse = true;
await pg.route('**/api/chat', async (route) => {
  calls++;
  if (refuse) return route.fulfill({ status: 400, contentType: 'application/json', body: DEGRADED,
    headers: { 'X-Vpl-Proxy': '1', 'Access-Control-Allow-Origin': '*' } });
  return route.fulfill({ status: 200, contentType: 'application/json', headers: { 'X-Vpl-Proxy': '1' },
    body: JSON.stringify({ choices: [{ message: { content: 'the second press worked' } }] }) });
});

await pg.goto(BASE, { waitUntil: 'networkidle' });
await pg.fill('#email', OWNER.email); await pg.fill('#pass', OWNER.pass);
await pg.click('#btn-login');
await pg.waitForSelector('#app:not([hidden])', { timeout: 40000 });
await pg.waitForTimeout(1500);

/* a key and an address, so the call is attempted at all */
await pg.evaluate(() => {
  localStorage.setItem('vpl.ai', JSON.stringify({
    url: 'https://api.nvidia.com/v1', model: 'granite-4', key: 'sk-test', savedAt: Date.now(),
  }));
});
await pg.reload({ waitUntil: 'networkidle' });
await pg.waitForSelector('#app:not([hidden])', { timeout: 40000 });

/* a note to ask about, so the dock has something on screen */
const id = await pg.evaluate(async () => {
  const db = await import('/lib/supabase.js');
  const all = await db.listNotes();
  return all[0]?.id || null;
});
await pg.evaluate((x) => { location.hash = x ? '#/n/' + x : '#/'; }, id);
await pg.waitForTimeout(1500);

await pg.fill('#dock .dock-input', 'say one word');
await pg.press('#dock .dock-input', 'Enter');
await pg.waitForTimeout(1800);

const said = ((await pg.textContent('#dock .dock-msg')) || '').trim();
ok(calls > 0, 'the request left the page', String(calls));
ok(/granite-4/.test(said), 'the refusal names the model that was asked for', said);
ok(/nvidia/i.test(said), 'and the host it went to', said);
ok(/DEGRADED/.test(said), 'and repeats what the endpoint actually said', said);
ok(!/^\{"status"/.test(said) && !/^\s*\{/.test(said), 'not as a wall of raw JSON', said);

const disabled = await pg.locator('#dock .dock-go').isDisabled().catch(() => false)
  || await pg.locator('#dock [data-a=toggle]').isDisabled().catch(() => false);
ok(!disabled, 'the button is usable again after a refusal', disabled ? 'still disabled' : '');

refuse = false;
await pg.fill('#dock .dock-input', 'say two words');
await pg.press('#dock .dock-input', 'Enter');
await pg.waitForTimeout(1800);
const out = ((await pg.textContent('#dock .dock-thread')) || '').trim();
ok(/second press worked/.test(out), 'and the next press actually reaches the model', out.slice(0, 80) || '(nothing)');
ok(calls >= 2, 'a refusal does not stop later calls', String(calls));

/* The sentence the settings dialog shows about the door.
 *
 * vn loads the settings module on the first press of the gear, so the dialog is
 * not there the instant the click lands — and against the live site that import
 * takes longer than against a local server. Poll for the sentence instead of
 * guessing a duration; a fixed wait here reported an empty line and looked
 * exactly like the feature being missing. */
await pg.click('#btn-ai');
let door = '';
const t0 = Date.now();
while (Date.now() - t0 < 15000) {
  door = ((await pg.textContent('#set-door').catch(() => '')) || '').trim();
  if (door) break;
  await pg.waitForTimeout(200);
}
ok(/nvidia/i.test(door) && /granite-4/.test(door), 'settings says the same thing before a call is made', door);

const errs = [];
pg.on('pageerror', (e) => errs.push(e.message));
ok(errs.length === 0, 'no page errors', errs.slice(0, 2).join(' · '));

await br.close();
console.log(`\n  ${pass} passed, ${fail} failed\n`);
process.exit(fail ? 1 : 0);
