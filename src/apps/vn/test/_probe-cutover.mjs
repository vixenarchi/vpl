import { chromium } from 'playwright';
const br = await chromium.launch();
const pg = await br.newPage();
const errs = [], reqs = [];
pg.on('pageerror', e => errs.push('PAGEERROR: '+e.message));
pg.on('console', m => { if (m.type()==='error') errs.push('CONSOLE: '+m.text().slice(0,200)); });
pg.on('response', r => { if (r.url().includes('supa.terg.hr')) reqs.push(r.status()+' '+r.url().slice(0,90)); });
pg.on('requestfailed', r => { if (r.url().includes('supa.terg.hr')) reqs.push('FAILED '+r.url().slice(0,90)+' :: '+(r.failure()?.errorText||'')); });
await pg.goto('https://vn.terg.hr/', { waitUntil: 'networkidle', timeout: 30000 }).catch(e=>errs.push('GOTO: '+e.message.slice(0,100)));
await pg.waitForTimeout(1500);
if (await pg.locator('#email').isVisible().catch(()=>false)) {
  await pg.fill('#email', process.env.VPL_EMAIL);
  await pg.fill('#pass', process.env.VPL_PASS);
  await pg.click('#btn-login');
  await pg.waitForTimeout(6000);
}
console.log('app visible:', await pg.locator('#app').isVisible().catch(()=>'gone'));
console.log('supa requests:'); reqs.slice(0,12).forEach(r=>console.log(' ', r));
console.log('errors:'); errs.slice(0,8).forEach(e=>console.log(' ', e));
await br.close();
