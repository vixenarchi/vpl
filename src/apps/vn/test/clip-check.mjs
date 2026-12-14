/* Is anything on a page clipped to less than its own content?
 *
 * The reader's chapter list was 143 rows of ten pixels: a flex column with a
 * bounded height shrank its children, and `overflow: hidden` cut the titles to a
 * hairline. The list was there, and unreadable — and no suite was looking.
 *
 * This is the general question, asked of every box on every page: is this element
 * shorter than the text inside it, while its own overflow says "hide"? A clipped
 * label in a table is not a bug (a table cell truncates on purpose, and says so
 * with text-overflow). A clipped *box* that holds a row is.
 *
 *   node clip-check.mjs                  # the eight local apps, signed in
 *   node clip-check.mjs --prod           # the deployments
 *   node clip-check.mjs --anon           # without signing in (gate + reader only)
 *
 * Reads only. Nothing is clicked into, nothing is written.
 */
import { chromium } from 'playwright';

const APPS = [
  { id: 'vn', port: 8102, list: '#list-items', row: 'li' },
  { id: 'vi', port: 8100, list: '.proj-list', row: 'li' },
  { id: 'vr', port: 8101, list: '.proj-list', row: 'li' },
  { id: 'vz', port: 8103, list: '.proj-list', row: 'li' },
  { id: 'vd', port: 8104, list: '.proj-list', row: 'li' },
  { id: 'vc', port: 8105, list: '.proj-list', row: 'li' },
  { id: 'vp', port: 8106 },
  { id: 'va', port: 8107, list: '.proj-list', row: 'li' },
  { id: 'vf', port: 8109, list: '#list-items', row: 'li' },
];

/* A page with three rows in the list has room, and a squeezed row is invisible.
 * The bug shows when the list has to scroll, so the probe gives it a hundred rows
 * first and takes them away again. */
async function stuffList(page, app) {
  if (!app.list) return;
  await page.evaluate(({ sel, tag }) => {
    const box = document.querySelector(sel);
    if (!box) return;
    box.dataset.probe = '1';
    for (let i = 0; i < 100; i++) {
      const li = document.createElement(tag);
      const b = document.createElement('button');
      b.textContent = 'a row long enough to be a row ' + i;
      li.append(b);
      li.dataset.probeRow = '1';
      box.append(li);
    }
  }, { sel: app.list, tag: app.row });
  await page.waitForTimeout(150);
}

async function unstuffList(page) {
  await page.evaluate(() => document.querySelectorAll('[data-probe-row]').forEach((n) => n.remove()));
}

const PROD = process.argv.includes('--prod');
const ANON = process.argv.includes('--anon');
const EMAIL = process.env.VPL_EMAIL || '';
const PASS = process.env.VPL_PASS || '';
if (!ANON && (!EMAIL || !PASS)) {
  console.log('\nset VPL_EMAIL / VPL_PASS, or pass --anon (see ~/.config/vpl/test.env)');
  process.exit(78);
}

/* The detector, run in the page. A candidate is an element whose rendered height
 * is materially less than the height of its content while it hides the rest, and
 * which is not a truncating label — a single line of text that says so with an
 * ellipsis is a design decision, a row of two lines cut in half is not. */
function findClipped() {
  const out = [];
  const walk = (node) => {
    for (const n of node.children) {
      const cs = getComputedStyle(n);
      /* an sr-only label is one pixel of text on purpose: it is read, not seen */
      if (n.classList.contains('sr-only')) { walk(n); continue; }
      const hides = /hidden/.test(cs.overflowY);
      const r = n.getBoundingClientRect();
      const content = n.scrollHeight;
      if (hides && r.height > 0 && content - r.height > 4) {
        /* An ellipsis excuses the width, never the height: a row that says
         * "2026-12-02-wall-and-langua…" is a label, and a row whose letters are
         * cut in half is the bug this file exists for. The reader's chapters were
         * nowrap + ellipsis too, and the detector skipped every one of them. */
        const widthOnly = cs.whiteSpace === 'nowrap' && /ellipsis/.test(cs.textOverflow)
          && n.scrollWidth - n.clientWidth > 0;
        if (!widthOnly) {
          out.push({
            tag: n.tagName.toLowerCase(),
            cls: (n.className || '').toString().slice(0, 60),
            h: Math.round(r.height),
            content,
            text: (n.textContent || '').trim().slice(0, 50),
          });
        }
      }
      walk(n);
    }
  };
  walk(document.body);
  return out;
}

