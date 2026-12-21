import { client, session, signIn, signInWithGoogle, signOut } from '/vendor/db.js';

const $ = (s) => document.querySelector(s);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
let db, me, channels = [], members = [], active = localStorage.getItem('vpl-chat-channel') || 'team';
let timer = null, loading = false, again = false, painted = '';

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

function paintChannels(unread) {
  const map = new Map((unread || []).map((u) => [u.channel, Number(u.unread || 0)]));
  $('#channels').innerHTML = channels.map((c) => {
    const n = map.get(c.id) || 0;
    return `<div class="ch ${c.id === active ? 'on' : ''}" id="ch-${esc(c.id)}" data-ch="${esc(c.id)}">
      <span># ${esc(c.id)}</span>${n ? `<span class="badge">${n}</span>` : ''}</div>`;
  }).join('');
  for (const row of document.querySelectorAll('.ch')) {
    row.onclick = async () => {
      active = row.dataset.ch;
      localStorage.setItem('vpl-chat-channel', active);
      await load();
    };
  }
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
    const [ch, tm, un] = await Promise.all([
      rows('chat_channels'), rows('team_members'), rpc('chat_unread', { p_member: me.email }),
    ]);
    channels = ch.sort((a, b) => a.id.localeCompare(b.id));
    members = tm.sort((a, b) => (a.member === me.email ? -1 : b.member === me.email ? 1 : a.member.localeCompare(b.member)));
    if (!channels.some((c) => c.id === active)) active = channels[0]?.id || 'team';
    paintChannels(un);
    paintMembers();
    const { data: msgs, error } = await db.from('chat_envelope')
      .select('*').eq('channel', active).order('at', { ascending: true }).limit(200);
    if (error) throw error;
    const box = $('#msgs');
    box.dataset.channel = active;
    /* The poll must not rebuild the list underneath a reader who is selecting
     * words: replacing innerHTML collapses the selection, so a drag that began
     * on a word ended at the top of the message. Touch the DOM only when the
     * envelope set changed, and leave it alone while a selection is live. */
    const key = active + '|' + (msgs || []).map((m) => m.id + ':' + m.at).join('|');
    const sel = window.getSelection();
    const selecting = sel && !sel.isCollapsed && sel.rangeCount &&
      box.contains(sel.getRangeAt(0).commonAncestorContainer);
    if (key !== painted && !selecting) {
      const near = box.scrollHeight - box.scrollTop - box.clientHeight < 80;
      box.innerHTML = (msgs || []).map((m) => `
        <div class="m ${m.from === me.email ? 'me' : ''}" data-id="${esc(m.id)}" data-message-id="${esc(m.id)}">
          <div class="meta">${esc(m.from)} · ${esc(new Date(m.at).toLocaleString())}</div>${esc(m.body)}</div>`).join('')
        || '<p class="muted">no messages yet.</p>';
      if (near || !box.dataset.init) box.scrollTop = box.scrollHeight;
      box.dataset.init = '1';
      painted = key;
    }
    await rpc('chat_mark_read', { p_channel: active, p_member: me.email }).catch(() => {});
  } catch (e) { sayErr(e.message); }
  finally { loading = false; if (again) { again = false; load(); } }
}
function sayErr(t) { $('#login-err').textContent = t || ''; }
async function enter() {
  const s = await session();
  if (!s?.user) {
    $('#gate').hidden = false; $('#app').hidden = true; $('#btn-out').hidden = true;
    return;
  }
  me = s.user;
  db = await client();
  $('#gate').hidden = true; $('#app').hidden = false; $('#btn-out').hidden = false;
  $('#who').textContent = me.email || me.id;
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

$('#send').addEventListener('submit', async (e) => {
  e.preventDefault();
  const body = $('#body').value.trim();
  if (!body || !me) return;
  $('#body').disabled = true;
  try {
    await rpc('chat_send', { p_channel: active, p_from: me.email, p_body: body });
    $('#body').value = '';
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
