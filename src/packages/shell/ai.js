/* vpl · the suite's model settings, in one place.
 *
 * Copied into each app's vendor/ by src/tools/stage.sh, never imported across apps:
 * an app published alone still owns its copy, which is what "shared service,
 * independent apps" means here. Change this file, run src/tools/stage.sh <app>, and
 * that app carries the new list.
 *
 * What lives here is the list of doors, the shape of the settings, and the one
 * thing every app may read from the database: the key of record (`vpl_ai`).
 *
 * A key is still per browser, because localStorage does not cross subdomains.
 * But it can be saved on the account once, and then every app, on every
 * address, in every browser, adopts it quietly when it finds itself without
 * one. The call still leaves from the browser and the key still goes only to
 * the provider — this is a drawer, not a proxy. (The proxy is stage 2 of vp.)
 */

export const AI_KEY = 'vpl.ai';
export const SEARCH_KEY = 'vpl.search';

/* One line per provider: the base url the app appends /chat/completions to, and
 * a few models worth trying. `note` is what a person would say about it. */
export const PROVIDERS = [
  { id: 'openai', label: 'OpenAI', url: 'https://api.openai.com/v1', models: [
    { id: 'gpt-4o-mini', note: 'cheap and quick' },
    { id: 'gpt-4o', note: 'the good one' },
  ] },
  { id: 'gemini', label: 'Google Gemini', url: 'https://generativelanguage.googleapis.com/v1beta/openai', models: [
    { id: 'gemini-3.1-flash-lite', note: 'quick, obeys this suite' },
    { id: 'gemini-3-flash-preview', note: 'newer, chatty' },
    { id: 'gemini-3.1-pro-preview', note: 'slow, careful' },
  ] },
  /* A model on the machine in front of you. It is not reached through our
   * proxy: the proxy runs on Cloudflare's edge, where "localhost" is Cloudflare's
   * machine, not yours. A local address is called straight from the page. */
  { id: 'ollama', label: 'Ollama (this computer)', keyless: true, url: 'http://localhost:11434/v1', models: [
    { id: 'granite4.2:3b', note: 'if you have pulled it' },
    { id: 'llama3.2', note: 'small and quick' },
    { id: 'qwen2.5', note: 'good at text' },
  ] },
  /* Our own model, on our own GPU. It is a Cloud Run service behind a Google
   * identity token, which a browser cannot mint — so the suite's own proxy
   * holds the service account and swaps in the token. That is why this one
   * needs no key: there is none to paste, and the field would be a lie. */
  { id: 'granite', label: 'Granite (ours)', keyless: true, url: 'https://eva-granite-rntubs3xva-ew.a.run.app/v1', models: [
    { id: 'granite4.2:3b', note: 'our own GPU — slow to wake, free to ask' },
  ] },
  { id: 'nvidia', label: 'NVIDIA', url: 'https://integrate.api.nvidia.com/v1', models: [
    { id: 'qwen/qwen4-35b-a3b', note: 'Qwen 4 35B MoE — agent loops, code' },
    { id: 'nvidia/nemotron-3.5-bolt-e4b', note: 'the fastest' },
    { id: 'nvidia/nemotron-3.5-lightning-30b-a3b', note: 'better prose, slow' },
    { id: 'mistralai/mistral-large-4-1t-a52b', note: 'a writer, over a minute' },
  ] },
  { id: 'groq', label: 'Groq', url: 'https://api.groq.com/openai/v1', models: [
    { id: 'llama-3.3-70b-versatile', note: 'fast llama' },
  ] },
  { id: 'openrouter', label: 'OpenRouter', url: 'https://openrouter.ai/api/v1', models: [
    { id: 'meta-llama/llama-3.3-70b-instruct', note: 'one key, many models' },
  ] },
  { id: 'mistral', label: 'Mistral', url: 'https://api.mistral.ai/v1', models: [
    { id: 'mistral-large-latest', note: 'large' },
  ] },
  { id: 'deepseek', label: 'DeepSeek', url: 'https://api.deepseek.com/v1', models: [
    { id: 'deepseek-chat', note: 'cheap' },
    { id: 'deepseek-reasoner', note: 'long reasoning' },
  ] },
  /* FreePi hosts the lab's models (deepseek-v4.1-flash, particle, glm-5.3-flash).
   * The key is the FreePi JWT; the proxy forwards to api.freepi.ai. */
  { id: 'freepi', label: 'FreePi (lab models)', url: 'https://api.freepi.ai/v1', models: [
    { id: 'deepseek-v4.1-flash', note: 'long reasoning, low cost' },
    { id: 'particle', note: 'writing and review' },
    { id: 'glm-5.3-flash', note: 'fast' },
  ] },
  { id: 'together', label: 'Together', url: 'https://api.together.xyz/v1', models: [] },
  { id: 'xai', label: 'xAI', url: 'https://api.x.ai/v1', models: [
    { id: 'grok-2-latest', note: 'grok 2' },
  ] },
  { id: 'fireworks', label: 'Fireworks', url: 'https://api.fireworks.ai/inference/v1', models: [] },
  { id: 'cerebras', label: 'Cerebras', url: 'https://api.cerebras.ai/v1', models: [] },
  { id: 'novita', label: 'Novita', url: 'https://api.novita.ai/v3/openai', models: [] },
  { id: 'hyperbolic', label: 'Hyperbolic', url: 'https://api.hyperbolic.xyz/v1', models: [] },
  { id: 'custom', label: 'somewhere else', url: '', models: [] },
];

