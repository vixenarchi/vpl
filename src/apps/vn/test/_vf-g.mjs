import { chromium } from 'playwright';
const br = await chromium.launch();
const pg = await (await br.newContext()).newPage();
// ne dovršavamo Google; gledamo samo kamo Supabase šalje nakon odobrenja
for (const target of ['https://vf.terg.hr/', 'https://nepostoji-abc.example/']) {
  const u = 'https://ebhrjstllsazywbxnbqt.supabase.co/auth/v1/authorize?provider=google&redirect_to=' + encodeURIComponent(target);
  const r = await pg.request.get(u, { maxRedirects: 0, headers: { apikey: process.env.ANON } }).catch(e => ({ status: () => 'err', headers: () => ({}) }));
  console.log(target, '->', r.status());
}
await br.close();
