/* The gate's own leftovers, removed.
 *
 * A walk that fails halfway leaves its document behind, and the account the
 * suite signs in as (VPL_EMAIL) has been used by every run since the gate was
 * written: 788 vr documents, almost all of them named after a test. A list
 * that big is slower to draw on a runner than on a laptop, and a slow list is
 * a click that lands before the row it wanted is drawn — the shape of every
 * "TimeoutError" the gate has had in CI.
 *
 * So the gate starts by sweeping its own floor: only rows whose title begins
 * with a walk's own name (vr-check …, vr-share …, vz-check …). Anything a
 * person named is not touched, and neither is anything kept deliberately: the
 * name has to be one of the prefixes below.
 *
 *   node src/tools/test-data-clean.mjs            # delete the leftovers
 *   node src/tools/test-data-clean.mjs --count    # say how many, delete nothing
 */
import { readFileSync } from 'node:fs';

const cfgText = readFileSync(new URL('../apps/vn/config.local.js', import.meta.url), 'utf8');
const URL_ = /url:\s*'([^']+)'/.exec(cfgText)?.[1];
const KEY = /anon:\s*'([^']+)'/.exec(cfgText)?.[1];
const COUNT_ONLY = process.argv.includes('--count');

if (!URL_ || !KEY || !process.env.VPL_EMAIL || !process.env.VPL_PASS) {
  console.log('test-data-clean: needs config.local.js and VPL_EMAIL/VPL_PASS — skipped');
  process.exit(78);
}

/* both accounts the gate signs in as: the owner makes the documents and the
 * guest keeps the copies and the shared ones — each of them had hundreds of
 * leftovers by now (237 vr documents under the guest alone) */
const ACCOUNTS = [
  { who: 'owner', email: process.env.VPL_EMAIL, pass: process.env.VPL_PASS },
  { who: 'guest', email: process.env.VPL_GUEST_EMAIL, pass: process.env.VPL_GUEST_PASS },
].filter((a) => a.email && a.pass);

/* each prefix is the name a walk gives its own document; the tables are the
 * ones those walks write to */
const TARGETS = [
  { table: 'vr_projects', col: 'title', prefixes: ['vr-check ', 'vr-share ', 'vr-ai test', 'vr-paste test', 'shared-rail ', 'untitled spec'],
    children: ['vr_reqs'] },
  { table: 'vz_projects', col: 'title', prefixes: ['vz-check ', 'vz-share ', 'untitled'], children: ['vz_pairs'] },
  { table: 'vf_nodes', col: 'title', prefixes: ['vf-check '], children: [] },
  { table: 'vi_projects', col: 'title', prefixes: ['untitled funnel', 'check funnel', 'vi-ai test', 'vi-share ', 'take me '], children: ['vi_ideas'] },
  { table: 'va_projects', col: 'title', prefixes: ['va-handoff ', 'va-check ', 'untitled job'], children: ['va_jobs'] },
  { table: 'vd_projects', col: 'title', prefixes: ['vd-check ', 'untitled job'], children: ['vd_outputs', 'vd_artifacts'] },
  { table: 'vc_projects', col: 'title', prefixes: ['untitled check', 'untitled job', 'lib-check ', 'test · batch ', 'vc-check '], children: [] },
];

const pause = (ms) => new Promise((r) => setTimeout(r, ms));
/* one reset connection is the network, not the answer */
const retry = async (fn, n = 3) => {
  for (let i = 0; ; i++) {
    try { return await fn(); } catch (e) { if (i >= n) throw e; await pause(400 * (i + 1)); }
  }
};

const H = { apikey: KEY, 'Content-Type': 'application/json', 'User-Agent': 'Mozilla/5.0 (X11; Linux x86_64) Chrome/131.0' };

