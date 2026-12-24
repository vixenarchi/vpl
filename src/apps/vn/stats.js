/* router stats — every call the router made, read by a member.
 *
 * The ledger (vrouter_calls on the production database) is the suite's utility
 * bill: client, route, provider, model, status, tokens. This page is the read
 * side. Two rules from the VR project (`Model router v2 — VN stats UI`):
 *
 *   VR-001  a call without recorded usage shows "no data", never "zero cost".
 *           The backfill rows carry pt/ct = 0 because the old JSONL log did
 *           not record usage; rendering them as 0 would lie about the money.
 *   VR-002  the reader can separate the backfill period from live traffic —
 *           here both a period filter and a `pre-v1.2` badge on each row.
 *
 * Scale note: rows are fetched whole and aggregated in the browser. At the
 * current volume (hundreds) that is instant; when the ledger grows past a few
 * tens of thousands this must move to a SQL view or RPC. — Host, 24.12.
 */
import { client, session, signIn, signOut } from '/vendor/db.js';

const $ = (s) => document.querySelector(s);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

/* v1.2 (ledger in the database, cooldown, urllib ledger) went live at this
 * instant; rows older than it are the migrated backfill. */
const V12_LIVE = '2026-12-24T11:02:00Z';

let db, me, all = [];

const era = (row) => (row.created_at < V12_LIVE ? 'pre-v1.2' : 'live');

const usage = (n) => (n ? String(n) : 'no data'); /* VR-001 */

function within(row, period) {
  if (period === 'all') return true;
  if (period === 'pre') return era(row) === 'pre-v1.2';
  const h = period === '24h' ? 24 : 24 * 7;
  return (Date.now() - Date.parse(row.created_at)) < h * 3600 * 1000;
}

function paint() {
  const period = $('#period').value;
  const clientFilter = $('#client').value;
  const rows = all.filter((r) => within(r, period) && (!clientFilter || r.client === clientFilter));
  $('#count').textContent = `${rows.length} call${rows.length === 1 ? '' : 's'}`;

  const tok = (f) => rows.reduce((a, r) => a + (r[f] || 0), 0);
  const prompt = tok('prompt_tokens');
  const completion = tok('completion_tokens');
  /* the sum line also honours VR-001: a sum over rows that carry no usage at
   * all reads "no data", because 0 would read as "cost nothing" */
  const anyUsage = rows.some((r) => r.prompt_tokens || r.completion_tokens);
  $('#sum').textContent = rows.length
    ? `tokens — prompt ${anyUsage ? prompt.toLocaleString() : 'no data'} · completion ${anyUsage ? completion.toLocaleString() : 'no data'}`
    : '';

  /* an empty ledger is a different sentence from an empty period: the first
   * means the reader is outside every client (RLS-correct), the second means
   * the filters cut everything */
  if (!all.length) {
    $('#rows').innerHTML = '<tr><td colspan="8" class="muted">no rows visible — your address is not a member of any router client.</td></tr>';
    return;
  }
  $('#rows').innerHTML = rows.slice().reverse().map((r) => `
    <tr>
      <td>${esc((r.created_at || '').slice(0, 19).replace('T', ' '))}</td>
      <td>${esc(r.client)}</td>
      <td>${esc(r.provider)}</td>
      <td>${esc(r.model)}</td>
      <td class="num">${esc(r.status ?? '')}</td>
      <td class="num">${usage(r.prompt_tokens)}</td>
      <td class="num">${usage(r.completion_tokens)}</td>
      <td><span class="badge">${era(r)}</span></td>
    </tr>`).join('') || '<tr><td colspan="8" class="muted">no calls in this period.</td></tr>';
}

async function load() {
  /* the ledger's read policy shows a member only the clients they belong to;
   * a viewer outside every client sees an empty list and that is correct */
  const { data, error } = await db.from('vrouter_calls')
    .select('client,provider,model,status,prompt_tokens,completion_tokens,created_at')
    .order('created_at', { ascending: true })
    .limit(10000);
  if (error) { $('#msg').textContent = error.message; return; }
  all = data || [];
  const clients = [...new Set(all.map((r) => r.client))].sort();
  const sel = $('#client');
  const cur = sel.value;
  sel.innerHTML = '<option value="">all</option>' + clients.map((c) => `<option value="${esc(c)}">${esc(c)}</option>`).join('');
  if (clients.includes(cur)) sel.value = cur;
  paint();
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
  try {
    const email = $('#email').value.trim();
    await signIn(email.includes('@') ? email : email.toLowerCase() + '@vpl.local', $('#pass').value);
    await enter();
  } catch (err) { $('#login-err').textContent = err.message || String(err); }
});
$('#btn-out').onclick = async () => { await signOut(); await enter(); };
$('#period').onchange = paint;
$('#client').onchange = paint;

enter();
