/* vi — the balloon and the evidence, without spending a call.
 *
 * Both doors are mocked by a route, so the whole real code path runs — fetch ->
 * balloon -> "use it" -> database, and fetch -> results -> bubble -> draft — but
 * the answers are ours and nothing is spent.
 *
 * The search *used* to be live and to need a real key, which meant this suite sat
 * outside the gate: a check that cannot run without a secret is a check that is
 * not running. What the suite is about is the path, not Tavily's index, so the
 * route answers the /api/search request with two canned results and a
 * placeholder key is enough to make the app ask. With a real VPL_SEARCH_KEY set
 * the same script searches for real; VPL_MOCK_SEARCH=1 keeps it mocked anyway.
 *
 *   node vi-ai.mjs                          # mocked, no key needed, in the gate
 *   VPL_SEARCH_KEY=tvly-… node vi-ai.mjs    # live search
 */
import { chromium } from 'playwright';
import { OWNER, GUEST } from './_account.mjs';

/* The theme left the bar: it is one press inside settings now (◐ next to the
 * word), and the palette tab underneath has all three. This is the same press. */
async function darkMode(pgOrPage) {
  const pg = pgOrPage;
  await pg.click('#btn-ai');
  await pg.waitForSelector('#ai-dialog[open]');
  await pg.click('#ai-dialog [data-a=mode]');
  await pg.waitForTimeout(150);
  await pg.click('#ai-dialog [data-a=close]');
  await pg.waitForTimeout(150);
}

const B = process.env.VI_URL || 'http://127.0.0.1:8100';
const KEY = process.env.VPL_SEARCH_KEY || 'test-search-key-not-real';
const PROV = process.env.VPL_SEARCH_PROVIDER || 'tavily';
const MOCK_SEARCH = !process.env.VPL_SEARCH_KEY || process.env.VPL_MOCK_SEARCH === '1';

let pass = 0, fail = 0;
const ok = (c, n) => { c ? (pass++, console.log('  ok  ' + n)) : (fail++, console.log('  FAIL ' + n)); };

const br = await chromium.launch();
const pg = await br.newPage({ viewport: { width: 1280, height: 900 } });
pg.on('pageerror', (e) => console.log('  log ' + e.message));

// canned model answers, one per stage, served by the real /api/chat route
const canned = [
  '1. Roof inspection reports as a photo-to-PDF pack\n2. Warranty claims log shared with the client\n3. Quote builder from a roof measurement\n4. Crew scheduling across three sites\n5. Material leftovers marketplace',
  'customer: roofing firms of 20-80 people in Croatia and Austria\nproblem: quotes live in Excel and nobody knows the margin\nsize: about 1 900 firms, [assumption] 15 % would pay 200 EUR a month\nproves it: five firms hand over one real quote to rebuild',
];
let call = 0;
let slowNext = false;
const sent = [];
await pg.route('**/api/chat', async (route) => {
  try { sent.push(JSON.parse(route.request().postData() || '{}')); } catch {}
  const content = canned[Math.min(call++, canned.length - 1)];
  /* one slow answer, so the waiting state can be seen before it lands */
  if (slowNext) { slowNext = false; await new Promise((r) => setTimeout(r, 1500)); }
  await route.fulfill({
    status: 200,
    contentType: 'application/json',
    headers: { 'X-Vpl-Proxy': '1' },
    body: JSON.stringify({ choices: [{ message: { content } }] }),
  });
});

/* The search door, answered the way Tavily answers it: title, url, content.
 * The app does its own work on top — hosts, a bubble, a source link, a draft —
 * and none of that is the search provider's business. */
if (MOCK_SEARCH) {
  await pg.route('**/api/search', async (route) => {
    const cors = {
      'access-control-allow-origin': '*',
      'access-control-allow-methods': 'POST, OPTIONS',
      'access-control-allow-headers': 'content-type, authorization, apikey',
    };
    if (route.request().method() === 'OPTIONS') return route.fulfill({ status: 204, headers: cors, body: '' });
    return route.fulfill({
      status: 200,
      headers: { ...cors, 'content-type': 'application/json' },
      body: JSON.stringify({
        results: [
          { title: 'Croatian roofing firms: market size 2024', url: 'https://example.hr/trziste-krovova',
            content: 'There are about 1 900 roofing firms in Croatia and Austria, most under 80 people.' },
          { title: 'Why quotes fail: margin is invisible', url: 'https://example.at/studie-quotes',
            content: 'Firms that quote from a spreadsheet cannot see the margin until the job is done.' },
        ],
      }),
    });
  });
}

await pg.goto(B, { waitUntil: 'networkidle' });
await pg.evaluate(([k, p]) => {
  localStorage.setItem('vpl.ai', JSON.stringify({ url: 'https://api.openai.com/v1', key: 'test-only', model: 'gpt-4o-mini' }));
  localStorage.setItem('vpl.search', JSON.stringify({ provider: p, key: k }));
}, [KEY, PROV]);

await pg.fill('#email', OWNER.email);
await pg.fill('#pass', OWNER.pass);
await pg.click('#btn-login');
await pg.waitForSelector('#app:not([hidden])');
await pg.waitForTimeout(700);
await pg.click('#btn-new');
await pg.waitForTimeout(1200);
await pg.fill('#proj-title', 'vi-ai test');
await pg.press('#proj-title', 'Enter');
await pg.waitForTimeout(500);