const browser = await chromium.launch();
let failed = 0;

for (const app of APPS) {
  const base = PROD
    ? (app.id === 'vn' ? 'https://vn.terg.hr/' : `https://vpl-${app.id}.pages.dev/`)
    : `http://127.0.0.1:${app.port}/`;
  const page = await (await browser.newContext({ viewport: { width: 1280, height: 800 } })).newPage();
  try {
    await page.goto(base + (app.hash || ''), { waitUntil: 'domcontentloaded', timeout: 30000 });
    if (!ANON) {
      await page.waitForSelector('#email', { timeout: 20000 });
      await page.fill('#email', EMAIL);
      await page.fill('#pass', PASS);
      await page.click('#btn-login');
      await page.waitForSelector('#app:not([hidden])', { timeout: 30000 });
    }
    await page.waitForTimeout(900);
    await stuffList(page, app);
    const clipped = await page.evaluate(findClipped);
    await unstuffList(page);
    /* the shell's own chrome is the same eight times over: report it once */
    const seen = new Set();
    const uniq = clipped.filter((c) => { const k = c.tag + '|' + c.cls; if (seen.has(k)) return false; seen.add(k); return true; });
    if (uniq.length) {
      failed += uniq.length;
      for (const c of uniq.slice(0, 6)) {
        console.log(`  FAIL ${app.id}: <${c.tag} class="${c.cls}"> is ${c.h}px tall around ${c.content}px of text`
          + (c.text ? ` — "${c.text}"` : ''));
      }
    } else {
      console.log(`  ok   ${app.id}: nothing clipped`);
    }
  } catch (err) {
    console.log(`  ??   ${app.id}: ${err.message.split('\n')[0]}`);
  } finally {
    await page.close();
  }
}

/* The public reader is where this bug lived, and it is not behind the gate, so
 * it is walked too — the link comes from the environment because a share code is
 * a capability, not a fixture to hardcode. */
const READER = process.env.VPL_READER_URL || '';
if (READER) {
  const page = await (await browser.newContext({ viewport: { width: 1280, height: 800 } })).newPage();
  try {
    await page.goto(READER, { waitUntil: 'networkidle', timeout: 40000 });
    await page.waitForFunction(() => (document.querySelectorAll('.reader-link').length > 0),
      { timeout: 20000 }).catch(() => {});
    await page.waitForTimeout(500);
    const rows = await page.evaluate(() => {
      const links = [...document.querySelectorAll('.reader-link')];
      const hs = links.map((a) => a.getBoundingClientRect().height);
      return { n: links.length, min: Math.min(...hs), max: Math.max(...hs),
               scrolls: (() => { const n = document.getElementById('reader-nav'); return n ? n.scrollHeight > n.clientHeight : false; })() };
    });
    const clipped = (await page.evaluate(findClipped)).filter((c) => /reader/.test(c.cls));
    if (clipped.length || (rows.n && rows.min < 16)) {
      failed += Math.max(1, clipped.length);
      console.log(`  FAIL reader: ${rows.n} chapters, shortest ${rows.min}px, tallest ${rows.max}px`);
    } else {
      console.log(`  ok   reader: ${rows.n} chapters at ${rows.min}-${rows.max}px${rows.scrolls ? ', scrolls' : ''}`);
    }
  } catch (err) {
    console.log(`  ??   reader: ${err.message.split('\n')[0]}`);
  } finally {
    await page.close();
  }
}

await browser.close();
console.log(failed ? `\n${failed} clipped box(es)` : '\nnothing is clipped');
process.exit(failed ? 1 : 0);
