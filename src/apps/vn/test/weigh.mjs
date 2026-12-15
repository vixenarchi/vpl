/* What each app weighs, measured rather than estimated.
 *
 *   node weigh.mjs                     # the local servers, the test account
 *   VPL_PROD=1 node weigh.mjs          # the deployments
 *   node weigh.mjs vn vf               # two of them
 *   VPL_EMAIL=a@b VPL_PASS=… node weigh.mjs   # somebody else's account
 *
 * Four numbers per app, because they answer different questions:
 *
 *   first  the bytes a new person downloads. This is what "light" is about.
 *   again  the bytes a returning person downloads. Static files revalidate (304,
 *          no body) when the cache headers allow it, so this should be mostly the
 *          data; if it is not, the headers are wrong.
 *   gate   the bytes the sign-in screen alone costs, before anything of anybody's
 *          is on it. This is the floor: no account can be lighter than this.
 *   code   the fixed part of the second number, split by origin: everything that
 *          is not Supabase REST/auth/storage. Ours, and the same for every person.
 *   data   the rest. Theirs, and it grows with what they wrote.
 *
 * Not a suite: it asserts nothing and it is not in the gate. A number nobody
 * wrote down is how "20 KB" happened.
 */
import { chromium } from 'playwright';
import { OWNER } from './_account.mjs';

const PORTS = { vn: 8102, vi: 8100, vr: 8101, vz: 8103, vd: 8104, vc: 8105, vp: 8106, va: 8107, vf: 8109 };
const PROD = { vn: 'https://vn.terg.hr', vi: 'https://vi.terg.hr', vr: 'https://vr.terg.hr',
  vz: 'https://vz.terg.hr', vd: 'https://vd.terg.hr', vc: 'https://vc.terg.hr',
  vp: 'https://vp.terg.hr', va: 'https://va.terg.hr', vf: 'https://vf.terg.hr' };

const WHO = {
  email: process.env.VPL_EMAIL || OWNER.email,
  pass: process.env.VPL_PASS || OWNER.pass,
};

const want = process.argv.slice(2).length ? process.argv.slice(2) : Object.keys(PORTS);
const browser = await chromium.launch();
const kb = (n) => (n / 1024).toFixed(0).padStart(5);
const isData = (u) => /\/(rest|auth|storage)\/v1\//.test(u || '');

if (!process.env.VPL_QUIET) {
  console.log(`account: ${WHO.email}`);
  console.log('app    first   again    gate    code    data   (KB, on the wire)');
}

const out = [];
for (const app of want) {
  const ctx = await browser.newContext();
  const page = await ctx.newPage();
  const cdp = await ctx.newCDPSession(page);
  await cdp.send('Network.enable');
  const seen = new Map();
  cdp.on('Network.responseReceived', (e) => seen.set(e.requestId, { status: e.response.status, url: e.response.url }));
  cdp.on('Network.loadingFinished', (e) => {
    const row = seen.get(e.requestId);
    if (row) row.bytes = e.encodedDataLength;
  });
  const rows = () => [...seen.values()].filter((r) => r.bytes);
  const sum = (list) => list.reduce((s, r) => s + r.bytes, 0);

  const base = process.env.VPL_PROD ? PROD[app] : `http://127.0.0.1:${PORTS[app]}`;

  await page.goto(base, { waitUntil: 'networkidle' });
  await page.waitForTimeout(600);
  const gate = sum(rows());

  await page.fill('#email', WHO.email);
  await page.fill('#pass', WHO.pass);
  await page.click('#btn-login');
  await page.waitForSelector('#app:not([hidden])', { timeout: 40000 }).catch(() => {});
  await page.waitForTimeout(2500);
  const firstRows = rows();
  const first = sum(firstRows);

  const code = sum(firstRows.filter((r) => !isData(r.url)));
  const data = sum(firstRows.filter((r) => isData(r.url)));

  seen.clear();
  await page.goto(base, { waitUntil: 'networkidle' });
  await page.waitForTimeout(1200);
  const again = sum(rows());

  out.push({ app, first, again, gate, code, data });
  if (!process.env.VPL_QUIET) {
    console.log(`${app.padEnd(4)} ${kb(first)}   ${kb(again)}   ${kb(gate)}  ${kb(code)}  ${kb(data)}`);
  }
  await ctx.close();
}
await browser.close();

if (process.env.VPL_JSON) console.log(JSON.stringify(out));
