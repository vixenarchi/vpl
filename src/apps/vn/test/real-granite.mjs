/* Granite, from the browser, against the live suite. Not in the gate.
 *
 *   node real-granite.mjs            # https://vn.terg.hr
 *   BASE_URL=http://127.0.0.1:8102 node real-granite.mjs
 *
 * What it proves, in the order a person meets it:
 *   1. the settings list offers "Granite (ours)" with its address and model;
 *   2. the dialog says out loud that no key is needed, and saves with the field
 *      empty — an empty key here is the right answer, not a missing one;
 *   3. the test button gets an answer through this app's own door;
 *   4. the dock, on a real note, gets an answer with no key stored anywhere.
 *
 * It needs a live model, so it is slow on the first call after the GPU has been
 * idle (a cold start measured at ~106 s). The door waits 240 s.
 */
import { chromium } from 'playwright';
import { OWNER } from './_account.mjs';

const BASE = process.env.BASE_URL || 'https://vn.terg.hr';
const WAIT = Number(process.env.GRANITE_WAIT || 260000);

let pass = 0; let fail = 0;
const ok = (cond, what, got) => {
  if (cond) { pass++; console.log('  ok   ' + what); }
  else { fail++; console.log('  FAIL ' + what + (got === undefined ? '' : ' — ' + got)); }
};

const br = await chromium.launch();
const ctx = await br.newContext({ viewport: { width: 1280, height: 900 } });
const pg = await ctx.newPage();
const errs = [];
pg.on('pageerror', (e) => errs.push(e.message));

await pg.goto(BASE, { waitUntil: 'networkidle' });
await pg.fill('#email', OWNER.email); await pg.fill('#pass', OWNER.pass);
await pg.click('#btn-login');
await pg.waitForSelector('#app:not([hidden])', { timeout: 40000 });
await pg.waitForTimeout(2000);

/* 1 + 2 — the provider and what the dialog says about it */
await pg.click('#btn-ai');
await pg.waitForSelector('#ai-dialog[open]', { timeout: 15000 });
await pg.click('#ai-dialog [data-tab=model]');
await pg.selectOption('#set-provider', 'granite');
await pg.waitForTimeout(300);
const url = await pg.inputValue('#set-url');
const model = await pg.inputValue('#set-model');
ok(/eva-granite/.test(url) && model === 'granite4.2:3b', 'the provider fills the address and the model', url + ' ' + model);
const door = ((await pg.textContent('#set-door')) || '').trim();
ok(/No key is needed/i.test(door), 'and says no key is needed', door);

await pg.fill('#set-key', '');
await pg.click('#ai-dialog [data-a=save]');
await pg.waitForTimeout(300);
const saved = ((await pg.textContent('.set-msg')) || '').trim();
const store = await pg.evaluate(() => JSON.parse(localStorage.getItem('vpl.ai') || '{}'));
ok(/saved/.test(saved) && !store.key && store.model === 'granite4.2:3b', 'it saves with the key field empty', saved);

/* 3 — the settings test button */
await pg.click('#ai-dialog [data-a=test]');
let said = '';
const t0 = Date.now();
while (Date.now() - t0 < WAIT) {
  said = ((await pg.textContent('.set-msg')) || '').trim();
  if (/answered|said no|could not reach/.test(said)) break;
  await pg.waitForTimeout(1000);
}
ok(/it answered/.test(said), 'the test button gets an answer with no key', said.slice(0, 140));
console.log(`       (${Math.round((Date.now() - t0) / 1000)} s)`);
await pg.click('#ai-dialog [data-a=close]').catch(() => {});

/* 4 — the dock, on a real note */
const id = await pg.evaluate(async () => {
  const db = await import('/lib/supabase.js');
  const all = await db.listNotes();
  return (all.find((n) => (n.preview || '').length > 60) || all[0])?.id;
});
await pg.evaluate((x) => { location.hash = '#/n/' + x; }, id);
await pg.waitForTimeout(1500);
await pg.fill('#dock .dock-input', 'Reci jednom riječju: radi');
await pg.press('#dock .dock-input', 'Enter');
let answer = ''; let msg = '';
const t1 = Date.now();
while (Date.now() - t1 < WAIT) {
  msg = ((await pg.textContent('#dock .dock-msg')) || '').trim();
  answer = ((await pg.textContent('#dock .dock-row.it .dock-text').catch(() => '')) || '').trim();
  if (answer) break;
  if (msg && !/thinking/i.test(msg)) break;
  await pg.waitForTimeout(1000);
}
ok(!!answer, 'the dock answers about the note on screen', answer.slice(0, 80) || msg.slice(0, 140));
console.log(`       (${Math.round((Date.now() - t1) / 1000)} s)`);

ok(errs.length === 0, 'no page errors', errs.slice(0, 2).join(' · '));

await br.close();
console.log(`\n  ${pass} passed, ${fail} failed\n`);
process.exit(fail ? 1 : 0);
