import { chromium } from 'playwright';
const br = await chromium.launch();
const ctx = await br.newContext();
const pg = await ctx.newPage();
await pg.goto('https://vf.terg.hr', { waitUntil: 'networkidle' });
// klikni "continue with Google" i vidi kamo Supabase šalje nakon odobrenja
const [popup] = await Promise.all([
  ctx.waitForEvent('page', { timeout: 15000 }).catch(() => null),
  pg.click('#btn-google'),
]);
await pg.waitForTimeout(4000);
const url = pg.url();
console.log('nakon klika, stranica je:', url.slice(0, 110));
await br.close();
