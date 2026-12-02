/* markdown, as much of it as a note needs.
 *
 * The reader shows a note exactly as its writer left it, so this is the smallest
 * renderer that keeps a note readable: headings, emphasis, inline code, fenced
 * code, lists, quotes, rules, links, tables and paragraphs. Everything is escaped first
 * and the markup is built from the escaped text, so a note cannot inject a tag —
 * a shared link is a capability, and a capability is not a licence to run script
 * on the page that displays it.
 */

const esc = (s) => s
  .replace(/&/g, '&amp;')
  .replace(/</g, '&lt;')
  .replace(/>/g, '&gt;')
  .replace(/"/g, '&quot;');

/* A link inside a shared note: http(s) only, and never a `javascript:` one. */
function safeHref(href) {
  const h = href.trim();
  return /^https?:\/\//i.test(h) || /^mailto:/i.test(h) ? h : null;
}

function inline(text) {
  let s = esc(text);
  s = s.replace(/`([^`]+)`/g, '<code>$1</code>');
  s = s.replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>');
  s = s.replace(/(^|[\s(])\*([^*\n]+)\*/g, '$1<em>$2</em>');
  s = s.replace(/\[([^\]]+)\]\(([^)\s]+)\)/g, (whole, label, href) => {
    const url = safeHref(href);
    return url ? `<a href="${url}" rel="noopener noreferrer">${label}</a>` : label;
  });
  return s;
}

export function md(source) {
  const lines = String(source || '').replace(/\r\n?/g, '\n').split('\n');
  const out = [];
  let para = [];
  let list = null;          // 'ul' | 'ol' | null
  let quote = [];
  let fence = null;         // array of code lines while inside ```

  const flushPara = () => {
    if (para.length) { out.push(`<p>${inline(para.join(' '))}</p>`); para = []; }
  };
  const flushList = () => {
    if (list) { out.push(`</${list}>`); list = null; }
  };
  const flushQuote = () => {
    if (quote.length) { out.push(`<blockquote>${inline(quote.join(' '))}</blockquote>`); quote = []; }
  };
  const flushAll = () => { flushPara(); flushList(); flushQuote(); };

  for (let i = 0; i < lines.length; i++) {
    const raw = lines[i];
    const line = raw.replace(/\s+$/, '');

    if (fence) {
      if (/^```/.test(line)) { out.push(`<pre><code>${esc(fence.join('\n'))}</code></pre>`); fence = null; }
      else fence.push(raw);
      continue;
    }
    if (/^```/.test(line)) { flushAll(); fence = []; continue; }

    if (!line.trim()) { flushAll(); continue; }

    /* A pipe table. It is the one block a document written for other people
     * almost always has, and a renderer without it shows a wall of pipes — which
     * is what a shared plan looked like before this. The separator line decides
     * that it is a table at all, so a lone pipe in prose stays prose. */
    if (/^\s*\|/.test(line) && /^\s*\|?[\s:-]*-[\s:|-]*\|\s*$/.test(lines[i + 1] || '')) {
      flushAll();
      const cells = (l) => l.replace(/^\s*\|/, '').replace(/\|\s*$/, '').split('|').map((c) => c.trim());
      const head = cells(line);
      const rows = [];
      let j = i + 2;
      while (j < lines.length && /^\s*\|/.test(lines[j])) { rows.push(cells(lines[j])); j++; }
      const th = head.map((c) => `<th>${inline(c)}</th>`).join('');
      const tb = rows.map((r) => `<tr>${r.map((c) => `<td>${inline(c)}</td>`).join('')}</tr>`).join('');
      out.push(`<table><thead><tr>${th}</tr></thead><tbody>${tb}</tbody></table>`);
      i = j - 1;
      continue;
    }

    const h = line.match(/^(#{1,4})\s+(.*)$/);
    if (h) { flushAll(); out.push(`<h${h[1].length}>${inline(h[2])}</h${h[1].length}>`); continue; }

    if (/^(---+|\*\*\*+)$/.test(line.trim())) { flushAll(); out.push('<hr>'); continue; }

    const q = line.match(/^>\s?(.*)$/);
    if (q) { flushPara(); flushList(); quote.push(q[1]); continue; }

    const ul = line.match(/^\s*[-*]\s+(.*)$/);
    const ol = line.match(/^\s*\d+[.)]\s+(.*)$/);
    if (ul || ol) {
      flushPara(); flushQuote();
      const want = ul ? 'ul' : 'ol';
      if (list !== want) { flushList(); out.push(`<${want}>`); list = want; }
      out.push(`<li>${inline((ul || ol)[1])}</li>`);
      continue;
    }

    flushList(); flushQuote();
    para.push(line.trim());
  }
  if (fence) out.push(`<pre><code>${esc(fence.join('\n'))}</code></pre>`);
  flushAll();
  return out.join('\n');
}

/* A one-line summary for a list: the first paragraph that is not a heading. */
export function summary(source, limit = 220) {
  const line = String(source || '')
    .replace(/\r\n?/g, '\n')
    .split('\n')
    .map((l) => l.trim())
    .find((l) => l && !/^#{1,6}\s/.test(l) && !/^[-*>]/.test(l) && !/^```/.test(l)) || '';
  const text = line.replace(/\*\*?|`|\[|\]\([^)]*\)/g, '');
  return text.length > limit ? text.slice(0, limit - 1).trimEnd() + '…' : text;
}
