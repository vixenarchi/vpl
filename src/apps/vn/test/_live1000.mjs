import { chromium } from 'playwright';
import { OWNER } from './_account.mjs';
import { readFileSync } from 'node:fs';
const env = Object.fromEntries(readFileSync('/home/vergovic/.config/vpl/agent.env','utf8')
  .split('\n').filter(l=>l.includes('=')&&!l.trim().startsWith('#')).map(l=>{const i=l.indexOf('=');return [l.slice(0,i).trim(),l.slice(i+1).trim()];}));
const br = await chromium.launch();
const pg = await (await br.newContext()).newPage();
pg.on('pageerror', e => console.log('PAGEERR:', e.message));
await pg.goto('https://vf.terg.hr', { waitUntil: 'networkidle' });
await pg.evaluate(({url,model,key}) => localStorage.setItem('vpl.ai', JSON.stringify({url,model,key})),
  { url: env.VPL_MODEL_BASE, model: env.VPL_MODEL, key: env.VPL_MODEL_KEY });
await pg.fill('#email', OWNER.email); await pg.fill('#pass', OWNER.pass);
await pg.click('#btn-login');
await pg.waitForSelector('#app:not([hidden])', { timeout: 25000 });
await pg.waitForTimeout(2500);
await pg.click('#btn-new'); await pg.waitForTimeout(1500);
const D = 'live1000-' + Date.now().toString(36);
await pg.fill('#dir-title', D); await pg.waitForTimeout(1500);
await pg.setInputFiles('#file-input', '/tmp/plan1000.pdf');
await pg.waitForTimeout(4000);
const id = await pg.$eval('#dir-items .item[data-id]', l => l.dataset.id);
console.log('PDF:', id, '| folder:', D);
const t0 = Date.now();
await pg.click(`#dir-items .item[data-id="${id}"] button.read`);
let last='';
for (let i=0;i<800;i++) {
  await pg.waitForTimeout(3000);
  const m = await pg.textContent('#dir-msg');
  if (m && m !== last) { last=m; console.log('  [' + Math.round((Date.now()-t0)/1000) + 's]', m); }
  if (!m && last) break;
}
const rows = await pg.$$eval('.dock-thread .dock-row.it .dock-text', n => n.map(x=>x.textContent));
console.log('TRAJALO', Math.round((Date.now()-t0)/1000), 's');
console.log('=== SUMMARY ===');
console.log((rows[rows.length-1]||'(nema)').slice(0,2000));
await pg.evaluate(async (t) => {
  const db = await import('/lib/db.js');
  const rows = await db.listNodes();
  const d = rows.find(n => n.kind==='dir' && n.title===t);
  if (!d) return;
  for (const k of rows.filter(n => n.parent_id === d.id)) await db.purgeNode(k);
  await db.purgeNode(d);
}, D);
await br.close();
