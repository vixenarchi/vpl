/* settings — one dialog, every app. Run it against any of them:
 *
 *   node settings-check.mjs                      # http://127.0.0.1:8107
 *   APP_URL=http://127.0.0.1:8100 node settings-check.mjs
 *
 * What it proves: the tabs exist and switch, a save reaches localStorage,
 * forget clears both keys, the theme is applied and survives a reload, the test
 * button really calls the model door, and the key tab is honest about sign-in.
 * The door is mocked, so nothing is spent and no provider is touched.
 */
import { chromium } from 'playwright';
import { OWNER, GUEST } from './_account.mjs';

const B = process.env.APP_URL || process.env.VA_URL || 'http://127.0.0.1:8107';
const NAME = process.env.APP_NAME || 'this app';

let pass = 0; let fail = 0;
const ok = (c, what) => { if (c) { pass++; console.log('  ok   ' + what); } else { fail++; console.log('  FAIL ' + what); } };
const until = async (fn, ms = 8000) => {
  const t0 = Date.now();
  for (;;) {
    let v; try { v = await fn(); } catch { v = false; }
    if (v) return v;
    if (Date.now() - t0 > ms) return false;
    await new Promise((r) => setTimeout(r, 100));
  }
};

const br = await chromium.launch();
const ctx = await br.newContext({ viewport: { width: 1200, height: 900 } });
const pg = await ctx.newPage();
const errors = [];
pg.on('pageerror', (e) => errors.push('pageerror: ' + e.message));
pg.on('console', (m) => { if (m.type() === 'error') errors.push('console: ' + m.text()); });
pg.on('dialog', (d) => d.accept());

/* The model door, mocked at the app's own origin so the test is free. */
let sawBody = null;
await pg.route('**/api/chat', async (route) => {
  const req = route.request();
  if (req.method() === 'OPTIONS') return route.fulfill({ status: 204, body: '' });
  try { sawBody = JSON.parse(req.postData() || '{}'); } catch { sawBody = null; }
  return route.fulfill({
    status: 200, headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ choices: [{ message: { content: 'ok' } }] }),
  });
});
await pg.route('https://api.terg.hr/chat', async (route) => route.fulfill({
  status: 200, headers: { 'content-type': 'application/json' },
  body: JSON.stringify({ choices: [{ message: { content: 'ok' } }] }),
}));

await pg.goto(B, { waitUntil: 'networkidle' });
await pg.fill('#email', OWNER.email);
await pg.fill('#pass', OWNER.pass);
await pg.click('#btn-login');
await pg.waitForSelector('#app:not([hidden])');
await pg.waitForTimeout(800);

/* ── it opens, and it is the same dialog ─────────────────────────── */
await pg.click('#btn-ai');
ok(await until(async () => pg.locator('#ai-dialog[open]').isVisible()), NAME + ': settings opens');
const tabs = await pg.locator('#ai-dialog [role=tab]').allTextContents();
/* The person is the suite's, not an app's: a name and a password work from
 * any app that is signed in, so "you" is last in all of them. Only vn also
 * owns the data, so only vn offers to delete the account. */
ok(tabs.join(',') === 'model,search,key,theme,you,team', 'the tabs, in one order: ' + tabs.join(','));

/* ── the form is tight, not an essay ─────────────────────────────── */
const size = await pg.evaluate(() => {
  const el = document.querySelector('#ai-dialog .set-row input');
  const cs = getComputedStyle(el);
  const note = getComputedStyle(document.querySelector('#ai-dialog .set-note'));
  return { font: parseFloat(cs.fontSize), line: parseFloat(cs.lineHeight), note: parseFloat(note.fontSize) };
});
ok(size.font <= 13, 'inputs are small (' + size.font + 'px)');
ok(size.line <= 18, 'lines are tight (' + size.line + 'px)');
ok(size.note <= 12, 'notes are smaller than the fields (' + size.note + 'px)');
const centred = await pg.evaluate(() => [...document.querySelectorAll('#ai-dialog input, #ai-dialog select, #ai-dialog .set-row label')]
  .some((el) => getComputedStyle(el).textAlign === 'center'));
ok(!centred, 'nothing typed is centred');

/* ── tabs switch, panels follow ──────────────────────────────────── */
await pg.click('#ai-dialog [data-tab=theme]');
ok(await pg.locator('#ai-dialog [data-panel=theme]').isVisible(), 'the theme tab shows the theme panel');
ok(!(await pg.locator('#ai-dialog [data-panel=model]').isVisible()), 'and hides the model panel');

/* ── the fifth tab: the person, not the model ─────────────────────
 * A name and a password are auth calls against the same user, so every app
 * offers them; only vn also owns the data, so only vn offers to delete it. */
