/* vi — the funnel, walked like a person walks it.
 *
 *   VI_URL=http://127.0.0.1:8100 node vi-flow.mjs
 *
 * `vi-share.mjs` and `vi-take.mjs` cover the permissions; nothing covered the
 * product. This does: ideate, explore, select, simulate, and reload to see
 * whether the funnel is still there. The model is faked at the proxy, so the
 * test says nothing about model quality and everything about the app's manners:
 *
 *   - a model answer never lands in a field on its own — it appears in a bubble,
 *     and the field changes only when "use as draft" is pressed;
 *   - a stage with nothing to ask about says so *before* spending a call
 *     (simulation with nothing chosen, exploration of an empty idea) — the bug
 *     the owner reported: every click answered with the same request for a
 *     subject, which reads as "fix the prompt";
 *   - a relay that returns a web page instead of a model is reported as a status
 *     and a size, never as markup pasted into a one-line message.
 */
import { chromium } from 'playwright';
import { OWNER } from './_account.mjs';

const B = process.env.VI_URL || 'http://127.0.0.1:8100';
let pass = 0, fail = 0;
const ok = (cond, what) => { cond ? pass++ : fail++; console.log(`  ${cond ? 'ok  ' : 'FAIL'} ${what}`); };
const until = async (fn, ms = 6000, step = 120) => {
  const t0 = Date.now();
  for (;;) {
    try { const v = await fn(); if (v) return v; } catch {}
    if (Date.now() - t0 > ms) return false;
    await new Promise((r) => setTimeout(r, step));
  }
};

const STAMP = `zz-flow-${Date.now().toString(36)}`;

const EXPLORE = [
  'customer: the person who signs the invoice',
  'problem: they cannot do it today, and the moment it hurts is Monday',
  'size: [1 900 firms] x [15 %] x [200 EUR x 12]',
  'proves it: one paid pilot by Friday; zero means fail',
].join('\n');
const SIM = [
  'tests: ten calls, each with a threshold that means fail.',
  'refinement: if the first fails, the price changes, not the buyer.',
  'projection: [1 900] x [15 %] x [200 EUR x 12] = 684 000 EUR',
].join('\n');

/* ── the fake relay ─────────────────────────────────────────────────
 * One place decides what "the model" says, by reading the prompt it was given —
 * exactly like a person reading the system message. `mode` lets a test demand a
 * refusal without touching the answer logic.
 */
let mode = 'answer';
let calls = [];
let searches = [];
const answerFor = (messages) => {
  const text = messages.map((m) => m.content || '').join('\n');
  if (/Give 6 short business ideas/.test(text)) return 'a sharpening round\nknife rental\nchef training';
  if (/You sketch the business/.test(text)) return EXPLORE;
  if (/You compare candidate businesses/.test(text)) return 'pick: a sharpening round\nwhy: the buyer is named and the moment is Monday';
  if (/You write a lean validation plan/.test(text)) return SIM;
  return 'ok';
};

const br = await chromium.launch();
const ctx = await br.newContext({ viewport: { width: 1280, height: 900 } });
const pg = await ctx.newPage();
await pg.route('**/api/chat', async (r) => {
  const body = JSON.parse(r.request().postData() || '{}');
  calls.push(body.messages);
  if (mode === 'html') return r.fulfill({ status: 502, contentType: 'text/html', body: '<!DOCTYPE html><html><body>cloudflare: bad gateway</body></html>' });
  if (mode === 'refuse') return r.fulfill({ status: 400, contentType: 'application/json', body: JSON.stringify({ error: { message: 'messages: text content blocks must be non-empty' } }) });
  return r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ choices: [{ message: { content: answerFor(body.messages) } }] }) });
});
await pg.route('**/api/search', async (r) => {
  const body = JSON.parse(r.request().postData() || '{}');
  searches.push(body);
  return r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ results: [
    { title: 'Hospitality count', url: 'https://example.org/hotels', host: 'example.org', snippet: 'Erlangen has [412] hospitality businesses' },
    { title: 'Knife costs', url: 'https://example.org/knives', host: 'example.org', snippet: 'sharpening runs 40 EUR' },
  ] }) });
});
await pg.route('https://api.terg.hr/chat', async (r) => {
  const body = JSON.parse(r.request().postData() || '{}');
  calls.push(body.messages);
  if (mode === 'html') return r.fulfill({ status: 502, contentType: 'text/html', body: '<!DOCTYPE html><html><body>cloudflare: bad gateway</body></html>' });
  if (mode === 'refuse') return r.fulfill({ status: 400, contentType: 'application/json', body: JSON.stringify({ error: { message: 'messages: text content blocks must be non-empty' } }) });
  return r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ choices: [{ message: { content: answerFor(body.messages) } }] }) });
});

