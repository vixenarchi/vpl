/* A shared note as a document — the Pages Function behind /s/<code>.
 *
 * No network and no account: the Supabase RPC is answered by a fake fetch, so
 * this proves the function's own contract — what it asks the database, what it
 * sends back as HTML and as markdown, what it refuses with a real 404, and that
 * a note's text can never escape into markup.
 *
 *   node src/apps/vn/test/share-link.mjs
 */
import { pathToFileURL } from 'node:url';
import { resolve } from 'node:path';

let pass = 0, fail = 0;
const check = (name, ok, detail = '') => {
  if (ok) { pass++; console.log('  ok   ' + name + (detail ? ' — ' + detail : '')); }
  else { fail++; console.log('  FAIL ' + name + (detail ? ' — ' + detail : '')); }
};

const HANDLER = pathToFileURL(resolve(import.meta.dirname, '../functions/s/[[path]].js')).href;
const mod = await import(HANDLER);

const CODE = 'AbCd1234';
const ROOT = '11111111-1111-4111-8111-111111111111';
const WATER = '22222222-2222-4222-8222-222222222222';
const AGILE = '33333333-3333-4333-8333-333333333333';
const KANBAN = '44444444-4444-4444-8444-444444444444';
const SCRUM = '55555555-5555-4555-8555-555555555555';
const BACKLOG = '66666666-6666-4666-8666-666666666666';
const OWNER = '77777777-7777-4777-8777-777777777777';

const rootBody = `# The plan

Some **bold** and a [link](https://example.hr) and \`code\`.

<script>alert('x')</script> and [bad](javascript:alert(1))

::: box
inside the box
:::

- one
  - nested
- two

| key | value |
|-----|-------|
| a | 1 |

\`\`\`js
const x = 1 < 2;
\`\`\``;

const rows = [
  { id: ROOT, title: 'Project management', body: rootBody, parent_id: null, position: 0, updated_at: '2026-12-18T00:00:00Z' },
  { id: WATER, title: 'Waterfall', body: 'water falls', parent_id: ROOT, position: 1, updated_at: '2026-12-18T00:00:00Z' },
  { id: AGILE, title: 'Agile', body: '', parent_id: ROOT, position: 2, updated_at: '2026-12-18T00:00:00Z' },
  { id: KANBAN, title: 'Kanban', body: 'cards move', parent_id: ROOT, position: 3, updated_at: '2026-12-18T00:00:00Z' },
  { id: SCRUM, title: 'Scrum', body: 'sprints', parent_id: ROOT, position: 4, updated_at: '2026-12-18T00:00:00Z' },
  { id: BACKLOG, title: 'Backlog', body: 'the pile', parent_id: KANBAN, position: 0, updated_at: '2026-12-18T00:00:00Z' },
];

let infoRows = [{ note_id: ROOT, role: 'view', owner_id: OWNER }];
let readRows = rows;
let rpcFail = false;
const calls = [];

globalThis.fetch = async (url, init = {}) => {
  calls.push({ url: String(url), init });
  if (rpcFail) return new Response('boom', { status: 500 });
  if (String(url).endsWith('/rest/v1/rpc/vn_link_info')) return Response.json(infoRows);
  if (String(url).endsWith('/rest/v1/rpc/vn_read_share')) return Response.json(readRows);
  return new Response('not found', { status: 404 });
};

