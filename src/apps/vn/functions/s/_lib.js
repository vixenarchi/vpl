/* vn's shared note as a document — what the route and its two renderers share.
 *
 * A public link used to be a fragment (`/#/s/<code>`): the text only existed
 * after JavaScript ran, so an agent given the link could read the page shell and
 * nothing else. Now the same link is `https://vn.terg.hr/s/<code>` and the edge
 * answers with the document — HTML for a browser or a crawler, `text/markdown`
 * for whoever asks for it, and a real 404 when the link is not live.
 *
 * The anon key is public by design (it ships to every browser in
 * config.local.js); the lock is the RPC: `vn_link_info` and `vn_read_share`
 * answer for exactly one code and never list codes. Read-only, GET/HEAD only.
 *
 * A file starting with `_` is not a route in Pages Functions.
 */
import { esc, mdToHtml, hint } from './_md.js';

export const config = (env) => ({
  url: env?.VPL_SUPABASE_URL || '',
  anon: env?.VPL_SUPABASE_ANON || '',
});

export const NOT_CONFIGURED = () => new Response(
  'this deployment has no project: set VPL_SUPABASE_URL and VPL_SUPABASE_ANON\n',
  { status: 500, headers: { 'content-type': 'text/plain; charset=utf-8', 'cache-control': 'no-store' } },
);

export const BAD_GATEWAY = () => new Response(
  'could not read this share right now.\n',
  { status: 502, headers: { 'content-type': 'text/plain; charset=utf-8', 'cache-control': 'no-store' } },
);

export async function rpc(name, args, cfg) {
  const res = await fetch(`${cfg.url}/rest/v1/rpc/${name}`, {
    method: 'POST',
    headers: {
      apikey: cfg.anon,
      authorization: `Bearer ${cfg.anon}`,
      'content-type': 'application/json',
    },
    body: JSON.stringify(args),
  });
  if (!res.ok) throw new Error(`rpc ${name}: ${res.status}`);
  return res.json();
}

/* No inline script at all: the page is a document, not an app. The one script
 * is the shell's saved-theme reader from our own origin. */
const DOC_CSP = "default-src 'none'; script-src 'self'; style-src 'self' 'unsafe-inline'; "
  + "img-src 'self' data:; base-uri 'none'; form-action 'none'; frame-ancestors 'none'";

export const HTML_HEADERS = {
  'content-type': 'text/html; charset=utf-8',
  'cache-control': 'public, max-age=60',
  vary: 'Accept',
  'content-security-policy': DOC_CSP,
  'x-content-type-options': 'nosniff',
  'x-frame-options': 'DENY',
  'referrer-policy': 'no-referrer',
};

export const MD_HEADERS = {
  'content-type': 'text/markdown; charset=utf-8',
  'cache-control': 'public, max-age=60',
  vary: 'Accept',
  'x-content-type-options': 'nosniff',
  'referrer-policy': 'no-referrer',
};

const titleOf = (n) => String(n?.title || '').trim() || 'untitled';

/* the subtree in reading order: root first, then each chapter under its parent */
function walkTree(rows, rootId) {
  const ids = new Set(rows.map((r) => r.id));
  const byParent = new Map();
  for (const r of rows) {
    const p = r.parent_id && ids.has(r.parent_id) ? r.parent_id : null;
    if (!byParent.has(p)) byParent.set(p, []);
    byParent.get(p).push(r);
  }
  for (const list of byParent.values()) {
    list.sort((a, b) => (a.position ?? 0) - (b.position ?? 0) || String(a.id).localeCompare(String(b.id)));
  }
  const root = rows.find((r) => r.id === rootId) || rows[0];
  const out = [];
  const add = (n, depth) => {
    out.push({ node: n, depth });
    for (const kid of byParent.get(n.id) || []) add(kid, depth + 1);
  };
  add(root, 0);
  const seen = new Set(out.map((w) => w.node.id));
  for (const r of rows) if (!seen.has(r.id)) out.push({ node: r, depth: 0 });
  return out;
}