// ── the balloon: ideas are proposed, not inserted
/* I-1: a slow model used to look like a dead button — no message, no counter,
 * the button still enabled. Now the panel counts the seconds and the button
 * says it is waiting. */
slowNext = true;
await pg.click('#notes-ai');
const ticking = await pg.waitForFunction(
  () => /thinking — \d+s/.test(document.getElementById('notes-msg')?.textContent || ''),
  null, { timeout: 6000 },
).then(() => true).catch(() => false);
ok(ticking, 'while the model works, the panel says "thinking — Ns"');
ok(await pg.locator('#notes-ai').isDisabled(), 'and the button is disabled while waiting');
/* the busy balloon is already there; the answer is the one that is not busy */
await pg.waitForSelector('.panel[data-stage="ideation"] .bubble:not(.bubble-busy)', { timeout: 15000 });
ok(!(await pg.locator('#notes-ai').isDisabled()), 'the button comes back when the answer lands');
ok((await pg.locator('.note').count()) === 0, 'nothing hits the wall before you agree');
const bt = await pg.textContent('.panel[data-stage="ideation"] .bubble-text');
ok((bt.match(/\n/g) || []).length >= 3, 'the balloon lists the ideas');
await pg.click('.panel[data-stage="ideation"] .bubble-act button.primary');
await pg.waitForTimeout(1500);
ok((await pg.locator('.note').count()) === 5, 'taking the balloon puts five notes on the wall');
ok((await pg.locator('.bubble').count()) === 0, 'the balloon leaves when it is used');

// ── the balloon can be dropped
await pg.click('#notes-ai');
await pg.waitForSelector('.panel[data-stage="ideation"] .bubble');
await pg.click('.panel[data-stage="ideation"] .bubble-act button.ghost');
ok((await pg.locator('.panel[data-stage="ideation"] .bubble').count()) === 0, 'drop closes it and changes nothing');
ok((await pg.locator('.note').count()) === 5, 'still five notes');

// ── explore: search finds facts with sources
await pg.click('.note .go >> nth=0');
await pg.waitForTimeout(400);
await pg.click('#explore-search');
await pg.waitForSelector('.panel[data-stage="exploration"] .bubble .bubble-src', { timeout: 25000 });
const links = await pg.locator('.panel[data-stage="exploration"] .bubble-src').count();
ok(links >= 1, `search returned ${links} source link(s)`);
await pg.click('.panel[data-stage="exploration"] .bubble-act button.primary');
await pg.waitForTimeout(400);
ok((await pg.inputValue('#explore-text')).includes('http') === false && (await pg.inputValue('#explore-text')).length > 30,
   'facts land as text in the draft');

// ── explore: the model sketches, the person takes it
await pg.click('#explore-ai');
// the search bubble is already on screen, so wait for the sketch itself
for (let i = 0; i < 40 && !/customer:/.test(await pg.textContent('.panel[data-stage="exploration"] .bubble-text').catch(() => '')); i++) {
  await pg.waitForTimeout(500);
}
// the model no longer writes from memory: the search happens first and its
// results travel in the prompt, as the only numbers allowed
const withFacts = sent.map((b) => (b.messages || []).find((m) => m.role === 'user')?.content || '')
  .filter((t) => t.includes('Search results:'));
const asked = withFacts[0] || '';
ok(withFacts.length >= 1, 'the sketch was handed the search results');
ok(/\([a-z0-9.-]+\.[a-z]{2,}\)/i.test(asked), 'and a host to cite them by');
ok((await pg.locator('.panel[data-stage="exploration"] .bubble-src').count()) >= 1, 'the sketch shows its sources');
ok((await pg.textContent('.panel[data-stage="exploration"] .bubble-text')).includes('customer:'), 'the sketch names a customer');
await pg.click('.panel[data-stage="exploration"] .bubble-act button.primary');
await pg.waitForTimeout(300);
ok((await pg.inputValue('#explore-text')).includes('customer:'), 'draft accepted');

await pg.screenshot({ path: '/tmp/vi-balloon.png' });
await darkMode(pg);
await pg.waitForTimeout(400);
await pg.screenshot({ path: '/tmp/vi-dark2.png' });

// tidy up after itself: the test owns one project and deletes it
pg.on('dialog', (d) => d.accept());
/* The rail repaints, and a row found once can be gone by the click — the same
 * trap the notes app hit. The project was opened above, so `.on` is what the rail
 * says; if it is not there yet, wait for it rather than assuming one moment. */
/* the kill chip lives on the selected row of the rail; hover it into view and
 * dispatch if the actionability check cannot hold it still */
await pg.waitForSelector('.proj-row.on', { timeout: 20000 });
await pg.locator('.proj-row.on').first().hover().catch(() => {});
const viKill = pg.locator('.proj-row.on .kill').first();
const viKilled = await viKill.click({ timeout: 8000 }).then(() => true).catch(() => false);
if (!viKilled) await viKill.evaluate((el) => el.click()).catch(() => {});
/* Poll, do not guess: under the gate four lanes share the machine and 1.2 s was
 * not always enough for the delete to come back — the check failed on a slow
 * neighbour, not on a leak. */
let title = 'vi-ai test';
const t0 = Date.now();
while (Date.now() - t0 < 15000) {
  title = await pg.inputValue('#proj-title').catch(() => '');
  if (title !== 'vi-ai test') break;
  await pg.waitForTimeout(200);
}
ok(title !== 'vi-ai test', 'the test project was deleted again', title);

console.log(`\n${pass} passed, ${fail} failed`);
await br.close();
process.exit(fail ? 1 : 0);
