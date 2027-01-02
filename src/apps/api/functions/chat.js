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
import { json, optionsResponse } from './_reply.js';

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
  /* the lab's router (vrouter v3): the key is the caller's own and it is what
   * the tester sandbox and the chat agent point at */
  'vrouter.terg.hr',
  /* FreePi hosted models — the lab's DeepSeek/Qwen/GLM endpoint. It is an
   * ordinary OpenAI-compatible provider with the caller's own JWT; without
   * this entry a person pointing the suite at it got "the vpl proxy will not
   * forward to api.freepi.ai" instead of a model answer. */
  'api.freepi.ai',
  /* Our own model, on our own GPU (see OWN_MODEL_HOSTS below). */
  'eva-granite-rntubs3xva-ew.a.run.app',
  'eva-granite-320146103588.europe-west1.run.app',
];

/* ── our own model, on our own GPU ─────────────────────────────────────────
 * `eva-granite` is a Cloud Run service and it demands a Google identity token.
 * A browser cannot mint one, and a pasted key cannot be one: an identity token
 * lives for an hour and is signed by Google. So the service-account key lives
 * in this function's environment, the door mints a token from it (RS256 JWT
 * with `target_audience`, exchanged at Google's token endpoint), keeps it until
 * it is nearly due, and swaps it in for whatever the page sent — which is
 * nothing, because there is nothing to send.
 *
 * The token is cached per audience in the isolate: a warm door mints once an
 * hour, not once a call. If the mint fails the call fails with the reason, so a
 * wrong key in the environment reads as "our model: …" and not as a dead GPU. */
const OWN_MODEL_HOSTS = [
  'eva-granite-rntubs3xva-ew.a.run.app',
  'eva-granite-320146103588.europe-west1.run.app',
];
let ownToken = { aud: '', value: '', until: 0 };

async function ownIdToken(host, env) {
  const aud = 'https://' + host;
  const now = Math.floor(Date.now() / 1000);
  if (ownToken.aud === aud && now < ownToken.until) return ownToken.value;

  const raw = env && env.GRANITE_SA;
  if (!raw) throw new Error('no service account on this door (GRANITE_SA is not set)');
  let sa;
  try { sa = typeof raw === 'string' ? JSON.parse(raw) : raw; } catch { throw new Error('GRANITE_SA is not json'); }
  if (!sa.client_email || !sa.private_key) throw new Error('GRANITE_SA has no client_email or private_key');

  const b64u = (bytes) => btoa(String.fromCharCode(...new Uint8Array(bytes)))
    .replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  const enc = new TextEncoder();
  const head = b64u(enc.encode(JSON.stringify({ alg: 'RS256', typ: 'JWT' })));
  const body = b64u(enc.encode(JSON.stringify({
    iss: sa.client_email,
    aud: 'https://oauth2.googleapis.com/token',
    iat: now,
    exp: now + 3500,
    target_audience: aud,
  })));
  const unsigned = head + '.' + body;
  const der = Uint8Array.from(
    atob(sa.private_key.replace(/-----[^-]+-----/g, '').replace(/\s+/g, '')),
    (c) => c.charCodeAt(0),
  );
  const key = await crypto.subtle.importKey('pkcs8', der,
    { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' }, false, ['sign']);
  const sig = b64u(await crypto.subtle.sign('RSASSA-PKCS1-v1_5', key, enc.encode(unsigned)));

  const r = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer',
      assertion: unsigned + '.' + sig,
    }),
  });
  const j = await r.json().catch(() => ({}));
  if (!j.id_token) throw new Error(j.error_description || j.error || ('google answered ' + r.status));
  ownToken = { aud, value: j.id_token, until: now + 3000 };
  return j.id_token;
}

/* Who may call this door. The key is the caller's own, so a wrong origin can
 * only spend its own quota — but an open relay is still an open relay, and a
 * list is cheaper than an incident. Local development is allowed on purpose. */
/* The proxy is for the suite's signed-in pages. Origin alone is a header a
 * caller can type; the session token is the part a stranger cannot invent.
 * The public anon key only lets the door ask Supabase whose token it is. */
const SUPABASE = 'https://xwfeuygejwtciffywnvh.supabase.co';
const SUPABASE_ANON = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6Inh3ZmV1eWdland0Y2lmZnl3bnZoIiwicm9sZSI6ImFub24iLCJpYXQiOjE3OTgwMzI3NjUsImV4cCI6MjExMzYwODc2NX0.N270SgNDeWdIpRfGZdtiR6FCgAzlEUCaM5NO-5n5E1o';

async function sessionOk(request, env) {
  const auth = request.headers.get('Authorization') || '';
  const token = auth.replace(/^Bearer\s+/i, '').trim();
  if (!token) return false;
  try {
    const r = await fetch(`${env?.SUPABASE_URL || SUPABASE}/auth/v1/user`, {
      headers: {
        apikey: env?.SUPABASE_ANON || SUPABASE_ANON,
        Authorization: 'Bearer ' + token,
      },
      signal: AbortSignal.timeout(8000),
    });
    return r.ok;
  } catch { return false; }
}

export const onRequestOptions = ({ request }) =>
  optionsResponse(request, { allowHeaders: 'Content-Type, Authorization' });

export async function onRequestPost({ request, env }) {
  /* the four things every door refuses, and then the bound: see _door.js and
   * _limit.js. Origin is not authentication (C7/VP-4) — this is what a
   * relay with no server can honestly do about that. */
  const early = refusal(request, { route: '/chat', maxBytes: 524288 });
  if (early) return early;
  const allow = corsFor(request);
  if (!allow) {
    return json({ error: 'this origin may not use the proxy' }, 403, request);
  }
  if (!(await sessionOk(request, env))) {
    return json({ error: 'sign in is required to use the proxy' }, 401, request);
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

  /* Our own GPU authenticates itself; nobody else's key is needed or wanted. */
  const own = OWN_MODEL_HOSTS.includes(host);
  let bearer = key;
  if (own) {
    try {
      bearer = await ownIdToken(host, env);
    } catch (e) {
      return json({ error: 'our model: ' + (e.message || e) }, 502, request);
    }
  } else if (!key) {
    return json({ error: 'no key' }, 400, request);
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
        Authorization: `Bearer ${bearer}`,
        /* The caller's Origin travels to the suite's own `/vp` door and to
         * nowhere else. That door asks who is calling — dropping it made a `vp_`
         * key work from a local server and fail from the deployed one. Every
         * other provider gets the request without it: a third party has no use
         * for the page's origin, and our own Ollama answers 403 to an origin it
         * was not told about, which read like a broken model. */
        ...(host === 'api.terg.hr' && request.headers.get('Origin')
          ? { Origin: request.headers.get('Origin') } : {}),
      },
      body: JSON.stringify(payload),
      /* A reasoning model can think for a while before it says anything, and
       * a summary of one chunk of a long document is exactly the call that
       * makes it think longest. Sixty seconds was enough to reach the provider
       * but not to hear back, which looked like a dead network. Cloudflare's
       * own ceiling for a Pages Function is well above this. */
      /* Our own GPU is one instance with no minimum, so the first call after
       * it has been idle loads 2.2 GB of weights: measured at ~106 s to the
       * first answer, on top of ~32 s for the machine to come up. 120 s cut
       * that off exactly when it was about to answer. */
      signal: AbortSignal.timeout(own ? 240000 : 120000),
    });
  } catch (err) {
    return json({ error: `could not reach ${host}: ${err.message}` }, 502, request);
  }

  const text = await upstream.text();
  return json(text.length && text[0] === '{' ? JSON.parse(text) : { raw: text }, upstream.status, request);
}
