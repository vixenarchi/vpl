/* VPL-UX-02 — while a new item is on the wire the create control disables and
 * says it is busy; a second press cannot make a second row. */
import { chromium } from 'playwright';
import { OWNER } from './_account.mjs';

const B = process.env.APP_URL || 'http://127.0.0.1:8102';
let pass = 0, fail = 0;
const ok = (c, what, extra = '') => { if (c) { pass++; console.log('  ok   ' + what); } else { fail++; console.log('  FAIL ' + what + (extra ? ' — ' + extra : '')); } };
const until = async (fn, ms = 8000) => {
  const t0 = Date.now();
  for (;;) { let v; try { v = await fn(); } catch { v = false; } if (v) return v; if (Date.now() - t0 > ms) return false; await new Promise(r => setTimeout(r, 100)); }
};

const br = await chromium.launch();
const page = await br.newPage({ viewport: { width: 1280, height: 900 } });
let creates = 0;
let createdId = null;
page.on('response', async (r) => {
  if (r.request().method() === 'POST' && /\/rest\/v1\/vn_notes/.test(r.url())) {
    creates++;
    try { const j = await r.json(); createdId = (Array.isArray(j) ? j[0] : j)?.id || createdId; } catch {}
  }
});
await page.goto(B, { waitUntil: 'networkidle' });
await page.fill('#email', OWNER.email);
await page.fill('#pass', OWNER.pass);
await page.click('#btn-login');
await page.waitForSelector('#app:not([hidden])', { timeout: 20000 });
await page.waitForTimeout(900);

/* hold the insert for 900 ms so a person has time to press twice */
await page.route('**/rest/v1/vn_notes*', async (route) => {
  if (route.request().method() === 'POST') await new Promise((r) => setTimeout(r, 900));
  await route.continue();
});

await page.click('#btn-new');
await page.waitForTimeout(120);
const state = await page.evaluate(() => {
  const b = document.getElementById('btn-new');
  return { disabled: b.disabled, busy: b.getAttribute('aria-busy'), title: b.title };
});
ok(state.disabled && state.busy === 'true', 'the create button disables while saving (VPL-UX-02)', JSON.stringify(state));
ok(/creating/i.test(state.title), 'and says it is creating', state.title);
await page.evaluate(() => { const b = document.getElementById('btn-new'); b.click(); b.click(); });
await until(async () => createdId !== null, 15000);
await until(async () => !(await page.evaluate(() => document.getElementById('btn-new').disabled)), 15000);
ok(creates === 1, 'a second press while pending does not create a second row', String(creates));
const after = await page.evaluate(() => {
  const b = document.getElementById('btn-new');
  return { disabled: b.disabled, busy: b.getAttribute('aria-busy'), title: b.title };
});
ok(!after.disabled && after.busy === null, 'the button comes back after the row lands', JSON.stringify(after));

if (createdId) await page.evaluate(async (id) => {
  const vn = await import('/lib/supabase.js');
  try { await vn.deleteNote(id); } catch {}
}, createdId);
await br.close();
console.log(`pending: ${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
