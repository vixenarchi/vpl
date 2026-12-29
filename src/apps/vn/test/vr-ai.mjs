/* vr — the model proposes, the person presses use it.
 *
 *   VR_URL=http://127.0.0.1:8101 node vr-ai.mjs
 *
 * The model is faked at the proxy, so this tests the app's manners: nothing
 * lands in the sheet until a button is pressed, the answer is read rather than
 * parsed as JSON, and the no-key hint tells the truth.
 */
import { chromium } from 'playwright';
import { OWNER, GUEST } from './_account.mjs';

const B = process.env.VR_URL || 'http://127.0.0.1:8101';
let pass = 0, fail = 0;
const until = async (fn, ms = 8000, step = 150) => {
  const t0 = Date.now();
  for (;;) {
    try { const v = await fn(); if (v) return v; } catch {}
    if (Date.now() - t0 > ms) return false;
    await new Promise((r) => setTimeout(r, step));
  }
};
const ok = (cond, what) => { cond ? pass++ : fail++; console.log(`  ${cond ? 'ok  ' : 'FAIL'} ${what}`); };

const REVIEW = [
  'Here is what I would change.',
  'VR-001 | statement | The hut shall keep the rain off the wood. | says what it does, not how',
  'VR-002 | strength | optional | nobody would block on it',
].join('\n');
const DRAFT = [
  'The hut shall have a floor 5 cm above the ground. | must | the hut',
  'The hut could have one window facing the sun. | wish | the hut',
].join('\n');
const GLOSSARY = 'damp course | a strip that stops water rising through the wall.';

let proxyCalls = 0;
function answer(body) {
  const text = JSON.stringify(body.messages || body);
  const content = /Turn it into requirements/.test(text) ? DRAFT
    : /Name the words/.test(text) ? GLOSSARY
    : REVIEW;
  return JSON.stringify({ choices: [{ message: { content } }] });
}

const br = await chromium.launch();

