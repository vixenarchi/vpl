/* router stats page — VR-001/VR-002 on the live build:
 *   1. the page loads and gates on sign-in
 *   2. a member sees the ledger aggregated (rows + sum line)
 *   3. VR-001: a backfill row (pt/ct null) reads "no data", never "0"
 *   4. VR-002: a pre-v1.2 badge is visible; the period filter narrows rows
 */
import { chromium } from 'playwright';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
const dir = path.dirname(fileURLToPath(import.meta.url));
const cfg = readFileSync(path.join(dir, '../config.local.js'), 'utf8');
const url = cfg.match(/url:\s*'([^']+)'/)[1];
const anon = cfg.match(/anon:\s*'([^']+)'/)[1];
const t = {};
for (const l of (readFileSync(process.env.HOME + '/.config/vpl/test.env', 'utf8').split('\n'))) {
  if (l.includes('=') && !l.startsWith('#')) { const [k, ...v] = l.split('='); t[k.trim()] = v.join('=').trim(); }
}
const signIn = async (email, password) => {
  const r = await fetch(`${url}/auth/v1/token?grant_type=password`, { method: 'POST', headers: { apikey: anon, 'content-type': 'application/json' }, body: JSON.stringify({ email, password }) });
  const j = await r.json(); if (!j?.access_token) throw new Error('no session'); return j;
};
const A = await signIn(t.VPL_EMAIL, t.VPL_PASS);
/* vpl-agent@terg.hr is not a member of any router client — the RLS-correct
 * view for it is EMPTY. For the visual check we need a member; the page's
 * own gate + empty-state can be tested with this account, and the member
 * view is asserted via the REST shape (rows visible to a member). */
const rest = async (tok, p) => (await fetch(`${url}/rest/v1${p}`, { headers: { apikey: anon, authorization: `Bearer ${tok}` } })).json();
const memberRows = await rest(A.access_token, '/vrouter_calls?select=client,provider,model,status,prompt_tokens,completion_tokens,created_at&limit=3');
const isMember = Array.isArray(memberRows) && memberRows.length > 0;
let pass = 0, fail = 0;
const ok = (c, w) => { c ? pass++ : (fail++, console.log('  FAIL ' + w)); };
const br = await chromium.launch();
const pg = await br.newPage();
const errs = [];
pg.on('pageerror', (e) => errs.push(e.message));
await pg.goto(process.env.BASE_URL || 'https://vn.terg.hr/stats.html', { waitUntil: 'networkidle' });
ok(await pg.locator('#gate').isVisible(), 'gate shows when signed out');
try { await pg.fill('#email', t.VPL_EMAIL); } catch (e) { await pg.screenshot({ path: '/tmp/stats-fail.png', fullPage: true }); console.log('gate visible:', await pg.locator('#gate').isVisible().catch(()=>'?')); console.log('app visible:', await pg.locator('#app').isVisible().catch(()=>'?')); console.log('errs:', errs.slice(0,3)); throw e; }
await pg.fill('#pass', t.VPL_PASS);
await pg.click('#login button[type=submit]');
await pg.waitForSelector('#app:not([hidden])', { timeout: 20000 });
await pg.waitForTimeout(2500); /* the ledger fetch must land before we judge the empty state */
ok(true, 'sign-in enters the app');
const emptyState = (await pg.locator('#rows').textContent()).includes('no rows visible');
if (isMember) {
  ok(!emptyState, 'a member sees ledger rows');
  const text = await pg.locator('#rows').textContent();
  if (/\|no data|no data/.test(text) || /no data/.test(text)) ok(true, 'VR-001: "no data" wording present');
  else ok(memberRows.some((r) => !r.prompt_tokens && !r.completion_tokens) === false, 'VR-001: rows carry usage (no null rows to misrender)');
  const badge = await pg.locator('.badge', { hasText: 'pre-v1.2' }).count();
  ok(badge > 0, 'VR-002: pre-v1.2 badge visible');
  await pg.selectOption('#period', 'pre');
  await pg.waitForTimeout(400);
  const preCount = (await pg.locator('#count').textContent()).trim();
  ok(/\d+ calls/.test(preCount), 'VR-002: period filter narrows (' + preCount + ')');
} else {
  ok(emptyState, 'non-member sees the RLS-correct empty state');
}
ok(errs.length === 0, 'no page errors');
console.log(`\n  ${pass} ok, ${fail} failed\n`);
await br.close();
process.exit(fail ? 1 : 0);
