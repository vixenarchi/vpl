/* vpl · a decision can be voted on — VOTE-01
 *
 * One small control, the same in every app that shows a decision: an up and a
 * down, the tally beside them, one vote per person. The row lives in
 * vpl_votes (kind + target + user_id is the key, so a second press replaces
 * the first, and pressing again takes it back).
 *
 * Copied into src/apps/<name>/vendor/ by src/tools/stage.sh.
 */
import { client, session } from './db.js';
import { t } from './i18n.js';

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => (
  { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

/** Draw the vote for one decision. `kind` names the table it is about
 *  ('vd_output', 'vc_output' …), `target` is that row's id. */
export async function mountVote(box, { kind, target }) {
  console.log('[vote] mount', kind, target, !!box);
  if (!box) return;
  if (!target) { box.replaceChildren(); return; }
  let db;
  try { db = await client(); } catch { return; }
  const s = await session().catch(() => null);
  const me = s && s.user ? s.user.id : null;

  async function rows() {
    const { data, error } = await db.from('vpl_votes').select('user_id,value').eq('kind', kind).eq('target', target);
    if (error) return [];
    return data || [];
  }

  async function paint() {
    const all = await rows();
    const up = all.filter((r) => r.value === 1).length;
    const down = all.filter((r) => r.value === -1).length;
    const mine = me ? (all.find((r) => r.user_id === me) || {}).value || 0 : 0;
    box.innerHTML = `
      <button type="button" class="vote-b ${mine === 1 ? 'on' : ''}" data-v="1"
        aria-pressed="${mine === 1}" title="${esc(t('yes'))}">▲ <span>${up}</span></button>
      <button type="button" class="vote-b ${mine === -1 ? 'on' : ''}" data-v="-1"
        aria-pressed="${mine === -1}" title="${esc(t('no'))}">▼ <span>${down}</span></button>`;
    for (const b of box.querySelectorAll('.vote-b')) {
      b.onclick = async () => {
        if (!me) return;
        const v = Number(b.dataset.v);
        await db.from('vpl_votes').delete().eq('kind', kind).eq('target', target).eq('user_id', me);
        if (mine !== v) {
          await db.from('vpl_votes').insert({ kind, target, user_id: me, value: v });
        }
        await paint();
      };
    }
  }

  try { await paint(); } catch (e) { console.log('[vote] paint failed', String(e)); }
  console.log('[vote] painted', box.innerHTML.length);
}
