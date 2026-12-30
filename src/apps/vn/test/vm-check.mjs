/* vm · the chat app — sign in, the channels are there, a channel opens and it
 * has messages.
 *
 *   node vm-check.mjs                                  # http://127.0.0.1:8111
 *   VM_URL=http://127.0.0.1:8111 node vm-check.mjs
 */
import { chromium } from 'playwright';
import { OWNER } from './_account.mjs';

const B = (process.env.VM_URL || 'http://127.0.0.1:8111').replace(/\/$/, '') + '/';

let pass = 0; let fail = 0;
const ok = (c, what, extra = '') => {
  if (c) { pass++; console.log('  ok   ' + what); }
  else { fail++; console.log('  FAIL ' + what + (extra ? ' — ' + extra : '')); }
};
const until = async (fn, ms = 10000) => {
  const t0 = Date.now();
  for (;;) {
    let v; try { v = await fn(); } catch { v = false; }
    if (v) return v;
    if (Date.now() - t0 > ms) return false;
    await new Promise((r) => setTimeout(r, 120));
  }
};

const br = await chromium.launch();
const ctx = await br.newContext({ viewport: { width: 1280, height: 900 } });
const pg = await ctx.newPage();
const errors = [];
pg.on('pageerror', (e) => errors.push('pageerror: ' + e.message));

await pg.goto(B, { waitUntil: 'networkidle' });

/* ── the gate ──────────────────────────────────────────────────────── */
await pg.waitForSelector('#gate:not([hidden])', { timeout: 20000 });
await pg.fill('#email', OWNER.email);
await pg.fill('#pass', OWNER.pass);
await pg.click('#login button[type="submit"]');
await pg.waitForSelector('#app:not([hidden])', { timeout: 40000 });

/* ── the channels ──────────────────────────────────────────────────── */
const channels = await until(async () => {
  const n = await pg.locator('#channels .ch').count();
  return n >= 10 ? n : false;
}, 20000);
ok(channels >= 10, 'the channel list is there (11 channels on the hosted project)', String(channels));
const names = await pg.evaluate(() => [...document.querySelectorAll('#channels .ch')].map((e) => e.dataset.ch));
ok(names.includes('team'), 'and # team is in it', names.slice(0, 6).join(' '));

/* ── a channel opens and it has messages ───────────────────────────── */
const msgs = await until(async () => {
  const n = await pg.locator('#msgs .m').count();
  return n > 0 ? n : false;
}, 20000);
ok(msgs > 0, 'the open channel has messages on the screen', String(msgs));
const room = (await pg.textContent('#room')).replace(/\s+/g, ' ').trim();
ok(room.length > 0, 'the room line names the channel', room.slice(0, 60));

/* click another channel: the mark moves and the room is the one picked */
const other = names.find((n) => n && n !== 'team' && n !== 'host') || names.find((n) => n !== 'team');
if (other) {
  await pg.click(`#channels .ch[data-ch="${other}"]`);
  const moved = await until(async () =>
    (await pg.locator(`#channels .ch.on[data-ch="${other}"]`).count()) > 0, 10000);
  ok(moved, `picking another channel moves the mark (${other})`);
  const room2 = (await pg.textContent('#room')).replace(/\s+/g, ' ').trim();
  ok(room2.includes(other), 'and the room line says which one is open', room2.slice(0, 60));
  await pg.waitForTimeout(500);
  ok((await pg.locator('#msgs .m').count()) > 0, 'the channel it opened shows its messages');
}

ok(errors.length === 0, 'no page errors', errors.slice(0, 2).join(' | '));

console.log(`\nvm chat: ${pass} passed, ${fail} failed`);
await br.close();
process.exit(fail ? 1 : 0);
