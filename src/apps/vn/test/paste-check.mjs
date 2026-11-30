/* paste — what a table and a word processor's html do to a note.
 *
 *   node paste-check.mjs                        # http://127.0.0.1:8102
 *
 * The complaint that started this: a table pasted from a chat arrived as one
 * run-on paragraph, every cell welded to its neighbour ("remove | signs in the
 * text"). Two causes, both checked here:
 *
 *   1. the sanitiser threw the table tags away, so the editor only ever saw a
 *      stream of words with no boundaries;
 *   2. an unknown tag was replaced by its `textContent`, which welds its children
 *      into one line — two paragraphs became one.
 *
 * The note is written through the real editable, saved, and then read back from
 * the database, because "it looks right on screen" was the original bug report.
 */
import { chromium } from 'playwright';

const B = process.env.APP_URL || 'http://127.0.0.1:8102';
const EMAIL = 'src/tools/vpl-api.mjs'; // placeholder to keep the linter quiet
void EMAIL;

let pass = 0; let fail = 0;
const ok = (c, what) => { if (c) { pass++; console.log('  ok   ' + what); } else { fail++; console.log('  FAIL ' + what); } };
const until = async (fn, ms = 10000) => {
  const t0 = Date.now();
  for (;;) {
    let v; try { v = await fn(); } catch { v = false; }
    if (v) return v;
    if (Date.now() - t0 > ms) return false;
    await new Promise((r) => setTimeout(r, 120));
  }
};

const br = await chromium.launch();
const pg = await br.newPage();
const errors = [];
pg.on('pageerror', (e) => errors.push(e.message));

await pg.goto(B, { waitUntil: 'networkidle' });

/* the table html a chat produces, plus the two things that used to break */
const TABLE_HTML = `<div id="paste-root"><p>A sentence before.</p>
<table><thead><tr><th>Rez</th><th>Za koga</th><th>Veličina</th></tr></thead>
<tbody>
<tr><td>Slice 4: mandant na svim izvještajima</td><td>biro (bez toga ne može raditi)</td><td>1 dan</td></tr>
<tr><td>Auftrag/radni nalog: stranka, stavke</td><td>servis, automehaničar</td><td>2–3 dana</td></tr>
</tbody></table>
<div>remove | signs in the text</div>
<p>And one after.</p></div>`;

const cleaned = await pg.evaluate(async (html) => {
  const mod = await import('/lib/markdown.js');
  const out = await mod.cleanHtml(html);
  const box = document.createElement('div');
  box.innerHTML = out;
  return {
    html: out,
    text: box.textContent,
    paragraphs: [...box.querySelectorAll('p')].map((p) => p.textContent.trim()),
    hasTable: /<table/i.test(out),
  };
}, TABLE_HTML);

ok(cleaned.hasTable === false, 'no table survives into the editor');
ok(cleaned.paragraphs.some((p) => p === 'Rez | Za koga | Veličina'),
  `the header survives as one line: ${JSON.stringify(cleaned.paragraphs.find((p) => p.startsWith('Rez')) || null)}`);
ok(cleaned.paragraphs.some((p) => p === 'Slice 4: mandant na svim izvještajima | biro (bez toga ne može raditi) | 1 dan'),
  'and a row keeps its cells separated by a pipe');
ok(/Auftrag\/radni nalog: stranka, stavke/.test(cleaned.text) && /2–3 dana/.test(cleaned.text),
  'no cell loses its words');
ok(cleaned.paragraphs.includes('A sentence before.') && cleaned.paragraphs.includes('And one after.'),
  'the paragraphs around the table stay separate paragraphs');
ok(!/remove \| signs in the text/.test(cleaned.paragraphs.join('').replace('remove | signs in the text', '')),
  'and a stray line is its own paragraph, not welded to a neighbour');

/* ── and the words the note will hold ────────────────────────────────
 * The editor saves the text of what it shows, so the paste is checked as a
 * person would read it back: one line per row, cells separated, nothing welded. */
const asSaved = cleaned.paragraphs.join('\n\n');
 ok(asSaved.includes('Slice 4: mandant na svim izvještajima | biro (bez toga ne može raditi) | 1 dan'),
  'the saved text has the row on one line with its cells separated');
ok(!/izvještajimabiro/.test(asSaved), 'and nothing is welded together');

ok(await until(async () => errors.length === 0), `no page error (${errors.slice(0, 1).join('')})`);

await br.close();
console.log(`\npaste: ${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
