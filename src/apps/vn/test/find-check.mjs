/* VPL-UX-01 — one field finds a thing without knowing which app it is in.
 *
 * It creates one note (vn) and one requirement (vr) with a unique phrase, opens
 * find on vn, and expects both apps to answer from the server-side search.
 * Everything it creates is deleted again. */
import { chromium } from 'playwright';
import { OWNER } from './_account.mjs';

const B = process.env.APP_URL || 'http://127.0.0.1:8102';
let pass = 0, fail = 0;
const ok = (c, what, extra = '') => { if (c) { pass++; console.log('  ok   ' + what); } else { fail++; console.log('  FAIL ' + what + (extra ? ' — ' + extra : '')); } };
const until = async (fn, ms = 8000) => {
  const t0 = Date.now();
  for (;;) { let v; try { v = await fn(); } catch { v = false; } if (v) return v; if (Date.now() - t0 > ms) return false; await new Promise(r => setTimeout(r, 150)); }
};

const br = await chromium.launch();
const page = await br.newPage({ viewport: { width: 1280, height: 900 } });
await page.goto(B, { waitUntil: 'networkidle' });
await page.fill('#email', OWNER.email);
await page.fill('#pass', OWNER.pass);
await page.click('#btn-login');
await page.waitForSelector('#app:not([hidden])', { timeout: 20000 });
await page.waitForTimeout(1200);

const phrase = 'findprobe ' + Date.now();
const made = await page.evaluate(async (ph) => {
  const vn = await import('/lib/supabase.js');
  const ses = await vn.session();
  const note = await vn.createNote({ title: ph, body: 'the note ' + ph });
  const cfg = window.__VPL_CONFIG__;
  const token = await vn.currentToken();
  const h = { apikey: cfg.anon, authorization: 'Bearer ' + token, 'content-type': 'application/json', prefer: 'return=representation' };
  const proj = await (await fetch(cfg.url + '/rest/v1/vr_projects', {
    method: 'POST', headers: h,
    body: JSON.stringify({ user_id: ses.user.id, title: 'find check ' + ph }),
  })).json();
  const pid = proj[0]?.id;
  const req = await (await fetch(cfg.url + '/rest/v1/vr_reqs', {
    method: 'POST', headers: h,
    body: JSON.stringify({ project_id: pid, user_id: ses.user.id, title: ph, statement: 'The system should find ' + ph, pos: 1 }),
  })).json();
  return { noteId: note.id, projectId: pid, reqId: req[0]?.id, cfg, token };
}, phrase);

ok(!!made.noteId && !!made.projectId && !!made.reqId, 'made one note and one requirement to find', JSON.stringify(made));

await page.click('#btn-find');
await page.waitForSelector('#vfind:not([hidden])');
await page.fill('#vfind-input', phrase);
const found = await until(async () => (await page.locator('.vfind-hit').count()) >= 2, 12000);
ok(found, 'both the note and the requirement are found from vn');
const listText = await page.locator('#vfind-list').innerText();
ok(/notes/i.test(listText), 'the hit says it lives in notes');
ok(/requirements/i.test(listText), 'and the hit says it lives in requirements');
ok((await page.locator('#vfind-input').inputValue()) === phrase, 'the field keeps what was typed');
await page.keyboard.press('Escape');
ok(await until(async () => !(await page.locator('#vfind').isVisible())), 'Escape closes find');

/* cleanup: delete the test rows again */
await page.evaluate(async (m) => {
  const vn = await import('/lib/supabase.js');
  const h = { apikey: m.cfg.anon, authorization: 'Bearer ' + m.token, 'content-type': 'application/json', prefer: 'return=minimal' };
  try { await fetch(m.cfg.url + '/rest/v1/vr_reqs?id=eq.' + m.reqId, { method: 'DELETE', headers: h }); } catch {}
  try { await fetch(m.cfg.url + '/rest/v1/vr_projects?id=eq.' + m.projectId, { method: 'DELETE', headers: h }); } catch {}
  try { await vn.deleteNote(m.noteId); } catch {}
}, made);

await br.close();
console.log(`find: ${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
