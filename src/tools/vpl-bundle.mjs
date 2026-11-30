#!/usr/bin/env node
/* vpl-bundle — a folder of markdown into the notes, and back out again.
 *
 *   node src/tools/vpl-bundle.mjs import docs.zip                 # at the top level
 *   node src/tools/vpl-bundle.mjs import docs.zip --into "TERG"   # below a note
 *   node src/tools/vpl-bundle.mjs export --out terg-docs.zip      # the whole tree
 *   node src/tools/vpl-bundle.mjs export --from "TERG" --out terg.zip
 *   node src/tools/vpl-bundle.mjs paths                            # what a bundle would contain
 *
 * A bundle is a folder of `.md` files. One file is one note; the file name without
 * its extension is the title; a directory is a container note, so the shape of the
 * folder is the shape of the tree and an export from the same note gives the same
 * folder back.
 *
 * Only `.md` travels, in both directions. Re-running an import updates notes with
 * the same title under the same parent and leaves a binned note in the bin.
 *
 * Who it runs as: the person with a token — env `VPL_EMAIL`/`VPL_PASS`, or the
 * session `vpl-notes` already cached in ~/.config/vpl/api-token.json. There is no
 * service key here and nothing to configure beyond the project URL and its
 * publishable key.
 */
import { readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { unzip, zip, zipFromDir, importBundle, exportTree } from './bundle.mjs';

const [cmd, ...rest] = process.argv.slice(2);
const arg = (name, fallback = '') => {
  const i = rest.indexOf(`--${name}`);
  return i >= 0 ? rest[i + 1] : fallback;
};
const positional = rest.filter((a, i) => !a.startsWith('--') && !rest[i - 1]?.startsWith('--'));

const usage = `vpl-bundle — markdown in, a tree of notes out

  import <file.zip | folder>  [--into <note id|title>]   one note per .md file
  export [--from <note id|title>] [--out <file.zip>]     the same folder back
  paths  [--from <note id|title>]                        list what would travel

  --into / --from take a note id or a title (case does not matter); omit them to
  work at the top level. export without --out prints the file list only.
`;

const die = (m) => { console.error('vpl-bundle: ' + m); process.exit(2); };

try {
  if (cmd === 'import') {
    const source = positional[0];
    if (!source) die(usage);
    const files = source.endsWith('.zip')
      ? unzip(readFileSync(source))
      : zipFromDir(source);
    if (!files.length) die(`nothing to import: ${source} holds no .md file`);
    const report = await importBundle({ into: arg('into'), files });
    console.log(`imported ${files.length} file(s) ${report.into ? `below "${report.into.title}"` : 'at the top level'}`);
    console.log(`  ${report.created} created (${report.dirs} of them containers)`);
    console.log(`  ${report.updated} updated, ${report.unchanged} unchanged`);
    if (report.binned) console.log(`  ${report.binned} skipped: in the bin, and an import does not resurrect`);
  } else if (cmd === 'export') {
    const { files } = await exportTree({ from: arg('from') });
    if (!files.length) die('nothing to export: that note has no notes under it');
    const out = arg('out');
    if (out) {
      writeFileSync(out, zip(files));
      console.log(`wrote ${out}: ${files.length} file(s), ${(readFileSync(out).length / 1024).toFixed(1)} KB`);
    }
    for (const f of files) console.log(`  ${f.path}  (${f.body.length} chars)`);
  } else if (cmd === 'paths') {
    const { files } = await exportTree({ from: arg('from') });
    for (const f of files) console.log(f.path);
    console.log(`${files.length} file(s)`);
  } else {
    console.log(usage);
    process.exit(cmd ? 2 : 0);
  }
} catch (e) {
  die(e.message);
}