/* ── no key: the sheet says so instead of failing on click ───────────
 * "Without a key" is a state this suite has to arrange, not one it may assume:
 * a key saved to the account by another suite is adopted on sign-in, and then
 * the hint is correctly hidden and this test blames the app for it. */
{
  const ctx = await br.newContext();
  const pg = await ctx.newPage();
  await pg.goto(B, { waitUntil: 'networkidle' });
  await pg.fill('#email', OWNER.email);
  await pg.fill('#pass', OWNER.pass);
  await pg.click('#btn-login');
  await pg.waitForSelector('#app:not([hidden])');
  /* the key on the account is wiped first, and this browser starts empty */
  const wiped = await pg.evaluate(async () => {
    const cfg = window.__VPL_CONFIG__;
    const k = Object.keys(localStorage).find((x) => x.startsWith('sb-') && x.endsWith('-auth-token'));
    let tok = null;
    try { const s = JSON.parse(localStorage.getItem(k)); tok = s.access_token || s?.currentSession?.access_token; } catch {}
    const r = await fetch(cfg.url + '/rest/v1/vpl_ai?user_id=not.is.null', {
      method: 'DELETE', headers: { apikey: cfg.anon, authorization: 'Bearer ' + tok },
    });
    localStorage.removeItem('vpl.ai');
    return r.status;
  });
  ok(wiped < 300, 'the suite starts with no key on the account (' + wiped + ')');
  await pg.reload({ waitUntil: 'networkidle' });
  await pg.waitForSelector('#app:not([hidden])', { timeout: 20000 });
  /* the hint is drawn after the app has read the account's key row: an 800 ms
   * pause is a guess, and on the runner the guess was lost (the hint came a
   * round trip later, or the row read it had to fail on was still in flight) */
  let hintSeen = await until(async () => pg.locator('#ai-hint').isVisible().catch(() => false), 12000);
  if (!hintSeen) {
    /* the hint is drawn only on a document (it needs canWrite): if the reload
     * landed on the welcome screen, open the first document in the rail and
     * look again — the key is not the question in that state */
    const firstDoc = pg.locator('.proj-row .pick').first();
    if (await firstDoc.count()) await firstDoc.click().catch(() => {});
    hintSeen = await until(async () => pg.locator('#ai-hint').isVisible().catch(() => false), 15000);
  }
  ok(hintSeen, 'without a key the hint is visible' + (hintSeen ? '' : ' — welcome: ' + await pg.locator('#welcome').isVisible().catch(() => false)
    + ', rows in rail: ' + await pg.locator('.proj-row').count()
    + ', key row: ' + await pg.evaluate(async () => {
    const cfg = window.__VPL_CONFIG__;
    const k = Object.keys(localStorage).find((x) => x.startsWith('sb-') && x.endsWith('-auth-token'));
    let tok = null;
    try { const s = JSON.parse(localStorage.getItem(k)); tok = s.access_token || s?.currentSession?.access_token; } catch {}
    try {
      const r = await fetch(cfg.url + '/rest/v1/vpl_ai?select=user_id', { headers: { apikey: cfg.anon, authorization: 'Bearer ' + tok } });
      return r.status + ' ' + (await r.text()).slice(0, 80);
    } catch (e) { return String(e).slice(0, 80); }
  })));
  await pg.click('#ai-hint-open');
  /* opening the dialog adopts whatever the account holds first, so it can arrive
   * a round trip after the press — wait for it rather than for 300ms */
  ok(await until(async () => pg.locator('#ai-dialog[open]').isVisible().catch(() => false), 15000),
    'the hint opens the settings');
  /* the dialog is the shared one, and its fields are the shell's: #set-provider,
   * #set-key, #set-model, and a save button in the foot. It was rewritten, and
   * this suite kept asking for the v1 ids (#ai-key), so it had stopped running. */
  await pg.waitForSelector('#set-key', { timeout: 15000 });
  await pg.selectOption('#set-provider', 'openai').catch(() => {});
  await pg.fill('#set-key', 'sk-test');
  await pg.click('#ai-dialog [data-a=save]');
  await until(async () => pg.locator('#ai-hint').isHidden().catch(() => false), 15000);
  ok(await pg.locator('#ai-hint').isHidden(), 'the hint goes away once a key exists');
  /* and it puts the account back the way it found it */
  await pg.evaluate(async () => {
    const cfg = window.__VPL_CONFIG__;
    const k = Object.keys(localStorage).find((x) => x.startsWith('sb-') && x.endsWith('-auth-token'));
    let tok = null;
    try { const s = JSON.parse(localStorage.getItem(k)); tok = s.access_token || s?.currentSession?.access_token; } catch {}
    await fetch(cfg.url + '/rest/v1/vpl_ai?user_id=not.is.null', {
      method: 'DELETE', headers: { apikey: cfg.anon, authorization: 'Bearer ' + tok },
    }).catch(() => {});
  });
  await ctx.close();
}

/* ── with a model, on a fake proxy ────────────────────────────────── */
const ctx = await br.newContext({ viewport: { width: 1280, height: 900 } });
await ctx.addInitScript(() => {
  localStorage.setItem('vpl.ai', JSON.stringify({
    url: 'https://api.openai.com/v1', key: 'sk-test', model: 'gpt-4o-mini',
  }));
});
const pg = await ctx.newPage();
const errors = [];
pg.on('pageerror', (e) => errors.push(e.message));
pg.on('dialog', (d) => d.accept());
// nothing on our own origin answers /api/chat when serving statically
await pg.route('**/api/chat', (r) => r.fulfill({ status: 404, body: 'no function here' }));
await pg.route('https://api.terg.hr/chat', async (r) => {
  proxyCalls++;
  const body = JSON.parse(r.request().postData() || '{}');
  await r.fulfill({ status: 200, contentType: 'application/json', body: answer(body) });
});

