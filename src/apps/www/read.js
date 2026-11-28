/* the reader: one shared note, shown as an article.
 *
 *   /read/?s=<code>          a bare code, or a whole vn link in the same place
 *
 * Nothing is stored and nothing is sent back: the page asks the database for the
 * rows behind one code and paints them. A code that opens nothing is a sentence,
 * not a stack trace — a link outlives the note behind it, and the person holding
 * it deserves to know which of the two happened.
 */
import { codeFrom, readShare, shareLink, when } from './lib/share.js';
import { md, summary } from './lib/md.js';

const el = (id) => document.getElementById(id);

function say(why) {
  el('article').hidden = true;
  el('article-empty').hidden = false;
  el('empty-title').textContent = 'That link opens nothing';
  el('empty-say').innerHTML = `${why.replace(/[<>&]/g, '')} — a link is a key to one note, and a note can be
    binned or its link renewed. Open <a href="https://vn.terg.hr/" target="_blank" rel="noopener">notes</a>
    and share again, or write to <a href="mailto:req@terg.hr">req@terg.hr</a>.`;
}

function paint(rows, code) {
  const root = rows.find((r) => r.parentId === null) || rows[0];
  const children = rows.filter((r) => r !== root);

  el('article-empty').hidden = true;
  el('article').hidden = false;

  el('article-kicker').textContent = 'a note, shared';
  el('article-title').textContent = root.title || 'untitled note';

  const bits = [];
  if (root.updatedAt) bits.push(`<time datetime="${root.updatedAt}">${when(root.updatedAt)}</time>`);
  if (children.length) bits.push(`${children.length} more chapter${children.length === 1 ? '' : 's'}`);
  bits.push(`<a href="${shareLink(code)}" target="_blank" rel="noopener">open in vn ↗</a>`);
  el('article-meta').innerHTML = bits.join(' · ');

  const body = md(root.body);
  el('article-body').innerHTML = body || '<p class="muted">This note has a title and no words yet.</p>';

  /* the chapters below the root, in tree order — one heading each, and a rule
   * between them so a long note still reads as a sequence and not as a wall */
  el('article-more').innerHTML = children.map((c) => `
    <section class="article-chapter">
      <h2>${(c.title || '').replace(/[<>&]/g, '') || 'untitled'}</h2>
      ${md(c.body)}
    </section>`).join('');

  document.title = `${root.title || 'A note'} — Terg`;
  const desc = summary(root.body, 150);
  if (desc) {
    const m = document.createElement('meta');
    m.name = 'description';
    m.content = desc;
    document.head.append(m);
  }
}

(async () => {
  const code = codeFrom(new URLSearchParams(location.search).get('s') || location.hash);
  if (!code) return;                       // the empty state is already on screen
  try {
    paint(await readShare(code), code);
  } catch (e) {
    say(e.message || String(e));
  }
})();
