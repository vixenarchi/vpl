/* admin — the team list, once, with its members under one hand.
 *
 * The link is the door for reading: whoever has /admin can see who is on the
 * team. Changing the list — add, change a role, remove — is an owner's, and the
 * database is what says so: the policy on team_members allows select to anon and
 * authenticated, and insert/update/delete only to a signed-in owner
 * (public.is_team_owner()). This page asks the same question the policy does and
 * hides the buttons when the answer is no, so nobody is offered a button that
 * cannot work.
 */
import { client, session, signIn, signOut } from '/vendor/db.js';

const $ = (s) => document.querySelector(s);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

let db, members = [], me = null, isOwner = false, busy = false;

const say = (t, ok = false) => {
  const m = $('#msg');
  m.textContent = t || '';
  m.classList.toggle('say-ok', ok);
};

async function rows() {
  const { data, error } = await db.from('team_members').select('*');
  if (error) throw new Error(error.message || String(error));
  members = (data || []).sort((a, b) => (a.member === me?.email ? -1 : b.member === me?.email ? 1 : a.member.localeCompare(b.member)));
  const mine = members.find((m) => me?.email && String(m.member).toLowerCase() === String(me.email).toLowerCase());
  isOwner = mine?.role === 'owner';
}

function paint() {
  const can = isOwner;
  $('#members').innerHTML = members.map((m) => `
    <div class="row" data-member="${esc(m.member)}">
      <strong>${esc(m.name || m.member)}</strong><small>${esc(m.member)}</small>
      ${can
        ? `<select data-role aria-label="role for ${esc(m.member)}">${['owner', 'agent', 'member'].map((r) => `<option value="${r}" ${m.role === r ? 'selected' : ''}>${r}</option>`).join('')}</select>`
        : `<span>${esc(m.role)}</span>`}
      ${can
        ? `<input data-about value="${esc(m.about || '')}" placeholder="boundary / what they do">`
        : `<span><small>${esc(m.about || '')}</small></span>`}
      ${can ? `<button type="button" data-rm ${m.member === me?.email ? 'disabled' : ''}>remove</button>` : '<span></span>'}
    </div>`).join('') || '<p class="muted">no members yet.</p>';

  if (!can) {
    $('#viewer').textContent = me?.email
      ? `${me.email} is signed in, but not as an owner — this list is read-only for you.`
      : 'reading by link — sign in as an owner to change the list.';
  } else {
    $('#viewer').textContent = `signed in as an owner (${me.email}).`;
  }
  $('#add-wrap').hidden = !can;
  $('#f-go').disabled = !can;
  for (const f of [$('#f-email'), $('#f-name'), $('#f-role'), $('#f-about')]) f.disabled = !can;
  if (!can) return;

  for (const row of document.querySelectorAll('.row')) {
    const member = row.dataset.member;
    row.querySelector('[data-role]').onchange = async (e) => {
      const { error } = await db.from('team_members').update({ role: e.target.value }).eq('member', member);
      if (error) return say(error.message);
      say(`role for ${member}: ${e.target.value}`, true);
      await load();
    };
    row.querySelector('[data-about]').onchange = async (e) => {
      const { error } = await db.from('team_members').update({ about: e.target.value }).eq('member', member);
      if (error) return say(error.message);
      say('saved', true);
    };
    row.querySelector('[data-rm]').onclick = async () => {
      if (!confirm('remove ' + member + ' from the team and chat channels?')) return;
      const r1 = await db.from('chat_members').delete().eq('member', member);
      const r2 = await db.from('team_members').delete().eq('member', member);
      if (r1.error || r2.error) return say((r1.error || r2.error).message);
      say(`removed ${member}`, true);
      await load();
    };
  }
}

async function load() {
  if (busy) return;
  busy = true;
  try { await rows(); paint(); await loadNotices(); }
  catch (e) { say(e.message || String(e)); }
  finally { busy = false; }
}

async function enter() {
  db = await client();
  const s = await session();
  me = s?.user ? { email: (s.user.email || '').toLowerCase(), id: s.user.id } : null;
  $('#btn-out').hidden = !me;
  $('#btn-sign').hidden = !!me;
  $('#who').textContent = me ? me.email : '';
  $('#app').hidden = false;
  $('#gate').hidden = true;
  await load();
}

$('#login').addEventListener('submit', async (e) => {
  e.preventDefault();
  $('#login-err').textContent = '';
  try {
    const email = $('#email').value.trim();
    await signIn(email.includes('@') ? email : email.toLowerCase() + '@vpl.local', $('#pass').value);
    await enter();
  } catch (err) { $('#login-err').textContent = err.message || String(err); }
});

$('#btn-sign').onclick = () => { $('#gate').hidden = false; $('#email').focus(); };
$('#btn-out').onclick = async () => { await signOut(); await enter(); };

