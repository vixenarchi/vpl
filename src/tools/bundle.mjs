/* A folder of markdown in, a tree of notes out — and back again.
 *
 * The unit is one note per `.md` file, and the title is the file name without its
 * extension, because that is the mapping a person can predict by looking at the
 * folder. Directories are containers: a directory becomes a note that has
 * children, so a zip can be dropped in below an existing note or at the top, and
 * an export can leave the same way.
 *
 * Nothing here needs a package: a zip is a handful of headers and a CRC table, so
 * it is read and written with `node:zlib` and about eighty lines.
 */
import { readFileSync, writeFileSync, readdirSync, statSync } from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';

/* ── zip ─────────────────────────────────────────────────────────────────── */

const CRC_TABLE = (() => {
  const t = new Int32Array(256);
  for (let i = 0; i < 256; i++) {
    let c = i;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[i] = c;
  }
  return t;
})();

const crc32 = (buf) => {
  let c = -1;
  for (let i = 0; i < buf.length; i++) c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  return (c ^ -1) >>> 0;
};

/** Read a zip into [{ path, body }] with only the .md entries kept. */
export function unzip(buf) {
  const out = [];
  let eocd = -1;
  for (let i = buf.length - 22; i >= 0 && i > buf.length - 66000; i--) {
    if (buf.readUInt32LE(i) === 0x06054b50) { eocd = i; break; }
  }
  if (eocd < 0) throw new Error('this is not a zip: no end-of-central-directory record');
  const count = buf.readUInt16LE(eocd + 10);
  let p = buf.readUInt32LE(eocd + 16);
  for (let n = 0; n < count; n++) {
    if (buf.readUInt32LE(p) !== 0x02014b50) throw new Error('broken central directory');
    const method = buf.readUInt16LE(p + 10);
    const csize = buf.readUInt32LE(p + 20);
    const nameLen = buf.readUInt16LE(p + 28);
    const extraLen = buf.readUInt16LE(p + 30);
    const commentLen = buf.readUInt16LE(p + 32);
    const local = buf.readUInt32LE(p + 42);
    const name = buf.slice(p + 46, p + 46 + nameLen).toString('utf8');
    p += 46 + nameLen + extraLen + commentLen;
    if (name.endsWith('/') || name.startsWith('__MACOSX/')) continue;
    if (!/\.md$/i.test(name)) continue;
    const lNameLen = buf.readUInt16LE(local + 26);
    const lExtraLen = buf.readUInt16LE(local + 28);
    const start = local + 30 + lNameLen + lExtraLen;
    const raw = buf.slice(start, start + csize);
    const body = method === 0 ? raw : zlib.inflateRawSync(raw);
    out.push({ path: cleanPath(name), body: body.toString('utf8') });
  }
  return out;
}

/** Write [{ path, body }] as a zip, deflated. */
export function zip(files) {
  const locals = [];
  const central = [];
  let offset = 0;
  for (const f of files) {
    const name = Buffer.from(f.path, 'utf8');
    const data = Buffer.from(f.body, 'utf8');
    const deflated = zlib.deflateRawSync(data);
    const crc = crc32(data);
    const lh = Buffer.alloc(30);
    lh.writeUInt32LE(0x04034b50, 0);
    lh.writeUInt16LE(20, 4);
    lh.writeUInt16LE(0x0800, 6); // utf8 names
    lh.writeUInt16LE(8, 8); // deflate
    lh.writeUInt32LE(crc, 14);
    lh.writeUInt32LE(deflated.length, 18);
    lh.writeUInt32LE(data.length, 22);
    lh.writeUInt16LE(name.length, 26);
    locals.push(lh, name, deflated);
    const ch = Buffer.alloc(46);
    ch.writeUInt32LE(0x02014b50, 0);
    ch.writeUInt16LE(20, 4);
    ch.writeUInt16LE(20, 6);
    ch.writeUInt16LE(0x0800, 8);
    ch.writeUInt16LE(8, 10);
    ch.writeUInt32LE(crc, 16);
    ch.writeUInt32LE(deflated.length, 20);
    ch.writeUInt32LE(data.length, 24);
    ch.writeUInt16LE(name.length, 28);
    ch.writeUInt32LE(offset, 42);
    central.push(ch, name);
    offset += lh.length + name.length + deflated.length;
  }
  const centralBuf = Buffer.concat(central);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(files.length, 8);
  end.writeUInt16LE(files.length, 10);
  end.writeUInt32LE(centralBuf.length, 12);
  end.writeUInt32LE(offset, 16);
  return Buffer.concat([...locals, centralBuf, end]);
}

/** A zip from a directory on disk: every .md below it, paths relative to the root. */
export function zipFromDir(dir) {
  const files = [];
  const walk = (here, prefix) => {
    for (const name of readdirSync(here).sort()) {
      if (name.startsWith('.')) continue;
      const full = path.join(here, name);
      if (statSync(full).isDirectory()) walk(full, `${prefix}${name}/`);
      else if (/\.md$/i.test(name)) files.push({ path: prefix + name, body: readFileSync(full, 'utf8') });
    }
  };
  walk(dir, '');
  return files;
}


