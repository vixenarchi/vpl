import { showHelp } from './vendor/help.js';
import { client, session, signIn, signInWithGoogle, signOut, setAccount, teamList } from './vendor/db.js';
import { mountSettings } from './vendor/settings.js';
import { extractFile } from './ingest.js';

const $ = (s) => document.querySelector(s);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
let db, me, channels = [], members = [], hidden = [], active = localStorage.getItem('vpl-chat-channel') || 'team';
let timer = null, loading = false, again = false, painted = '';
let seen = new Set(), newCount = 0, forceBottom = true;
const ORDER_KEY = 'vpl-chat-order';
let order = localStorage.getItem(ORDER_KEY) || 'bottom';
let recording = false;
let pendingIngest = null;
const PROXY = ((typeof window !== 'undefined' && window.__VPL_CONFIG__) || {}).proxy || '';

function applyOrder() {
  const main = document.querySelector('main');
  if (main) main.classList.toggle('top', order === 'top');
  const sel = $('#order');
  if (sel) sel.value = order;
}

async function rpc(fn, args) {
  const { data, error } = await db.rpc(fn, args);
  if (error) throw new Error(error.message || String(error));
  return data;
}
async function rows(table, query = '') {
  const { data, error } = await db.from(table).select('*');
  if (error) throw new Error(error.message || String(error));
  return data || [];
}

/* A channel is mine when I made it (owner_id). Mine gets a ✕ that deletes the
 * room; anyone else's gets a − that puts it away from my own list only
 * (chat_hidden) and can be brought back from the line under the list. */
function paintChannels(unread) {
  const map = new Map((unread || []).map((u) => [u.channel, Number(u.unread || 0)]));
  const shown = channels.filter((c) => !hidden.includes(c.id));
  $('#channels').innerHTML = shown.map((c) => {
    const n = map.get(c.id) || 0;
    const mine = c.owner_id && me && c.owner_id === me.id;
    const ctl = mine
      ? `<button class="ch-x" type="button" data-del="${esc(c.id)}" title="delete this channel">✕</button>`
      : `<button class="ch-x" type="button" data-hide="${esc(c.id)}" title="unsubscribe from this channel">−</button>`;
    return `<div class="ch ${c.id === active ? 'on' : ''}" id="ch-${esc(c.id)}" data-ch="${esc(c.id)}">
      <span># ${esc(c.id)}</span>
      <span class="ch-r">${n ? `<span class="badge">${n}</span>` : ''}${ctl}</span></div>`;
  }).join('');
  const away = channels.filter((c) => hidden.includes(c.id));
  const more = $('#ch-more');
  if (more) more.innerHTML = away.length
    ? `<span class="muted">put away:</span> ${away.map((c) => `<button type="button" data-show="${esc(c.id)}" title="subscribe again"># ${esc(c.id)}</button>`).join(' ')}`
    : '';
  for (const b of document.querySelectorAll('[data-del]')) {
    b.onclick = async (e) => {
      e.stopPropagation();
      const id = b.dataset.del;
      if (!confirm(`Delete the channel #${id} and its messages?`)) return;
      const { error } = await db.from('chat_channels').delete().eq('id', id);
      if (error) return sayErr(error.message);
      if (active === id) active = 'team';
      await load();
    };
  }
  for (const b of document.querySelectorAll('[data-hide]')) {
    b.onclick = async (e) => {
      e.stopPropagation();
      const id = b.dataset.hide;
      const { error } = await db.from('chat_hidden').insert({ channel: id, member: me.email });
      if (error) return sayErr(error.message);
      if (active === id) active = channels.find((c) => c.id !== id && !hidden.includes(c.id))?.id || 'team';
      await load();
    };
  }
  for (const b of document.querySelectorAll('[data-show]')) {
    b.onclick = async (e) => {
      e.stopPropagation();
      const id = b.dataset.show;
      const { error } = await db.from('chat_hidden').delete().eq('channel', id).eq('member', me.email);
      if (error) return sayErr(error.message);
      await load();
    };
  }
  for (const row of document.querySelectorAll('.ch')) {
    row.onclick = async () => {
      active = row.dataset.ch;
      localStorage.setItem('vpl-chat-channel', active);
      seen = new Set();
      painted = '';
      forceBottom = true;
      setNewCount(0);
      await load();
    };
  }
}

