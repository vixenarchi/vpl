/* The relay, asked whether it carries the caller's Origin on to the model.
 *
 * This exists because of a real failure and it is the sort that leaves no
 * trace: a vp_ key worked with a provider key and failed with "this door is for
 * pages: an Origin is required", because the suite's own `/vp` door asks who is
 * calling and the relay between the page and it dropped the header. The page
 * was a page; it was the middle that stopped saying so.
 *
 * There is one relay now: `src/apps/api/functions/chat.js` (api.terg.hr/chat).
 * It used to have a sibling — vn's own `vn/functions/api/chat.js` — and only one
 * of them had the fix, which showed up as one app working and another not. The
 * copy is gone; the last check here is that it stays gone.
 *
 *   node relay-check.mjs
 */
import { existsSync } from 'node:fs';
import { onRequestPost as apiChat } from '../../api/functions/chat.js';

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

/* The allowlist must carry the providers the suite actually points at: the
 * lab's FreePi endpoint (deepseek-v4.1-flash / particle / glm) and NVIDIA's
 * Qwen; a missing host answers "the vpl proxy will not forward to …". */
for (const [label, url, model] of [
  ['FreePi (lab models)', 'https://api.freepi.ai/v1/chat/completions', 'deepseek-v4.1-flash'],
  ['NVIDIA Qwen 4 35B', 'https://integrate.api.nvidia.com/v1/chat/completions', 'qwen/qwen4-35b-a3b'],
]) {
  seen = null;
  const r = await apiChat({
    request: new Request('https://vn.terg.hr/api/chat', {
      method: 'POST',
      headers: { 'content-type': 'application/json', Origin: 'https://vn.terg.hr' },
      body: JSON.stringify({ url, key: 'test-key', model, messages: [{ role: 'user', content: 'hi' }] }),
    }),
    env: {},
  });
  ok(r.status === 200 && seen && seen.url === url, 'the relay forwards to ' + label, String(r.status));
}

/* ── one door, not two ────────────────────────────────────────────────
   vn used to carry its own copy of the relay, without the door's refusal
   limit; the shared door is the one. A second copy is how the Origin fix
   reached one app and not another. */
ok(!existsSync(new URL('../../vn/functions/api/chat.js', import.meta.url)),
  'vn ships no relay of its own — api.terg.hr/chat is the only door');

globalThis.fetch = realFetch;
console.log(`\nrelay: ${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