/* The mapping between a folder and a tree lives in one file, used here and by
 * the /bundle route: a directory is a container note, a .md file is a note
 * titled with its name, and a path exists only to place a note. */
export { safeName, cleanPath, fromFiles, toFiles } from '../apps/api/functions/_tree.js';
import { fromFiles, toFiles, safeName, cleanPath } from '../apps/api/functions/_tree.js';

/* ── the database, as one signed-in person ───────────────────────────────── */

const CACHE = path.join(process.env.HOME || '', '.config', 'vpl', 'api-token.json');

export async function site() {
  if (process.env.VPL_SUPABASE_URL && process.env.VPL_SUPABASE_ANON) {
    return { url: process.env.VPL_SUPABASE_URL.replace(/\/+$/, ''), anon: process.env.VPL_SUPABASE_ANON };
  }
  const pick = (s) => {
    const url = s.match(/url:\s*'([^']+)'/)?.[1];
    const anon = s.match(/anon:\s*'([^']+)'/)?.[1];
    return url && anon ? { url: url.replace(/\/+$/, ''), anon } : null;
  };
  const local = path.join(process.cwd(), 'src/apps/vn/config.local.js');
  try {
    const got = pick(readFileSync(local, 'utf8'));
    if (got) return got;
  } catch {}
  const res = await fetch('https://vn.terg.hr/config.local.js');
  const got = res.ok ? pick(await res.text()) : null;
  if (!got) throw new Error('no config: set VPL_SUPABASE_URL and VPL_SUPABASE_ANON');
  return got;
}

export async function token() {
  const { url, anon } = await site();
  if (process.env.VPL_TOKEN) return process.env.VPL_TOKEN;
  let cached = null;
  try { cached = JSON.parse(readFileSync(CACHE, 'utf8')); } catch {}
  if (cached?.access_token && Date.now() < (cached.expires_at || 0) - 90_000) return cached.access_token;
  if (cached?.refresh_token) {
    const r = await fetch(`${url}/auth/v1/token?grant_type=refresh_token`, {
      method: 'POST', headers: { apikey: anon, 'content-type': 'application/json' },
      body: JSON.stringify({ refresh_token: cached.refresh_token }),
    });
    const j = await r.json().catch(() => null);
    if (r.ok && j?.access_token) {
      writeFileSync(CACHE, JSON.stringify({ ...cached, access_token: j.access_token,
        refresh_token: j.refresh_token || cached.refresh_token,
        expires_at: Date.now() + (j.expires_in || 3600) * 1000 }, null, 1), { mode: 0o600 });
      return j.access_token;
    }
  }
  const email = process.env.VPL_EMAIL;
  const pass = process.env.VPL_PASS;
  if (!email || !pass) throw new Error('not signed in: set VPL_EMAIL and VPL_PASS, or run the vpl-notes skill login');
  const r = await fetch(`${url}/auth/v1/token?grant_type=password`, {
    method: 'POST', headers: { apikey: anon, 'content-type': 'application/json' },
    body: JSON.stringify({ email, password: pass }),
  });
  const j = await r.json().catch(() => null);
  if (!r.ok || !j?.access_token) throw new Error(`sign-in failed (${r.status}): ${j?.error_description || j?.msg || ''}`);
  writeFileSync(CACHE, JSON.stringify({ email, user_id: j.user.id, access_token: j.access_token,
    refresh_token: j.refresh_token, expires_at: Date.now() + (j.expires_in || 3600) * 1000 }, null, 1), { mode: 0o600 });
  return j.access_token;
}