export const SEARCH_PROVIDERS = [
  { id: '', label: 'none' },
  { id: 'tavily', label: 'Tavily', hint: '1 000 free a month, no card' },
  { id: 'serper', label: 'Serper', hint: '2 500 free credits' },
];

/** Is this address on the machine in front of the person?
 *
 * `localhost`, `127.0.0.1`, `::1` and anything under `.localhost`. Such an
 * address must not be sent to our proxy — that would ask Cloudflare's edge to
 * reach *its* localhost — and it needs no key: an Ollama on your own machine
 * has none. */
export function isLocalUrl(url) {
  let host = '';
  try { host = new URL(String(url || '')).hostname.toLowerCase(); } catch { return false; }
  return host === 'localhost' || host === '127.0.0.1' || host === '::1' || host === '[::1]'
    || host.endsWith('.localhost');
}

/** The call to a local model, made by the page itself.
 *
 * Ollama answers only origins it was told about, so a person's own Ollama must
 * run with this origin in `OLLAMA_ORIGINS` (or `*`). The settings dialog says so
 * instead of the call looking broken. */
export function localCall(url, { key, model, messages, max_tokens, temperature, signal } = {}) {
  const body = { model, messages };
  if (typeof max_tokens === 'number') body.max_tokens = max_tokens;
  if (typeof temperature === 'number') body.temperature = temperature;
  return fetch(aiEndpoint(url), {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: 'Bearer ' + (key || 'ollama'),
    },
    body: JSON.stringify(body),
    ...(signal ? { signal } : {}),
  });
}

/** Whether this address needs a key pasted into the settings. A provider marked
 * `keyless` is one the suite's proxy authenticates itself (our own GPU), so
 * asking for a key there is asking for something that does not exist. */
export function needsKey(url) {
  const p = providerFor(url);
  return !(p && p.keyless);
}

export function providerFor(url) {
  const u = String(url || '').trim().replace(/\/+$/, '');
  if (!u) return null;
  return PROVIDERS.find((p) => p.url && (u === p.url || u.startsWith(p.url))) || null;
}

/* A base url or the full one; people paste both. `…/openai` is Gemini's shape —
 * appending /v1 there would land on a 404 with a helpful but useless message. */
export function aiEndpoint(url) {
  const u = (url || '').trim().replace(/\/+$/, '');
  if (!u) return '';
  if (/\/chat\/completions$/.test(u)) return u;
  if (/\/openai$/.test(u)) return u + '/chat/completions';
  if (/\/v\d+$/.test(u)) return u + '/chat/completions';
  return u + '/v1/chat/completions';
}

function read(key) {
  try { return JSON.parse(localStorage.getItem(key) || '{}') || {}; } catch { return {}; }
}

