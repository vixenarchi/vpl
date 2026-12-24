/* vpl · vf — the tree on the left, and what is inside the open folder.
 *
 * The tree shows folders only. A file has no row here on purpose: the rail is
 * "where things are", the pane is "what is here", and a file in both would be
 * two places to click for one thing. Filtering is by name, because a name is
 * the only thing a file has.
 */

import * as db from './db.js';

const $ = (s) => document.querySelector(s);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) =>
  ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

/* ── the tree ─────────────────────────────────────────────────────── */
export function paintTree(S, el, handlers) {
  const dirs = S.showingTrash ? S.trash : S.nodes;
  /* In the bin every waiting thing is a row: a deleted file has no folder to
   * sit in, and the header counts it, so hiding it made the bin say "1 thing"
   * over an empty list and left a file's deletion effectively permanent. */
  const folders = S.showingTrash ? dirs : dirs.filter((n) => n.kind === 'dir');

  /* A search has to answer about files too, or it answers "nothing matches"
   * to the one question people ask it: "where is that file". A file is matched
   * on the name it was saved under and on the name it was given, because those
   * are the two names the person could be remembering. */
  const match = (n) => {
    if (!S.filter) return true;
    const title = String(n.title || '').toLowerCase();
    const saved = String(n.file_name || '').toLowerCase();
    return title.includes(S.filter) || saved.includes(S.filter);
  };

  el['list-items'].innerHTML = '';

  if (S.filter) {
    /* a flat result: nesting would hide the match under a folder that does not
     * match itself, which reads as "nothing found" */
    const hits = dirs.filter(match);
    for (const n of hits) {
      el['list-items'].append(n.kind === 'file'
        ? hit(n, S, handlers)
        : row(n, 0, false, false, S, handlers));
    }
  } else {
    const byParent = groupByParent(folders);
    const walk = (parentId, depth, hidden) => {
      for (const n of byParent.get(parentId) || []) {
        const hasKids = (byParent.get(n.id) || []).length > 0;
        const collapsed = S.collapsed.has(n.id);
        el['list-items'].append(row(n, depth, hasKids, hidden, S, handlers, collapsed));
        /* `hidden` means "an ancestor is collapsed", never "this one is":
         * collapsing a folder keeps the folder itself visible. */
        if (hasKids && !collapsed) walk(n.id, depth + 1, hidden);
      }
    };
    walk(null, 0, false);
  }

  el['list-empty'].hidden = el['list-items'].children.length > 0;
  const emptyText = document.getElementById('list-empty-text') || el['list-empty'];
  const emptyNew = document.getElementById('list-empty-new');
  if (!el['list-items'].children.length) {
    emptyText.textContent = S.showingTrash
      ? 'the recycle bin is empty.'
      : (S.filter ? 'nothing matches.' : 'no folders yet.');
  }
  if (emptyNew) emptyNew.hidden = S.showingTrash || !!S.filter;
  paintTrashCount(S, el);
}

function groupByParent(rows) {
  const ids = new Set(rows.map((n) => n.id));
  const by = new Map();
  for (const n of rows) {
    /* A parent that is not in this list (a grant on a folder above, a folder in
     * the bin) makes the child a root here rather than an invisible orphan. */
    const p = n.parent_id && ids.has(n.parent_id) ? n.parent_id : null;
    if (!by.has(p)) by.set(p, []);
    by.get(p).push(n);
  }
  for (const list of by.values()) {
    list.sort((a, b) => (a.position ?? 0) - (b.position ?? 0)
      || new Date(a.created_at) - new Date(b.created_at));
  }
  return by;
}

