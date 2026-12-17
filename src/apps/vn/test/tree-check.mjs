/* Tree, rich editor and keyboard, checked against a real browser. These are the features added in v2.2; each assertion states a
 * behaviour a user would notice if it broke. */
import { chromium } from 'playwright';
import { readFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { join } from 'node:path';

const ROOT = new URL('..', import.meta.url).pathname.replace(/\/$/, '');
const PORT = 8097;
const MIME = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml' };

const srv = createServer((q, r) => {
  const u = new URL(q.url, 'http://x').pathname;
  const name = u === '/' ? '/index.html' : u;
  try {
    const body = readFileSync(join(ROOT, name));
    r.writeHead(200, { 'content-type': MIME[name.slice(name.lastIndexOf('.'))] || 'text/plain' });
    r.end(body);
  } catch { r.writeHead(404).end('not found'); }
});
await new Promise((ok) => srv.listen(PORT, '127.0.0.1', ok));

let pass = 0, fail = 0;
const check = (name, ok, detail = '') => {
  if (ok) { pass++; console.log('  ok   ' + name + (detail ? ' — ' + detail : '')); }
  else { fail++; console.log('  FAIL ' + name + (detail ? ' — ' + detail : '')); }
};

const browser = await chromium.launch();
const page = await (await browser.newContext({ viewport: { width: 1400, height: 900 } })).newPage();
const errors = [];
page.on('pageerror', (e) => errors.push(e.message));
page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });

const BASE = `http://127.0.0.1:${PORT}/`;
const stamp = Date.now();

await page.goto(BASE);
await page.fill('#email', `tree-${stamp}@example.com`);
await page.fill('#pass', 'secret123');
await page.click('#btn-register');
await page.waitForSelector('#app', { state: 'visible', timeout: 20000 });

/* ── nesting ─────────────────────────────────────────────────────── */
const waitNew = (prev) => page.waitForFunction(
  (h) => location.hash !== h && location.hash.startsWith('#/n/'), prev, { timeout: 10000 });

await page.click('#btn-new');
await page.waitForFunction(() => location.hash.startsWith('#/n/'));
await page.fill('#title', 'ROOT');
await page.waitForTimeout(900);

for (const name of ['CHILD', 'GRAND']) {
  const prev = await page.evaluate(() => location.hash);
  await page.click('#btn-child');
  await waitNew(prev);
  await page.waitForTimeout(150);
  await page.fill('#title', name);
  await page.waitForTimeout(900);
}

const depths = await page.evaluate(() => [...document.querySelectorAll('#list-items > li')].map((li) => ({
  title: li.querySelector('.li-title').textContent,
  pad: parseFloat(li.querySelector('.tree-row').style.paddingLeft.replace(/[^0-9.]/g, '')),
})));

check('three notes exist', depths.length === 3, depths.map((d) => d.title).join(' > '));
check('tree order is parent first', depths[0]?.title === 'ROOT', JSON.stringify(depths.map(d => d.title)));
check('each level is indented deeper',
  depths[0].pad < depths[1].pad && depths[1].pad < depths[2].pad,
  depths.map((d) => d.pad + 'rem').join(' < '));

/* The title is written on a debounce (~900 ms) and this is the first read of the
 * database, so a fixed pause raced it: the row was there and nameless, which
 * read as "the nesting is wrong". Ask until the words are in the rows. */
const readRelations = () => page.evaluate(async () => {
  const { listNotes } = await import('/lib/supabase.js');
  const all = await listNotes();
  const byId = new Map(all.map((n) => [n.id, n]));
  return all.map((n) => `${n.title} <- ${n.parent_id ? byId.get(n.parent_id)?.title : 'root'}`);
});
let relations = [];
for (let i = 0; i < 100; i++) {
  relations = await readRelations().catch(() => []);
  if (relations.includes('GRAND <- CHILD')) break;
  await page.waitForTimeout(200);
}
check('the database holds the same nesting', relations.includes('GRAND <- CHILD'), JSON.stringify(relations));