/* ＋ beside the word "channels": a channel of my own (owner_id = me) */
function wireNewChannel() {
  const btn = $('#ch-new');
  const form = $('#chform');
  if (!btn || !form) return;
  btn.onclick = () => { form.hidden = !form.hidden; if (!form.hidden) $('#ch-id').focus(); };
  form.onsubmit = async (e) => {
    e.preventDefault();
    const raw = ($('#ch-id').value || '').trim().toLowerCase().replace(/[^a-z0-9-]+/g, '-').replace(/^-+|-+$/g, '');
    if (!raw) return;
    if (channels.some((c) => c.id === raw)) return sayErr('that channel already exists');
    const { error } = await db.from('chat_channels').insert({ id: raw, name: raw, owner_id: me.id });
    if (error) return sayErr(error.message);
    active = raw;
    localStorage.setItem('vpl-chat-channel', active);
    $('#ch-id').value = '';
    form.hidden = true;
    await load();
  };
}

function memberOf(email) {
  return members.find((m) => m.member === email) || null;
}
function memberName(email) {
  return memberOf(email)?.name || String(email || '').split('@')[0] || 'unknown';
}
function memberRole(email) {
  return memberOf(email)?.role || '';
}
function setNewCount(n) {
  newCount = n;
  const b = $('#new-messages');
  if (!b) return;
  b.hidden = !n;
  b.textContent = n ? `${n} new message${n === 1 ? '' : 's'} — ${order === 'top' ? 'jump to newest' : 'jump to latest'}` : '';
}
function paintRoom() {
  const r = $('#room');
  if (r) r.textContent = active ? '# ' + active : '';
}
function ingestEls() {
  return {
    panel: $('#ingest'), name: $('#ingest .ingest-name'), status: $('#ingest .ingest-status'),
    rows: $('#ingest-rows'), save: $('#ingest-save'), drop: $('#ingest-drop'),
  };
}
function clearIngest(message = '') {
  pendingIngest = null;
  const e = ingestEls();
  e.panel.hidden = true;
  e.rows.replaceChildren();
  e.status.textContent = message;
  e.name.textContent = '';
}
function renderIngest(data, meta) {
  const e = ingestEls();
  e.panel.hidden = false;
  e.name.textContent = meta.name;
  e.status.textContent = meta.status || '';
  e.rows.replaceChildren();
  const reqs = Array.isArray(data?.requirements) ? data.requirements : [];
  if (!reqs.length) {
    const p = document.createElement('p');
    p.className = 'muted';
    p.textContent = 'The model found no requirement-shaped sentences. You can drop the attachment.';
    e.rows.append(p);
  }
  reqs.forEach((r, i) => {
    const label = document.createElement('label');
    const cb = document.createElement('input');
    cb.type = 'checkbox'; cb.checked = true; cb.dataset.ingestIndex = String(i);
    const span = document.createElement('span');
    span.textContent = r.statement || r.title || '';
    const small = document.createElement('small');
    small.textContent = [r.location, r.quote ? '“' + r.quote + '”' : ''].filter(Boolean).join(' — ');
    span.append(small);
    label.append(cb, span);
    e.rows.append(label);
  });
  pendingIngest = { data, meta };
}
async function ingestFile(file) {
  const e = ingestEls();
  e.panel.hidden = false;
  e.name.textContent = file.name;
  e.status.textContent = 'reading…';
  e.rows.replaceChildren();
  try {
    const got = await extractFile(file);
    e.status.textContent = 'asking your model…';
    const ai = await import('/vendor/ai.js');
    const cfg = ai.readAi();
    if (!cfg.key && ai.needsKey(cfg.url)) throw new Error('no model key — set it in the settings of any VPL app');
    if (!cfg.url) throw new Error('no model endpoint configured');
    const system = 'You extract concrete requirements from an unstructured document. Return ONLY a JSON object: '
      + '{"requirements":[{"statement":"one testable sentence","quote":"the exact source words","location":"page/sheet/row/paragraph"}],'
      + '"questions":["what the person must decide"],"not_captured":["anything you could not read"]}. '
      + 'Do not invent requirements. Keep the source language. If the document is not a requirements document, return an empty requirements list and a useful question.';
    const text = got.text || '';
    const userContent = got.image
      ? [{ type: 'text', text: 'File: ' + got.name + '\n\n' + (text || 'Read the attached image.') },
         { type: 'image_url', image_url: { url: got.image } }]
      : 'File: ' + got.name + '\n\n' + text;
    const messages = [{ role: 'system', content: system }, { role: 'user', content: userContent }];
    const body = JSON.stringify({ url: ai.aiEndpoint(cfg.url), key: cfg.key, model: cfg.model || 'gpt-4o-mini', messages, max_tokens: 4000, temperature: 0.1 });
    const res = ai.isLocalUrl(cfg.url)
      ? await ai.localCall(cfg.url, { key: cfg.key, model: cfg.model || 'gpt-4o-mini', messages, max_tokens: 4000, temperature: 0.1 })
      : await ai.coldRetry(async () => {
          const r = await ai.proxyFetch('/api/chat', { method: 'POST', headers: { 'content-type': 'application/json' }, body });
          if ((r.status === 404 || r.status === 405) && PROXY) return ai.proxyFetch(PROXY, { method: 'POST', headers: { 'content-type': 'application/json' }, body });
          return r;
        });
    const raw = await res.text();
    if (!res.ok) throw new Error('model refused (' + res.status + '): ' + raw.slice(0, 180));
    let parsed = null;
    try { parsed = JSON.parse(raw); } catch { /* not json */ }
    const answer = String(parsed?.choices?.[0]?.message?.content ?? parsed?.content ?? '').trim();
    if (!answer) throw new Error('the model answered with nothing');
    const clean = answer.replace(/^```(?:json)?/i, '').replace(/```$/i, '').trim();
    let data;
    try { data = JSON.parse(clean); } catch { throw new Error('the model did not return JSON; drop and try a smaller file'); }
    if (got.notCaptured) data.not_captured = [...(data.not_captured || []), got.notCaptured];
    renderIngest(data, { name: got.name, hash: got.hash, status: (data.questions?.[0] || 'review the proposed rows') });
  } catch (err) {
    e.status.textContent = err.message || String(err);
    pendingIngest = null;
  }
}
async function saveIngest() {
  if (!pendingIngest?.data) return;
  const picked = [...document.querySelectorAll('#ingest-rows input[data-ingest-index]:checked')]
    .map((x) => pendingIngest.data.requirements[Number(x.dataset.ingestIndex)])
    .filter(Boolean)
    .map((r) => ({ kind: $('#ingest-target').value === 'idea' ? 'idea' : 'requirement', statement: r.statement || r.title || '', quote: r.quote || '', location: r.location || '', source: pendingIngest.meta.name, hash: pendingIngest.meta.hash || '' }));
  if (!picked.length) return alert('select at least one row');
  try {
    const out = await rpc('chat_ingest_save', { p_channel: active, p_items: picked });
    clearIngest('saved ' + out.rows.length + ' row(s); attachment removed from context');
  } catch (err) { alert(err.message); }
}
function paintRecording(rec) {
  recording = !!rec?.enabled;
  const b = $('#rec-toggle');
  if (!b) return;
  b.setAttribute('aria-pressed', recording ? 'true' : 'false');
  b.textContent = recording ? '● zapisnik ON' : '○ zapisnik off';
  b.title = recording
    ? 'zapisnik is recording this room; the state is visible to everyone'
    : 'zapisnik is off; nothing said now enters the minutes';
  b.disabled = memberRole(me?.email) === 'agent';
}
function paintMembers() {
  $('#members').innerHTML = members.map((m) => `
    <div class="member">
      <span>${esc(m.name || m.member)}</span><small>${esc(m.member)} · ${esc(m.role)}</small>
      ${m.member === me.email ? '' : `<button type="button" data-rm="${esc(m.member)}" title="remove from team">✕</button>`}
    </div>`).join('');
  for (const b of document.querySelectorAll('[data-rm]')) {
    b.onclick = async () => {
      if (!confirm('remove ' + b.dataset.rm + ' from the team?')) return;
      const { error } = await db.from('team_members').delete().eq('member', b.dataset.rm);
      if (error) return sayErr(error.message);
      await load();
    };
  }
}
async function load() {
  if (loading) { again = true; return; }
  loading = true;
  try {
    const [ch, tm, un, rec, hid] = await Promise.all([
      rows('chat_channels'), rows('team_members'), rpc('chat_unread', { p_member: me.email }),
      rpc('chat_recording_state', { p_channel: active }).catch(() => ({ enabled: false })),
      rows('chat_hidden').catch(() => []),
    ]);
    channels = ch.sort((a, b) => a.id.localeCompare(b.id));
    hidden = (hid || []).filter((h) => h.member === me.email).map((h) => h.channel);
    members = tm.sort((a, b) => (a.member === me.email ? -1 : b.member === me.email ? 1 : a.member.localeCompare(b.member)));
    if (!channels.some((c) => c.id === active)) active = channels[0]?.id || 'team';
    paintChannels(un);
    paintMembers();
    paintRoom();
    paintRecording(rec);
    const { data: msgs, error } = await db.from('chat_envelope')
      .select('*').eq('channel', active).order('at', { ascending: true }).limit(200);
    if (error) throw error;
    const box = $('#msgs');
    box.dataset.channel = active;
    /* The poll must not rebuild the list underneath a reader who is selecting
     * words: replacing innerHTML collapses the selection, so a drag that began
     * on a word ended at the top of the message. Touch the DOM only when the
     * envelope set changed, and leave it alone while a selection is live. */
    const key = active + '|' + order + '|' + (msgs || []).map((m) => m.id + ':' + m.at).join('|');
    const sel = window.getSelection();
    const selecting = sel && !sel.isCollapsed && sel.rangeCount &&
      box.contains(sel.getRangeAt(0).commonAncestorContainer);
    if (key !== painted && !selecting) {
      const nearBottom = box.scrollHeight - box.scrollTop - box.clientHeight < 80;
      const nearTop = box.scrollTop < 80;
      const fresh = (msgs || []).filter((m) => !seen.has(m.id));
      const mine = fresh.some((m) => m.from === me.email);
      const view = order === 'top' ? [...(msgs || [])].reverse() : (msgs || []);
      box.innerHTML = view.map((m) => {
        const name = memberName(m.from);
        const role = memberRole(m.from);
        return `
        <div class="m ${m.from === me.email ? 'me' : ''}" data-id="${esc(m.id)}" data-message-id="${esc(m.id)}">
          <div class="meta"><span class="who" title="${esc(m.from)}${role ? ' — ' + esc(role) : ''}">${esc(name)}</span>${role ? ` <span class="role">${esc(role)}</span>` : ''} · ${esc(new Date(m.at).toLocaleString())}</div>${esc(m.body)}</div>`;
      }).join('') || '<p class="muted">no messages yet.</p>';
      for (const m of msgs || []) seen.add(m.id);
      const anchored = order === 'top' ? nearTop : nearBottom;
      const follow = forceBottom || !box.dataset.init || mine || order === 'live';
      if (order === 'top') {
        if (anchored || follow) { box.scrollTop = 0; setNewCount(0); }
        else if (fresh.length) setNewCount(newCount + fresh.length);
      } else if (anchored || follow) {
        box.scrollTop = box.scrollHeight;
        setNewCount(0);
      } else if (fresh.length) {
        setNewCount(newCount + fresh.length);
      }
      box.dataset.init = '1';
      forceBottom = false;
      painted = key;
    }
    await rpc('chat_mark_read', { p_channel: active, p_member: me.email }).catch(() => {});
  } catch (e) { sayErr(e.message); }
  finally { loading = false; if (again) { again = false; load(); } }
}
function sayErr(t) { $('#login-err').textContent = t || ''; }
let SET = null;
function wireSettings() {
  if (SET) return;
  const dlg = $('#ai-dialog');
  if (!dlg) return;
  SET = mountSettings({
    dialog: dlg,
    account: {
      who: async () => {
        const s = await session();
        const u = s?.user;
        if (!u) return null;
        return { name: u.user_metadata?.full_name || u.user_metadata?.name || '', email: u.email || '' };
      },
      rename: (name) => setAccount({ name }),
      password: (pw) => setAccount({ password: pw }),
    },
    team: () => teamList(),
  });
  $('#btn-ai').onclick = () => SET.open();
}
async function enter() {
  const s = await session();
  if (!s?.user) {
    $('#gate').hidden = false; $('#app').hidden = true; $('#btn-out').hidden = true;
    document.querySelector('.bar')?.setAttribute('hidden', '');
    return;
  }
  me = s.user;
  db = await client();
  $('#gate').hidden = true; $('#app').hidden = false; $('#btn-out').hidden = false;
  document.querySelector('.bar')?.removeAttribute('hidden');
  $('#who').textContent = me.email || me.id;
  wireSettings();
  wireNewChannel();
  applyOrder();
  forceBottom = true;
  await load();
  clearInterval(timer);
  timer = setInterval(() => { if (!document.hidden) load(); }, 3000);
  document.addEventListener('visibilitychange', () => { if (!document.hidden) load(); });
}
$('#login').addEventListener('submit', async (e) => {
  e.preventDefault(); sayErr('');
  try {
    const email = $('#email').value.trim();
    await signIn(email.includes('@') ? email : email.toLowerCase() + '@vpl.local', $('#pass').value);
    await enter();
  } catch (err) { sayErr(err.message || String(err)); }
});
$('#btn-out').onclick = async () => { clearInterval(timer); await signOut(); await enter(); };
$('#btn-clear').onclick = async () => {
  if (!me || !channels.length) return;
  try {
    for (const c of channels) await rpc('chat_mark_read', { p_channel: c.id, p_member: me.email }).catch(() => {});
    await load();
  } catch (err) { alert(err.message); }
};
$('#btn-google').onclick = async () => {
  sayErr('');
  try { await signInWithGoogle(); } catch (err) { sayErr(err.message || String(err)); }
};
$('#body').addEventListener('keydown', (e) => {
  if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); $('#send').requestSubmit(); }
});

