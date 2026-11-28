/* www — the front door, and the reader that turns a shared note into an article.
 *
 *   WWW_URL=http://127.0.0.1:8108 node www-read.mjs
 *
 * The front door is the only page of the suite a stranger meets before signing
 * in, and the reader is the only page that talks to the database — so both get
 * walked here: the cards, the four proofs, the article list, one real code from
 * `articles.json`, a code that opens nothing, and the no-code state. Nothing in
 * the page may reach a third party, because the policy says so and a policy that
 * is only written down is a wish.
 */
import { chromium } from 'playwright';

const B = process.env.WWW_URL || 'http://127.0.0.1:8108';
let pass = 0, fail = 0;
const ok = (c, w) => { c ? pass++ : fail++; console.log(`  ${c ? 'ok  ' : 'FAIL'} ${w}`); };
const until = async (fn, ms = 8000, step = 120) => {
  const t0 = Date.now();
  for (;;) {
    try { const v = await fn(); if (v) return v; } catch {}
    if (Date.now() - t0 > ms) return false;
    await new Promise((r) => setTimeout(r, step));
  }
};

const br = await chromium.launch();
const ctx = await br.newContext({ viewport: { width: 1400, height: 950 } });
const pg = await ctx.newPage();

const foreign = [];
const bad = [];
/* the reader is allowed exactly one other host: the database, whose address is
 * in the page's own config. Anything else is a third party the policy forbids. */
let dbHost = '';
pg.on('request', (r) => {
  const u = r.url();
  if (u.startsWith(B) || u.startsWith('data:')) return;
  if (dbHost && u.startsWith(dbHost)) return;
  foreign.push(u);
});
pg.on('pageerror', (e) => bad.push(e.message.slice(0, 100)));
pg.on('console', (m) => { if (/Refused to|Content Security|Uncaught/i.test(m.text())) bad.push(m.text().slice(0, 100)); });

/* ── the front page ───────────────────────────────────────────────── */
await pg.goto(B + '/', { waitUntil: 'networkidle' });
await pg.waitForTimeout(500);
dbHost = (await pg.evaluate(() => (window.__VPL_CONFIG__ || {}).url || '')).replace(/\/$/, '');
ok((await pg.locator('h1').count()) === 1, 'one heading, and it is the sentence');
ok((await pg.locator('.cards li').count()) === 8, 'eight cards, one per helper');
ok((await pg.locator('.proof li').count()) === 4, 'four proofs under the sentence');
ok((await pg.locator('.for-row li').count()) === 4, 'four "for whom"');
const cardLinks = await pg.locator('.cards li > a').evaluateAll((as) => as.map((a) => a.href));
ok(cardLinks.length === 8 && cardLinks.every((h) => /^https:\/\/[a-z]+\.terg\.hr\/$/.test(h)),
  'every card opens its own app on its own address');
ok((await pg.locator('#article-list h3 a').count()) >= 1, 'the front page shows a note from the notes');
ok((await pg.locator('#theme').isVisible()), 'the theme switch is reachable');

/* ── news: articles first, then the build ─────────────────────────── */
await pg.goto(B + '/news', { waitUntil: 'networkidle' });
await pg.waitForTimeout(600);
const href = await pg.locator('#article-list h3 a').first().getAttribute('href');
ok(/^\/read\/\?s=[0-9a-f]+$/.test(href || ''), 'an article links to the reader with its code: ' + href);
ok((await pg.locator('#news-list li').count()) >= 1, 'the build log is still below the articles');

/* ── the reader: a real code, from the list ───────────────────────── */
await pg.goto(B + (href || '/news'), { waitUntil: 'networkidle' });
const gotTitle = await until(async () => (await pg.textContent('#article-title'))?.trim());
ok(!!gotTitle, 'a shared note renders with its title: ' + JSON.stringify((gotTitle || '').slice(0, 40)));
await pg.waitForTimeout(400);
ok((await pg.locator('#article-body p').count()) >= 1, 'and its words, as paragraphs');
ok((await pg.locator('#article-empty').isHidden()), 'the empty state is not shown when there is an article');
ok((await pg.textContent('#article-meta')).includes('open in vn'), 'with a way back to the note in vn');

/* ── a code that opens nothing, and no code at all ────────────────── */
await pg.goto(B + '/read?s=deadbeefdeadbeef', { waitUntil: 'networkidle' });
ok(await until(async () => !(await pg.locator('#article-empty').isHidden())), 'a code that opens nothing shows the empty state');
const why = (await pg.textContent('#empty-say')) || '';
ok(/renewed|binned/.test(why), 'and says why a link can stop working');
ok(!/TypeError|undefined|\[object/.test(why), 'without leaking a stack trace into the page');

await pg.goto(B + '/read', { waitUntil: 'networkidle' });
await pg.waitForTimeout(400);
ok(await pg.locator('#article-empty').isVisible(), 'a reader opened without a code explains itself');

/* ── no third party, and nothing shouting ─────────────────────────── */
foreign.length = 0;
bad.length = 0;
await pg.goto(B + '/', { waitUntil: 'networkidle' });
await pg.waitForTimeout(600);
ok(foreign.length === 0, 'the page makes no request to anybody else' + (foreign.length ? ': ' + foreign.slice(0, 3).join(' ') : ''));
ok(bad.length === 0, 'and no console error or policy refusal' + (bad.length ? ': ' + bad.slice(0, 2).join(' | ') : ''));

console.log(`\nwww: ${pass} passed, ${fail} failed`);
await br.close();
process.exit(fail ? 1 : 0);