function write(key, value) {
  try {
    if (value && Object.keys(value).length) localStorage.setItem(key, JSON.stringify(value));
    else localStorage.removeItem(key);
  } catch {}
}

export const readAi = () => ({
  url: read(AI_KEY).url || '',
  key: read(AI_KEY).key || '',
  model: read(AI_KEY).model || '',
  savedAt: Number(read(AI_KEY).savedAt) || 0,
});

export function writeAi(next) {
  const cur = read(AI_KEY);
  write(AI_KEY, { ...cur, ...next, savedAt: Date.now() });
}

export const readSearch = () => ({
  provider: read(SEARCH_KEY).provider || '',
  key: read(SEARCH_KEY).key || '',
});

export function writeSearch(next) {
  write(SEARCH_KEY, { provider: next.provider || '', key: next.key || '' });
}

export function forgetKeys() {
  localStorage.removeItem(AI_KEY);
  localStorage.removeItem(SEARCH_KEY);
}

/* Fill a settings form and keep it honest: choosing a provider writes its url
 * and offers its models; typing a url from elsewhere flips the select to
 * "somewhere else" instead of lying about where the key is going. */
export function mountAi({ provider, url, model, models }) {
  const ai = readAi();
  provider.innerHTML = PROVIDERS
    .map((p) => `<option value="${p.id}">${p.label}</option>`).join('');

  const paintModels = () => {
    if (!models) return;
    const p = PROVIDERS.find((x) => x.id === provider.value);
    models.innerHTML = (p?.models || [])
      .map((m) => `<option value="${m.id}">${m.note ? m.id + ' · ' + m.note : m.id}</option>`).join('');
  };

  provider.value = (providerFor(ai.url) || {}).id || 'custom';
  url.value = ai.url;
  model.value = ai.model;
  paintModels();

  provider.addEventListener('change', () => {
    const p = PROVIDERS.find((x) => x.id === provider.value);
    if (!p || !p.url) { url.focus(); return; }
    url.value = p.url;
    if (!model.value || !p.models.some((m) => m.id === model.value)) {
      model.value = p.models[0]?.id || '';
    }
    paintModels();
  });

  url.addEventListener('blur', () => {
    const p = providerFor(url.value);
    if (p) { provider.value = p.id; paintModels(); }
  });

  return {
    read: () => ({ url: url.value.trim(), key: '', model: model.value.trim() }),
    paintModels,
  };
}

/* ── the key of record (stage 1 of vp) ──────────────────────────────
 *
 * One row per person in `vpl_ai`, readable by nobody else. The apps read it,
 * copy it into localStorage and otherwise behave exactly as before. If this
 * whole section fails — no config, no token, no table — the suite still works
 * with a pasted key, which is why it is a fallback and not in the path of
 * every call.
 *
 * The token is the app's own session, read from the same localStorage key
 * supabase-js writes; this file deliberately creates no second auth client.
 * The database is reached with plain fetch, so the suite keeps its shape:
 * no bundler, no library beyond the page's own.
 */

const AI_TABLE = 'vpl_ai';

function authBase() {
  const c = window.__VPL_CONFIG__;
  const m = c && c.url ? c.url.match(/^https?:\/\/([^.]+)/) : null;
  return m ? 'sb-' + m[1] + '-auth-token' : null;
}

/* supabase-js stores one JSON blob, or several chunks when the session is
 * large: sb-<ref>-auth-token, .0, .1 ... */
function storedSession() {
  const base = authBase();
  if (!base) return null;
  let raw = localStorage.getItem(base);
  if (!raw) {
    const parts = Object.keys(localStorage).filter((k) => k.startsWith(base + '.'))
      .sort((a, b) => Number(a.slice(base.length + 1)) - Number(b.slice(base.length + 1)));
    if (!parts.length) return null;
    raw = parts.map((k) => localStorage.getItem(k)).join('');
  }
  try { return JSON.parse(raw); } catch { return null; }
}

/* A token has to look like one before it is sent: three base64url parts. The
 * old code sent whatever was in storage, so a truncated chunk left by an older
 * supabase-js came out as `Bearer {"access…` and the database answered "Invalid
 * JWT serialization: Missing dot delimiter(s)" — a 401 that looked like a
 * permissions bug and was a parsing bug. */
