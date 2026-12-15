/* /api/chat — a door to a model endpoint, opened from our own origin.
 *
 * Why this exists: almost every model API (NVIDIA's included) answers the
 * browser without an Access-Control-Allow-Origin header, and the browser then
 * throws the answer away. curl and Node do not care, which is why the same
 * key works in a shell and not on a page. A request from this function goes
 * server to server, where CORS does not apply, and comes back to the page
 * from the same origin it was made on.
 *
 * What this is not: a secret store. The key arrives in the request body, is
 * used once, and is never logged or kept. It is the caller's own key, and the
 * caller is the person typing it into their own browser.
 *
 * The allowlist is the guard rail: without it this path would forward to any
 * address on the internet on someone else's behalf.
 */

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
  /* the suite's own door: a vp key is used against api.terg.hr/vp, and an app
   * with its own /api/chat forwards to it like any other endpoint */
  'api.terg.hr',
  /* Our own model, on our own GPU — see OWN_MODEL_HOSTS below. */
  'eva-granite-rntubs3xva-ew.a.run.app',
  'eva-granite-320146103588.europe-west1.run.app',
];

const json = (body, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: {
      'Content-Type': 'application/json',
      'Cache-Control': 'no-store',
      'X-Vpl-Proxy': '1',
    },
  });

export async function onRequestOptions() {
  return new Response(null, {
    status: 204,
    headers: {
      'X-Vpl-Proxy': '1',
      'Access-Control-Allow-Methods': 'POST, OPTIONS',
      'Access-Control-Allow-Headers': 'Content-Type',
      'Access-Control-Max-Age': '86400',
    },
  });
}


/* ── our own model, on our own GPU ─────────────────────────────────────────
 * Kept in step with src/apps/api/functions/chat.js: this app can be published
 * alone, so its own door must know about the one model that has no key. The
 * service account lives in this project's environment; the page sends nothing.
 * See the longer note in the shared door for why an identity token, and why it
 * is cached per audience in the isolate. */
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

export async function onRequestPost({ request, env }) {
  let body;
  try {
    body = await request.json();
  } catch {
    return json({ error: 'send json' }, 400);
  }

  const { url, key, model, messages, max_tokens, temperature } = body || {};
  if (!url || !/^https:\/\//i.test(String(url))) {
    return json({ error: 'only https endpoints' }, 400);
  }
  if (!Array.isArray(messages) || !messages.length) {
    return json({ error: 'no messages' }, 400);
  }

  let host;
  try {
    host = new URL(url).hostname.toLowerCase();
  } catch {
    return json({ error: 'that is not a url' }, 400);
  }

  const allowed = ALLOWED.some((h) => (h.startsWith('.') ? host.endsWith(h) : host === h));
  if (!allowed) {
    return json(
      {
        error: `this app will not forward to ${host}. add it to ALLOWED in functions/api/chat.js if you trust it.`,
      },
      403,
    );
  }

  /* Our own GPU authenticates itself through the service account; there is no
   * key to paste and nothing for the page to send. */
  const own = OWN_MODEL_HOSTS.includes(host);
  let bearer = key;
  if (own) {
    try {
      bearer = await ownIdToken(host, env);
    } catch (e) {
      return json({ error: 'our model: ' + (e.message || e) }, 502);
    }
  } else if (!key) {
    return json({ error: 'no key' }, 400);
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
        /* The caller's Origin travels on. The suite's own `/vp` door asks who
         * is calling, so a request that arrives here with an Origin and leaves
         * without one is refused with "this door is for pages" — which is a
         * page being told it is not a page. Learned from the settings test
         * button: it works with a provider key and fails with a vp_ key. */
        ...(host === 'api.terg.hr' && request.headers.get('Origin')
          ? { Origin: request.headers.get('Origin') } : {}),
      },
      body: JSON.stringify(payload),
      /* Our own GPU is one instance with no minimum, so the first call after
       * it has been idle loads 2.2 GB of weights: measured at ~106 s to the
       * first answer, on top of ~32 s for the machine to come up. 120 s cut
       * that off exactly when it was about to answer. */
      signal: AbortSignal.timeout(own ? 240000 : 120000),
    });
  } catch (err) {
    return json({ error: `could not reach ${host}: ${err.message}` }, 502);
  }

  const text = await upstream.text();
  return new Response(text, {
    status: upstream.status,
    headers: {
      'Content-Type': upstream.headers.get('Content-Type') || 'application/json',
      'Cache-Control': 'no-store',
      'X-Vpl-Proxy': '1',
    },
  });
}