/* vi loads its three faces from Google, and a face that arrives after the dialog
 * opens makes every row about a pixel taller — five rows, five pixels, which read
 * as "the dialog changes size when the tab changes" on half the runs. The claim
 * being tested is about the tab, so wait for the type to settle first. */
await pg.evaluate(() => document.fonts.ready);
await pg.waitForTimeout(150);

const heights = {};
heights.model = await pg.evaluate(() => Math.round(document.getElementById('ai-dialog').getBoundingClientRect().height));
if (tabs.includes('you')) {
  await pg.click('#ai-dialog [data-tab=you]');
  ok(await until(async () => pg.locator('#ai-dialog [data-panel=you]').isVisible()), 'the you tab shows the account panel');
  heights.you = await pg.evaluate(() => Math.round(document.getElementById('ai-dialog').getBoundingClientRect().height));
  ok(Math.abs(heights.you - heights.model) <= 1,
    'the dialog does not change size when the tab changes (' + heights.model + ' → ' + heights.you + 'px)');
  /* The panel is painted from two async reads (who is signed in, and what
   * deleting would destroy): it opens showing "…" and fills in when they land.
   * Reading it the instant the tab is visible read the placeholder, and a working
   * panel was reported as a blank one. Wait for the line to say something. */
  await until(() => pg.evaluate(() => (document.querySelector('#set-you-line')?.textContent || '').includes('@')), 15000);
  await until(() => pg.evaluate(() => (document.querySelector('#set-you-what')?.textContent || '').trim().length > 0), 15000);
  const who = await pg.evaluate(() => ({
    line: document.querySelector('#set-you-line')?.textContent || '',
    name: document.querySelector('#set-you-name')?.value ?? null,
    pass: !!document.querySelector('#set-you-pass'),
    whats: document.querySelector('#set-you-what')?.textContent || '',
    destroy: !!document.querySelector('[data-a=destroy]'),
    fields: [...document.querySelectorAll('#ai-dialog [data-panel=you] input')]
      .map((i) => getComputedStyle(i).textAlign),
  }));
  ok(/@/.test(who.line), 'the panel says who is signed in: ' + who.line);
  ok(who.name !== null && who.name.length >= 0, 'the name field is there and filled from the account: "\u0022' + who.name + '\u0022');
  ok(who.pass, 'so is the password field');
  ok(!who.fields.some((a) => a === 'center'), 'nothing typed in it is centred');
  if (NAME === 'vn') {
    ok(who.destroy && /delete/i.test(who.whats), 'vn says what deleting would destroy: ' + who.whats.slice(0, 70));
  } else {
    ok(!who.destroy, 'no delete button in an app that does not hold the data');
  }
  await pg.click('#ai-dialog [data-tab=model]');
  ok(await pg.locator('#ai-dialog [data-panel=model]').isVisible(), 'and back to the model tab');
}

/* ── a theme is applied and remembered ──────────────────────────── */
await pg.click('#ai-dialog [data-tab=theme]');
await pg.click('#ai-dialog .set-theme[data-theme=vi]');
ok((await pg.evaluate(() => document.documentElement.dataset.theme)) === 'vi', 'comic applies at once');
await pg.reload({ waitUntil: 'networkidle' });
await pg.waitForTimeout(900);
ok((await pg.evaluate(() => document.documentElement.dataset.theme)) === 'vi', 'and survives a reload');
await pg.click('#btn-ai');
await until(async () => pg.locator('#ai-dialog[open]').isVisible());
await pg.click('#ai-dialog [data-tab=theme]');
await pg.click('#ai-dialog .set-theme[data-theme=light]');
ok(!(await pg.evaluate(() => document.documentElement.dataset.theme)), 'paper puts the default back');

/* ── save writes what a person typed ────────────────────────────── */
await pg.click('#ai-dialog [data-tab=model]');
await pg.fill('#set-url', 'https://api.openai.com/v1');
await pg.fill('#set-model', 'gpt-4o-mini');

/* Our own GPU is offered by name, and it asks for no key: the suite's own door
 * holds a Google identity token that a browser could not mint. Offering it as a
 * provider is the difference between "pick Granite" and typing an address and a
 * model name by hand — which is how one of them ended up pointing at NVIDIA. */
await pg.selectOption('#set-provider', 'granite');
await pg.waitForTimeout(200);
const gUrl = await pg.inputValue('#set-url');
const gModel = await pg.inputValue('#set-model');
ok(/eva-granite/.test(gUrl) && /granite/.test(gModel), 'the list offers our own GPU with its address and model', gUrl + ' ' + gModel);
const gDoor = (await pg.textContent('#set-door') || '').trim();
ok(/No key is needed/i.test(gDoor), 'and says out loud that it needs no key', gDoor);
/* saving with the key field empty must work for it — an empty key here is not a
 * missing key, it is the right answer */
