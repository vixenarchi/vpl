/* What each app weighs, measured rather than estimated.
 *
 *   node src/apps/vn/test/weigh.mjs                 # the local servers
 *   VPL_PROD=1 node src/apps/vn/test/weigh.mjs      # the deployments
 *   node src/apps/vn/test/weigh.mjs vn vf           # two of them
 *
 * Two numbers per app, because they mean different things:
 *
 *   first  the bytes a new person downloads. This is the one "light" is about.
 *   again  the bytes a returning person downloads. Static files revalidate
 *          (304, no body) when the cache headers allow it, so this is mostly
 *          the data itself — and if it is not, the headers are wrong.
 *
 * It signs in, because the interesting part of these apps is behind the gate and
 * the gate alone would flatter them. Not a suite: it asserts nothing and it is
 * not in the gate. A number nobody wrote down is how "20 KB" happened.
 */
import { chromium } from 'playwright';
import { OWNER } from './_account.mjs';

const PORTS = { vn: 8102, vi: 8100, vr: 8101, vz: 8103, vd: 8104, vc: 8105, vp: 8106, va: 8107, vf: 8109 };
const PROD = { vn: 'https://vn.terg.hr', vi: 'https://vi.terg.hr', vr: 'https://vr.terg.hr',
  vz: 'https://vz.terg.hr', vd: 'https://vd.terg.hr', vc: 'https://vc.terg.hr',
  vp: 'https://vp.terg.hr', va: 'https://va.terg.hr', vf: 'https://vf.terg.hr' };

const want = process.argv.slice(2).length ? process.argv.slice(2) : Object.keys(PORTS);
const browser = await chromium.launch();
const kb = (n) => (n / 1024).toFixed(0).padStart(5);

console.log('app   first   again   gate   (KB, on the wire)');
for (const app of want) {
  const ctx = await browser.newContext();
  const page = await ctx.newPage();
  const cdp = await ctx.newCDPSession(page);
  await cdp.send('Network.enable');
  const seen = new Map();
  cdp.on('Network.responseReceived', (e) => seen.set(e.requestId, { status: e.response.status }));
  cdp.on('Network.loadingFinished', (e) => {
    const row = seen.get(e.requestId);
    if (row) row.bytes = e.encodedDataLength;
  });
  const base = process.env.VPL_PROD ? PROD[app] : `http://127.0.0.1:${PORTS[app]}`;
  const total = () => [...seen.values()].filter((r) => r.bytes).reduce((s, r) => s + r.bytes, 0);

  await page.goto(base, { waitUntil: 'networkidle' });
  await page.waitForTimeout(600);
  const gate = total();

  await page.fill('#email', OWNER.email);
  await page.fill('#pass', OWNER.pass);
  await page.click('#btn-login');
  await page.waitForSelector('#app:not([hidden])', { timeout: 40000 }).catch(() => {});
  await page.waitForTimeout(2500);
  const first = total();

  seen.clear();
  await page.goto(base, { waitUntil: 'networkidle' });
  await page.waitForTimeout(1200);
  const again = total();

  console.log(`${app.padEnd(4)} ${kb(first)}   ${kb(again)}   ${kb(gate)}`);
  await ctx.close();
}
await browser.close();
