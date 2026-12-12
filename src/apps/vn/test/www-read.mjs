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

/* ── the public address ─────────────────────────────────────────────
 *   WWW_PUBLIC=1 node www-read.mjs
 *
 * The front door left this repository: www.terg.hr is built from vixenarchi/w3
 * and answers from its own deployment, while the reader stays here on its own
 * host. That is a fact about three addresses and one build, so it is checked
 * from outside, with no browser: what a server sends to somebody who does not
 * run scripts is exactly what a crawler and a link preview see.
 */
if (process.env.WWW_PUBLIC === '1') {
  const HOME = 'https://www.terg.hr';
  let pass = 0, fail = 0;
  const ok = (c, w) => { c ? pass++ : fail++; console.log(`  ${c ? 'ok  ' : 'FAIL'} ${w}`); };
  const get = (p) => fetch(HOME + p, { redirect: 'manual' }).then(async (r) => ({ status: r.status, body: await r.text(), type: r.headers.get('content-type') || '' }));
  const get2 = async (u) => { const r = await fetch(u); return { status: r.status, body: await r.text(), type: r.headers.get('content-type') || '' }; };
  const title = (body) => (body.match(/<title[^>]*>([^<]*)/) || [, ''])[1];
  const canonical = (body) => (body.match(/<link[^>]+rel="canonical"[^>]+href="([^"]*)"/) || [, ''])[1];

  /* every route answers with the app in it, and with its own name — the build
   * writes one HTML file per route, so a crawler that runs no scripts still
   * learns which page it is looking at */
  const ROUTES = ['/', '/tools', '/team', '/news', '/tools/vi-ideas', '/news/why-terg-exists'];
  const seen = new Set();
  for (const p of ROUTES) {
    const r = await get(p);
    const t = title(r.body);
    seen.add(t);
    ok(r.status === 200 && /id="root"/.test(r.body) && /TERG/.test(t),
      `${p} is served at our address with its own title (${r.status}, "${t}")`);
    ok(canonical(r.body) === HOME.replace(/\/$/, '') + p,
      `${p} names itself as the canonical (${canonical(r.body) || 'none'})`);
  }
  ok(seen.size === ROUTES.length, `six routes, six titles (${seen.size} distinct)`);

  /* the text, without a script having run: the reason the prerender exists */
  /* An article exists in the HTML if its title appears in the body as well as in
   * the head, and if #root holds real words — never a fixed sentence, because an
   * editor rewrites sentences and a test that quotes one is a test that fails the
   * next time somebody improves the text. */
  const article = await get('/news/why-terg-exists');
  const articleTitle = title(article.body).replace(/ \| TERG$/, '');
  const rootWords = ((article.body.match(/<div id="root">([\s\S]*?)<\/div>/) || [, ''])[1].replace(/<[^>]+>/g, ' ').trim().split(/\s+/).length);
  ok(articleTitle.length > 3 && article.body.split(articleTitle).length >= 3,
    `the article's own words are in the HTML (title appears ${article.body.split(articleTitle).length - 1}×)`);
  ok(rootWords > 40, `and #root is not empty without a script (${rootWords} words)`);
  ok(/og:type" content="article/.test(article.body), 'and it says it is an article');

  const home = await get('/');
  const asset = (home.body.match(/\/assets\/[A-Za-z0-9_.-]+\.js/) || [''])[0];
  const js = asset ? await fetch(HOME + asset) : { status: 0, headers: new Headers() };
  ok(js.status === 200 && /javascript/.test(js.headers.get('content-type') || ''), `its bundle is served too (${asset || 'not found'})`);

  /* the reader's own address: one page, its files, and everything else sent to
   * it — a reader is not a site */
  const RD = 'https://read.terg.hr';
  const codes = await (await fetch(RD + '/articles.json')).json().catch(() => []);
  const code = (codes[0] || {}).code || '';
  const read = await get2(RD + '/read?s=' + code);
  ok(read.status === 200 && read.body.includes('article-body'), 'read.terg.hr serves the reader');
  for (const p of ['/', '/news', '/philosophy']) {
    const r = await fetch(RD + p, { redirect: 'manual' });
    ok(r.status === 302 && /\/read$/.test(r.headers.get('location') || ''), `read.terg.hr${p} goes to the reader`);
  }
  const lib = await fetch(RD + '/lib/md.js');
  ok(lib.status === 200 && /javascript/.test(lib.headers.get('content-type') || ''), 'and its own script is not swallowed by the redirect');

  const apex = await fetch('https://terg.hr/', { redirect: 'manual' });
  ok(apex.status === 301 && /www\.terg\.hr/.test(apex.headers.get('location') || ''), 'the apex still points at www');

  console.log(`\nwww (public): ${pass} passed, ${fail} failed`);
  process.exit(fail ? 1 : 0);
}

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

/* ── the reader: a note this test makes, and a code this test owns ── */
/* the reader page is the one that loads config.local.js, so the config is read
 * there rather than on a page that does not need a database */