function isJwt(t) {
  if (typeof t !== 'string') return false;
  const parts = t.split('.');
  return parts.length === 3 && parts.every((x) => x && /^[A-Za-z0-9_-]+$/.test(x));
}

/* The app's own supabase-js client knows the session and refreshes it; storage
 * can lag behind, or hold chunks. So the live session wins, and storage is only
 * a fallback for a page that has not registered one. */
let tokenSource = null;
export function setTokenSource(fn) { tokenSource = fn; }

/* A model call through the suite's door carries the person's session, not only
 * an Origin header. Origin is client-controlled; a valid Supabase access token
 * is the part a stranger cannot invent. The public anon key is the same one the
 * apps ship in config.local.js. */
export async function proxyFetch(url, opts = {}) {
  const headers = new Headers(opts.headers || {});
  if (!headers.has('Authorization')) {
    try {
      const mod = await import('./db.js');
      const token = await mod.currentToken?.();
      if (token) headers.set('Authorization', 'Bearer ' + token);
    } catch { /* not signed in: the door will answer 401 */ }
  }
  return fetch(url, { ...opts, headers });
}


async function tokenNow() {
  if (tokenSource) {
    try {
      const t = await tokenSource();
      if (isJwt(t)) return t;
    } catch { /* the source is the app's business, not ours */ }
  }
  return storedToken();
}

function storedToken() {
  const s = storedSession();
  const t = s?.access_token || s?.currentSession?.access_token || null;
  return isJwt(t) ? t : null;
}

/** Who this browser is signed in as, read from storage. Shared by every tab on
 *  this origin, so it is the only way to notice that another tab signed in as
 *  somebody else: supabase-js keeps its own session in memory and will happily
 *  report the person it started with. */
export function storedId() {
  const t = storedToken();
  return t ? tokenUser(t) : null;
}

/** The signed-in person's id, or null — the one honest answer to "is anybody
 *  here", asked through the same token the requests will use. */
export async function sessionId() {
  const t = await tokenNow();
  return t ? tokenUser(t) : null;
}

function tokenUser(token) {
  try {
    const body = token.split('.')[1];
    return JSON.parse(atob(body.replace(/-/g, '+').replace(/_/g, '/'))).sub || null;
  } catch { return null; }
}

async function rest(path, init = {}) {
  const c = window.__VPL_CONFIG__;
  const token = await tokenNow();
  if (!c?.url || !token) return { token: null, data: [], status: 0 };
  const r = await fetch(c.url + '/rest/v1/' + path, {
    ...init,
    headers: {
      apikey: c.anon,
      authorization: 'Bearer ' + token,
      'content-type': 'application/json',
      ...(init.headers || {}),
    },
  });
  let data = null;
  try { data = await r.json(); } catch { data = null; }
  return { token, status: r.status, data };
}

/* The row, or null when signed out / nothing saved. A missing key is not an
 * error, so this never throws for the ordinary reasons. */
export async function accountAi() {
  const { data } = await rest(AI_TABLE + '?select=url,model,api_key,updated_at&limit=1');
  const row = Array.isArray(data) ? data[0] : null;
  if (!row) return null;
  return { url: row.url || '', model: row.model || '', key: row.api_key || '', updated: row.updated_at };
}

export async function saveAccountAi({ url, model, key }) {
  const token = await tokenNow();
  if (!token) throw new Error('sign in first');
  const id = tokenUser(token);
  if (!id) throw new Error('this session has no name');
  const res = await rest(AI_TABLE + '?on_conflict=user_id', {
    method: 'POST',
    headers: { prefer: 'resolution=merge-duplicates,return=minimal' },
    body: JSON.stringify({ user_id: id, url: url || '', model: model || '', api_key: key || '',
      updated_at: new Date().toISOString() }),
  });
  if (res.status >= 300) throw new Error('the account refused it (' + res.status + ')');
}

export async function forgetAccountAi() {
  const token = await tokenNow();
  const id = token && tokenUser(token);
  if (!id) return;
  await rest(AI_TABLE + '?user_id=eq.' + id, { method: 'DELETE' });
}