await pg.goto(B, { waitUntil: 'networkidle' });
await pg.fill('#email', OWNER.email);
await pg.fill('#pass', OWNER.pass);
await pg.click('#btn-login');
await pg.waitForSelector('#app:not([hidden])');
await pg.waitForTimeout(1500);
await pg.click('#btn-new');
await pg.waitForTimeout(1200);
await pg.fill('#proj-title', 'vr-ai test');
await pg.waitForTimeout(800);

for (const s of ['The roof shall keep the rain out.', 'The hut shall be built in one weekend.']) {
  await pg.fill('#req-add', s);
  await pg.press('#req-add', 'Enter');
  await pg.waitForTimeout(700);
}

// ── the review
await pg.click('#btn-review');
await pg.waitForTimeout(1200);
ok(proxyCalls === 1, 'the call went through the shared proxy');
ok(await pg.locator('#review-dialog').isVisible(), 'the reading opens as a list');
ok((await pg.locator('#review-list li').count()) === 2, 'two proposals, one per line');
ok((await pg.textContent('#review-list')).includes('keep the rain off'), 'the value is kept next to the why');

// before pressing anything, the sheet is untouched
await pg.click('#review-x');
await pg.waitForTimeout(300);
ok(!(await pg.textContent('#rows')).includes('keep the rain off'), 'closing the dialog changes nothing');

await pg.click('#btn-review');
/* the review is a model call: its list arrives when it arrives */
await until(async () => (await pg.locator('#review-list li button[data-use]').count()) > 0, 25000);
await pg.locator('#review-list li button[data-use]').first().click();
/* the row is written, then the sheet repaints from what came back */
await until(async () => (await pg.locator('#rows').textContent()).includes('keep the rain off the wood'), 20000);
await pg.click('#review-x');
ok((await pg.locator('#rows').textContent()).includes('keep the rain off the wood'), 'use it writes the sentence');
ok((await pg.locator('#rows').textContent()).includes('says what it does') === false, 'the why is not written anywhere');

await pg.click('#btn-review');
await pg.waitForTimeout(1200);
await pg.click('#review-all');
await pg.waitForTimeout(1400);
const second = pg.locator('#rows tr[data-id]').nth(1).locator('.c-strength .chip-value');
ok(await until(async () => (await second.textContent()).includes('optional'), 8000),
  'use all moved the second row to optional: ' + (await second.textContent()).trim());

// ── draft from the brief
await pg.click('#brief summary');
await pg.waitForTimeout(300);
await pg.fill('#brief-text', 'A hut for one medium dog, built by three children in a weekend.');
await pg.click('#brief-ai');
await pg.waitForTimeout(1200);
ok(await pg.locator('#review-dialog').isVisible(), 'drafting opens the same kind of list');
ok((await pg.locator('#review-list li').count()) === 2, 'two drafted rows');
await pg.click('#review-all');
await pg.waitForTimeout(1400);
ok((await pg.locator('#rows tr[data-id]').count()) === 4, 'both drafted rows are in the sheet');
ok((await pg.textContent('#rows')).includes('one window facing the sun'), 'and they say what the model proposed');

// ── the glossary proposes words
await pg.click('#btn-glossary');
await pg.waitForTimeout(300);
await pg.click('#term-suggest');
await pg.waitForTimeout(1200);
ok(await pg.locator('#review-dialog').isVisible(), 'a word arrives as a proposal too');
ok((await pg.textContent('#review-list')).includes('damp course'), 'the word is named');
await pg.click('#review-all');
await pg.waitForTimeout(1200);
ok((await pg.locator('#term-list li').count()) === 1, 'use it puts the word in the glossary');
ok((await pg.inputValue('#term-list li input')).includes('stops water'), 'with its meaning');

ok(errors.length === 0, 'no page errors' + (errors.length ? ': ' + errors[0] : ''));

await pg.click('#glossary-x');
await pg.waitForTimeout(200);
await pg.locator('.proj-row.on .kill').click();
await pg.waitForTimeout(1200);

console.log(`\n${pass} passed, ${fail} failed`);
await br.close();
process.exit(fail ? 1 : 0);
