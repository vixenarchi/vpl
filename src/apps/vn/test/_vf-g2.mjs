import { chromium } from 'playwright';
const br = await chromium.launch();
const pg = await (await br.newContext()).newPage();
await pg.goto('https://vf.terg.hr', { waitUntil: 'networkidle' });
await pg.click('#btn-google');
await pg.waitForTimeout(4000);
const u = pg.url();
const m = u.match(/opparams=([^&]+)/);
if (m) {
  let d = decodeURIComponent(decodeURIComponent(m[1]));
  console.log('dekodirano:', d.slice(0, 160));
} else console.log('url:', u.slice(0, 200));
await br.close();
