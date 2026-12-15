/* A SLOW ANSWER MUST NOT TAKE THE SCREEN BACK.
 *
 * Reported from the live app in vn, and the same shape existed in every app
 * that opens something from a rail: click A, then B, and A's slower answer
 * arrives last and paints itself over B. The person sees the document they did
 * not choose, and — worse in the apps that save — types into it.
 *
 * The other half of the same report: a click that asks for what is already on
 * screen. Clicking the row you are already in is how somebody says "I am here",
 * and it used to cost two to seven requests for an answer the page already had.
 *
 * Each app is checked from the outside, against its own rail:
 *   1. a slowed answer for A must not paint over B
 *   2. clicking the row already open must cost no request
 *
 *   node race-check.mjs            (needs the local servers on their ports)
 */
import { chromium } from 'playwright';
import { OWNER } from './_account.mjs';

const APPS = [
  { app: 'vi', url: 'http://127.0.0.1:8100', route: 'vi_ideas', rail: '#proj-list .pick' },
  { app: 'vr', url: 'http://127.0.0.1:8101', route: 'vr_reqs', rail: '#proj-list .pick' },
  { app: 'vz', url: 'http://127.0.0.1:8103', route: 'vz_pairs', rail: '#proj-list .pick' },
  { app: 'vd', url: 'http://127.0.0.1:8104', route: 'vd_artifacts', rail: '#proj-list .pick' },
  { app: 'vc', url: 'http://127.0.0.1:8105', route: 'vc_artifacts', rail: '#proj-list .pick' },
  { app: 'va', url: 'http://127.0.0.1:8107', route: 'va_artifacts', rail: '#proj-list .pick' },
  { app: 'vf', url: 'http://127.0.0.1:8109', route: 'vf_shares', rail: '#list-items button[data-id]' },
];

let pass = 0;
let fail = 0;
const ok = (cond, what, extra = '') => {
  if (cond) { pass++; console.log(`  ok   ${what}`); return; }
  fail++; console.log(`  FAIL ${what}${extra ? ' — ' + extra : ''}`);
};

const STAMP = Math.random().toString(36).slice(2, 6);
const browser = await chromium.launch();

async function signIn(page, url) {
  await page.goto(url + '/', { waitUntil: 'networkidle' });
  await page.fill('#email', OWNER.email);
  await page.fill('#pass', OWNER.pass);
  await page.click('#btn-login');
  await page.waitForSelector('#app:not([hidden])', { timeout: 25000 });
  await page.waitForTimeout(2000);
}