/* ── collapse keeps the parent visible ───────────────────────────── */
await page.evaluate(() => document.querySelector('#list-items li .twisty').click());
await page.waitForTimeout(300);
const afterCollapse = await page.evaluate(() =>
  [...document.querySelectorAll('#list-items > li:not([hidden]) .li-title')].map((e) => e.textContent));
check('collapsing hides children but keeps the parent',
  afterCollapse.length === 1 && afterCollapse[0] === 'ROOT', JSON.stringify(afterCollapse));

await page.evaluate(() => document.querySelector('#list-items li .twisty').click());
await page.waitForTimeout(300);

/* ── keyboard reparenting ────────────────────────────────────────── */
await page.click('#list-items button[data-id]:has-text("GRAND")');
/* wait until the note is actually open, not just 800ms */
await page.waitForFunction(() => document.getElementById('title').value === 'GRAND', { timeout: 10000 });
await page.waitForTimeout(300);
const padBefore = await page.evaluate(() =>
  parseFloat([...document.querySelectorAll('#list-items li')]
    .find((li) => li.querySelector('.li-title').textContent === 'GRAND')
    .querySelector('.tree-row').style.paddingLeft.replace(/[^0-9.]/g, '')));

await page.keyboard.press('Alt+ArrowLeft');
await page.waitForFunction((b) => {
  const li = [...document.querySelectorAll('#list-items li')]
    .find((l) => l.querySelector('.li-title')?.textContent === 'GRAND');
  if (!li) return false;
  const p = parseFloat((li.querySelector('.tree-row').style.paddingLeft || '').replace(/[^0-9.]/g, '') || '0');
  return p < b;
}, padBefore, { timeout: 10000 }).catch(() => {});
const padAfter = await page.evaluate(() =>
  parseFloat([...document.querySelectorAll('#list-items li')]
    .find((li) => li.querySelector('.li-title').textContent === 'GRAND')
    .querySelector('.tree-row').style.paddingLeft.replace(/[^0-9.]/g, '')));
check('Alt+Left outdents the note', padAfter < padBefore, `${padBefore} -> ${padAfter}`);

/* ── rich editor round trip ─────────────────────────────────────── */
await page.keyboard.press('Control+1');
await page.click('#editable');
await page.evaluate(async () => {
  const { mdToHtml } = await import('/lib/editor.js');
  const ed = document.getElementById('editable');
  ed.innerHTML = mdToHtml('a **bold** word and *slanted* too');
  ed.dispatchEvent(new Event('input', { bubbles: true }));
});
await page.waitForTimeout(1300);
await page.keyboard.press('Control+2');
await page.waitForSelector('#rendered strong', { timeout: 10000 });
const strong = await page.textContent('#rendered strong');
const em = await page.textContent('#rendered em');
check('rich text survives the round trip to markdown', strong.trim() === 'bold' && em.trim() === 'slanted',
  `${strong} / ${em}`);

/* ── a fenced code block is shown as code, and kept ────────────── */
await page.keyboard.press('Control+1');
await page.evaluate(async () => {
  const { mdToHtml } = await import('/lib/editor.js');
  const ed = document.getElementById('editable');
  ed.innerHTML = mdToHtml('```js\nconst a = 1;\n```');
  ed.dispatchEvent(new Event('input', { bubbles: true }));
});
await page.waitForTimeout(1300);
await page.keyboard.press('Control+2');
const codeOk = await page.waitForSelector('#rendered pre code', { timeout: 15000 })
  .then(() => true).catch(() => false);
check('a code block renders as code', codeOk);

/* ── only two modes exist now ──────────────────────────────────── */
const modes = await page.evaluate(() => [...document.querySelectorAll('.tab')].map((t) => t.dataset.mode));
check('the editor has exactly write and view', JSON.stringify(modes) === JSON.stringify(['write', 'view']),
  JSON.stringify(modes));

/* ── layout ─────────────────────────────────────────────────────── */
const box = await page.evaluate(() => {
  const r = document.querySelector('.note').getBoundingClientRect();
  return { x: r.x, right: window.innerWidth - r.right, w: r.width, win: window.innerWidth };
});
check('the note starts at the left of the pane', box.x < 400, `x=${Math.round(box.x)}`);
check('the note stretches across the width', box.w > box.win * 0.6,
  `${Math.round(box.w)} of ${box.win}`);