function row(n, depth, hasKids, hidden, S, handlers, collapsed) {
  const li = document.createElement('li');
  li.setAttribute('role', 'treeitem');
  if (hidden) li.hidden = true;
  if (hasKids) li.setAttribute('aria-expanded', String(!collapsed));

  const wrap = document.createElement('div');
  wrap.className = 'tree-row';
  wrap.style.paddingLeft = `calc(0.35rem + ${depth * 0.85}rem)`;

  const b = document.createElement('button');
  b.dataset.id = n.id;
  b.setAttribute('aria-current', String(S.current?.id === n.id));

  const tw = document.createElement('span');
  tw.className = hasKids ? 'twisty' : 'twisty spacer';
  tw.textContent = hasKids ? (collapsed ? '▸' : '▾') : '';
  tw.setAttribute('aria-hidden', 'true');
  if (hasKids) {
    tw.addEventListener('click', (e) => {
      e.stopPropagation();
      if (collapsed) S.collapsed.delete(n.id);
      else S.collapsed.add(n.id);
      try { localStorage.setItem('vpl.collapsed', JSON.stringify([...S.collapsed])); } catch { /* private mode */ }
      handlers.repaint();
    });
  }
  b.append(tw);

  const text = document.createElement('span');
  text.className = 'li-text';
  const t = document.createElement('span');
  t.className = 'li-title';
  t.textContent = n.title?.trim() || n.file_name?.trim() || (n.kind === 'dir' ? 'untitled folder' : 'untitled file');
  text.append(t);

  const badge = badgeFor(n, S);
  if (badge) {
    const s = document.createElement('span');
    s.className = 'share-badge';
    s.textContent = badge;
    text.append(s);
  }
  /* A node somebody shared with you cannot be binned — it is theirs. But the
   * grant addressed to you is yours to give back, or it sits in this tree for
   * ever with no way out but deleting the account. The word says which of the
   * two things happened: binned is ✕, given back is `leave`.
   *
   * Only on the row the grant actually names. A share covers the folder and
   * everything under it, so a deep file inherits access without having a grant
   * of its own: a `leave` on every inherited row would be forty buttons that all
   * do the same one thing, and each of them would claim to be about that file.
   * The offer belongs where the decision is. */
  if (!S.showingTrash && myGrantAt(n, S)) {
    const leave = document.createElement('button');
    leave.className = 'row-leave';
    leave.type = 'button';
    leave.title = 'remove it from your list — it goes to your recycle bin; it stays theirs';
    leave.setAttribute('aria-label', `remove ${n.title || n.file_name || 'it'} from your list`);
    leave.textContent = 'remove';
    leave.addEventListener('click', (e) => { e.stopPropagation(); handlers.leave(n); });
    wrap.append(leave);
  }

  b.append(text);
  /* In the bin, a row is not opened — it is either put back or thrown away.
   * Both live on the row, because the row is the thing being decided about. */
  if (S.showingTrash) {
    b.classList.add('in-bin');
    b.addEventListener('click', () => handlers.restore(n));
    const back = document.createElement('button');
    back.className = 'row-restore';
    back.type = 'button';
    back.title = n._shared ? 'put it back in your notes' : 'put it back';
    back.setAttribute('aria-label', `restore ${n.title || 'it'}`);
    back.textContent = '↺';
    back.addEventListener('click', (e) => { e.stopPropagation(); handlers.restore(n); });
    wrap.append(back);

    const gone = document.createElement('button');
    gone.className = 'row-purge';
    gone.type = 'button';
    gone.title = n._shared ? 'remove the link for good — it stays theirs' : 'delete it for good';
    gone.setAttribute('aria-label', n._shared
      ? `remove the link to ${n.title || 'it'} for good`
      : `delete ${n.title || 'it'} for good`);
    gone.textContent = '✕';
    gone.addEventListener('click', (e) => { e.stopPropagation(); handlers.purge(n); });
    wrap.append(gone);
  } else {
    b.addEventListener('click', () => handlers.open(n.id));
  }
  wrap.append(b);
  li.append(wrap);
  return li;
}

/* A file found by search. It is not a tree row and it does not pretend to be:
 * it says where it lives, because "found" is only useful if you can also see
 * which folder to open. Clicking it opens that folder rather than downloading,
 * since the next thing a person does after finding a name is look at it. */
function hit(n, S, handlers) {
  const li = document.createElement('li');
  li.className = 'tree-hit';
  li.dataset.id = n.id;
  li.dataset.kind = 'file';

  const wrap = document.createElement('div');
  wrap.className = 'tree-row hit-row';
  wrap.style.paddingLeft = 'calc(0.35rem + 0.85rem)';

  const b = document.createElement('button');
  b.type = 'button';
  b.dataset.id = n.id;

  const icon = document.createElement('span');
  icon.className = 'twisty';
  icon.textContent = iconFor(n);
  icon.setAttribute('aria-hidden', 'true');
  b.append(icon);

  const text = document.createElement('span');
  text.className = 'li-text';
  const t = document.createElement('span');
  t.className = 'li-title';
  t.textContent = n.title?.trim() || n.file_name || 'untitled';
  text.append(t);
  const where = document.createElement('span');
  where.className = 'li-where';
  where.textContent = pathOf(S, n.parent_id) || 'in the top';
  text.append(where);
  b.append(text);

  b.addEventListener('click', () => handlers.open(n.parent_id || null));
  wrap.append(b);

  const dl = document.createElement('button');
  dl.className = 'row-dl';
  dl.type = 'button';
  dl.title = 'download';
  dl.setAttribute('aria-label', `download ${n.file_name || n.title}`);
  dl.textContent = '↓';
  dl.addEventListener('click', (e) => { e.stopPropagation(); handlers.download(n); });
  wrap.append(dl);

  const read = document.createElement('button');
  read.className = 'row-dl';
  read.type = 'button';
  read.title = 'ask what is in it';
  read.setAttribute('aria-label', `ask about ${n.file_name || n.title}`);
  read.textContent = '✎';
  read.addEventListener('click', (e) => { e.stopPropagation(); handlers.read(n); });
  wrap.append(read);

  li.append(wrap);
  return li;
}