/* ── one context carried between apps (CHAT-10) ─────────────────────
 * A person has at most one carried context per firm. It is their row, the
 * RLS policy is the firm boundary, and the dock exposes it for reading and
 * deletion. The value is text, never a model answer that was not accepted.
 */
const CONTEXT_TABLE = 'vpl_context';
export function contextFirm() {
  try { return localStorage.getItem('vpl.firm') || 'personal'; } catch { return 'personal'; }
}
export async function readContext() {
  const firm = contextFirm();
  const { data } = await rest(CONTEXT_TABLE + '?select=app,item,text,updated_at&firm_id=eq.' +
    encodeURIComponent(firm) + '&limit=1');
  const row = Array.isArray(data) ? data[0] : null;
  return row ? { app: row.app || '', item: row.item || '', text: row.text || '', updated: row.updated_at } : null;
}
export async function saveContext({ app = '', item = '', text = '' } = {}) {
  const body = String(text || '').trim();
  if (!body) return false; // an empty save must not create a row that says nothing
  const token = await tokenNow();
  const id = token && tokenUser(token);
  if (!id) throw new Error('sign in first');
  const firm = contextFirm();
  const res = await rest(CONTEXT_TABLE + '?on_conflict=user_id,firm_id', {
    method: 'POST',
    headers: { prefer: 'resolution=merge-duplicates,return=minimal' },
    body: JSON.stringify({ user_id: id, firm_id: firm, app, item,
      text: String(text || '').slice(0, 4000), updated_at: new Date().toISOString() }),
  });
  if (res.status >= 300) throw new Error('context refused (' + res.status + ')');
}
export async function clearContext() {
  const token = await tokenNow();
  const id = token && tokenUser(token);
  if (!id) return;
  await rest(CONTEXT_TABLE + '?user_id=eq.' + id + '&firm_id=eq.' + encodeURIComponent(contextFirm()),
    { method: 'DELETE' });
}

/* A new browser with no key takes the account's, quietly, once. Returns true
 * when it did — the app uses that to repaint whatever says "no key yet". */
/* The account is the truth for the key, not "whatever this browser happened to
 * have first".
 *
 * This used to return early whenever a key was already in this browser. So a key
 * saved to the account never reached the app where an older one was still lying
 * around — which is exactly what happened: saved on the account from one app, and
 * the others went on using a stale local copy, showing "no key" or failing with
 * the old one. A blank slot used to be the only thing that could be filled.
 *
 * Now the account's row wins when it is newer than what this browser saved. The
 * row's own `updated_at` is written every time somebody presses "save to my
 * account", so it is the last *deliberate* act, which is the right thing to
 * follow. A local key saved after that is newer still and is left alone. */
export async function adoptAccountAi() {
  const local = readAi();
  let row = null;
  try { row = await accountAi(); } catch { return false; }
  if (!row || !row.key) return false;

  const same = local.key === row.key && local.url === row.url && local.model === row.model;
  if (same) return false;

  const accountAt = row.updated ? Date.parse(row.updated) || 0 : 0;
  const newer = accountAt > (local.savedAt || 0);
  if (!newer) return false;

  writeAi({ url: row.url, model: row.model, key: row.key });
  return true;
}

/* A cold GPU answers its first question in about 106 s; Cloudflare closes a
 * proxied request at 100 s with a 524. The cut lands just before the answer —
 * and the attempt that was cut has already woken the instance and started
 * loading the weights, so one retry a moment later finds it warm and answers in
 * seconds. 504 is the same event seen through another proxy.
 *
 * 502 is the same story one layer down: the door reached the provider and the
 * provider (or its gateway) failed before answering — the body is plain
 * "error code: 502", not a sentence about the request. The person asked once;
 * a second attempt a moment later is the same question, and measured on the
 * suite's own door it turns a 502 at sixty seconds into an answer.
 *
 * Nothing else is retried, on purpose: 400, 401, 403 and 429 are answers, and
 * asking again would spend the person's quota twice for the same refusal. */
export const COLD_CUT = new Set([502, 504, 524]);

export async function coldRetry(call, waitMs = 2500) {
  const first = await call();
  if (!COLD_CUT.has(first.status)) return first;
  await new Promise((r) => setTimeout(r, waitMs));
  return call();
}