$('#add').addEventListener('submit', async (e) => {
  e.preventDefault();
  if (!isOwner) return say('only an owner can add a member');
  const email = $('#f-email').value.trim().toLowerCase();
  if (!email.includes('@')) return say('that is not an address');
  const member = {
    member: email,
    name: $('#f-name').value.trim() || email.split('@')[0],
    role: $('#f-role').value,
    about: $('#f-about').value.trim(),
  };
  const { error } = await db.from('team_members').insert(member);
  if (error) return say(error.message);
  const r2 = await db.from('chat_members').insert({ channel: 'team', member: email });
  if (r2.error) say(r2.error.message);
  $('#add').reset();
  say('added ' + email, true);
  await load();
});


/* ── notices ────────────────────────────────────────────────────────
 * vpl_notices: the line every app puts at the top. Anyone reads it
 * (the policy says select is public); only an owner writes it. The buttons
 * follow the same question the policy asks. */
let notices = [];

const nsay = (t, ok = false) => {
  const m = $('#n-msg');
  m.textContent = t || '';
  m.classList.toggle('say-ok', ok);
};

async function loadNotices() {
  const { data, error } = await db.from('vpl_notices').select('*').order('created_at', { ascending: false });
  if (error) throw new Error(error.message || String(error));
  notices = data || [];
  paintNotices();
}

function paintNotices() {
  const can = isOwner;
  $('#notices').innerHTML = notices.map((n) => `
    <div class="nrow" data-notice="${esc(n.id)}">
      <input data-ntext value="${esc(n.text)}" ${can ? '' : 'disabled'} aria-label="notice text">
      <select data-ntone ${can ? '' : 'disabled'} aria-label="tone">${['notice', 'heads-up', 'offer'].map((t) => `<option ${n.tone === t ? 'selected' : ''}>${t}</option>`).join('')}</select>
      <input data-napps value="${esc((n.apps || ['*']).join(','))}" ${can ? '' : 'disabled'} aria-label="apps">
      <input data-nuntil type="date" value="${n.until ? String(n.until).slice(0, 10) : ''}" ${can ? '' : 'disabled'} aria-label="until">
      <input data-nhref value="${esc(n.href || '')}" placeholder="link" ${can ? '' : 'disabled'} aria-label="link">
      <span class="nact">${can
        ? `<button type="button" data-ntoggle>${n.active ? 'on — turn off' : 'off — turn on'}</button><button type="button" data-nrm>remove</button>`
        : `<small>${n.active ? 'on' : 'off'}</small>`}</span>
    </div>`).join('') || '<p class="muted">no notices yet.</p>';
  $('#n-add-wrap').hidden = !can;
  if (!can) return;
  for (const row of document.querySelectorAll('.nrow')) {
    const id = row.dataset.notice;
    const n = notices.find((x) => x.id === id);
    const patch = async (fields, said) => {
      const { error } = await db.from('vpl_notices').update(fields).eq('id', id);
      if (error) return nsay(error.message);
      nsay(said, true);
      await loadNotices();
    };
    row.querySelector('[data-ntext]').onchange = (e) => patch({ text: e.target.value.trim() }, 'saved');
    row.querySelector('[data-ntone]').onchange = (e) => patch({ tone: e.target.value }, 'saved');
    row.querySelector('[data-napps]').onchange = (e) => {
      const apps = e.target.value.split(',').map((x) => x.trim()).filter(Boolean);
      patch({ apps: apps.length ? apps : ['*'] }, 'saved');
    };
    row.querySelector('[data-nhref]').onchange = (e) => patch({ href: e.target.value.trim() || null }, 'saved');
    row.querySelector('[data-nuntil]').onchange = (e) => patch({ until: e.target.value ? new Date(e.target.value).toISOString() : null }, 'saved');
    row.querySelector('[data-ntoggle]').onclick = () => patch({ active: !n.active }, n.active ? 'turned off' : 'turned on');
    row.querySelector('[data-nrm]').onclick = async () => {
      if (!confirm('remove this notice for good?')) return;
      const { error } = await db.from('vpl_notices').delete().eq('id', id);
      if (error) return nsay(error.message);
      nsay('removed', true);
      await loadNotices();
    };
  }
}

$('#n-add').addEventListener('submit', async (e) => {
  e.preventDefault();
  if (!isOwner) return nsay('only an owner can add a notice');
  const text = $('#n-text').value.trim();
  if (text.length < 4) return nsay('say something a person can read');
  const apps = $('#n-apps').value.split(',').map((x) => x.trim()).filter(Boolean);
  const { error } = await db.from('vpl_notices').insert({
    text,
    tone: $('#n-tone').value,
    apps: apps.length ? apps : ['*'],
    href: $('#n-href').value.trim() || null,
    until: $('#n-until').value ? new Date($('#n-until').value).toISOString() : null,
  });
  if (error) return nsay(error.message);
  $('#n-add').reset();
  $('#n-apps').value = '*';
  nsay('notice added', true);
  await loadNotices();
});

enter().catch((e) => {
  $('#app').hidden = false;
  say(e.message || String(e));
});