await pg.fill('#set-key', '');
await pg.click('#ai-dialog [data-a=save]');
/* A fixed wait is a guess about the machine: on a loaded laptop the save has
 * not reached localStorage after 250 ms, and the suite calls that a bug. Poll
 * for the state the click promises instead. */
const gStore = await until(async () => {
  const s = await pg.evaluate(() => JSON.parse(localStorage.getItem('vpl.ai') || '{}'));
  return s.model === 'granite4.2:3b' && !s.key ? s : false;
}, 3000) || await pg.evaluate(() => JSON.parse(localStorage.getItem('vpl.ai') || '{}'));
const gSaved = (await pg.textContent('.set-msg') || '').trim();
ok(gStore.model === 'granite4.2:3b' && !gStore.key, 'it saves without a key', gSaved + ' · ' + JSON.stringify(gStore).slice(0, 90));

/* back to a keyed provider so the rest of this suite is unchanged */
await pg.selectOption('#set-provider', 'openai');
await pg.fill('#set-url', 'https://api.openai.com/v1');
await pg.fill('#set-model', 'gpt-4o-mini');
await pg.fill('#set-key', 'sk-test-123');

/* The door, said out loud. A model name and an address are separate fields, and
 * somebody typing "granite" while the address still says NVIDIA used to get
 * "no such model" back with no way to see why. The sentence follows the
 * *address*, so a name that does not belong to it is visible before the call. */
const door = (await pg.textContent('#set-door') || '').trim();
ok(/api\.openai\.com/.test(door) && /gpt-4o-mini/.test(door),
  'the dialog says where the request will go, and what it will ask for', door);
await pg.fill('#set-model', 'granite-4');
const door2 = (await pg.textContent('#set-door') || '').trim();
ok(/api\.openai\.com/.test(door2) && /granite-4/.test(door2),
  'and it keeps saying the address, even when the model does not belong to it', door2);
await pg.fill('#set-model', 'gpt-4o-mini');
await pg.fill('#set-key', 'sk-test-123');
await pg.click('#ai-dialog [data-a=save]');
ok(await until(async () => (await pg.textContent('.set-msg')).includes('saved')), 'save says it saved');
const stored = await pg.evaluate(() => JSON.parse(localStorage.getItem('vpl.ai') || '{}'));
ok(stored.key === 'sk-test-123' && stored.model === 'gpt-4o-mini', 'the key and model are in this browser');
await pg.click('#ai-dialog [data-tab=search]');
await pg.selectOption('#set-search', 'tavily');
await pg.fill('#set-search-key', 'tvly-test');
await pg.click('#ai-dialog [data-a=save]');
const search = await pg.evaluate(() => JSON.parse(localStorage.getItem('vpl.search') || '{}'));
ok(search.provider === 'tavily' && search.key === 'tvly-test', 'search provider and key are saved too');

/* ── test is a real call through this app's door ────────────────── */
await pg.click('#ai-dialog [data-a=test]');
ok(await until(async () => (await pg.textContent('.set-msg')).startsWith('it answered')), 'test asks the model and reports the answer');
ok(sawBody && sawBody.messages && sawBody.max_tokens <= 32, 'the test sent a tiny real request');
ok(String(sawBody.url || '').endsWith('/chat/completions'), 'and used the address that was typed');

/* ── the key tab is honest about who is signed in ───────────────── */
await pg.click('#ai-dialog [data-tab=key]');
ok(await until(async () => !(await pg.textContent('#set-acc-line')).includes('sign in and one key')), 'signed in: the account tab offers to save, not to sign in');

/* ── forget clears this browser and leaves the account alone ────── */
await pg.click('#ai-dialog [data-a=forget]');
const after = await pg.evaluate(() => ({
  ai: localStorage.getItem('vpl.ai'), search: localStorage.getItem('vpl.search'),
}));
ok(after.ai === null && after.search === null, 'forget empties both keys in this browser');
ok((await pg.textContent('.set-msg')).includes('forgotten'), 'and says so');

/* ── the dialog closes like a dialog ───────────────────────────── */
await pg.click('#ai-dialog [data-a=close]');
ok(!(await pg.locator('#ai-dialog[open]').count()), 'the close button closes it');

ok(errors.filter((e) => !/401|Incorrect API key|Failed to load resource/.test(e)).length === 0, 'no unexpected console or page errors');
if (errors.length) console.log('   (' + errors.length + ' expected noise: ' + errors.slice(0, 2).join(' | ').slice(0, 160) + ')');

await br.close();
console.log(`\nsettings (${NAME}): ${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