const ENV = { VPL_SUPABASE_URL: 'https://proj.supabase.test', VPL_SUPABASE_ANON: 'anon-key' };
const paramsFor = (p) => ({ path: p.replace(/^\/s\//, '').split('/').filter(Boolean) });
const call = (p, { accept = 'text/html', env = ENV } = {}) => mod.onRequestGet({
  request: new Request('https://vn.terg.hr' + p, { headers: accept ? { accept } : {} }),
  env,
  params: paramsFor(p),
});
const head = (p, { accept = 'text/html', env = ENV } = {}) => mod.onRequestHead({
  request: new Request('https://vn.terg.hr' + p, { method: 'HEAD', headers: accept ? { accept } : {} }),
  env,
  params: paramsFor(p),
});

/* ── the document ─────────────────────────────────────────────────── */
calls.length = 0;
const res = await call(`/s/${CODE}`);
const html = await res.text();

const first = calls[0];
check('the edge asks the database with the public key only',
  first && first.url === 'https://proj.supabase.test/rest/v1/rpc/vn_link_info'
    && first.init.method === 'POST'
    && first.init.headers.apikey === 'anon-key'
    && first.init.headers.authorization === 'Bearer anon-key'
    && JSON.parse(first.init.body).p_code === CODE,
  first ? first.url : 'no call');
check('the second call reads the one subtree for that code',
  calls[1] && calls[1].url.endsWith('/rpc/vn_read_share') && JSON.parse(calls[1].init.body).p_code === CODE);
check('a live link answers 200 as HTML',
  res.status === 200 && (res.headers.get('content-type') || '').startsWith('text/html'));
check('the title is the note title', html.includes('<title>Project management · vpl</title>'));
check('the heading and inline marks are rendered',
  html.includes('<h1>The plan</h1>') && html.includes('<strong>bold</strong>')
    && html.includes('<a href="https://example.hr">link</a>') && html.includes('<code>code</code>'));
check('::: box is a box', html.includes('<div class="blk-box">') && html.includes('<p>inside the box</p>'));
check('a nested list keeps its nesting',
  html.includes('<ul><li>one<ul><li>nested</li></ul></li><li>two</li></ul>'));
check('a table is a table',
  html.includes('<table><thead><tr><th>key</th><th>value</th></tr></thead>')
    && html.includes('<td>a</td><td>1</td>'));
check('a fenced code block is escaped code',
  html.includes('<pre><code>const x = 1 &lt; 2;</code></pre>'));
check('raw HTML in a note is text, not markup',
  html.includes('&lt;script&gt;') && !html.includes('<script>alert'));
check('a javascript: link is not a link', !html.includes('javascript:') && html.includes('and bad'));
check('the owner id never appears', !html.includes(OWNER));

check('the chapter list carries every note and its link',
  html.includes(`class="reader-link" href="/s/${CODE}/${ROOT}" aria-current="true"`)
    && html.includes(`href="/s/${CODE}/${WATER}"`) && html.includes(`href="/s/${CODE}/` + BACKLOG + `"`)
    && html.includes('>Waterfall<') && html.includes('>Backlog<'));
check('a nested chapter is indented deeper',
  html.includes(`href="/s/${CODE}/${KANBAN}" style="padding-left: 1.35rem"`)
    && html.includes(`href="/s/${CODE}/${BACKLOG}" style="padding-left: 2.20rem"`));
check('og: tags say what the document is',
  html.includes('<meta property="og:title" content="Project management">')
    && html.includes('<meta property="og:type" content="article">')
    && html.includes(`<meta property="og:url" content="https://vn.terg.hr/s/${CODE}">`)
    && html.includes('<meta property="og:description" content="')
    && html.includes('<meta name="twitter:card" content="summary">'));
check('a canonical address and noindex',
  html.includes(`<link rel="canonical" href="https://vn.terg.hr/s/${CODE}">`)
    && html.includes('<meta name="robots" content="noindex, nofollow">'));
check('the page carries no inline script',
  (html.match(/<script/g) || []).length === 1 && html.includes('<script src="/vendor/theme.js"></script>'));
const csp = res.headers.get('content-security-policy') || '';
check('the document is served under its own strict CSP',
  csp.includes("default-src 'none'") && csp.includes("script-src 'self'") && !csp.includes('unsafe-eval'));
check('it is cacheable for a minute and varies on Accept',
  (res.headers.get('cache-control') || '').includes('max-age=60')
    && (res.headers.get('vary') || '').toLowerCase().includes('accept')
    && res.headers.get('x-content-type-options') === 'nosniff');

/* ── one chapter ──────────────────────────────────────────────────── */
const ch = await call(`/s/${CODE}/${KANBAN}`);
const chHtml = await ch.text();
check('a chapter has its own address and title',
  ch.status === 200 && chHtml.includes('<title>Kanban · vpl</title>')
    && chHtml.includes('<h1 id="reader-title" class="reader-title">Kanban</h1>')
    && chHtml.includes('<p>cards move</p>'));
check('the chapter canonical names the chapter',
  chHtml.includes(`<link rel="canonical" href="https://vn.terg.hr/s/${CODE}/${KANBAN}">`));
check('the current chapter is marked in the list',
  chHtml.includes(`href="/s/${CODE}/${KANBAN}" aria-current="true"`)
    && !chHtml.includes(`href="/s/${CODE}/${ROOT}" aria-current="true"`));
const nested = await call(`/s/${CODE}/${BACKLOG}`);
check('a nested chapter opens too', nested.status === 200 && (await nested.text()).includes('the pile'));

/* ── markdown for an agent ────────────────────────────────────────── */
const mdRes = await call(`/s/${CODE}`, { accept: 'text/markdown' });
const md = await mdRes.text();
check('text/markdown is answered as markdown',
  mdRes.status === 200 && (mdRes.headers.get('content-type') || '').startsWith('text/markdown'));
check('the markdown is the note itself, title first',
  md.startsWith('# Project management\n\n# The plan') && md.includes('Some **bold**')
    && md.includes('::: box\ninside the box\n:::'));
check('and a chapter index with absolute links',
  md.includes('## chapters')
    && md.includes(`- **[Project management](https://vn.terg.hr/s/${CODE})**`)
    && md.includes(`- [Waterfall](https://vn.terg.hr/s/${CODE}/${WATER})`)
    && md.includes(`    - [Backlog](https://vn.terg.hr/s/${CODE}/${BACKLOG})`));
check('markdown headers are right',
  (mdRes.headers.get('vary') || '').toLowerCase().includes('accept')
    && (mdRes.headers.get('cache-control') || '').includes('max-age=60'));
const mdCh = await call(`/s/${CODE}/${KANBAN}`, { accept: 'text/markdown' });
const mdChText = await mdCh.text();
check('a chapter as markdown is that chapter',
  mdChText.startsWith('# Kanban\n\ncards move') && mdChText.includes(`**[Kanban](https://vn.terg.hr/s/${CODE}/${KANBAN})**`));
const mdEmpty = await call(`/s/${CODE}/${AGILE}`, { accept: 'text/markdown' });
check('an empty chapter is only its title', (await mdEmpty.text()).startsWith('# Agile\n'));
const empty = await call(`/s/${CODE}/${AGILE}`);
check('an empty chapter says so in HTML', (await empty.text()).includes('this note has no text yet.'));

/* ── a real 404 ───────────────────────────────────────────────────── */
const unknownChapter = await call(`/s/${CODE}/99999999-9999-4999-8999-999999999999`);
const unknownHtml = await unknownChapter.text();
check('a note id outside the subtree is a 404',
  unknownChapter.status === 404 && unknownHtml.includes('this link is not live.') && !unknownHtml.includes('cards move'));
check('and it is not cached', (unknownChapter.headers.get('cache-control') || '').includes('no-store'));

infoRows = [];
const beforeDead = calls.length;
const dead = await call(`/s/${CODE}`);
const deadHtml = await dead.text();
check('an unknown code is a 404', dead.status === 404 && deadHtml.includes('this link is not live.'));
check('and the database was asked once, not listed',
  calls.length === beforeDead + 1 && calls[calls.length - 1].url.endsWith('/vn_link_info'));

infoRows = [{ note_id: ROOT, role: 'view', owner_id: OWNER }];
readRows = [];
const gone = await call(`/s/${CODE}`);
check('a code whose rows are gone is a 404 too', gone.status === 404);
readRows = rows;

infoRows = [];
const deadMd = await call(`/s/${CODE}`, { accept: 'text/markdown' });
const deadMdText = await deadMd.text();
check('markdown asks get a markdown 404',
  deadMd.status === 404 && (deadMd.headers.get('content-type') || '').startsWith('text/markdown')
    && deadMdText.includes('not live'));
infoRows = [{ note_id: ROOT, role: 'view', owner_id: OWNER }];

/* ── refusals before the network ──────────────────────────────────── */
const skip = calls.length;
check('a too-short code is a 404 without a request', (await call('/s/ab')).status === 404 && calls.length === skip);
check('a non-uuid chapter is a 404 without a request',
  (await call(`/s/${CODE}/not-a-uuid`)).status === 404 && calls.length === skip);
check('an extra path segment is a 404 without a request',
  (await call(`/s/${CODE}/${KANBAN}/extra`)).status === 404 && calls.length === skip);

/* ── HEAD, missing config, a failing database ────────────────────── */
const hres = await head(`/s/${CODE}`);
check('HEAD answers the headers and no body',
  hres.status === 200 && (hres.headers.get('content-type') || '').startsWith('text/html')
    && (await hres.text()) === '');
const h404 = await head('/s/ab');
check('HEAD on a 404 stays a 404', h404.status === 404 && (await h404.text()) === '');

const skip2 = calls.length;
const noCfg = await call(`/s/${CODE}`, { env: {} });
const noCfgText = await noCfg.text();
check('no project configured says which two values are missing',
  noCfg.status === 500 && noCfgText.includes('VPL_SUPABASE_URL') && noCfgText.includes('VPL_SUPABASE_ANON')
    && calls.length === skip2);

rpcFail = true;
const bad = await call(`/s/${CODE}`);
const badText = await bad.text();
rpcFail = false;
check('a failing database is a 502 with a sentence',
  bad.status === 502 && badText.includes('could not read this share right now'));

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