await pg.goto(B + '/read', { waitUntil: 'networkidle' });
const SITE = (await pg.evaluate(() => (window.__VPL_CONFIG__ || {}).url || '')).replace(/\/$/, '');
let token = '';
let myId = '';
let probeId = '';
let probeCode = '';
let probeUrl = '';
let probeAnon = '';
try {
  const raw = await pg.evaluate(() => window.__VPL_CONFIG__ || {});
  const cfg = { ...raw, url: String(raw.url || '').replace(/\/$/, '') };
  const anon = cfg.anon;
  probeUrl = cfg.url;
  probeAnon = anon;
  const auth = await fetch(`${cfg.url}/auth/v1/token?grant_type=password`, {
    method: 'POST',
    headers: { apikey: anon, 'Content-Type': 'application/json' },
    body: JSON.stringify({ email: process.env.VPL_EMAIL, password: process.env.VPL_PASS }),
  });
  const session = await auth.json();
  token = session.access_token || '';
  myId = session.user?.id || '';
  const body = '# A heading\n\nA paragraph a reader can see.\n\n- one item\n- another\n\n'
    + '| Rez | Za koga |\n| --- | --- |\n| Slice 4 | biro |\n| Auftrag | servis |';
  const made = await (await fetch(`${cfg.url}/rest/v1/vn_notes`, {
    method: 'POST',
    headers: { apikey: anon, Authorization: `Bearer ${token}`, 'Content-Type': 'application/json', Prefer: 'return=representation' },
    body: JSON.stringify({ title: `zz reader ${Date.now().toString(36)}`, body, user_id: myId }),
  })).json();
  probeId = Array.isArray(made) ? made[0]?.id : '';
  const share = await (await fetch(`${cfg.url}/rest/v1/vn_shares`, {
    method: 'POST',
    headers: { apikey: anon, Authorization: `Bearer ${token}`, 'Content-Type': 'application/json', Prefer: 'return=representation' },
    body: JSON.stringify({ note_id: probeId, role: 'view', owner_id: myId }),
  })).json();
  probeCode = Array.isArray(share) ? share[0]?.code : '';
} catch (e) {
  console.log('  … probe failed: ' + String(e).slice(0, 200));
}
if (!probeCode) console.log('  … probe ids:', JSON.stringify({ myId, probeId }));
ok(!!probeCode, 'the test makes its own note and its own code');

await pg.goto(`${B}/read/?s=${probeCode}`, { waitUntil: 'networkidle' });
const gotTitle = await until(async () => (await pg.textContent('#article-title'))?.trim());
ok(!!gotTitle, 'a shared note renders with its title: ' + JSON.stringify((gotTitle || '').slice(0, 40)));
await pg.waitForTimeout(300);
ok((await pg.locator('#article-body p').count()) >= 1, 'and its words, as paragraphs');
ok((await pg.locator('#article-body h1, #article-body h2').count()) >= 1, 'and its heading, as a heading');
ok((await pg.locator('#article-body li').count()) === 2, 'and its list, as a list');
ok((await pg.locator('#article-body table tr').count()) >= 3,
  'and a table as a table: a document written for other people is mostly tables');
ok((await pg.locator('#article-empty').isHidden()), 'the empty state is not shown when there is an article');
ok((await pg.textContent('#article-meta')).includes('open in vn'), 'with a way back to the note in vn');

/* ── every published article still opens ──────────────────────────── */
const published = await (await fetch(B + '/articles.json')).json();
let alive = 0;
for (const a of published) {
  const rows = await (await fetch(`${SITE}/rest/v1/rpc/vn_read_share`, {
    method: 'POST',
    headers: { apikey: (await pg.evaluate(() => window.__VPL_CONFIG__.anon)), 'Content-Type': 'application/json' },
    body: JSON.stringify({ p_code: a.code }),
  })).json();
  if (Array.isArray(rows) && rows.length) alive++;
  else bad.push(`published article dies: ${a.title} (${a.code})`);
}
ok(published.length > 0 && alive === published.length, `${alive} of ${published.length} published articles still open`);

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

/* The probe note and its share are removed at the end, from the config that was
 * read on the reader page — not from whatever page is open now. Re-reading
 * `window.__VPL_CONFIG__` here found nothing on the site's own pages, so every
 * run left a `zz reader …` note behind: eleven of them had accumulated. */
if (probeId && token && probeUrl && probeAnon) {
  await fetch(`${probeUrl}/rest/v1/vn_shares?note_id=eq.${probeId}`, {
    method: 'DELETE',
    headers: { apikey: probeAnon, Authorization: `Bearer ${token}` },
  }).catch(() => {});
  await fetch(`${probeUrl}/rest/v1/vn_notes?id=eq.${probeId}`, {
    method: 'DELETE',
    headers: { apikey: probeAnon, Authorization: `Bearer ${token}` },
  }).catch(() => {});
}

console.log(`\nwww: ${pass} passed, ${fail} failed`);
await br.close();
process.exit(fail ? 1 : 0);