/* The grant, addressed to my own address, on this exact node. Null for a row
 * that only inherits access from above it — which is every row under a share. */
function myGrantAt(n, S) {
  const me = (S.me?.email || '').toLowerCase();
  if (!me) return null;
  return S.shares.find((s) => s.node_id === n.id && s.email
    && s.email.toLowerCase() === me) || null;
}

function badgeFor(n, S) {
  if (n.user_id !== (S.me?.id || null)) return 'shared';
  const mine = S.shares.filter((s) => s.node_id === n.id && s.owner_id === n.user_id);
  if (mine.some((s) => s.code)) return 'link';
  if (mine.length) return 'shared';
  return '';
}

function paintTrashCount(S, el) {
  const n = S.trash.length;
  /* the pane itself says it is the bin, not only the button: a tint down the
   * edge and the banner, the same signal the other apps give */
  el.list.classList.toggle('trash-mode', S.showingTrash);
  el['bin-count'].textContent = n ? String(n) : '';
  el['trash-banner'].hidden = !S.showingTrash;
  if (S.showingTrash) {
    el['trash-banner-note'].textContent = n
      ? `${n} thing${n === 1 ? '' : 's'} — restore it, or delete it for good`
      : 'nothing in it';
  }
  el['btn-bin-empty'].hidden = !(S.showingTrash && n);
  el['btn-bin'].setAttribute('aria-pressed', String(S.showingTrash));
}

/* ── what is inside the open folder ───────────────────────────────── */
export function childrenOf(S, id) {
  return S.nodes
    .filter((n) => (n.parent_id || null) === (id || null))
    .sort((a, b) => {
      /* a folder before a file, then by name: the same order twice means the
       * list does not reshuffle under the cursor when something is uploaded */
      if (a.kind !== b.kind) return a.kind === 'dir' ? -1 : 1;
      return (a.title || '').localeCompare(b.title || '', undefined, { sensitivity: 'base' });
    });
}

export function paintDir(S, el, handlers) {
  const cur = S.current;
  if (!cur) return;

  const kids = childrenOf(S, cur.id);
  el['dir-items'].innerHTML = '';
  el['dir-empty'].hidden = kids.length > 0;

  for (const n of kids) el['dir-items'].append(dirRow(n, S, handlers));

  const files = kids.filter((n) => n.kind === 'file');
  const bytes = files.reduce((s, n) => s + (Number(n.file_size) || 0), 0);
  el['dir-count'].textContent = kids.length
    ? `${kids.length} item${kids.length === 1 ? '' : 's'} · ${fmtSize(bytes)}`
    : '';

  const canEdit = S.current.user_id === S.me?.id || inheritedEdit(S, S.current.id);
  el['btn-upload'].hidden = !canEdit;
  el['btn-subdir'].hidden = !canEdit;
  el['btn-del'].hidden = !canEdit;
  el['btn-share'].hidden = S.current.user_id !== S.me?.id;
  el['dir-title'].readOnly = !canEdit;

  if (document.activeElement !== el['dir-title']) {
    el['dir-title'].value = cur.title || '';
    el['dir-title'].placeholder = 'untitled folder';
  }
  el['dir-path'].textContent = pathOf(S, cur.id);
}

function inheritedEdit(S, id) {
  const byId = new Map(S.nodes.map((n) => [n.id, n]));
  let at = byId.get(id) || null;
  let depth = 0;
  while (at && depth < 64) {
    const g = S.shares.find((s) => s.node_id === at.id && s.email);
    if (g) return g.role === 'edit';
    at = at.parent_id ? byId.get(at.parent_id) : null;
    depth++;
  }
  return false;
}