const head = (title, desc, extra = '') => `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
<title>${esc(title)} · vpl</title>
<meta name="description" content="${esc(desc)}">
<meta name="robots" content="noindex, nofollow">
<link rel="icon" href="/icons/v.svg" type="image/svg+xml">
<link rel="stylesheet" href="/vendor/tokens.css">
<link rel="stylesheet" href="/style.css">
<script src="/vendor/theme.js"></script>
${extra}</head>
<body>`;

export function renderHtml({ code, rows, rootId, selected, origin }) {
  const walk = walkTree(rows, rootId);
  const title = titleOf(selected);
  const desc = hint(selected.body || '', 160) || `${title} — a shared note at vpl.`;
  const url = `${origin}/s/${code}${selected.id === rootId ? '' : '/' + selected.id}`;
  const inApp = `/#/s/${code}${selected.id === rootId ? '' : '/' + selected.id}`;

  const nav = walk.map(({ node: n, depth }) => {
    const here = n.id === selected.id ? ' aria-current="true"' : '';
    return `<a class="reader-link" href="/s/${esc(code)}/${esc(n.id)}"${here} `
      + `style="padding-left: ${(0.5 + depth * 0.85).toFixed(2)}rem">${esc(titleOf(n))}</a>`;
  }).join('\n      ');

  const body = mdToHtml(selected.body || '').trim()
    || '<p class="muted">this note has no text yet.</p>';

  const meta = `<meta property="og:title" content="${esc(title)}">
<meta property="og:description" content="${esc(desc)}">
<meta property="og:type" content="article">
<meta property="og:url" content="${esc(url)}">
<meta property="og:site_name" content="vpl">
<meta name="twitter:card" content="summary">
<link rel="canonical" href="${esc(url)}">
`;
  return `${head(title, desc, meta)}
<div id="reader" class="reader">
  <header class="reader-head">
    <span class="reader-brand">vpl · shared</span>
    <span id="reader-role" class="reader-badge">read only</span>
    <a class="reader-home" href="${esc(inApp)}" title="open this note in vn, with the theme and copy buttons">open in vn</a>
  </header>
  <div class="reader-body">
    <nav id="reader-nav" class="reader-nav" aria-label="chapters">
      ${nav}
    </nav>
    <article class="reader-page">
      <h1 id="reader-title" class="reader-title">${esc(title)}</h1>
      <div id="reader-md" class="rendered">
${body}
      </div>
    </article>
  </div>
</div>
</body>
</html>
`;
}

export function renderMarkdown({ code, rows, rootId, selected, origin }) {
  const walk = walkTree(rows, rootId);
  const parts = [`# ${titleOf(selected)}`, ''];
  const body = String(selected.body || '').trim();
  if (body) parts.push(body);
  if (walk.length > 1) {
    parts.push('', '---', '', '## chapters', '');
    for (const { node, depth } of walk) {
      const url = `${origin}/s/${code}${node.id === rootId ? '' : '/' + node.id}`;
      const link = `[${titleOf(node)}](${url})`;
      parts.push(`${'  '.repeat(depth)}- ${node.id === selected.id ? `**${link}**` : link}`);
    }
  }
  return parts.join('\n').replace(/\n{3,}/g, '\n\n').trimEnd() + '\n';
}

export function notFound(wantsMd) {
  if (wantsMd) {
    return new Response('404 — this link is not live.\n', {
      status: 404,
      headers: {
        'content-type': 'text/markdown; charset=utf-8',
        'cache-control': 'no-store',
        vary: 'Accept',
        'x-content-type-options': 'nosniff',
      },
    });
  }
  const html = `${head('this link is not live', 'the link may have been switched off, or it never existed.')}
<div id="reader" class="reader">
  <header class="reader-head">
    <span class="reader-brand">vpl · shared</span>
    <a class="reader-home" href="/">open in vn</a>
  </header>
  <div class="reader-body">
    <nav class="reader-nav" aria-hidden="true"></nav>
    <article class="reader-page">
      <h1 class="reader-title">this link is not live.</h1>
      <p class="muted">it may have been switched off, or it never existed.</p>
    </article>
  </div>
</div>
</body>
</html>
`;
  return new Response(html, {
    status: 404,
    headers: { ...HTML_HEADERS, 'cache-control': 'no-store', 'content-type': 'text/html; charset=utf-8' },
  });
}