async function rest(pathname, { method = 'GET', body, prefer } = {}) {
  const { url, anon } = await site();
  const t = await token();
  const headers = { apikey: anon, authorization: `Bearer ${t}`, 'content-type': 'application/json' };
  if (prefer) headers.prefer = prefer;
  const res = await fetch(`${url}${pathname}`, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
  const text = await res.text();
  let json = null;
  try { json = text ? JSON.parse(text) : null; } catch {}
  if (!res.ok) throw new Error(`${res.status} ${json?.message || json?.hint || text.slice(0, 200)}`);
  return json;
}

const q = (s) => encodeURIComponent(s);

/* The row is written as the person, and `vn_notes.user_id` has no default on
 * purpose (a null owner used to pass an RLS check by accident), so the id travels
 * with the insert. It comes from the token that is already signing the request. */
let cachedMe = null;
export async function me() {
  if (cachedMe) return cachedMe;
  const { url, anon } = await site();
  const t = await token();
  const res = await fetch(`${url}/auth/v1/user`, {
    headers: { apikey: anon, authorization: `Bearer ${t}` },
  });
  if (!res.ok) throw new Error(`cannot read the signed-in person (${res.status})`);
  const u = await res.json();
  cachedMe = { id: u.id, email: u.email };
  return cachedMe;
}

/** Every live note this person owns, flat. */
async function allNotes() {
  return (await rest('/rest/v1/vn_notes?select=id,title,body,parent_id,deleted_at&order=title.asc')) || [];
}

/** A note by id or by title, anywhere in the person's tree. */
export async function findNode(ref) {
  if (!ref) return null;
  const notes = await allNotes();
  const live = notes.filter((n) => !n.deleted_at);
  return live.find((n) => n.id === ref) || live.find((n) => n.title.toLowerCase() === String(ref).toLowerCase()) || null;
}

/**
 * Import a bundle below a node (or at the top when `into` is empty).
 *
 * Re-running the same bundle is the point: a directory that already exists is
 * reused, a note with the same title under the same parent is updated, and a note
 * somebody put in the bin is left there — an import is not a way to undo a
 * deletion.
 */
export async function importBundle({ into = '', files }) {
  const who = await me();
  const parent = into ? await findNode(into) : null;
  if (into && !parent) throw new Error(`no note called "${into}" to import into`);
  const notes = await allNotes();
  const key = (parentId, title) => `${parentId || 'root'}|${String(title).toLowerCase()}`;
  const index = new Map();
  for (const n of notes) index.set(key(n.parent_id, n.title), n);

  const report = { created: 0, updated: 0, unchanged: 0, binned: 0, dirs: 0 };
  const dirIds = new Map(); // 'a/b' → id

  const ensureDir = async (segments) => {
    let parentId = parent?.id ?? null;
    let walked = '';
    for (const segment of segments) {
      walked = walked ? `${walked}/${segment}` : segment;
      if (dirIds.has(walked)) { parentId = dirIds.get(walked); continue; }
      const found = index.get(key(parentId, segment));
      if (found && !found.deleted_at) { dirIds.set(walked, found.id); parentId = found.id; continue; }
      /* A container in the bin blocks the whole branch. Creating children under
       * it would put notes somewhere nobody can see — the app hides a binned
       * subtree — so the import stops here and says how many files it left. */
      if (found?.deleted_at) return { blocked: true };
      const [made] = await rest('/rest/v1/vn_notes?select=id,title,parent_id,deleted_at', {
        method: 'POST', prefer: 'return=representation',
        body: { title: segment, body: '', parent_id: parentId, user_id: who.id },
      });
      index.set(key(parentId, segment), made);
      dirIds.set(walked, made.id);
      report.created++;
      report.dirs++;
      parentId = made.id;
    }
    return { blocked: false, id: parentId };
  };

  for (const note of fromFiles(files)) {
    const place = await ensureDir(note.dirs);
    if (place.blocked) { report.binned++; continue; }
    const parentId = place.id;
    const found = index.get(key(parentId, note.title));
    if (found?.deleted_at) { report.binned++; continue; }
    if (found) {
      if ((found.body || '') === note.body) { report.unchanged++; continue; }
      await rest(`/rest/v1/vn_notes?id=eq.${q(found.id)}`, { method: 'PATCH', body: { body: note.body }, prefer: 'return=minimal' });
      found.body = note.body;
      report.updated++;
      continue;
    }
    const [made] = await rest('/rest/v1/vn_notes?select=id,title,parent_id,deleted_at', {
      method: 'POST', prefer: 'return=representation',
      body: { title: note.title, body: note.body, parent_id: parentId, user_id: who.id },
    });
    index.set(key(parentId, note.title), made);
    report.created++;
  }
  return { ...report, into: parent ? { id: parent.id, title: parent.title } : null };
}

/** The subtree under a node (or the whole top level), shaped the way a zip needs it. */
export async function exportTree({ from = '' } = {}) {
  const root = from ? await findNode(from) : null;
  if (from && !root) throw new Error(`no note called "${from}" to export`);
  const notes = await allNotes();
  const live = notes.filter((n) => !n.deleted_at);
  const children = new Map();
  for (const n of live) {
    const k = n.parent_id || 'root';
    if (!children.has(k)) children.set(k, []);
    children.get(k).push(n);
  }
  const build = (parentId) =>
    (children.get(parentId) || [])
      .sort((a, b) => a.title.localeCompare(b.title))
      .map((n) => {
        const kids = build(n.id);
        return { id: n.id, title: n.title, body: n.body || '', children: kids };
      });
  /* Exporting from a note gives that note's *contents*, never the note itself: the
   * bundle's root is the node you named. Otherwise a folder called `sub` imported
   * below `sub` grows a `sub/sub` on every round trip, and a container's own words
   * would come back as a file inside it. */
  const sub = root ? build(root.id) : build('root');
  const files = toFiles(sub);
  return { tree: root ? { id: root.id, title: root.title, body: root.body, children: sub } : sub, files };
}

export const paths = { cleanPath, q };
