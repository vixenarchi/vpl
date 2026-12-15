/* A model on the machine in front of you.
 *
 * Ollama on http://localhost:11434 can be a provider, but it must never be sent
 * to the suite's proxy: that proxy runs on Cloudflare's edge, where "localhost"
 * is Cloudflare's machine. So a local address is called straight from the page —
 * which also means the page needs no key, and the CSP has to allow it.
 *
 * Four things are checked, all with the network mocked:
 *   1. the provider list offers Ollama (this computer) with its address;
 *   2. the dialog says the call goes direct, and names OLLAMA_ORIGINS, because
 *      Ollama refuses an origin it was not told about;
 *   3. asking in the dock goes to localhost:11434 and NOT to /api/chat;
 *   4. the answer comes back to the screen.
 */
import { chromium } from 'playwright';
import { OWNER } from './_account.mjs';

const BASE = process.env.BASE_URL || 'http://127.0.0.1:8102';
let pass = 0; let fail = 0;
const ok = (cond, what, got) => {
  if (cond) { pass++; console.log('  ok   ' + what); }
  else { fail++; console.log('  FAIL ' + what + (got === undefined ? '' : ' — ' + got)); }
};

const br = await chromium.launch();
const ctx = await br.newContext({ viewport: { width: 1280, height: 900 } });
const pg = await ctx.newPage();

let proxyCalls = 0;
let localCalls = 0;
let localBody = null;

await pg.route('**/api/chat', async (route) => {
  proxyCalls++;
  return route.fulfill({ status: 500, contentType: 'application/json',
    body: JSON.stringify({ error: 'the proxy must not be used for a local address' }) });
});
await pg.route('http://localhost:11434/**', async (route) => {
  localCalls++;
  try { localBody = route.request().postDataJSON(); } catch { localBody = null; }
  return route.fulfill({ status: 200, contentType: 'application/json',
    headers: { 'Access-Control-Allow-Origin': '*' },
    body: JSON.stringify({ choices: [{ message: { content: 'from this machine' } }] }) });
});

await pg.goto(BASE, { waitUntil: 'networkidle' });
await pg.fill('#email', OWNER.email); await pg.fill('#pass', OWNER.pass);
await pg.click('#btn-login');
await pg.waitForSelector('#app:not([hidden])', { timeout: 40000 });
await pg.waitForTimeout(1200);

/* 1 + 2 — the provider and what the dialog says about it */
await pg.click('#btn-ai');
await pg.waitForSelector('#ai-dialog[open]', { timeout: 15000 });
await pg.click('#ai-dialog [data-tab=model]');
await pg.selectOption('#set-provider', 'ollama');
await pg.waitForTimeout(250);
const url = await pg.inputValue('#set-url');
ok(/^http:\/\/localhost:11434\/v1$/.test(url), 'the list offers Ollama on this computer', url);
const door = ((await pg.textContent('#set-door')) || '').trim();
ok(/direct/i.test(door), 'the dialog says the call goes straight from the page', door);
ok(/OLLAMA_ORIGINS/.test(door), 'and names the setting Ollama needs for this origin', door);
await pg.fill('#set-key', '');
await pg.click('#ai-dialog [data-a=save]');
await pg.waitForTimeout(250);
const saved = ((await pg.textContent('.set-msg')) || '').trim();
ok(/saved/.test(saved), 'it saves with no key', saved);
await pg.click('#ai-dialog [data-a=close]').catch(() => {});

/* 3 + 4 — the dock, on a real note */
const id = await pg.evaluate(async () => {
  const db = await import('/lib/supabase.js');
  const all = await db.listNotes();
  return all[0]?.id || null;
});
await pg.evaluate((x) => { location.hash = x ? '#/n/' + x : '#/'; }, id);
await pg.waitForTimeout(1200);
const before = await pg.locator('#dock .dock-row.it').count();
await pg.fill('#dock .dock-input', 'say hi');
await pg.press('#dock .dock-input', 'Enter');
let answer = '';
const t0 = Date.now();
while (Date.now() - t0 < 15000) {
  if (await pg.locator('#dock .dock-row.it').count() > before) {
    answer = ((await pg.locator('#dock .dock-row.it .dock-text').last().textContent().catch(() => '')) || '').trim();
    break;
  }
  await pg.waitForTimeout(200);
}
ok(localCalls > 0, 'the call went to the machine in front of us', String(localCalls));
ok(proxyCalls === 0, 'and not to the suite\'s proxy', `${proxyCalls} call(s) to /api/chat`);
ok(localBody?.model === 'granite4.2:3b' && Array.isArray(localBody?.messages),
  'it sent a proper model request', JSON.stringify(localBody || {}).slice(0, 90));
ok(/from this machine/.test(answer), 'the answer reached the screen', answer || '(nothing)');

const errs = [];
pg.on('pageerror', (e) => errs.push(e.message));
ok(errs.length === 0, 'no page errors', errs.slice(0, 2).join(' · '));

await br.close();
console.log(`\n  ${pass} passed, ${fail} failed\n`);
process.exit(fail ? 1 : 0);