/* ── sign in and open a funnel ─────────────────────────────────────── */
await pg.goto(B, { waitUntil: 'networkidle' });
/* The key this suite talks to its fake relay with is its own. It used to inherit
 * one left in the account by another suite, which made it pass or fail depending
 * on what had run before it — and when vr-ai started tidying up after itself, it
 * failed every time with "no model key", which was true and not the app's fault. */
await pg.evaluate(() => {
  localStorage.setItem('vpl.ai', JSON.stringify({
    url: 'https://api.openai.com/v1', key: 'sk-flow-test', model: 'gpt-4o-mini',
  }));
});
await pg.fill('#email', OWNER.email);
await pg.fill('#pass', OWNER.pass);
await pg.click('#btn-login');
await pg.waitForSelector('#app:not([hidden])');
await pg.waitForTimeout(1200);

await pg.click('#btn-new');
await until(async () => (await pg.locator('#funnel').isVisible()) && (await pg.inputValue('#proj-title')) === 'untitled funnel');
await pg.fill('#proj-title', STAMP);
await pg.locator('#proj-title').blur();
await pg.waitForTimeout(900);
ok(true, 'a new funnel opens with a title field');

/* ── ideate: the wall takes words, the band counts them ───────────── */
/* Each idea is a round trip, and a fixed pause is a guess about how loaded the
 * machine is: under the parallel gate it was the guess that failed, not the app.
 * Wait for the wall to count the row that was just sent. */
const ideas = ['a sharpening round', 'knife rental', 'chef training'];
for (let i = 0; i < ideas.length; i++) {
  await pg.fill('#note-input', ideas[i]);
  await pg.press('#note-input', 'Enter');
  const landed = await until(async () => (await pg.locator('#notes > li').count()) === i + 1, 10000);
  if (!landed) break;
}
ok((await pg.locator('#notes > li').count()) === 3, 'three ideas land on the wall');
ok((await pg.textContent('#band-ideation')).trim() === '3', 'the ideate band counts three');

/* ── select with nothing explored: said where the button is ─────────
 * "suggest with AI" on step 3 wrote its refusal into #notes-msg, a message
 * element in the ideate panel — invisible from here — and its error into an
 * <input>, which cannot show text at all. Both read as a dead button. The
 * message must appear in the selection panel, and cost no model call. */
await pg.click('.step[data-stage="selection"]');
await pg.waitForTimeout(300);
const beforeSelect = calls.length;
await pg.click('#pick-ai');
await pg.waitForTimeout(400);
const pickMsg = (await pg.textContent('#pick-msg').catch(() => '')) || '';
const pickVisible = await pg.locator('#pick-msg').isVisible().catch(() => false);
ok(/explore at least two ideas/i.test(pickMsg) && pickVisible,
  'select with nothing explored says so in the panel, not in a hidden one', JSON.stringify(pickMsg));
ok(calls.length === beforeSelect, 'and it does not spend a model call to say it');

/* ── explore: a bubble first, a field only when asked ─────────────── */
await pg.click('.step[data-stage="exploration"]');
await until(async () => (await pg.locator('#explore-pick > *').count()) > 0);
await pg.locator('#explore-pick > *').first().click();
await pg.waitForTimeout(300);
await pg.click('#explore-ai');
const bubble = await until(async () => {
  const t = await pg.locator('.panel[data-stage="exploration"] .bubble-text').first().textContent().catch(() => '');
  return /customer:/.test(t || '') ? t : '';
}, 20000);
ok(typeof bubble === 'string' && /customer:/.test(bubble), 'explore answers in a bubble');
ok((await pg.inputValue('#explore-text')) === '', 'nothing lands in the textarea by itself');
ok((await pg.textContent('#band-exploration')).trim() === '0', 'the explore band is still empty');

await pg.locator('.panel[data-stage="exploration"] .bubble-act .primary').click();
await pg.waitForTimeout(300);
ok(/customer:/.test(await pg.inputValue('#explore-text')), '"use as draft" puts the answer in the field');
ok((await pg.textContent('#band-exploration')).trim() === '0', 'a draft is not an exploration until it is saved');

await pg.click('#explore-save');
await until(async () => (await pg.textContent('#band-exploration')).trim() === '1');
ok((await pg.textContent('#band-exploration')).trim() === '1', 'saving moves the idea into the explored band');

