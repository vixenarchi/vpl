/* The mapping between a folder of markdown and a tree of notes — in one place,
 * because it is used at both ends: by the command-line bundle tool on this
 * machine, and by the `/bundle` route that does the same thing for somebody who
 * only has a token. The names below are the whole contract.
 *
 *   a directory          → a note with children (a container)
 *   a `.md` file         → a note, titled with the file name minus its extension
 *   the root of a bundle → the note you import into, or the top level
 *
 * Anything that is not `.md` never travels. A path is used only to place a note;
 * it is not stored, so renaming a note renames its file and nothing breaks.
 */

/** Nothing on disk may carry a name that is not a file name: / \ : * ? " < > | */
export const safeName = (s) =>
  String(s || '')
    .replace(/[/\\:*?"<>|]+/g, '-')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 120) || 'untitled';

export const cleanPath = (p) =>
  String(p || '')
    .replace(/\\/g, '/')
    .split('/')
    .filter((s) => s && s !== '.' && s !== '..')
    .join('/');

/** [{ path: 'docs/api.md', body }] → [{ dirs: ['docs'], title: 'api', body }] */
export function fromFiles(files) {
  const notes = [];
  for (const f of files) {
    const segments = cleanPath(f.path).split('/').filter(Boolean);
    const file = segments.pop();
    if (!file || !/\.md$/i.test(file)) continue;
    notes.push({ dirs: segments, title: file.replace(/\.md$/i, ''), body: f.body ?? '' });
  }
  return notes;
}

/** A tree of notes → [{ path, body }], the folder a zip is made of. */
export function toFiles(tree, prefix = '') {
  const files = [];
  for (const node of tree || []) {
    const name = safeName(node.title);
    const children = node.children || [];
    if (children.length) {
      /* a container with words of its own keeps them as a file inside itself,
       * which is the only shape that survives the trip back in */
      if (node.body && node.body.trim()) files.push({ path: `${prefix}${name}/${name}.md`, body: node.body });
      files.push(...toFiles(children, `${prefix}${name}/`));
    } else {
      files.push({ path: `${prefix}${name}.md`, body: node.body || '' });
    }
  }
  return files;
}
