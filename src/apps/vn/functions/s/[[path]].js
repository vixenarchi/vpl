/* vn's shared note as a document — GET/HEAD /s/<code>[/<note id>]
 *
 *   /s/<code>            the shared note (the root of the subtree)
 *   /s/<code>/<note id>  one chapter of it
 *
 * HTML by default (server-rendered content, og: tags, a real 404), or
 * `text/markdown` when the caller asks for it with Accept. Read-only. A code is
 * a capability: the database answers for that one subtree and nothing else, and
 * a note id outside it is a 404 too.
 */
import {
  config, NOT_CONFIGURED, BAD_GATEWAY, rpc,
  renderHtml, renderMarkdown, notFound, HTML_HEADERS, MD_HEADERS,
} from './_lib.js';

const CODE = /^[A-Za-z0-9]{4,64}$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function onRequestGet(ctx) { return handle(ctx, false); }
export function onRequestHead(ctx) { return handle(ctx, true); }

async function handle({ request, env, params }, isHead) {
  const accept = request?.headers?.get?.('accept') || '';
  const wantsMd = /text\/markdown/i.test(accept);
  const done = (res) => (isHead ? new Response(null, { status: res.status, headers: res.headers }) : res);

  const raw = params?.path;
  const segs = (Array.isArray(raw) ? raw : String(raw || '').split('/')).filter(Boolean).map(String);
  if (segs.length < 1 || segs.length > 2) return done(notFound(wantsMd));
  const code = segs[0];
  const noteId = segs[1] || null;
  if (!CODE.test(code) || (noteId && !UUID.test(noteId))) return done(notFound(wantsMd));

  const cfg = config(env);
  if (!cfg.url || !cfg.anon) return done(NOT_CONFIGURED());

  let info, rows;
  try {
    const found = await rpc('vn_link_info', { p_code: code }, cfg);
    info = Array.isArray(found) ? found[0] : found;
    if (!info) return done(notFound(wantsMd));
    rows = await rpc('vn_read_share', { p_code: code }, cfg);
  } catch {
    return done(BAD_GATEWAY());
  }
  if (!Array.isArray(rows) || !rows.length) return done(notFound(wantsMd));

  const root = rows.find((r) => r.id === info.note_id) || rows[0];
  const selected = noteId
    ? rows.find((r) => String(r.id).toLowerCase() === noteId.toLowerCase())
    : root;
  if (!selected) return done(notFound(wantsMd));

  const origin = new URL(request.url).origin;
  if (wantsMd) {
    return done(new Response(renderMarkdown({ code, rows, rootId: root.id, selected, origin }), {
      status: 200, headers: MD_HEADERS,
    }));
  }
  return done(new Response(renderHtml({ code, rows, rootId: root.id, selected, origin }), {
    status: 200, headers: HTML_HEADERS,
  }));
}
