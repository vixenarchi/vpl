/* /bundle — a folder of markdown in and out, over HTTP, as the caller.
 *
 *   POST /bundle   { "into": "<note id or title>", "notes": [ { "path": "sub/a.md", "body": "…" } ] }
 *   GET  /bundle?from=<note id or title>          → { tree, files: [ { path, body } ] }
 *
 * The zip never reaches this function. Unpacking a hundred files costs more CPU
 * than a Worker is given on the free plan, so the caller unpacks (the browser, or
 * `src/tools/vpl-bundle.mjs`) and sends a list of paths and bodies. What is left
 * here is the part that must be in one place: the shape of the tree.
 *
 * There is no service key in this file. Every query carries the caller's own
 * token, so row level security answers the only question that matters — may this
 * person write this note — and a stolen function cannot read a column it was not
 * given.
 */
import { fromFiles, toFiles } from './_tree.js';
import { refusal } from './_door.js';

const SUPABASE = 'https://xwfeuygejwtciffywnvh.supabase.co';

const json = (body, status = 200, extra = {}) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', ...extra },
  });

/* The caller's token, or a sentence saying what is missing. The token is what the
 * function acts as; without one there is nobody to act as. */
function caller(request) {
  const auth = request.headers.get('authorization') || '';
  const token = auth.replace(/^Bearer\s+/i, '').trim();
  /* The publishable key travels with the request, exactly as the browser sends
   * it. This file therefore holds no key at all: a caller who has not been given
   * one cannot make the function act as anybody. */
  const apikey = (request.headers.get('apikey') || '').trim();
  return { token, apikey };
}

async function rest({ token, apikey }, path, init = {}) {
  const res = await fetch(SUPABASE + path, {
    ...init,
    headers: {
      apikey,
      authorization: `Bearer ${token}`,
      'content-type': 'application/json',
      ...(init.headers || {}),
    },
  });
  const text = await res.text();
  let body = null;
  try { body = text ? JSON.parse(text) : null; } catch { body = text; }
  if (!res.ok) {
    const why = body?.message || body?.hint || String(body).slice(0, 200) || res.statusText;
    throw new Error(`${res.status} ${why}`);
  }
  return body;
}

async function whoIs(caller) {
  const me = await rest(caller, '/auth/v1/user');
  if (!me?.id) throw new Error('401 the token does not name a person');
  return me;
}

const liveNotes = async (caller) =>
  (await rest(caller, '/rest/v1/vn_notes?select=id,title,body,parent_id,deleted_at&order=title.asc')) || [];

const findNode = (notes, ref) => {
  if (!ref) return null;
  const live = notes.filter((n) => !n.deleted_at);
  return live.find((n) => n.id === ref) || live.find((n) => n.title.toLowerCase() === String(ref).toLowerCase()) || null;
};

export async function onRequestGet({ request, env }) {
  const callerHeaders = caller(request);
  if (!callerHeaders.token || !callerHeaders.apikey)
    return json({ error: 'bundle runs as a person: send apikey and Authorization: Bearer <token>' }, 401);
  try {
    await whoIs(callerHeaders);
    const url = new URL(request.url);
    const from = url.searchParams.get('from') || '';
    const notes = await liveNotes(callerHeaders);
    const root = from ? findNode(notes, from) : null;
    if (from && !root) return json({ error: `no note called "${from}" to export` }, 404);

    const children = new Map();
    for (const n of notes.filter((x) => !x.deleted_at)) {
      const k = n.parent_id || 'root';
      if (!children.has(k)) children.set(k, []);
      children.get(k).push(n);
    }
    const build = (parentId) =>
      (children.get(parentId) || [])
        .sort((a, b) => a.title.localeCompare(b.title))
        .map((n) => ({ id: n.id, title: n.title, body: n.body || '', children: build(n.id) }));

    /* exporting from a note gives that note's contents, never the note itself, so
     * importing the same bundle below it again cannot grow a directory named after
     * itself, and a container's own words do not come back as a file inside it */
    const tree = root ? build(root.id) : build('root');
    const files = toFiles(tree);
    return json({ from: root ? { id: root.id, title: root.title } : null, tree, files });
  } catch (e) {
    return json({ error: String(e.message || e) }, /^401/.test(String(e.message)) ? 401 : 400);
  }
}

export async function onRequestPost({ request, env }) {
  const early = refusal(request, { route: '/bundle', maxBytes: 4 * 1024 * 1024 });
  if (early) return early;

  const callerHeaders = caller(request);
  if (!callerHeaders.token || !callerHeaders.apikey)
    return json({ error: 'bundle runs as a person: send apikey and Authorization: Bearer <token>' }, 401);

  try {
    const me = await whoIs(callerHeaders);
    const body = await request.json().catch(() => null);
    const files = Array.isArray(body?.notes) ? body.notes : null;
    if (!files?.length) return json({ error: 'nothing to import: send { notes: [{ path, body }] }' }, 400);

    /* One call, because the tree is written where the rows are.
     *
     * A folder of documentation is a hundred and thirty notes, and this route used
     * to write them one at a time: a lookup, a create and an update each. That is
     * ~145 subrequests against a free plan's fifty, and a minute of latency. The
     * function `vn_import_bundle` does the same work inside one transaction — the
     * loop moved to the database, not to another server.
     *
     * The person is still the caller: the function is `security invoker`, so every
     * write below is answered by row level security exactly as it would be from
     * the page. Nothing here holds a key of its own. */
    let into = null;
    if (body?.into) {
      const notes = await liveNotes(callerHeaders);
      const parent = findNode(notes, body.into);
      if (!parent) return json({ error: `no note called "${body.into}" to import into` }, 404);
      into = parent.id;
    }

    const report = await rest(callerHeaders, '/rest/v1/rpc/vn_import_bundle', {
      method: 'POST',
      body: JSON.stringify({ p_into: into, p_notes: files }),
    });

    return json({ ...report, into: into ? { id: into } : null });
  } catch (e) {
    return json({ error: String(e.message || e) }, /^401/.test(String(e.message)) ? 401 : 400);
  }
}
