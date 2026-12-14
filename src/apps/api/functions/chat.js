/* vpl · shared proxy — one door for every app in the suite.
 *
 *   POST https://api.terg.hr/chat
 *
 * Why it is its own project instead of a copy inside each app: the allowlist
 * below is a security decision, and five copies of a security decision drift
 * apart. One place to add a provider, one place to read when something is
 * refused.
 *
 * The rules are unchanged from the app-local version: https only, host must be
 * on the list, the key travels in the body, is used once, and is never logged
 * or stored. An app calls it from the page; nothing here needs a cookie, so
 * the CORS answer names the caller's origin and no credentials.
 *
 * The list holds `api.terg.hr` on purpose: that is the suite's own `vp` door,
 * so a `vp_` key — the one credential this suite issues itself — can be spent
 * through here. Without it the apps worked locally (where src/serve.py allows
 * it) and failed deployed, and the error named a network problem.
 */

import { corsFor } from './_origins.js';
import { refusal } from './_door.js';

const ALLOWED = [
  'api.openai.com',
  'openrouter.ai',
  'api.groq.com',
  'api.mistral.ai',
  'api.together.xyz',
  'api.deepseek.com',
  'api.fireworks.ai',
  'api.perplexity.ai',
  'api.cerebras.ai',
  'api.sambanova.ai',
  'api.novita.ai',
  'api.hyperbolic.xyz',
  'integrate.api.nvidia.com',
  'api.x.ai',
  'generativelanguage.googleapis.com',
  'models.inference.ai.azure.com',
  'openai.azure.com',
  '.openai.azure.com',
  /* The suite's own vp door. A `vp_` key is issued by us and spent at
   * /vp/v1/chat/completions, so an app holding one must be able to reach it
   * through here — otherwise the one key the suite hands out itself is the one
   * key its own proxy refuses, and every app works locally and fails
   * deployed. That was a real difference between src/serve.py and this file. */
  'api.terg.hr',
];

/* Who may call this door. The key is the caller's own, so a wrong origin can
 * only spend its own quota — but an open relay is still an open relay, and a
 * list is cheaper than an incident. Local development is allowed on purpose. */
const json = (body, status, request) => {
  const headers = {
    'Content-Type': 'application/json',
    'Cache-Control': 'no-store',
    'X-Vpl-Proxy': '1',
  };
  const allow = corsFor(request);
  if (allow) {
    headers['Access-Control-Allow-Origin'] = allow;
    /* Without this the page cannot read X-Vpl-Proxy, and the app would think
     * the proxy never answered — the header is the app's only proof that the
     * call left from our own origin. */
    headers['Access-Control-Expose-Headers'] = 'X-Vpl-Proxy';
    headers['Vary'] = 'Origin';
  }
  return new Response(JSON.stringify(body), { status, headers });
};

export async function onRequestOptions({ request }) {
  const headers = {
    'X-Vpl-Proxy': '1',
    'Access-Control-Allow-Methods': 'POST, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type',
    'Access-Control-Max-Age': '86400',
  };
  const allow = corsFor(request);
  if (allow) {
    headers['Access-Control-Allow-Origin'] = allow;
    headers['Access-Control-Expose-Headers'] = 'X-Vpl-Proxy';
  }
  return new Response(null, { status: 204, headers });
}

export async function onRequestPost({ request }) {
  /* the four things every door refuses, and then the bound: see _door.js and
   * _limit.js. Origin is not authentication (C7/VP-4) — this is what a
   * relay with no server can honestly do about that. */
  const early = refusal(request, { route: '/chat', maxBytes: 524288 });
  if (early) return early;
  const allow = corsFor(request);
  if (!allow) {
    return json({ error: 'this origin may not use the proxy' }, 403, request);
  }

  let body;
  try {
    body = await request.json();
  } catch {
    return json({ error: 'send json' }, 400, request);
  }

  const { url, key, model, messages, max_tokens, temperature } = body || {};
  if (!url || !/^https:\/\//i.test(String(url))) {
    return json({ error: 'only https endpoints' }, 400, request);
  }
  if (!key) return json({ error: 'no key' }, 400, request);
  if (!Array.isArray(messages) || !messages.length) {
    return json({ error: 'no messages' }, 400, request);
  }

  let host;
  try {
    host = new URL(url).hostname.toLowerCase();
  } catch {
    return json({ error: 'that is not a url' }, 400, request);
  }

  const allowedHost = ALLOWED.some((h) => (h.startsWith('.') ? host.endsWith(h) : host === h));
  if (!allowedHost) {
    return json(
      { error: `the vpl proxy will not forward to ${host}. add it to ALLOWED in src/apps/api/functions/chat.js if you trust it.` },
      403,
      request,
    );
  }

  const payload = { model, messages };
  if (typeof max_tokens === 'number') payload.max_tokens = max_tokens;
  if (typeof temperature === 'number') payload.temperature = temperature;

  let upstream;
  try {
    upstream = await fetch(url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${key}`,
        /* The caller's Origin travels on, because the suite's own `/vp`
         * door is one of the addresses a page reaches through here, and
         * that door asks who is calling. Dropping it made a `vp_` key
         * work from a local server and fail from the deployed one. */
        ...(request.headers.get('Origin') ? { Origin: request.headers.get('Origin') } : {}),
      },
      body: JSON.stringify(payload),
      /* A reasoning model can think for a while before it says anything, and
       * a summary of one chunk of a long document is exactly the call that
       * makes it think longest. Sixty seconds was enough to reach the provider
       * but not to hear back, which looked like a dead network. Cloudflare's
       * own ceiling for a Pages Function is well above this. */
      signal: AbortSignal.timeout(120000),
    });
  } catch (err) {
    return json({ error: `could not reach ${host}: ${err.message}` }, 502, request);
  }

  const text = await upstream.text();
  return json(text.length && text[0] === '{' ? JSON.parse(text) : { raw: text }, upstream.status, request);
}