async function toggleRecording(on) {
  try {
    const rec = await rpc('chat_recording_toggle', { p_channel: active, p_on: !!on });
    paintRecording(rec);
    await load();
  } catch (err) { alert(err.message); }
}
$('#rec-toggle').addEventListener('click', () => toggleRecording(!recording));
$('#btn-ingest').addEventListener('click', () => $('#ingest-file').click());
$('#ingest-file').addEventListener('change', async (e) => {
  const f = e.target.files?.[0]; e.target.value = '';
  if (f) await ingestFile(f);
});
$('#ingest-save').addEventListener('click', saveIngest);
$('#ingest-drop').addEventListener('click', () => clearIngest('attachment dropped; nothing was written'));
$('#order').addEventListener('change', async (e) => {
  order = e.target.value === 'top' || e.target.value === 'live' ? e.target.value : 'bottom';
  localStorage.setItem(ORDER_KEY, order);
  applyOrder();
  painted = '';
  forceBottom = true;
  setNewCount(0);
  await load();
});
$('#new-messages').addEventListener('click', () => {
  const box = $('#msgs');
  forceBottom = true;
  box.scrollTop = order === 'top' ? 0 : box.scrollHeight;
  setNewCount(0);
});
$('#msgs').addEventListener('scroll', () => {
  const box = $('#msgs');
  if (order === 'top' ? box.scrollTop < 80 : box.scrollHeight - box.scrollTop - box.clientHeight < 80) setNewCount(0);
});
$('#send').addEventListener('submit', async (e) => {
  e.preventDefault();
  const body = $('#body').value.trim();
  if (!body || !me) return;
  /* help in the chat: a small box beside the send button says how this screen
   * works, and the message does not go into the channel */
  if (/^(!do|\/agent)\s+/i.test(body)) {
    $('#body').value = '';
    $('#body').disabled = true;
    try { await runAgent(body.replace(/^(!do|\/agent)\s+/i, '').trim()); }
    catch (err) { sayErr(String(err && err.message || err).slice(0, 200)); }
    finally { $('#body').disabled = false; }
    return;
  }
  if (/^help\??$/i.test(body)) {
    $('#body').value = '';
    showHelp('app/vm', document.querySelector('#send'));
    return;
  }
  const cmd = /^\/zapisnik(?:\s+(on|off))?$/i.exec(body);
  if (cmd) {
    if (!cmd[1]) return alert('use /zapisnik on or /zapisnik off');
    await toggleRecording(cmd[1].toLowerCase() === 'on');
    $('#body').value = '';
    return;
  }
  $('#body').disabled = true;
  try {
    await rpc('chat_send', { p_channel: active, p_from: me.email, p_body: body });
    $('#body').value = '';
    forceBottom = true;
    await load();
  } catch (err) { alert(err.message); }
  finally { $('#body').disabled = false; $('#body').focus(); }
});
$('#teamform').addEventListener('submit', async (e) => {
  e.preventDefault();
  const email = $('#m-email').value.trim().toLowerCase();
  if (!email.includes('@')) return;
  const { error } = await db.from('team_members').insert({
    member: email, name: $('#m-name').value.trim() || email.split('@')[0], role: $('#m-role').value,
  });
  if (error) return alert(error.message);
  await db.from('chat_members').insert({ channel: 'team', member: email }).then(() => {});
  $('#teamform').reset();
  await load();
});
enter().catch((e) => { $('#gate').hidden = false; sayErr(e.message); });