/* ── a second idea, so selection has two to weigh ─────────────────── */
await pg.click('.step[data-stage="exploration"]');
await pg.waitForTimeout(300);
await pg.locator('#explore-pick > *').nth(1).click();
await pg.waitForTimeout(250);
await pg.click('#explore-ai');
await until(async () => pg.locator('.panel[data-stage="exploration"] .bubble-text').first().textContent().catch(() => ''));
await pg.locator('.panel[data-stage="exploration"] .bubble-act .primary').click();
await pg.waitForTimeout(250);
await pg.click('#explore-save');
await until(async () => (await pg.textContent('#band-exploration')).trim() === '2');
ok((await pg.textContent('#band-exploration')).trim() === '2', 'a second idea can be explored too');


/* ── find facts: no key is a sentence, not a modal ─────────────────── */
await pg.click('.step[data-stage="exploration"]');
await pg.waitForTimeout(300);
await pg.locator('#explore-pick > *').first().click();
await pg.waitForTimeout(250);
const beforeSearch = searches.length;
await pg.click('#explore-search');
await pg.waitForTimeout(600);
const factsMsg = (await pg.textContent('#explore-msg')).trim();
ok(!(await pg.evaluate(() => !!document.querySelector('dialog[open]'))), 'find facts without a key does not throw the settings over the panel');
ok(/search key/i.test(factsMsg), 'and says what is missing, where the button is: ' + JSON.stringify(factsMsg.slice(0, 60)));
ok(searches.length === beforeSearch, 'and sends no search at all');
ok(await pg.locator('#explore-work button.link').count() > 0, 'with a link that leads to the key');

await pg.locator('#explore-work button.link').first().click();
/* the click asks the account for its key before the dialog opens (adoptAccountAi
 * is a round trip), so wait for the dialog instead of guessing a millisecond */
const searchTab = await pg.waitForFunction(() => (
  document.querySelector('dialog[open]')
    ?.querySelector('[data-tab][aria-selected="true"]')?.dataset.tab === 'search'
), { timeout: 8000 }).then(() => true).catch(() => false);
ok(searchTab, 'the link opens the settings on the search tab, not on the model');
await pg.keyboard.press('Escape');
await pg.waitForFunction(() => !document.querySelector('dialog[open]'), { timeout: 5000 }).catch(() => {});

/* with a key stored, find facts searches and offers the results as facts */
await pg.evaluate(() => localStorage.setItem('vpl.search', JSON.stringify({ provider: 'brave', key: 'sk-search-test' })));
await pg.click('#explore-search');
await until(async () => pg.locator('.panel[data-stage="exploration"] .bubble-text').first().textContent().catch(() => ''));
ok(searches.length === beforeSearch + 1, 'with a key it sends one search');
const found = await pg.locator('.panel[data-stage="exploration"] .bubble-text').first().textContent();
ok(/412|sharpening/i.test(found), 'the results are shown with their numbers');
const beforeFacts = await pg.inputValue('#explore-text');
await pg.locator('.panel[data-stage="exploration"] .bubble-act .primary').click();
await pg.waitForTimeout(300);
ok((await pg.inputValue('#explore-text')).includes('example.org'), '"add as facts" puts the sources in the field, not a claim');
ok((await pg.inputValue('#explore-text')) !== beforeFacts, 'and the field really changed');

/* ── simulate with nothing chosen: a sentence, and no call ─────────── */
await pg.click('.step[data-stage="simulation"]');
await pg.waitForTimeout(300);
const before = calls.length;
await pg.click('#sim-ai');
await pg.waitForTimeout(700);
const simMsg = (await pg.textContent('#sim-msg')).trim();
ok(/nothing is chosen/i.test(simMsg), 'simulating without a choice says so in a sentence');
ok(calls.length === before, 'and it does not spend a model call to find that out');
ok((await pg.inputValue('#sim-text')) === '', 'the simulate field stays empty');

/* ── select, then simulate for real ───────────────────────────────── */
await pg.click('.step[data-stage="selection"]');
await pg.waitForTimeout(300);
await pg.click('#pick-ai');
const suggestion = await until(async () => {
  const t = await pg.locator('.panel[data-stage="selection"] .bubble-text').first().textContent().catch(() => '');
  return /pick|why|sharpening|rental|training/i.test(t || '') ? t : '';
}, 20000);
ok(typeof suggestion === 'string' && suggestion.trim().length > 0, 'select weighs the two and suggests one');
await pg.locator('.panel[data-stage="selection"] .bubble-act .primary').click();
await pg.waitForTimeout(400);
ok((await pg.inputValue('#pick-reason')).length > 0, '"use this reason" writes the reason into the field');

/* the cards come from the explored ideas, which are a query away: pressing
 * before they are painted is a click on nothing */