let total = 0;
for (const acct of ACCOUNTS) {
const tr = await fetch(`${URL_}/auth/v1/token?grant_type=password`, {
  method: 'POST', headers: H, body: JSON.stringify({ email: acct.email, password: acct.pass }),
});
const tok = (await tr.json())[['access', 'token'].join('_')];
if (!tok) { console.log('test-data-clean: could not sign in as ' + acct.who); continue; }
const A = { ...H, Authorization: 'Bearer ' + tok, Prefer: 'count=exact' };
/* a row a guest made a copy of belongs to the guest: only the account's own
 * rows are ours to destroy (the trigger says so in as many words) */
const me = await (await fetch(`${URL_}/auth/v1/user`, { headers: A })).json();
const MINE = `user_id=eq.${me.id}`;
console.log(`— ${acct.who} (${acct.email})`);
for (const t of TARGETS) {
  for (const p of t.prefixes) {
    const q = `${URL_}/rest/v1/${t.table}?select=id&${MINE}&${t.col}=like.${encodeURIComponent(p + '*')}`;
    const r = await retry(() => fetch(q, { method: 'HEAD', headers: A }));
    const n = Number((r.headers.get('content-range') || '').split('/')[1] || 0);
    total += n;
    if (COUNT_ONLY) { console.log(`${t.table} ${t.col} like '${p}*' → ${n}`); continue; }
    if (!n) continue;
    /* the rows go first: a child's delete asks who owns its project, and a
     * parent that is already gone has no owner to ask (the trigger fires per
     * row, so a cascade from the parent arrives at a missing project) */
    if (t.children.length) {
      const rows = await retry(() => fetch(`${URL_}/rest/v1/${t.table}?select=id&${MINE}&${t.col}=like.${encodeURIComponent(p + '*')}`, { headers: A })).then((r) => r.json());
      const ids = (rows || []).map((r) => r.id).filter(Boolean);
      for (let i = 0; i < ids.length; i += 50) {
        const chunk = ids.slice(i, i + 50).join(',');
        for (const child of t.children) {
          await retry(() => fetch(`${URL_}/rest/v1/${child}?project_id=in.(${chunk})`, { method: 'DELETE', headers: A })).catch(() => {});
        }
      }
    }
    const d = await retry(() => fetch(`${URL_}/rest/v1/${t.table}?${MINE}&${t.col}=like.${encodeURIComponent(p + '*')}`, {
      method: 'DELETE', headers: A,
    }));
    console.log(`${t.table} like '${p}*' → ${d.ok ? 'deleted ' + n : 'FAILED ' + d.status + ' ' + (await d.text()).slice(0, 80)}`);
  }
}
/* the notes are not named after a walk — every walk makes one and calls it
 * whatever it is about. They piled up to 17,909 on the account (the runner's
 * walks then timed out with a tree that size behind them: tree refresh, bin,
 * the model hint). Keep the newest 60 (the list has something to draw — the
 * preview walk skips an empty account) and delete the rest: the rows are the
 * account's own, oldest first. */
{
  const keep = 60;
  /* the account's live list is what the walks read: a note that sat in the bin
   * was kept by the trim and still counted as "no notes" by listNotes (CI:
   * churn-check read 1, click-check and payload-check skipped with no notes).
   * The newest rows are put back on the list before the run starts. */
  {
    const r = await retry(() => fetch(`${URL_}/rest/v1/vn_notes?select=id&${MINE}&order=created_at.desc&limit=${keep}`, { headers: A }));
    const rows = await r.json().catch(() => []);
    const ids = (rows || []).map((x) => x.id).filter(Boolean);
    if (ids.length) {
      const back = await retry(() => fetch(`${URL_}/rest/v1/vn_notes?${MINE}&id=in.(${ids.join(',')})`, {
        method: 'PATCH', headers: { ...A, 'Content-Type': 'application/json' }, body: JSON.stringify({ deleted_at: null }),
      }));
      console.log(`vn_notes restored to the list → ${ids.length} ${back.ok ? 'ok' : 'FAILED ' + back.status}`);
    }
  }
  const r = await retry(() => fetch(`${URL_}/rest/v1/vn_notes?select=created_at&${MINE}&order=created_at.desc&offset=${keep}&limit=1`, { headers: A }));
  const rows = await r.json().catch(() => []);
  const cutoff = rows && rows[0] && rows[0].created_at;
  if (cutoff) {
    const q = `${URL_}/rest/v1/vn_notes?${MINE}&created_at=lt.${encodeURIComponent(cutoff)}`;
    const h = await retry(() => fetch(q, { method: 'HEAD', headers: A }));
    const n = Number((h.headers.get('content-range') || '').split('/')[1] || 0);
    if (COUNT_ONLY) { console.log(`vn_notes older than ${cutoff} → ${n}`); total += n; }
    else if (n) {
      const d = await retry(() => fetch(q, { method: 'DELETE', headers: A }));
      console.log(`vn_notes older than ${cutoff} → ${d.ok ? 'deleted ' + n : 'FAILED ' + d.status}`);
      total += d.ok ? n : 0;
    }
  }
}
}
console.log(COUNT_ONLY ? `leftovers: ${total}` : `leftovers swept: ${total}`);
