/* lib/editor.js — a rich editor with no framework and no build step.
 *
 * The specification (§3.3) refuses ProseMirror/Quill/TipTap, and it is right:
 * for one document shape they are hundreds of kilobytes and a bundler. But a
 * plain textarea is not rich either. This sits between: a contenteditable
 * surface with a small toolbar, storing plain markdown.
 *
 * Two modes:
 *
 *   WRITE  rich text. Bold, italic, headings, lists, quote, code, link.
 *          Uses document.execCommand, which is deprecated but implemented
 *          everywhere and is the only way to get this without a library.
 *   VIEW   rendered markdown.
 *
 * The storage format stays markdown. A rich editor that invents its own
 * document model would need a converter both ways and would drift; keeping
 * markdown as the source of truth means VIEW is always the truth, and a
 * failed round-trip is visible rather than silent.
 */

/* ── markdown → html for the writing surface ─────────────────────────
 * Deliberately small. This is not the renderer (that is markdown.js with
 * DOMPurify); it only needs to put an existing document on screen in a form
 * the user can edit. */

const SENTINEL = '\u0000';

const INLINE = [
  [/`([^`]+)`/g, '<code>$1</code>'],
  [/\*\*([^*]+)\*\*/g, '<strong>$1</strong>'],
  [/(^|[^*])\*([^*]+)\*/g, '$1<em>$2</em>'],
  [/~~([^~]+)~~/g, '<s>$1</s>'],
  /* A link is a decision, and it is a decision about an address: only the three
   * schemes a person means are let through. `javascript:` is text with square
   * brackets around it, not a link. The href has already been through esc(), so
   * a quote inside it cannot leave the attribute. */
  [/\[([^\]]+)\]\(([^)]+)\)/g, (m, text, href) => {
    const url = href.trim().replace(/&amp;/g, '&');
    if (!/^(https?:|mailto:)/i.test(url)) return text;
    return `<a href="${href.trim()}">${text}</a>`;
  }],
];

/* Quotes are escaped too. Without that a markdown link whose address contains a
 * quote closes `href="…"` early and everything after it becomes attributes —
 * `[x](" autofocus onfocus="alert(1)" x=")` is a note that runs code when it is
 * opened. Escaping settles it at the source, for every rule, not just links. */
function esc(s) {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
}

function inline(s) {
  let out = esc(s);
  for (const [re, rep] of INLINE) out = out.replace(re, rep);
  return out;
}

/* Converts markdown to the editable html. Code fences are replaced by a
 * placeholder block first so their contents are never touched by inline
 * rules, then restored. */
export function mdToHtml(md) {
  /* A note pasted from Windows, or imported from a zip made there, carries
   * \r\n. `split('\n')` left a \r at the end of every line, and a heading
   * `# title\r` then failed its own regex (`.` does not match \r, and `$`
   * only forgives a final \n) — so it fell through to the paragraph branch,
   * whose loop excludes lines that start like a heading and never moved `i`.
   * That is an infinite loop, and it allocated a paragraph a turn until the
   * tab ran out of memory: the two-minute freeze on opening such a note. */
  const lines = (md || '').replace(/\r\n?/g, '\n').split('\n');
  const out = [];
  const fences = [];

  let i = 0;
  while (i < lines.length) {
    const line = lines[i];

    /* ::: box — a container that holds anything; rendered recursively so the
     * inside keeps its markdown (lists, headings, emphasis) while editing */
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

    /* fenced code — held aside verbatim */
    const fence = line.match(/^```\s*([a-z]*)\s*$/i);
    if (fence) {
      const lang = fence[1] || '';
      const buf = [];
      i++;
      while (i < lines.length && !/^```\s*$/.test(lines[i])) {
        buf.push(lines[i]);
        i++;
      }
      i++; // closing fence
      const idx = fences.push({ lang, code: buf.join('\n') }) - 1;
      out.push(`<pre data-fence="${idx}"><code>${esc(buf.join('\n'))}</code></pre>`);
      continue;
    }

    /* heading */
    const h = line.match(/^(#{1,4})\s+(.*)$/);
    if (h) {
      const n = h[1].length;
      out.push(`<h${n}>${inline(h[2])}</h${n}>`);
      i++;
      continue;
    }

    /* horizontal rule */
    if (/^\s*(---|\*\*\*)\s*$/.test(line)) {
      out.push('<hr>');
      i++;
      continue;
    }

    /* blockquote (single level) */
    if (/^\s*>\s?/.test(line)) {
      const buf = [];
      while (i < lines.length && /^\s*>\s?/.test(lines[i])) {
        buf.push(lines[i].replace(/^\s*>\s?/, ''));
        i++;
      }
      out.push(`<blockquote>${buf.map(inline).join('<br>')}</blockquote>`);
      continue;
    }

    /* lists — a blank line between items does not end the list: markdown's
     * loose list is still one list (CommonMark), and splitting it into
     * separate <ol>s made every item display "1." */
    const UL = /^\s*[-*+]\s+/;
    const OL = /^\s*(\d+)[.)]\s+/;
    if (UL.test(line) || OL.test(line)) {
      const ordered = OL.test(line);
      const re = ordered ? OL : UL;
      const start = ordered ? Number(line.match(OL)[1]) : 1;
      const items = [];
      while (i < lines.length) {
        if (re.test(lines[i])) { items.push(lines[i].replace(re, '')); i++; continue; }
        if (!lines[i].trim()) {
          let j = i + 1;
          while (j < lines.length && !lines[j].trim()) j++;
          if (j < lines.length && re.test(lines[j])) { i = j; continue; }
        }
        break;
      }
      const lis = items.map((t) => `<li>${inline(t)}</li>`).join('');
      out.push(ordered ? `<ol${start !== 1 ? ` start="${start}"` : ''}>${lis}</ol>` : `<ul>${lis}</ul>`);
      continue;
    }

    /* A blank line is the separator between two blocks — htmlToMd writes it
     * and mdToHtml reads it, so it must not become a paragraph of its own
     * (that was the bug: every save multiplied the gaps).
     *
     * An empty paragraph is a different thing and needs a different mark: a
     * line holding one non-breaking space. Markdown cannot say "blank line
     * here" in any other way that is not also the separator. */
    if (/^\u00a0$/.test(line)) {
      out.push('<p><br></p>');
      i++;
      continue;
    }
    if (!line.trim()) {
      i++;
      continue;
    }

    /* paragraph: gather until a blank line or a construct */
    const buf = [];
    while (i < lines.length && lines[i].trim() &&
           !/^(#{1,4})\s/.test(lines[i]) &&
           !/^```/.test(lines[i]) &&
           !/^:::/.test(lines[i]) &&
           !/^\s*[-*+]\s+/.test(lines[i]) &&
           !/^\s*\d+[.)]\s+/.test(lines[i]) &&
           !/^\s*>\s?/.test(lines[i]) &&
           !/^\s*(---|\*\*\*)\s*$/.test(lines[i])) {
      buf.push(lines[i]);
      i++;
    }
    /* Belt as well as braces: whatever a future block rule forgets to advance,
     * the loop must still make progress. A line that no branch consumed is
     * emitted as a plain paragraph and `i` moves on. */
    if (!buf.length) {
      out.push(`<p>${inline(line)}</p>`);
      i++;
      continue;
    }
    out.push(`<p>${buf.map(inline).join('<br>')}</p>`);
  }

  let html = out.join('');
  /* restore fences as placeholders the toolbar understands */
  html = html.replace(/<pre data-fence="(\d+)"><code>([\s\S]*?)<\/code><\/pre>/g,
    (_, idx, code) => {
      const f = fences[Number(idx)];
      const label = f.lang || 'code';
      return `<div class="blk-code" data-lang="${esc(f.lang)}" contenteditable="false">` +
        `<span class="blk-label">${esc(label)}</span>` +
        `<button class="blk-act" type="button" data-act="uncode" title="turn this back into ordinary text">text</button>` +
        `<pre>${code}</pre></div>`;
    });

  return html || '<p><br></p>';
}

/* ── html → markdown, for saving ─────────────────────────────────────
 * Walks the editable DOM. Anything it does not recognise is emitted as its
 * text, so no content can be lost silently — it may lose formatting, which
 * is visible, but not words.
 */
export function htmlToMd(root) {
  /* What counts as a block here: anything that must start its own line in
   * markdown. Used to tell an inline run from a block a container is holding
   * (see the paragraph branch below). */
  const BLOCK = /^(p|div|ul|ol|li|h[1-6]|blockquote|pre|hr|section|table)$/;
  const isBlock = (n) => n.nodeType === 1 && (
    BLOCK.test(n.tagName.toLowerCase())
    || n.classList?.contains('blk-box') || n.classList?.contains('blk-code'));

  /* Markdown's emphasis wraps a word, not the space beside it: `** text**` is
   * literal asterisks in every renderer. The DOM keeps a word-boundary space
   * inside <strong> after a toolbar click, so the space moves back outside. */
  const wrap = (inner, mark) => {
    const m = /^(\s*)([\s\S]*?)(\s*)$/.exec(inner);
    if (!m || !m[2]) return inner;
    return m[1] + mark + m[2] + mark + m[3];
  };

  const walkNodes = (nodes) => {
    let s = '';
    for (const child of nodes) {
      if (child.nodeType === 3) { s += child.nodeValue.replace(/\u00a0/g, ' '); continue; }
      if (child.nodeType !== 1) continue;
      const tag = child.tagName.toLowerCase();
      const inner = walkNodes(child.childNodes);
      switch (tag) {
        case 'strong': case 'b': s += wrap(inner, '**'); break;
        case 'em': case 'i': s += wrap(inner, '*'); break;
        case 's': case 'del': case 'strike': s += wrap(inner, '~~'); break;
        case 'code': s += inner ? '`' + inner + '`' : ''; break;
        case 'a': s += `[${inner}](${child.getAttribute('href') || ''})`; break;
        case 'br': s += '\n'; break;
        case 'img': break;
        default: s += inner;
      }
    }
    return s;
  };

  /* one node → its markdown blocks (an array, because a container can hold
   * several: a paragraph holding a list is a paragraph and a list) */
  const one = (node) => {
    if (node.nodeType === 3) {
      const t = node.nodeValue.trim();
      return t ? [t] : [];
    }
    if (node.nodeType !== 1) return [];

    const tag = node.tagName.toLowerCase();

    if (node.classList?.contains('blk-code')) {
      const lang = node.dataset.lang || '';
      const code = node.querySelector('pre')?.textContent ?? '';
      return ['```' + lang + '\n' + code.replace(/\n$/, '') + '\n```'];
    }

    if (/^h[1-6]$/.test(tag)) {
      const n = Math.min(Number(tag[1]), 4);
      return ['#'.repeat(n) + ' ' + walkNodes(node.childNodes).trim()];
    }

    if (tag === 'hr') return ['---'];

    if (tag === 'blockquote') {
      const body = walkNodes(node.childNodes).trim().split('\n');
      return [body.map((l) => '> ' + l).join('\n')];
    }

    if (tag === 'ul' || tag === 'ol') {
      const items = [...node.querySelectorAll(':scope > li')];
      const start = tag === 'ol' ? (Number(node.getAttribute('start')) || 1) : 1;
      const lines = items.map((li, idx) => {
        const t = walkNodes(li.childNodes).trim();
        return (tag === 'ol' ? `${start + idx}. ` : '- ') + t;
      });
      return [lines.join('\n')];
    }

    if (tag === 'pre') {
      const code = node.textContent.replace(/\n$/, '');
      return ['```\n' + code + '\n```'];
    }

    /* anything boxed stays boxed */
    if (node.classList?.contains('blk-box')) {
      const inner = blocks(node).join('\n\n').trim();
      return ['::: box\n' + inner + '\n:::'];
    }

    /* A contenteditable paragraph can end up holding a block: the toolbar's
     * bullet button on a paragraph line leaves a <ul> inside the <p> in some
     * browsers. Walking that as one run of inline text lost the bullets and
     * ran the items together ("alphabeta"). So the container is split: inline
     * runs become paragraphs, block children are converted as blocks. */
    if ([...node.children].some(isBlock)) {
      const parts = [];
      let run = [];
      const flush = () => {
        if (!run.length) return;
        const t = walkNodes(run).trim();
        if (t) parts.push(t);
        run = [];
      };
      for (const child of node.childNodes) {
        if (isBlock(child)) { flush(); parts.push(...one(child)); } else run.push(child);
      }
      flush();
      return parts;
    }

    /* paragraph or stray div — an empty one is a blank line, kept as a line
     * holding a single non-breaking space (see mdToHtml) */
    const t = walkNodes(node.childNodes).trim();
    return [t || '\u00a0'];
  };

  /* No "\n{3,} → \n\n" here: that rule was the bug that ate the blank lines.
   * Every block is separated by one blank line, and an empty paragraph is a
   * block of its own, so a run of them is a run of blank lines. */
  const blocks = (n) => {
    const parts = [];
    for (const child of n.childNodes) parts.push(...one(child));
    return parts;
  };

  return blocks(root).join('\n\n').replace(/^\n+/, '').replace(/\n+$/, '') + '\n';
}

/* Wraps the selection in a box, or unwraps a box the caret already sits in. */
export function wrapInBox(root) {
  const sel = document.getSelection();
  if (!sel || !sel.rangeCount) return false;
  const range = sel.getRangeAt(0);
  if (!root.contains(range.commonAncestorContainer)) return false;

  const start = sel.anchorNode?.nodeType === 1
    ? sel.anchorNode
    : sel.anchorNode?.parentElement;
  const open = start?.closest?.('.blk-box');

  /* the box the caret is in — take it apart again */
  if (open && root.contains(open)) {
    const parent = open.parentNode;
    while (open.firstChild) parent.insertBefore(open.firstChild, open);
    open.remove();
    return true;
  }

  const box = document.createElement('div');
  box.className = 'blk-box';

  if (!range.collapsed) {
    box.append(range.extractContents());
  } else {
    /* a bare caret: lift its whole block in, so the box is not born empty */
    let block = range.commonAncestorContainer;
    while (block && block !== root && block.parentNode !== root) block = block.parentNode;
    if (block && block !== root && block.nodeType === 1) {
      block.replaceWith(box);
      box.append(block);
    } else {
      box.innerHTML = '<p><br></p>';
    }
  }

  if (!box.parentNode) range.insertNode(box);

  const after = document.createRange();
  after.selectNodeContents(box.lastElementChild || box);
  after.collapse(false);
  sel.removeAllRanges();
  sel.addRange(after);
  return true;
}
