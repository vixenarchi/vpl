/* bundle — a folder of markdown into the notes, and back out again.
 *
 *   node bundle-check.mjs                      # the local database, vn's account
 *
 * The claim being tested is round-trip fidelity: what comes out has to be what
 * went in, in the same shape, and importing twice must not double anything. So
 * this suite builds a small folder, puts it below a note it makes, exports that
 * note, compares the two byte for byte, re-imports and expects "unchanged", then
 * bins everything it made.
 *
 * It also checks the two rules that protect a person's notes: a note in the bin is
 * not resurrected by an import, and a container is a container (no note is created
 * for a directory that is already there).
 */
import { zip, unzip, zipFromDir, fromFiles, toFiles, importBundle, exportTree, site, token, me } from '../../../tools/bundle.mjs';
import * as browserZip from '../lib/zip.js';
import { writeFileSync, mkdtempSync, mkdirSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

let pass = 0; let fail = 0;
const ok = (c, what) => { if (c) { pass++; console.log('  ok   ' + what); } else { fail++; console.log('  FAIL ' + what); } };

const stamp = Date.now().toString(36);
const root = `zz bundle ${stamp}`;
const work = mkdtempSync(path.join(tmpdir(), 'vpl-bundle-'));
const made = [];

try {
  /* ── a folder worth importing ─────────────────────────────────────── */
  mkdirSync(path.join(work, 'sub', 'deep'), { recursive: true });
  writeFileSync(path.join(work, 'alpha.md'), '# Alpha\n\nfirst file\n');
  writeFileSync(path.join(work, 'sub', 'beta.md'), '# Beta\n\nsecond file\n');
  writeFileSync(path.join(work, 'sub', 'deep', 'gamma.md'), '# Gamma\n\ndeep file\n');
  const files = zipFromDir(work);
  ok(files.length === 3 && files.every((f) => f.path.endsWith('.md')),
    `a folder of markdown reads as ${files.length} files`);

  /* ── a zip is a zip ───────────────────────────────────────────────── */
  const roundZipped = unzip(zip(files));
  ok(JSON.stringify(roundZipped.map((f) => f.path)) === JSON.stringify(files.map((f) => f.path))
    && roundZipped.every((f, i) => f.body === files[i].body), 'zip and unzip keep both the paths and the bytes');

  /* ── the browser's own zip, which has no dependency ─────────────────
   * The page reads and writes zips with `DecompressionStream`, not with a
   * library, so the same module is exercised here — in Node, where those streams
   * are the same streams. */
  const zipped = await browserZip.make(files);
  const asBytes = new Uint8Array(await zipped.arrayBuffer());
  ok(browserZip.isZip(asBytes), 'the browser zip writer produces something that says it is a zip');
  const zv = new DataView(asBytes.buffer, asBytes.byteOffset, asBytes.byteLength);
  const zTime = zv.getUint16(10, true);
  const zDate = zv.getUint16(12, true);
  const zYear = 1980 + (zDate >> 9);
  const zMonth = (zDate >> 5) & 15;
  const zDay = zDate & 31;
  ok(zDate !== 0 && zMonth >= 1 && zMonth <= 12 && zDay >= 1 && zDay <= 31 && zYear >= 1980,
    `vn-01 the zip entry carries a real date, not 1980-00-00 (${zYear}-${String(zMonth).padStart(2, '0')}-${String(zDay).padStart(2, '0')} ${zTime})`);
  const readBack = [];
  for await (const f of browserZip.entries(asBytes)) readBack.push(f);
  ok(readBack.length === files.length && readBack.every((f, i) => f.body === files[i].body),
    `and its reader gives the same ${readBack.length} files back, word for word`);

  /* ── one call, however many files ───────────────────────────────────
   * The reason this moved into the database: a folder of real documentation is a
   * hundred and thirty notes, and a request per note is a minute of waiting. Here
   * the counter is the proof — a hundred notes in, one call out. */
  /* The folder is named for this run. It used to be a fixed `bulk`, and a
   * second run found the first one's container in the bin — an import must not
   * undo a deletion — so the counter read 0 and a green suite said FAIL. */
  const bulkRoot = `bulk ${stamp}`;
  const many = Array.from({ length: 120 }, (_, i) => ({
    path: `${bulkRoot}/f${String(i).padStart(3, '0')}.md`,
    body: `# file ${i}\n\nbody of file ${i}\n`,
  }));
  const realFetch = globalThis.fetch;
  let calls = 0;
  globalThis.fetch = (...args) => { if (String(args[0]).includes('vn_import_bundle')) calls++; return realFetch(...args); };
  const started = Date.now();
  let bulk;
  try {
    bulk = await importBundle({ into: '', files: many });
  } finally {
    globalThis.fetch = realFetch;
  }
  const took = Date.now() - started;
  ok(bulk.created === 121 && bulk.dirs === 1 && calls === 1,
    `120 notes and their folder are written in ${calls} call (${bulk.created} notes, ${took} ms)`);

  /* ── a title is a title ─────────────────────────────────────────────
   * A real folder of documentation contained both `I18N.md` and a folder
   * `i18n/`. Matching titles without case folded them into one note and the
   * export came back as `I18N/I18N.md` — one document where the source had two. */
  const clashing = [
    { path: 'case/x/I18N.md', body: '# the file\n' },
    { path: 'case/x/i18n/README.md', body: '# inside the folder\n' },
  ];
  const caseRun = await importBundle({ into: '', files: clashing });
  const caseOut = await exportTree({ from: 'case' });
  const casePaths = caseOut.files.map((f) => f.path).sort();
  ok(casePaths.includes('x/I18N.md') && casePaths.some((p) => p.startsWith('x/i18n/')),
    `names that differ only in case stay two notes (${casePaths.join(', ')})`);
  const caseAgain = await importBundle({ into: '', files: clashing });
  ok(caseAgain.created === 0 && caseAgain.unchanged === 2,
    'and re-importing them is still "nothing changed"');

  /* ── the mapping, on its own ──────────────────────────────────────── */
  const mapped = fromFiles(files);
  ok(mapped.length === 3 && mapped[1].dirs.join('/') === 'sub' && mapped[1].title === 'beta',
    'a path becomes directories plus a title without its extension');

  /* ── into a note of its own ───────────────────────────────────────── */
  const who = await me();
  const parent = await importBundle({ into: '', files: [{ path: `${root}.md`, body: 'the bundle lives here' }] });
  ok(parent.created === 1, 'the test makes the note the bundle goes into');
  const below = await importBundle({ into: root, files });
  made.push(root);
  ok(below.created === 5, `importing creates five notes: three files and two containers (${below.created})`);
  ok(below.dirs === 2, 'and says which of them were containers');

  /* ── twice is the same as once ────────────────────────────────────── */
  const again = await importBundle({ into: root, files });
  ok(again.created === 0 && again.updated === 0 && again.unchanged === 3,
    `re-importing changes nothing (${again.created} new, ${again.updated} updated, ${again.unchanged} unchanged)`);

  /* ── and back out, identical ──────────────────────────────────────── */
  const out = await exportTree({ from: root });
  ok(out.files.length === 3, `exporting gives three files back (${out.files.length})`);
  const pairs = out.files.map((f) => [f.path, f.body]);
  const expected = files.map((f) => [f.path, f.body]).sort();
  ok(JSON.stringify(pairs.slice().sort()) === JSON.stringify(expected),
    'the same paths and the same words, byte for byte');

  /* ── a binned note stays binned ───────────────────────────────────── */
  const { url, anon } = await site();
  const t = await token();
  /* by id from the tree this test just exported: the account has other notes
   * called beta and sub (the sweep keeps the newest sixty), and a title query
   * picked one of those — the test binned somebody else's note and read 0. */
  const idOf = (node, title) => {
    if (!node) return null;
    for (const n of (Array.isArray(node) ? node : [node])) {
      if (!n) continue;
      if (n.title === title) return n.id;
      const deeper = idOf(n.children || [], title);
      if (deeper) return deeper;
    }
    return null;
  };
  const betaId = idOf(out.tree, 'beta');
  const beta = betaId ? { id: betaId } : null;
  if (beta) {
    await fetch(`${url}/rest/v1/vn_notes?id=eq.${beta.id}`, {
      method: 'PATCH',
      headers: { apikey: anon, authorization: `Bearer ${t}`, 'content-type': 'application/json', prefer: 'return=minimal' },
      body: JSON.stringify({ deleted_at: new Date().toISOString() }),
    });
    const afterBin = await importBundle({ into: root, files });
    ok(afterBin.binned >= 1 && afterBin.created === 0,
      `a binned note is left in the bin (${afterBin.binned} skipped)`);
  } else {
    ok(false, 'the test could not find the note it made to bin');
  }

  /* ── a binned container is not a place to put notes ─────────────────
   * Its children would be invisible: the app hides a binned subtree. So the
   * branch is refused, and the files that would have gone there are counted as
   * skipped rather than quietly written somewhere nobody looks. */
  const dirId = idOf(out.tree, 'sub');
  const dirRow = dirId ? { id: dirId } : null;
  ok(!!dirRow, 'the test finds the container it made');
  await fetch(`${url}/rest/v1/vn_notes?id=eq.${dirRow.id}`, {
    method: 'PATCH',
    headers: { apikey: anon, authorization: `Bearer ${t}`, 'content-type': 'application/json', prefer: 'return=minimal' },
    body: JSON.stringify({ deleted_at: new Date().toISOString() }),
  });
  const blocked = await importBundle({ into: root, files });
  ok(blocked.created === 0 && blocked.binned >= 2,
    `a binned container blocks its branch (${blocked.created} created, ${blocked.binned} skipped)`);

  /* ── clean up: bin the whole test tree, parents after children ──────
   * Page by page: PostgREST stops at 1000 rows without saying so, and this
   * account is past that now. A cleanup that silently misses half the tree is
   * how a test account grows a permanent pile of its own leftovers. */
  const rows = [];
  for (let from = 0; ; from += 1000) {
    const page = await (await fetch(
      `${url}/rest/v1/vn_notes?select=id,title,parent_id&order=title.desc&order=id.asc&offset=${from}&limit=1000`, {
        headers: { apikey: anon, authorization: `Bearer ${t}` },
      })).json();
    rows.push(...page);
    if (page.length < 1000) break;
  }
  const byParent = new Map();
  for (const r of rows) {
    const k = r.parent_id || 'root';
    if (!byParent.has(k)) byParent.set(k, []);
    byParent.get(k).push(r);
  }
  const top = rows.find((r) => r.title === root && !r.parent_id);
  const binned = [];
  const walk = async (id) => {
    for (const child of byParent.get(id) || []) await walk(child.id);
    await fetch(`${url}/rest/v1/vn_notes?title=eq.${encodeURIComponent('')}&id=eq.${id}`, { headers: {} }).catch(() => {});
    const r = await fetch(`${url}/rest/v1/vn_notes?id=eq.${id}`, {
      method: 'PATCH',
      headers: { apikey: anon, authorization: `Bearer ${t}`, 'content-type': 'application/json', prefer: 'return=minimal' },
      body: JSON.stringify({ deleted_at: new Date().toISOString() }),
    });
    binned.push(r.status);
  };
  if (top) await walk(top.id);
  ok(binned.length >= 6 && binned.every((s) => s === 204), `the test bins the ${binned.length} notes it made`);
  /* the bulk and case trees are binned by name: they are big, and leaving them
   * would make the next run's export slower than the thing it measures */
  for (const name of [bulkRoot, 'case']) {
    const row = (await (await fetch(`${url}/rest/v1/vn_notes?select=id&title=eq.${name}&parent_id=is.null&deleted_at=is.null`, {
      headers: { apikey: anon, authorization: `Bearer ${t}` },
    })).json())[0];
    if (!row) continue;
    const all = await (await fetch(`${url}/rest/v1/vn_notes?select=id,parent_id&limit=2000`, {
      headers: { apikey: anon, authorization: `Bearer ${t}` },
    })).json();
    const kids = new Map();
    for (const r of all) { const k = r.parent_id || 'root'; if (!kids.has(k)) kids.set(k, []); kids.get(k).push(r.id); }
    const ids = [];
    const collect = (id) => { for (const c of kids.get(id) || []) collect(c); ids.push(id); };
    collect(row.id);
    for (let i = 0; i < ids.length; i += 50) {
      await fetch(`${url}/rest/v1/vn_notes?id=in.(${ids.slice(i, i + 50).join(',')})`, {
        method: 'DELETE', headers: { apikey: anon, authorization: `Bearer ${t}` },
      });
    }
  }

  ok(who.email?.endsWith('@terg.hr') === true, `and it ran as ${who.email}`);
} finally {
  rmSync(work, { recursive: true, force: true });
}

console.log(`\nbundle: ${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