/* What a provider said when it refused, in a sentence a person can act on.
 *
 * Every door answers a failure in its own shape — OpenAI and NVIDIA with
 * {"error":{"message":…}}, Gemini with a list, and Cloud Run — which is where the
 * suite's own relay lives — with {"status":400,"title":"Bad Request","detail":
 * "Function id '…': DEGRADED function cannot be invoked"}. All that used to reach
 * the screen as 140 characters of truncated JSON, which reads like the app is
 * broken rather than like the model is. It also never said *where* it went, so
 * "I saved granite and it went to NVIDIA" could not be checked from the message.
 */
export function refusal(status, body, where = {}) {
  const host = (() => { try { return new URL(where.url || '').host; } catch { return ''; } })();
  const who = [where.model, host].filter(Boolean).join(' at ') || 'the endpoint';

  let detail = '';
  try {
    const j = JSON.parse(body || '');
    const d = j?.error?.message || j?.error || j?.detail || j?.title || j?.message || '';
    detail = Array.isArray(d) ? d.map((x) => x?.message || x).join('; ') : String(d || '');
  } catch {
    detail = String(body || '').replace(/\s+/g, ' ').slice(0, 160);
  }
  const said = detail ? ': ' + String(detail).slice(0, 180) : '';

  if (status === 401 || status === 403) return `${who} refused the key (${status})${said} — check the key in settings.`;
  if (status === 404) return `${who} has no such model (404)${said} — check the model name in settings.`;
  if (status === 429) return `${who} is rate-limiting (429)${said} — wait a minute and try again.`;
  if (/DEGRADED|unavailable|overloaded|not ready/i.test(detail)) {
    return `${who} is deployed but not healthy right now (${status})${said}. Nothing on this machine is wrong — try again in a minute, or pick another model.`;
  }
  return `${who} answered ${status}${said}`;
}

/* The three buttons under the key field. `read` returns what is currently in
 * the form, so saving to the account saves the same thing as saving here. */
export function mountAccountAi({ box, read }) {
  let signedIn = false;
  let note = '';

  async function repaint() {
    const row = signedIn ? await accountAi().catch(() => null) : null;
    const buttons = !signedIn ? ''
      : !row?.key
        ? `<button type="button" class="ghost" data-a="save">save to my account</button>`
        : `<button type="button" class="ghost" data-a="save">replace it on my account</button>
           <button type="button" class="ghost" data-a="use">use the account's key here</button>
           <button type="button" class="ghost danger" data-a="forget">remove from my account</button>`;
    const line = !signedIn
      ? 'sign in and one key follows you into every browser, on every address.'
      : !row?.key
        ? 'no key on your account yet.'
        : `on your account since ${when(row.updated)}.`;
    box.innerHTML = `<p class="ai-acc-note">${line}</p>${buttons}
      <p class="ai-acc-msg" aria-live="polite">${note}</p>`;
    box.querySelectorAll('[data-a]').forEach((b) => { b.onclick = () => act(b.dataset.a); });
  }

  async function act(what) {
    try {
      if (what === 'save') {
        const next = read();
        if (!next.key || !next.url) { note = 'both an address and a key, please'; return repaint(); }
        await saveAccountAi(next);
        writeAi(next);
        note = 'on your account, and in this browser';
      }
      if (what === 'use') {
        const fresh = await accountAi();
        if (!fresh?.key) { note = 'nothing on the account'; return repaint(); }
        writeAi({ url: fresh.url, model: fresh.model, key: fresh.key });
        note = 'the account\'s key is now in this browser';
      }
      if (what === 'forget') {
        await forgetAccountAi();
        note = 'gone from your account. this browser keeps its key until you forget it.';
      }
    } catch (e) {
      note = e.message || 'that did not work';
    }
    await repaint();
  }

  async function init() {
    signedIn = !!(await sessionId());
    await repaint();
  }
  void init();
  return { paint: repaint, refresh: init };
}

/* "20 Nov 2026" without a date library and without a timezone argument. */
function when(iso) {
  const d = new Date(iso);
  if (isNaN(d)) return 'earlier';
  return d.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' });
}