/* ── a folder takes what is inside it ──────────────────────────────
 * Binning a parent used to leave its children alive with a parent_id pointing
 * at something no longer in the tree — and the tree, finding no parent for a
 * child, drew it at the top level. One deleted folder "promoted" everything
 * inside it into the root, where it had to be dragged back one note at a time.
 * Binning takes the subtree; restoring brings it back together. */
{
  const prev = await page.evaluate(() => location.hash);
  await page.click('#btn-new');
  await waitNew(prev);
  await page.waitForTimeout(200);
  await page.fill('#title', 'FOLDER');
  await page.waitForTimeout(1000);

  const h1 = await page.evaluate(() => location.hash);
  await page.click('#btn-child');
  await waitNew(h1);
  await page.waitForTimeout(200);
  await page.fill('#title', 'INNER');
  await page.waitForTimeout(1000);

  /* back onto the folder, then bin it */
  await page.click('#list-items button[data-id]:has-text("FOLDER")');
  await page.waitForFunction(() => document.getElementById('title').value === 'FOLDER', { timeout: 10000 });
  await page.waitForTimeout(300);
  await page.click('#btn-del');
  await page.waitForFunction(() => {
    const t = [...document.querySelectorAll('#list-items .li-title')].map((e) => e.textContent);
    return !t.includes('FOLDER') && !t.includes('INNER');
  }, { timeout: 10000 }).catch(() => {});

  const live = await page.evaluate(() =>
    [...document.querySelectorAll('#list-items .li-title')].map((e) => e.textContent));
  check('binning a folder takes the notes inside it, not just the folder',
    !live.includes('FOLDER') && !live.includes('INNER'),
    JSON.stringify(live));

  /* and the bin holds both, together */
  await page.click('#btn-bin');
  await page.waitForFunction(() => {
    const t = [...document.querySelectorAll('#list-items .li-title')].map((e) => e.textContent);
    return t.includes('FOLDER') && t.includes('INNER');
  }, { timeout: 10000 }).catch(() => {});
  const inBin = await page.evaluate(() =>
    [...document.querySelectorAll('#list-items .li-title')].map((e) => e.textContent));
  check('and both are in the recycle bin', inBin.includes('FOLDER') && inBin.includes('INNER'),
    JSON.stringify(inBin));

  /* restoring the folder brings the child back with it, still inside */
  await page.click('#list-items button[data-id]:has-text("FOLDER")');
  await page.waitForFunction(() => document.getElementById('title').value === 'FOLDER', { timeout: 10000 });
  await page.waitForTimeout(300);
  await page.click('#btn-del');
  await page.waitForTimeout(1500);

  /* restoring may or may not leave the bin — the tree is what we want to see */
  const inTree = async () => page.evaluate(() =>
    [...document.querySelectorAll('#list-items .li-title')].some((e) => e.textContent === 'FOLDER'));
  if (!(await inTree())) {
    await page.click('#btn-bin');
    await page.waitForFunction(() =>
      [...document.querySelectorAll('#list-items .li-title')].some((e) => e.textContent === 'FOLDER'),
      { timeout: 8000 });
  }

  const back = await page.evaluate(async () => {
    const { listNotes } = await import('/lib/supabase.js');
    const all = await listNotes();
    const byId = new Map(all.map((n) => [n.id, n]));
    return all.map((n) => `${n.title} <- ${n.parent_id ? byId.get(n.parent_id)?.title : 'root'}`);
  });
  check('restoring the folder brings the child back under it',
    back.includes('FOLDER <- root') && back.includes('INNER <- FOLDER'), JSON.stringify(back));

  /* and deleting it for good takes the child too, instead of leaving it at the
   * top level or alone in the bin */
  if (!(await inTree())) {
    await page.click('#btn-bin');
    await page.waitForFunction(() =>
      [...document.querySelectorAll('#list-items .li-title')].some((e) => e.textContent === 'FOLDER'),
      { timeout: 8000 });
  }
  await page.click('#list-items button[data-id]:has-text("FOLDER")');
  await page.waitForFunction(() => document.getElementById('title').value === 'FOLDER', { timeout: 10000 });
  await page.waitForTimeout(300);
  await page.click('#btn-del');                       /* bin it again */
  await page.waitForTimeout(1500);
  await page.click('#btn-bin');                       /* and into the bin */
  await page.waitForFunction(() =>
    [...document.querySelectorAll('#list-items .li-title')].some((e) => e.textContent === 'FOLDER'),
    { timeout: 8000 });
  const rowPurge = page.locator('#list-items li', { hasText: 'FOLDER' }).locator('.row-purge').first();
  await rowPurge.click();
  await page.waitForSelector('#purge[open]', { timeout: 8000 });
  const purgeSaid = (await page.textContent('#purge-text')) || '';
  check('the dialog says the notes under it go with it', /1 note under it goes with it/i.test(purgeSaid), purgeSaid.trim());
  await page.click('#purge-go');
  await page.waitForTimeout(1500);
  const left = await page.evaluate(async () => {
    const { listNotes } = await import('/lib/supabase.js');
    const all = await listNotes();
    const bin = await listNotes({ bin: true });
    return { live: all.map((n) => n.title), bin: bin.map((n) => n.title) };
  });
  check('deleting a folder for good takes its contents with it',
    !left.live.includes('FOLDER') && !left.live.includes('INNER')
    && !left.bin.includes('FOLDER') && !left.bin.includes('INNER'),
    JSON.stringify(left));
  await page.click('#btn-bin');
  await page.waitForTimeout(800);
}