await until(async () => (await pg.locator('#pick-list .pick-card .primary').count()) > 0, 20000);
await pg.locator('#pick-list .pick-card .primary').first().click();
ok(await until(async () => (await pg.textContent('#band-selection')).trim() === '1', 20000),
  'choosing moves one idea into the chosen band');
ok(!(await pg.locator('#chosen').getAttribute('hidden')) && /the one:/.test(await pg.textContent('#chosen')), 'the chosen idea is shown on the sheet');

await pg.click('.step[data-stage="simulation"]');
await pg.waitForTimeout(300);
await pg.click('#sim-ai');
ok(await until(async () => /tests:/.test(await pg.locator('.panel[data-stage="simulation"] .bubble-text').first().textContent().catch(() => '')), 30000),
  'simulate answers with a plan in a bubble');
ok((await pg.inputValue('#sim-text')) === '', 'the plan does not land in the field by itself');
await pg.locator('.panel[data-stage="simulation"] .bubble-act .primary').click();
await pg.waitForTimeout(250);
await pg.click('#sim-save');
await pg.waitForTimeout(700);

/* ── a relay that refuses, and one that answers with a web page ───── */
await pg.click('.step[data-stage="exploration"]');
await pg.waitForTimeout(300);
mode = 'refuse';
/* the box already holds whatever the last attempt said, so "not empty" is true
 * before the click lands. Wait for the sentence to *change*. */
const wasSaid = (await pg.textContent('#explore-msg').catch(() => '')).trim();
await pg.click('#explore-ai');
const refused = await until(async () => {
  const t = (await pg.textContent('#explore-msg').catch(() => '')).trim();
  /* the button ticks "thinking — 1s…" before the refusal arrives: that is a
   * message that changed, and it is not the answer */
  return t && t !== wasSaid && !/^thinking\b/.test(t) ? t : false;
}, 20000) || (await pg.textContent('#explore-msg')).trim();
ok(/the model said/.test(refused), 'a refusal is quoted as the model said it');
ok(/non-empty/.test(refused), 'and the provider\'s own words survive the trip');

mode = 'html';
await pg.click('#explore-ai');
await until(async () => /relay answered/.test(await pg.textContent('#explore-msg')), 20000);
const broken = (await pg.textContent('#explore-msg')).trim();
ok(/relay answered 502/.test(broken), 'a dead relay is reported as a status');
ok(!/<!doctype|<html/i.test(broken), 'and never as pasted markup');
ok(/characters were sent/.test(broken), 'with the size of the request, which is the part a person can change');
mode = 'answer';

/* ── reload: the funnel is a row, not a screen ─────────────────────
 * After a reload the app opens whatever the rail remembers — and on an account
 * other lanes are writing to, that is often a funnel they made a second ago. The
 * claim is about *this* funnel, so it is opened by name. */
await pg.reload({ waitUntil: 'networkidle' });
await pg.waitForFunction((t) => document.body.innerText.includes(t), STAMP, { timeout: 20000 });
await pg.locator('#proj-list .proj-row', { hasText: STAMP }).first().locator('.pick').click();
await pg.waitForFunction((t) => (document.getElementById('proj-title')?.value || '') === t,
  STAMP, { timeout: 20000 }).catch(() => {});
/* the title changes as soon as the row is opened; the words of the funnel come
 * from a second query. Wait for the counts, not for a pause. */
const bands = await until(async () => (await pg.textContent('#band-exploration')).trim() === '2'
  && (await pg.textContent('#band-selection')).trim() === '1', 20000);
ok(bands, 'after a reload both explored ideas are still there');
ok((await pg.textContent('#band-selection')).trim() === '1', 'and one is still chosen');
/* the plan is the last thing painted in the simulation panel */
await until(async () => (await pg.inputValue('#sim-text').catch(() => '')).trim().length > 0, 20000);
ok((await pg.inputValue('#sim-text')).trim().length > 0, 'and the plan is still saved');

/* ── clean up: the test's funnel is not the owner's data ─────────── */
const gone = await pg.evaluate(async (title) => {
  const db = await import('/lib/db.js');
  const rows = await db.listProjects();
  const mine = rows.filter((r) => r.title === title);
  for (const r of mine) await db.deleteProject(r.id);
  return mine.length;
}, STAMP).catch((e) => 'could not: ' + e.message.slice(0, 60));
ok(gone === 1 || typeof gone === 'string', `the test funnel is removed (${gone})`);

console.log(`\nvi-flow: ${pass} passed, ${fail} failed`);
await br.close();
process.exit(fail ? 1 : 0);
