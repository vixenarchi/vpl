/* vn's shared link — markdown to HTML for the server-rendered page.
 *
 * The app renders notes in the browser with marked + DOMPurify (lib/markdown.js).
 * A shared document has to be readable before any script runs — by a crawler,
 * by curl, by an agent — so the edge needs a renderer of its own. It is safe by
 * construction: every text is escaped first, raw HTML never passes through, and
 * only http(s)/mailto links become anchors. Deliberately small: the blocks a
 * note is made of, not a CommonMark implementation.
 */

export function esc(s) {
  return String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
}

const INLINE = [
  [/`([^`]+)`/g, '<code>$1</code>'],
  [/\*\*([^*]+)\*\*/g, '<strong>$1</strong>'],
  [/(^|[^*])\*([^*]+)\*/g, '$1<em>$2</em>'],
  [/~~([^~]+)~~/g, '<s>$1</s>'],
  [/\[([^\]]+)\]\(([^)]+)\)/g, (m, text, href) => {
    const url = href.trim().replace(/&amp;/g, '&');
    if (!/^(https?:|mailto:)/i.test(url)) return text;
    return `<a href="${href.trim()}">${text}</a>`;
  }],
];

function inline(s) {
  let out = esc(s);
  for (const [re, rep] of INLINE) out = out.replace(re, rep);
  return out;
}

const ITEM = /^(\s*)([-*+]|\d+[.)])\s+(.*)$/;
const TABLE_SEP = /^\s*\|?\s*:?-{2,}:?\s*(\|\s*:?-{2,}:?\s*)+\|?\s*$/;

const isTableStart = (lines, i) => /\|/.test(lines[i]) && i + 1 < lines.length && TABLE_SEP.test(lines[i + 1]);

function cellsOf(line) {
  return line.trim().replace(/^\|/, '').replace(/\|$/, '').split('|').map((c) => inline(c.trim()));
}

function drawTable(lines, i) {
  const head = cellsOf(lines[i]);
  const rows = [];
  i += 2;
  while (i < lines.length && lines[i].trim() && /\|/.test(lines[i])) rows.push(cellsOf(lines[i++]));
  const html = '<table><thead><tr>' + head.map((c) => `<th>${c}</th>`).join('') + '</tr></thead>'
    + '<tbody>' + rows.map((r) => '<tr>' + r.map((c) => `<td>${c}</td>`).join('') + '</tr>').join('') + '</tbody></table>';
  return { html, next: i };
}

/* lists by indentation: a nested item belongs to the item above it */
function drawList(lines, start) {
  const flat = [];
  let i = start;
  while (i < lines.length) {
    const m = lines[i].match(ITEM);
    if (!m) break;
    flat.push({ indent: m[1].replace(/\t/g, '  ').length, ordered: /\d/.test(m[2]), text: m[3] });
    i++;
  }
  const roots = [];
  const stack = [];
  for (const it of flat) {
    const node = { ...it, children: [] };
    while (stack.length && it.indent <= stack[stack.length - 1].indent) stack.pop();
    if (stack.length) stack[stack.length - 1].node.children.push(node);
    else roots.push(node);
    stack.push({ indent: it.indent, node });
  }
  const draw = (nodes) => {
    let out = '';
    let idx = 0;
    while (idx < nodes.length) {
      const ord = nodes[idx].ordered;
      const grp = [];
      while (idx < nodes.length && nodes[idx].ordered === ord) grp.push(nodes[idx++]);
      out += ord ? '<ol>' : '<ul>';
      for (const n of grp) out += `<li>${inline(n.text)}${n.children.length ? draw(n.children) : ''}</li>`;
      out += ord ? '</ol>' : '</ul>';
    }
    return out;
  };
  return { html: draw(roots), next: i };
}

export function mdToHtml(md) {
  const lines = String(md ?? '').replace(/\r\n?/g, '\n').split('\n');
  const out = [];
  let i = 0;
  while (i < lines.length) {
    const line = lines[i];

    if (/^:::\s*(box|note)\s*$/i.test(line)) {
      let depth = 1;
      const buf = [];
      i++;
      for (; i < lines.length; i++) {
        if (/^:::\s*(box|note)\s*$/i.test(lines[i])) depth++;
        else if (/^:::\s*$/.test(lines[i])) {
          if (--depth === 0) { i++; break; }
        }
        buf.push(lines[i]);
      }
      out.push(`<div class="blk-box">${mdToHtml(buf.join('\n'))}</div>`);
      continue;
    }

    const fence = line.match(/^```\s*([a-z0-9+-]*)\s*$/i);
    if (fence) {
      const buf = [];
      i++;
      while (i < lines.length && !/^```\s*$/.test(lines[i])) buf.push(lines[i++]);
      i++;
      out.push(`<pre><code>${esc(buf.join('\n'))}</code></pre>`);
      continue;
    }

    const h = line.match(/^(#{1,4})\s+(.*)$/);
    if (h) {
      const n = h[1].length;
      out.push(`<h${n}>${inline(h[2])}</h${n}>`);
      i++;
      continue;
    }

    if (/^\s*(---|\*\*\*)\s*$/.test(line)) {
      out.push('<hr>');
      i++;
      continue;
    }

    if (/^\s*>\s?/.test(line)) {
      const buf = [];
      while (i < lines.length && /^\s*>\s?/.test(lines[i])) buf.push(lines[i++].replace(/^\s*>\s?/, ''));
      out.push(`<blockquote>${buf.map(inline).join('<br>')}</blockquote>`);
      continue;
    }

    if (isTableStart(lines, i)) {
      const { html, next } = drawTable(lines, i);
      out.push(html);
      i = next;
      continue;
    }

    if (ITEM.test(line)) {
      const { html, next } = drawList(lines, i);
      out.push(html);
      i = next;
      continue;
    }

    if (/^\u00a0$/.test(line)) {
      out.push('<p><br></p>');
      i++;
      continue;
    }
    if (!line.trim()) {
      i++;
      continue;
    }

    const buf = [];
    while (i < lines.length && lines[i].trim()
           && !/^(#{1,4})\s/.test(lines[i])
           && !/^```/.test(lines[i])
           && !/^:::/.test(lines[i])
           && !ITEM.test(lines[i])
           && !/^\s*>\s?/.test(lines[i])
           && !/^\s*(---|\*\*\*)\s*$/.test(lines[i])
           && !isTableStart(lines, i)) {
      buf.push(lines[i++]);
    }
    if (!buf.length) {
      out.push(`<p>${inline(line)}</p>`);
      i++;
      continue;
    }
    out.push(`<p>${buf.map(inline).join('<br>')}</p>`);
  }
  return out.join('\n');
}

/* one plain sentence for og:description, from markdown */
export function hint(md, max = 160) {
  const s = String(md ?? '')
    .replace(/```[\s\S]*?```/g, ' ')
    .replace(/!\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
    .replace(/[#>*_`~|-]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  return s.length > max ? s.slice(0, max - 1).trimEnd() + '…' : s;
}