for (const spec of APPS) {
  console.log(`\n[${spec.app}]`);
  const ta = `ZZ-${spec.app}-${STAMP}-a`;
  const tb = `ZZ-${spec.app}-${STAMP}-b`;
  const markA = `MARK-${spec.app}-${STAMP}-A`;
  const markB = `MARK-${spec.app}-${STAMP}-B`;

  const ctx = await browser.newContext();
  const page = await ctx.newPage();
  let idA = '';

  try {
    await signIn(page, spec.url);

    /* Two things of our own, each carrying a marker, so the assertion is about
       content and not about a title two rows could share. */
    const pair = await page.evaluate(async ({ app, ta, tb, markA, markB }) => {
      const db = await import('/lib/db.js');
      if (db.createNode) {                        // vf
        const a = await db.createNode({ kind: 'dir', title: ta });
        const b = await db.createNode({ kind: 'dir', title: tb });
        await db.createNode({ kind: 'dir', parent_id: a.id, title: markA });
        await db.createNode({ kind: 'dir', parent_id: b.id, title: markB });
        return { a: a.id, b: b.id, kind: 'node' };
      }
      const a = await db.createProject(ta);
      const b = await db.createProject(tb);
      /* each app keeps its contents under its own name */
      if (db.addArtifact) {
        await db.addArtifact(a.id, { kind: 'text', title: markA, text: 'A' }).catch(() => {});
        await db.addArtifact(b.id, { kind: 'text', title: markB, text: 'B' }).catch(() => {});
      }
      if (db.addPair) {
        await db.addPair(a.id, markA, '1').catch(() => {});
        await db.addPair(b.id, markB, '1').catch(() => {});
      }
      if (db.addIdea) {
        await db.addIdea(a.id, markA).catch(() => {});
        await db.addIdea(b.id, markB).catch(() => {});
      }
      if (db.addReq) {
        await db.addReq(a.id, { statement: markA }).catch(() => {});
        await db.addReq(b.id, { statement: markB }).catch(() => {});
      }
      return { a: a.id, b: b.id, kind: 'project' };
    }, { app: spec.app, ta, tb, markA, markB });

    idA = pair.a;

    /* ── one: a slow answer for A must not paint over B ─────────── */
    await page.reload({ waitUntil: 'networkidle' });
    await page.waitForSelector('#app:not([hidden])', { timeout: 25000 });
    await page.waitForTimeout(2000);

    let slowed = 0;
    await page.route(`**/rest/v1/${spec.route}**`, async (route) => {
      if (route.request().method() === 'GET' && route.request().url().includes(idA)) {
        slowed++;
        await new Promise((r) => setTimeout(r, 2500));
      }
      return route.continue();
    });

    const first = await page.evaluate(async ({ sel, ta, tb }) => {
      const find = (t) => [...document.querySelectorAll(sel)].find((x) => x.textContent.includes(t));
      const A = find(ta), B = find(tb);
      if (!A || !B) return { skip: true, rows: document.querySelectorAll(sel).length };
      A.click();
      await new Promise((r) => setTimeout(r, 60));
      const B2 = find(tb);                        // the rail repaints: find it again
      if (!B2) return { skip: true, why: 'the second row vanished after the first click' };
      B2.click();
      await new Promise((r) => setTimeout(r, 6000));
      /* vf's rail is a tree: it lists every folder, so a marker for A is on
       * screen even when B is the folder that is open. The open folder's own
       * contents are the honest signal, and the apps that show one document at
       * a time are read the same way — body text minus the rail. */
      const pane = document.querySelector('#view-dir')?.innerText || '';
      const body = document.body.innerText || '';
      const rail = document.querySelector('#list-items')?.innerText || '';
      return { text: pane + '\n' + body.replace(rail, ''), inPane: pane };
    }, { sel: spec.rail, ta, tb });

    if (first.skip) {
      console.log('  skip: both rows were not on the rail', JSON.stringify(first));
    } else {
      ok(first.text.includes(markB) && !first.text.includes(markA),
        'a slowed answer for A does not paint over B',
        slowed ? `A's ${spec.route} held ${slowed}x` : 'the slow route never matched, so nothing was proved');
      ok(slowed > 0, 'the slow answer really was delayed', `${slowed} responses held`);
    }

    /* ── two: clicking the row already open costs nothing ─────────── */
    await page.unrouteAll({ behavior: 'ignoreErrors' }).catch(() => {});
    await page.waitForTimeout(400);

    /* open B for real, wait for it to settle, and only then start counting */
    await page.evaluate(async ({ sel, tb }) => {
      const find = (t) => [...document.querySelectorAll(sel)].find((x) => x.textContent.includes(t));
      find(tb)?.click();
      await new Promise((r) => setTimeout(r, 2500));
    }, { sel: spec.rail, tb });
    await page.waitForTimeout(1000);

    let gets = 0;
    page.on('request', (r) => {
      if (r.url().includes('/rest/v1/') && r.method() === 'GET') gets++;
    });

    await page.evaluate(async ({ sel, tb }) => {
      for (let i = 0; i < 3; i++) {
        [...document.querySelectorAll(sel)].find((x) => x.textContent.includes(tb))?.click();
        await new Promise((r) => setTimeout(r, 400));
      }
      await new Promise((r) => setTimeout(r, 1200));
    }, { sel: spec.rail, tb });

    ok(gets === 0, 'clicking the row already open costs no request', `${gets} GETs`);
  } catch (e) {
    fail++;
    console.log('  FAIL ' + (e.message || e).split('\n')[0]);
  } finally {
    /* ── leave nothing behind ─────────────────────────────────────── */
    try {
      await page.unrouteAll({ behavior: 'ignoreErrors' }).catch(() => {});
      await page.evaluate(async ({ ta, tb }) => {
        const db = await import('/lib/db.js');
        const list = db.listNodes ? await db.listNodes() : await db.listProjects({ bin: true });
        const all = db.listNodes ? list : [...list, ...(await db.listProjects())];
        for (const n of all) {
          if (!n.title || !n.title.startsWith('ZZ-')) continue;
          if (!n.title.includes(ta.split('-')[1])) continue;
          await db.deleteNode?.(n.id).catch(() => {});
          await db.binNode?.(n.id).catch(() => {});
          await db.deleteProject?.(n.id).catch(() => {});
          await db.binProject?.(n.id).catch(() => {});
        }
      }, { ta, tb }).catch(() => {});
    } catch { /* a cleanup that fails must not fail the run */ }
    await ctx.close().catch(() => {});
  }
}

await browser.close();
console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
