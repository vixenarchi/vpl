/* vpl · the start page — nine circles, one per app, in a wheel.
 *
 *   node vpl-check.mjs                                  # http://127.0.0.1:8110
 *   VPL_URL=http://127.0.0.1:8110 node vpl-check.mjs
 *
 * What a person should notice: the wheel holds all nine, each circle goes to
 * its own app, the hub in the middle names the circle under the hand, a phone
 * gets a list instead of a wheel, and the agent panel lists the one network
 * the site publishes and opens a box to ask it in.
 */
import { chromium } from 'playwright';
import { OWNER } from './_account.mjs';

const B = (process.env.VPL_URL || 'http://127.0.0.1:8110').replace(/\/$/, '') + '/';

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
await pg.waitForSelector('#gate', { state: 'visible', timeout: 20000 });
await pg.fill('#email', OWNER.email);
await pg.fill('#pass', OWNER.pass);
await pg.click('#btn-login');
await pg.waitForSelector('#app:not([hidden])', { timeout: 40000 });
await pg.waitForTimeout(1000);

/* ── the wheel: nine circles, each with its own address ───────────── */
/* the wheel is apps.json, not a number in this file: the ten (nine + chat)
 * arrived with vm and a hard-counted nine failed on a correct page */
const appCount = await pg.evaluate(async () => {
  const all = await (await fetch('apps.json', { cache: 'no-store' })).json();
  return Array.isArray(all) ? all.filter((a) => a && a.id && a.id !== 'vpl').length : 0;
});
const wheel = await until(async () => {
  const n = await pg.locator('#wheel .b').count();
  return n >= 9 ? n : false;
}, 15000);
ok(wheel === appCount && appCount >= 9, 'the wheel holds the apps apps.json names',
  wheel + ' of ' + appCount);

const bubbles = await pg.evaluate(() => [...document.querySelectorAll('#wheel .b')].map((a) => ({
  id: a.dataset.id,
  href: a.getAttribute('href') || '',
  text: (a.textContent || '').replace(/\s+/g, ' ').trim(),
  r: (() => { const b = a.getBoundingClientRect(); return { x: Math.round(b.x), y: Math.round(b.y), w: Math.round(b.width), h: Math.round(b.height) }; })(),
})));

const ids = bubbles.map((b) => b.id).filter(Boolean);
ok(new Set(ids).size === ids.length, 'every bubble is a different app', ids.join(' '));
ok(bubbles.every((b) => b.text.startsWith(b.id)),
  'each bubble says which app it is', bubbles.map((b) => b.text).slice(0, 3).join(' | '));
ok(bubbles.every((b) => new RegExp('^https://' + b.id + '\\.terg\\.hr/?').test(b.href)),
  'each circle points at its own app', bubbles.map((b) => b.id + '→' + b.href).slice(0, 3).join(' '));
ok(bubbles.every((b) => b.r.w >= 40 && b.r.h >= 40),
  'a circle is big enough to press', bubbles.map((b) => b.r.w + '×' + b.r.h).slice(0, 3).join(' '));

/* ── the hub names the circle under the hand ──────────────────────── */
const target = bubbles.find((b) => b.id === 'vz') || bubbles[0];
const meta = await pg.evaluate(async (id) => {
  const all = await (await fetch('apps.json', { cache: 'no-store' })).json();
  return all.find((a) => a.id === id) || null;
}, target.id);
await pg.hover(`#wheel .b[data-id="${target.id}"]`);
await pg.waitForTimeout(300);
const hub = (await pg.textContent('#wheel-hub')).replace(/\s+/g, ' ').trim();
ok(hub.includes(target.id), 'the hub says the name of the app under the hand', hub.slice(0, 60));
ok(!!meta?.about && hub.toLowerCase().includes(String(meta.about).split(' ')[0].toLowerCase()),
  'and what it is for', hub.slice(0, 80));

await pg.mouse.move(5, 5);
await pg.waitForTimeout(300);
const hubBack = (await pg.textContent('#wheel-hub')).replace(/\s+/g, ' ').trim();
ok(/nine|vpl/i.test(hubBack), 'and goes back to its own words when the hand leaves', hubBack.slice(0, 60));

/* ── a phone gets a list, not a wheel ─────────────────────────────── */
await pg.setViewportSize({ width: 420, height: 900 });
await pg.waitForTimeout(400);
const phone = await pg.evaluate(() => {
  const bs = [...document.querySelectorAll('#wheel .b')];
  const cs = bs.map((b) => getComputedStyle(b));
  const rects = bs.map((b) => b.getBoundingClientRect());
  const hub = document.querySelector('#wheel-hub');
  return {
    staticPos: cs.every((s) => s.position === 'static'),
    hubHidden: !hub || hub.getBoundingClientRect().height === 0,
    stacked: rects.every((r, i) => i === 0 || r.top >= rects[i - 1].top),
    sameLeft: rects.every((r) => Math.abs(r.left - rects[0].left) <= 2),
    width: Math.round(rects[0].width),
    height: Math.round(rects[0].height),
    wheelWidth: Math.round(document.querySelector('#wheel').getBoundingClientRect().width),
  };
});
ok(phone.staticPos && phone.hubHidden,
  'a narrow screen turns the wheel into a list (no wheel, no hub)');
ok(phone.stacked && phone.sameLeft, 'the nine are one column, one under another');
ok(phone.width >= phone.wheelWidth - 2 && phone.width > phone.height,
  'and each row is a full line, not a circle', phone.width + '×' + phone.height + ' in ' + phone.wheelWidth);

await pg.setViewportSize({ width: 1280, height: 900 });
await pg.waitForTimeout(300);

/* ── the agent panel: one network, one box to ask it in ──────────── */
const agentBtn = await until(async () => (await pg.locator('#btn-agent').count()) > 0, 8000);
ok(agentBtn, 'the bar has the agent button (✦)');
if (agentBtn) {
  await pg.click('#btn-agent');
  const opened = await until(async () => (await pg.locator('#vagent:not([hidden])').count()) > 0, 8000);
  ok(opened, 'pressing it opens the panel');
  const nets = await until(async () => (await pg.locator('#vagent .vagent-net').count()) || false, 12000);
  ok(nets === 1, 'the panel lists the one network the site publishes', String(nets));
  if (nets) {
    const first = await pg.textContent('#vagent .vagent-net');
    ok(/\w/.test(first || ''), 'with its name and what it says', (first || '').replace(/\s+/g, ' ').trim().slice(0, 70));
    await pg.click('#vagent .vagent-ask');
    const box = await until(async () => (await pg.locator('#vagent-q').count()) > 0, 8000);
    ok(box, 'asking opens a box to type the question in');
    if (box) ok(await pg.locator('#vagent-q').isVisible(), 'and the box is on the screen');
    await pg.click('#vagent-close').catch(() => {});
  }
}

ok(errors.length === 0, 'no page errors', errors.slice(0, 2).join(' | '));

console.log(`\nvpl start: ${pass} passed, ${fail} failed`);
await br.close();
process.exit(fail ? 1 : 0);
