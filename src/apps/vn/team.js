import { client, session, signIn, signInWithGoogle, signOut } from '/vendor/db.js';
const $ = (s) => document.querySelector(s);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
let db, me, members = [], busy = false;
async function rows() {
  const { data, error } = await db.from('team_members').select('*');
  if (error) throw new Error(error.message || String(error));
  members = (data || []).sort((a, b) => (a.member === me.email ? -1 : b.member === me.email ? 1 : a.member.localeCompare(b.member)));
}
function paint() {
  $('#members').innerHTML = members.map((m) => `
    <div class="row" data-member="${esc(m.member)}">
      <strong>${esc(m.name || m.member)}</strong><small>${esc(m.member)}</small>
      <select data-role aria-label="role for ${esc(m.member)}">
        ${['owner', 'agent', 'member'].map((r) => `<option value="${r}" ${m.role === r ? 'selected' : ''}>${r}</option>`).join('')}
      </select>
      <input data-about value="${esc(m.about || '')}" placeholder="boundary / what they do">
      <button type="button" data-rm ${m.member === me.email ? 'disabled' : ''}>remove</button>
    </div>`).join('') || '<p class="muted">no members yet.</p>';
  for (const row of document.querySelectorAll('.row')) {
    const member = row.dataset.member;
    row.querySelector('[data-role]').onchange = async (e) => {
      const { error } = await db.from('team_members').update({ role: e.target.value }).eq('member', member);
      if (error) return say(error.message);
      await load();
    };
    row.querySelector('[data-about]').onchange = async (e) => {
      const { error } = await db.from('team_members').update({ about: e.target.value }).eq('member', member);
      if (error) return say(error.message);
      say('saved', 'ok');
    };
    row.querySelector('[data-rm]').onclick = async () => {
      if (!confirm('remove ' + member + ' from the team and chat channels?')) return;
      const r1 = await db.from('chat_members').delete().eq('member', member);
      const r2 = await db.from('team_members').delete().eq('member', member);
      if (r1.error || r2.error) return say((r1.error || r2.error).message);
      await load();
    };
  }
}
function say(t, kind = '') { $('#msg').textContent = t || ''; $('#msg').style.color = kind === 'ok' ? 'var(--ink-2)' : 'var(--danger)'; }
async function load() {
  if (busy) return; busy = true;
  try { await rows(); paint(); }
  catch (e) { say(e.message); }
  finally { busy = false; }
}
async function enter() {
  const s = await session();
  if (!s?.user) { $('#gate').hidden = false; $('#app').hidden = true; $('#btn-out').hidden = true; return; }
  me = s.user; db = await client();
  $('#gate').hidden = true; $('#app').hidden = false; $('#btn-out').hidden = false;
  $('#who').textContent = me.email || me.id;
  await load();
}
$('#login').addEventListener('submit', async (e) => {
  e.preventDefault(); $('#login-err').textContent = '';
  try { const email = $('#email').value.trim(); await signIn(email.includes('@') ? email : email.toLowerCase() + '@vpl.local', $('#pass').value); await enter(); }
  catch (err) { $('#login-err').textContent = err.message || String(err); }
});
$('#btn-out').onclick = async () => { await signOut(); await enter(); };
$('#btn-google').onclick = async () => {
  $('#login-err').textContent = '';
  try { await signInWithGoogle(); } catch (err) { $('#login-err').textContent = err.message || String(err); }
};
$('#add').addEventListener('submit', async (e) => {
  e.preventDefault();
  const email = $('#f-email').value.trim().toLowerCase();
  if (!email.includes('@')) return say('that is not an address');
  const member = { member: email, name: $('#f-name').value.trim() || email.split('@')[0], role: $('#f-role').value, about: $('#f-about').value.trim() };
  const { error } = await db.from('team_members').insert(member);
  if (error) return say(error.message);
  const r2 = await db.from('chat_members').insert({ channel: 'team', member: email });
  if (r2.error) return say(r2.error.message);
  $('#add').reset(); say('added ' + email, 'ok'); await load();
});
enter().catch((e) => { $('#gate').hidden = false; $('#login-err').textContent = e.message; });
