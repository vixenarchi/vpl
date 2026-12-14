/* The relay, asked whether it carries the caller's Origin on to the model.
 *
 * This exists because of a real failure and it is the sort that leaves no
 * trace: a vp_ key worked with a provider key and failed with "this door is for
 * pages: an Origin is required", because the suite's own `/vp` door asks who is
 * calling and the relay between the page and it dropped the header. The page
 * was a page; it was the middle that stopped saying so.
 *
 * Both relays are checked — `api/functions/chat.js` and vn's own
 * `vn/functions/api/chat.js` — because only one of them had the fix, and the
 * difference showed up as one app working and another not.
 *
 *   node relay-check.mjs
 */
import { onRequestPost as apiChat } from '../../api/functions/chat.js';
import { onRequestPost as vnChat } from '../../vn/functions/api/chat.js';

let pass = 0;
let fail = 0;
const ok = (cond, what, extra = '') => {
  if (cond) { pass++; console.log(`  ok   ${what}`); return true; }
  fail++; console.log(`  FAIL ${what}${extra ? ' — ' + extra : ''}`);
  return false;
};

/* One stand-in for every model provider: it records what arrived and answers a
   small, valid completion. Nothing leaves the machine. */
let seen = null;
const realFetch = globalThis.fetch;
globalThis.fetch = async (url, init = {}) => {
  const headers = {};
  for (const [k, v] of new Headers(init.headers || {})) headers[k.toLowerCase()] = v;
  seen = { url: String(url), headers, body: init.body };
  return new Response(JSON.stringify({ choices: [{ message: { content: 'ok' } }] }), {
    status: 200, headers: { 'content-type': 'application/json' },
  });
};

const ask = (origin) => new Request('https://vn.terg.hr/api/chat', {
  method: 'POST',
  headers: {
    'content-type': 'application/json',
    Origin: origin,
  },
  body: JSON.stringify({
    url: 'https://api.terg.hr/vp/v1/chat/completions',
    key: 'vp_test',
    model: 'a-model',
    messages: [{ role: 'user', content: 'hi' }],
  }),
});

/* ── the shared relay ─────────────────────────────────────────────── */
seen = null;
const a = await apiChat({ request: ask('https://vf.terg.hr'), env: {} });
ok(a.status === 200, 'api/functions/chat.js answers', String(a.status));
ok(seen && seen.headers.origin === 'https://vf.terg.hr',
  'and carries the caller\'s Origin on to the model', seen ? String(seen.headers.origin) : 'no request');

/* A caller with no Origin (a script) must not gain one: the relay passes what
   it was given, and invents nothing. */
seen = null;
const bare = await apiChat({
  request: new Request('https://vf.terg.hr/api/chat', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      url: 'https://api.terg.hr/vp/v1/chat/completions', key: 'vp_test',
      model: 'a-model', messages: [{ role: 'user', content: 'hi' }],
    }),
  }),
  env: {},
});
ok(bare.status !== 200 || (seen && !seen.headers.origin),
  'a caller with no Origin does not get one invented for it',
  seen ? String(seen.headers.origin) : 'no request');

/* ── vn's own relay ───────────────────────────────────────────────── */
seen = null;
const v = await vnChat({ request: ask('https://vn.terg.hr'), env: {} });
ok(v.status === 200, 'vn/functions/api/chat.js answers', String(v.status));
ok(seen && seen.headers.origin === 'https://vn.terg.hr',
  'and it carries the Origin too — this is the app that was broken',
  seen ? String(seen.headers.origin) : 'no request');

globalThis.fetch = realFetch;
console.log(`\nrelay: ${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