/* Voice input: Chrome/Android Web Speech API turns speech into the message text.
 * No server, no secret; if the browser has no speech recognition the button is
 * hidden and the keyboard remains. */
(function wireMic() {
  const btn = $('#btn-mic'), input = $('#body'), msg = $('#mic-msg');
  const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
  if (!btn) return;
  if (!SR) { btn.hidden = true; return; }
  let rec = null, base = '';
  const setMsg = (t) => { if (msg) msg.textContent = t || ''; };
  btn.onclick = () => {
    if (rec) { rec.stop(); return; }
    rec = new SR();
    rec.lang = String(navigator.language || 'en').toLowerCase().startsWith('hr') ? 'hr-HR' : 'en-US';
    rec.continuous = true;
    rec.interimResults = true;
    base = input.value.trim();
    rec.onstart = () => { btn.classList.add('on'); btn.textContent = '■'; setMsg('listening…'); };
    rec.onresult = (e) => {
      let t = '';
      for (let i = e.resultIndex; i < e.results.length; i++) t += e.results[i][0].transcript;
      input.value = ((base ? base + ' ' : '') + t).replace(/\s+/g, ' ').trim();
    };
    rec.onerror = (e) => { setMsg('mic: ' + (e.error || 'failed')); };
    rec.onend = () => { btn.classList.remove('on'); btn.textContent = '🎤'; rec = null; setMsg(''); };
    try { rec.start(); } catch (err) { setMsg(err.message || String(err)); rec = null; }
  };
})();