/* ── deleting quickly ───────────────────────────────────────────────
 * A person clearing out duplicates clicks delete on the next row before the
 * first has settled. Each of those used to fire a full list refresh (notes,
 * shares, bin count); the refresh is single-flight now, so the answer is one
 * round trip — and the list must end up showing exactly what the database
 * holds. */
{
  const titles = Array.from({ length: 6 }, (_, i) => 'RAPID-' + i);
  await page.evaluate(async (ts) => {
    const { createNote } = await import('/lib/supabase.js');
    for (const t of ts) await createNote({ title: t, position: 500 });
  }, titles);
  await page.reload();
  await page.waitForFunction((t) =>
    [...document.querySelectorAll('#list-items .li-title')].some((e) => e.textContent === t),
    titles[0], { timeout: 15000 });

  const t0 = Date.now();
  for (const t of titles) {
    await page.click(`#list-items button[data-id]:has-text("${t}")`, { timeout: 5000 });
    await page.waitForFunction((x) => document.getElementById('title').value === x, t, { timeout: 8000 });
    await page.click('#btn-del');
  }
  await page.waitForFunction((ts) =>
    ![...document.querySelectorAll('#list-items .li-title')].some((e) => ts.includes(e.textContent)),
    titles, { timeout: 15000 }).catch(() => {});
  const elapsed = Date.now() - t0;
  const shown = await page.evaluate(() => [...document.querySelectorAll('#list-items .li-title')].map((e) => e.textContent));
  check('six quick deletes leave none of them in the list',
    !titles.some((t) => shown.includes(t)), JSON.stringify(shown));
  const stillLive = await page.evaluate(async (ts) => {
    const { listNotes } = await import('/lib/supabase.js');
    const all = await listNotes();
    return all.filter((n) => ts.includes(n.title)).map((n) => n.title);
  }, titles);
  check('and the database agrees a moment later',
    stillLive.length === 0 && elapsed < 15000, `${elapsed} ms, db=${JSON.stringify(stillLive)}`);
}

/* ── no console errors ─────────────────────────────────────────── */
check('no console errors', errors.length === 0, errors.slice(0, 2).join(' | '));

console.log(`\n${pass}/${pass + fail} tree checks passed`);
await page.evaluate(() => import('/lib/supabase.js').then((m) => m.deleteAccount())).catch(() => {});

await browser.close();
srv.close();
process.exit(fail ? 1 : 0);