export function pathOf(S, id) {
  const byId = new Map(S.nodes.map((n) => [n.id, n]));
  const parts = [];
  let at = byId.get(id) || null;
  let depth = 0;
  while (at && depth < 64) {
    parts.unshift(at.title?.trim() || 'untitled');
    at = at.parent_id ? byId.get(at.parent_id) : null;
    depth++;
  }
  return parts.join(' / ');
}

export function fmtSize(bytes) {
  const n = Number(bytes) || 0;
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(n < 10240 ? 1 : 0)} KB`;
  return `${(n / 1024 / 1024).toFixed(1)} MB`;
}

function dirRow(n, S, handlers) {
  const li = document.createElement('li');
  li.className = 'item';
  li.dataset.id = n.id;
  li.dataset.kind = n.kind;

  const icon = document.createElement('span');
  icon.className = 'item-icon';
  icon.textContent = n.kind === 'dir' ? '▸' : iconFor(n);
  icon.setAttribute('aria-hidden', 'true');

  const name = document.createElement('button');
  name.className = 'item-name';
  name.type = 'button';
  name.textContent = n.title?.trim() || n.file_name || 'untitled';
  name.title = n.kind === 'dir' ? 'open this folder' : 'open a preview';
  name.addEventListener('click', () => {
    if (n.kind === 'dir') handlers.open(n.id);
    else handlers.preview(n);
  });

  const meta = document.createElement('span');
  meta.className = 'item-meta';
  meta.textContent = n.kind === 'file' ? fmtSize(n.file_size) : 'folder';

  const tools = document.createElement('span');
  tools.className = 'item-tools';

  if (n.kind === 'file') {
    /* Asking about a file is a different verb from saving it, so it is a
     * different button: ↓ takes the bytes, ✎ asks what is in them. */
    const read = document.createElement('button');
    read.className = 'dl read';
    read.type = 'button';
    read.title = 'ask what is in it';
    read.setAttribute('aria-label', `ask about ${n.file_name || n.title}`);
    read.textContent = '✎';
    read.addEventListener('click', () => handlers.read(n));
    tools.append(read);

    const link = document.createElement('button');
    link.className = 'dl link';
    link.type = 'button';
    link.title = 'copy a link to this file (lasts one hour)';
    link.setAttribute('aria-label', `copy a link to ${n.file_name || n.title}`);
    link.textContent = 'link';
    link.addEventListener('click', () => handlers.link(n));
    tools.append(link);

    const dl = document.createElement('button');
    dl.className = 'dl';
    dl.type = 'button';
    dl.title = 'download';
    dl.setAttribute('aria-label', `download ${n.file_name || n.title}`);
    dl.textContent = '↓';
    dl.addEventListener('click', () => handlers.download(n));
    tools.append(dl);
  } else {
    const open = document.createElement('button');
    open.className = 'dl';
    open.type = 'button';
    open.title = 'open';
    open.setAttribute('aria-label', `open ${n.title}`);
    open.textContent = '↗';
    open.addEventListener('click', () => handlers.open(n.id));
    tools.append(open);
  }

  const canEdit = n.user_id === S.me?.id || inheritedEdit(S, n.id);
  if (canEdit) {
    const del = document.createElement('button');
    del.className = 'del';
    del.type = 'button';
    del.title = 'move to the recycle bin';
    del.setAttribute('aria-label', `delete ${n.title || n.file_name}`);
    del.textContent = '✕';
    del.addEventListener('click', () => handlers.bin(n));
    tools.append(del);
  }

  li.append(icon, name, meta, tools);
  return li;
}

/* A glyph per kind, so a folder of mixed files can be read at a glance without
 * anyone having to open one. Nothing here downloads, renders or inspects the
 * bytes: the extension is the whole hint there is. */
function iconFor(n) {
  const name = String(n.file_name || n.title || '').toLowerCase();
  const mime = String(n.file_mime || '');
  if (/\.(zip|rar|7z|tar|gz)$/.test(name) || /zip|compressed/.test(mime)) return '🗜';
  if (/\.pdf$/.test(name) || mime === 'application/pdf') return '▤';
  if (/\.(png|jpe?g|gif|webp|svg|bmp)$/.test(name) || mime.startsWith('image/')) return '▧';
  if (/\.(doc|docx|odt|rtf)$/.test(name)) return '▥';
  if (/\.(xls|xlsx|ods|csv)$/.test(name)) return '▦';
  if (/\.(txt|md|markdown|log)$/.test(name) || mime.startsWith('text/')) return '▢';
  return '▩';
}
