/* reading a shared note, without an account.
 *
 * vn shares a note as a code — `https://vn.terg.hr/#/s/<code>` — and the code is
 * answered by a `security definer` function, `vn_read_share(code)`, which returns
 * the subtree behind it and nothing else. Asking for a code that does not exist
 * returns no rows; asking for every code is not possible by design (there is no
 * table a stranger may select from). So the front door can show a note as an
 * article and still know nothing about the person who wrote it.
 *
 * The key below is the anon key: public by design, served in config.local.js to
 * every visitor. Row-level security is the lock, not the key.
 */

const cfg = () => window.__VPL_CONFIG__ || {};

/* Accepts a bare code, a vn link with `#/s/<code>`, or a `?s=` value — because
 * the thing a person has in hand is a link, not a code. */
export function codeFrom(input) {
  const raw = String(input || '').trim();
  if (!raw) return '';
  const direct = raw.match(/^([0-9a-f]{8,32})$/i);
  if (direct) return direct[1].toLowerCase();
  const hash = raw.match(/#\/s\/([0-9a-z]+)/i);
  if (hash) return hash[1].toLowerCase();
  const query = raw.match(/[?&]s=([0-9a-z]+)/i);
  if (query) return query[1].toLowerCase();
  return '';
}

export function shareLink(code) {
  return `https://vn.terg.hr/#/s/${code}`;
}

/* The rows behind one code, in tree order: the root first, then its children. */
export async function readShare(code) {
  const { url, anon } = cfg();
  if (!url || !anon) throw new Error('the reader has no database address configured');
  if (!code) throw new Error('no code in the link');
  const res = await fetch(`${url.replace(/\/$/, '')}/rest/v1/rpc/vn_read_share`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', apikey: anon, Authorization: `Bearer ${anon}` },
    body: JSON.stringify({ p_code: code }),
  });
  const text = await res.text();
  let rows = null;
  try { rows = JSON.parse(text); } catch { /* not json */ }
  if (!res.ok) throw new Error((rows && (rows.message || rows.hint)) || `the database said ${res.status}`);
  if (!Array.isArray(rows) || !rows.length) {
    throw new Error('that link opens nothing — it was renewed, or the note was binned');
  }
  return rows.map((r) => ({
    id: r.id,
    title: r.title || '',
    body: r.body || '',
    parentId: r.parent_id || null,
    updatedAt: r.updated_at || null,
  }));
}

export function when(iso) {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  return d.toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric' });
}