/* ── the agent: one sentence in, work out ─────────────────────────────
 * "!do I got a 100k grant … create ideas and a pilot" — the model is asked for
 * a list of steps; each step names one of our tools and its fields, and the
 * chat runs them as the signed-in person (their own rows, their own rules).
 * The answer to the room says what was made. A note is a row in vn_notes; the
 * same shape carries an idea (title + body) and a requirement (statement).
 * Nothing here is a promise: the model's steps are data, and a step whose
 * fields are missing is skipped and said so. */
async function runAgent(instruction) {
  const ai = await import('/vendor/ai.js');
  const cfg = ai.readAi();
  if (!cfg.key && ai.needsKey(cfg.url)) throw new Error('no model key — set it in the settings of any VPL app');
  if (!cfg.url) throw new Error('no model endpoint configured');
  const system = 'You are the vpl agent. The person asks for work in one sentence. '
    + 'Answer with ONE json object only: {"steps":[{"tool":"note","args":{"title":"...","body":"..."}}],"say":"one sentence"} '
    + 'Tools: "note" (a note in vn: title, body in markdown — use it for ideas, documents, plans, pilots), '
    + '"requirement" (a testable requirement: title, statement), "idea" (title, body). '
    + 'Write 1 to 8 steps. Text in the language of the request. No prose outside the json.';
  const messages = [{ role: 'system', content: system }, { role: 'user', content: instruction }];
  const body = JSON.stringify({ url: ai.aiEndpoint(cfg.url), key: cfg.key, model: cfg.model || 'gpt-4o-mini', messages, max_tokens: 2500, temperature: 0.2 });
  const res = ai.isLocalUrl(cfg.url)
    ? await ai.localCall(cfg.url, { key: cfg.key, model: cfg.model || 'gpt-4o-mini', messages, max_tokens: 2500, temperature: 0.2 })
    : await ai.coldRetry(async () => {
        const r = await ai.proxyFetch('/api/chat', { method: 'POST', headers: { 'content-type': 'application/json' }, body });
        if ((r.status === 404 || r.status === 405) && PROXY) return ai.proxyFetch(PROXY, { method: 'POST', headers: { 'content-type': 'application/json' }, body });
        return r;
      });
  const raw = await res.text();
  if (!res.ok) throw new Error('model refused (' + res.status + '): ' + raw.slice(0, 160));
  let parsed = null;
  try { parsed = JSON.parse(raw); } catch { /* not json */ }
  const answer = String(parsed?.choices?.[0]?.message?.content ?? parsed?.content ?? '').trim();
  const clean = answer.replace(/^```(?:json)?/i, '').replace(/```$/i, '').trim();
  let plan;
  try { plan = JSON.parse(clean); } catch { throw new Error('the model did not answer with json'); }
  const steps = Array.isArray(plan.steps) ? plan.steps : [];
  const made = [];
  for (const st of steps) {
    const tool = String(st.tool || '');
    const a = st.args || {};
    if (tool === 'note' || tool === 'idea') {
      const { error, data } = await db.from('vn_notes').insert({
        user_id: me.id, title: String(a.title || a.statement || 'untitled').slice(0, 200),
        body: String(a.body || a.statement || ''), tags: tool === 'idea' ? ['idea'] : [],
      }).select('id').single();
      if (error) { made.push(tool + ' failed: ' + error.message.slice(0, 80)); continue; }
      made.push((tool === 'idea' ? 'idea' : 'note') + ': ' + String(a.title || '').slice(0, 60) + ' (' + data.id + ')');
    } else if (tool === 'requirement') {
      const { error, data } = await db.from('vn_notes').insert({
        user_id: me.id, title: String(a.title || a.statement || 'requirement').slice(0, 200),
        body: String(a.statement || ''), tags: ['requirement'],
      }).select('id').single();
      if (error) { made.push('requirement failed: ' + error.message.slice(0, 80)); continue; }
      made.push('requirement: ' + String(a.title || a.statement || '').slice(0, 60) + ' (' + data.id + ')');
    } else {
      made.push('skipped unknown tool: ' + tool.slice(0, 30));
    }
  }
  const said = [String(plan.say || 'done.'), ...made].join(' · ');
  await rpc('chat_send', { p_channel: active, p_from: me.email, p_body: said.slice(0, 2000) });
  await load();
}
