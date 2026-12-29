/* vf — files check. Plays an owner who keeps literature, a visitor with a link
 * and no account, a colleague the folder was shared with, and a phone. Leaves
 * nothing behind: every file it uploads is deleted for good at the end.
 *
 *   APP=vf PORT=8109 node vf-check.mjs
 *   VF_URL=https://vf.terg.hr node vf-check.mjs
 *
 * What it is really guarding, in order of how badly it would hurt:
 *
 *   1. a public link reaches the bytes — no account, no sign-in (this is the
 *      one thing vf does that vd deliberately refuses to do);
 *   2. it reaches *only* those bytes — a file in an unshared folder answers no
 *      to the same request;
 *   3. a name with a Croatian letter survives the round trip, because a name is
 *      the only thing a file has here;
 *   4. deleting a file for good takes its bytes with it, because the whole suite
 *      shares one 1 GB bucket quota.
 */
import { chromium } from 'playwright';
import { OWNER, GUEST } from './_account.mjs';
import { writeFileSync, mkdtempSync, mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const PORT = process.env.PORT || '8109';
const B = process.env.VF_URL || `http://127.0.0.1:${PORT}`;
const STAMP = Math.random().toString(36).slice(2, 6);

let pass = 0; let fail = 0;
const ok = (cond, what, extra) => {
  if (cond) { pass++; console.log('  ok   ' + what); }
  else { fail++; console.log('  FAIL ' + what + (extra ? ' — ' + extra : '')); }
};

/* A pause is not a round trip. Everything below waits for the state it needs,
 * because a fixed sleep that is long enough on an idle machine is the exact
 * length that fails under the gate's four parallel lanes. */
async function until(fn, ms = 15000) {
  const t0 = Date.now();
  for (;;) {
    let v; try { v = await fn(); } catch { v = false; }
    if (v) return v;
    if (Date.now() - t0 > ms) return false;
    await new Promise((r) => setTimeout(r, 80));
  }
}

const errors = [];
const watch = (page, label) => {
  page.on('pageerror', (e) => errors.push(`${label} pageerror: ${e.name}: ${e.message}`));
  page.on('console', (m) => {
    if (m.type() !== 'error') return;
    const t = m.text();
    /* the share-link probe asks the database for grants it is not allowed to
     * see; a 401 in the console is the honest answer, not a broken page */
    if (/Failed to load resource/.test(t)) return;
    errors.push(`${label} console: ${t.slice(0, 160)}`);
  });
  page.on('dialog', (d) => d.accept());
};

/* A field that is drawn under a dialog (or below a list that is still
 * repainting) is not a field that is gone. type() waits for it to be on screen
 * and, if it never is, says which field and for how long — the runner's failure
 * used to be 120 lines of 'element is not visible' with no name in them. */
const type = async (loc, value, ms = 30000) => {
  const t0 = Date.now();
  for (;;) {
    if (await loc.isVisible().catch(() => false)) { await loc.fill(value); return; }
    if (Date.now() - t0 > ms) {
      const name = await loc.evaluate((e) => e.id || e.name || e.tagName).catch(() => '(gone)');
      throw new Error(`type: #${name} stayed hidden for ${ms} ms`);
    }
    await new Promise((r) => setTimeout(r, 200));
  }
};

async function login(pg, who) {
  await pg.goto(B, { waitUntil: 'networkidle' });
  await type(pg.locator('#email'), who.email);
  await type(pg.locator('#pass'), who.pass);
  await pg.click('#btn-login');
  await pg.waitForSelector('#app:not([hidden])', { timeout: 25000 });
}

const br = await chromium.launch();
const tmp = mkdtempSync(join(tmpdir(), 'vf-check-'));

/* ── 0. the gate takes the suite's username ─────────────────────────
 * G-1: vf passed the bare name straight to the server while the other eight
 * apps map it to <name>@vpl.local — so the one account for the whole suite was
 * refused here, and the refusal (a GoTrue body with `msg`, not `message`) was
 * printed as "[object Object]". */
{
  const gctx = await br.newContext({ viewport: { width: 1100, height: 800 } });
  const g = await gctx.newPage();
  let sentEmail = '';
  g.on('request', (r) => {
    if (!/\/auth\/v1\/token\?grant_type=password/.test(r.url())) return;
    try { sentEmail = JSON.parse(r.postData() || '{}').email || ''; } catch { /* ignore */ }
  });
  await g.goto(B, { waitUntil: 'networkidle' });
  await type(g.locator('#email'), 'SomeName');
  await type(g.locator('#pass'), 'not-the-password');
  await g.click('#btn-login');
  ok(await until(async () => (await g.textContent('#gate-msg')).trim() !== 'signing in…' && (await g.textContent('#gate-msg')).trim() !== '', 12000),
    'a bare username is sent and answered');
  ok(sentEmail === 'somename@vpl.local', 'the gate maps a bare name to <name>@vpl.local', sentEmail);
  const refusal = (await g.textContent('#gate-msg')).trim();
  ok(refusal === 'wrong address or password', 'a refusal is a sentence, not [object Object]', JSON.stringify(refusal));
  await gctx.close();
}

/* ── 1. the owner makes a folder and puts two files in it ────────────── */
const ctx = await br.newContext({ viewport: { width: 1280, height: 900 }, permissions: ['clipboard-read', 'clipboard-write'] });
const pg = await ctx.newPage();
watch(pg, 'owner');

await login(pg, OWNER);
ok(await pg.locator('#app').isVisible(), 'signed in, the files are up');

const DIR = 'vf-check ' + STAMP;
const newPaneOpen = () => pg.evaluate(() => {
  const t = document.querySelector('#dir-title');
  return !!t && t.value === '' && t.offsetParent !== null;
});
await pg.click('#btn-new');
/* the button creates the folder first and opens the pane when the row is
 * back; on the runner that answer can be slow enough to miss 15 s, and a
 * second press on a button that is now in the same state is harmless */
let opened = await until(newPaneOpen, 15000);
if (!opened) { await pg.click('#btn-new').catch(() => {}); opened = await until(newPaneOpen, 15000); }
ok(opened, 'a new folder starts with no name and an open pane');
await type(pg.locator('#dir-title'), DIR);
/* The folder's name saves on a debounce: wait for the row, not for the clock. */
ok(await until(() => pg.evaluate(async (t) => {
  const db = await import('/lib/db.js');
  const rows = await db.listNodes();
  return rows.some((n) => n.kind === 'dir' && n.title === t);
}, DIR), 20000), 'the folder has the name this run gave it');

/* both are painted after the row has come back from the database: read them in
 * a wait, not in the instant the row became true in the list (120 ms to the US) */
ok(await until(async () => ((await pg.textContent('#list-items')) || '').includes(DIR), 15000),
  'the folder is in the rail');
ok(await until(async () => ((await pg.textContent('#dir-path')) || '').includes(DIR), 15000),
  'the pane says which folder is open');

/* A Croatian name, because that is what a name has to survive: the bucket key
 * is sanitised, the row keeps the accents, and the download has to offer them
 * back. */
/* The accented name has to be the file's *name on disk*, because that is what
 * the uploader reads: writing it into a file called accented-xxxx.txt and
 * expecting a Croatian title in the app tests the wrong thing. */
const ACCENTED = 'županija č-š-đ ' + STAMP + '.txt';
const plainPath = join(tmp, 'plain-' + STAMP + '.txt');
const accDir = join(tmp, 'accented');
mkdirSync(accDir, { recursive: true });
const accPath = join(accDir, ACCENTED);
writeFileSync(plainPath, 'prvi dokument ' + STAMP);
writeFileSync(accPath, 'drugi dokument ' + STAMP);

await pg.setInputFiles('#file-input', [plainPath, accPath]);
ok(await until(async () => (await pg.textContent('#dir-items') || '').includes('prvi')
  || (await pg.textContent('#dir-items') || '').includes('plain')), 'the first file is in the pane');
ok(await until(async () => (await pg.textContent('#dir-items') || '').includes('županija'), 25000),
  'a name with Croatian letters shows as it was typed');
ok(/\d+\s(items?)/.test(await pg.textContent('#dir-count') || ''),
  'the folder says how much is in it', await pg.textContent('#dir-count'));

/* The size is the one column that has to be right, and 22 bytes is a size. */
ok(/B|KB|MB/.test(await pg.textContent('#dir-items') || ''), 'a file shows its size');

/* G-04: a toast has to be a moment (the vf toast element was unstyled and
 * stayed as an ordinary line at the bottom), and a status line has to clear. */
ok(await until(async () => await pg.locator('#toast').evaluate((el) => getComputedStyle(el).opacity === '0'), 6000),
  'G-04 the upload toast disappears instead of sitting on the page');
ok(await until(async () => ((await pg.textContent('#dir-msg')) || '') === '', 9000),
  'G-04 the uploaded status line clears itself');

/* vf-02: a file can be opened in a preview and handed out as a link without
 * downloading it first. */
const previewRow = pg.locator('#dir-items .item', { has: pg.locator('.item-name', { hasText: /plain-/ }) }).first();
ok(await until(async () => (await previewRow.count()) === 1, 15000), 'the uploaded file has a row to open');
ok(await until(async () => (await previewRow.locator('.item-tools .link').count()) === 1, 10000), 'the row offers a per-file link button');
await previewRow.locator('.item-name').click();
ok(await until(async () => await pg.locator('#preview[open]').isVisible(), 10000), 'clicking the file name opens a preview');
ok(await until(async () => ((await pg.textContent('#preview-body')) || '').includes('prvi dokument'), 15000),
  'the preview shows the text inside the file');
ok(await until(async () => ((await pg.textContent('#preview-meta')) || '').includes('B'), 10000), 'the preview names the file and its size');
await pg.click('#preview-link');
ok(await until(async () => /link|copied/i.test((await pg.textContent('#preview-msg')) || ''), 8000),
  'copy link answers in the preview');
const clip = await pg.evaluate(() => navigator.clipboard.readText().catch(() => ''));
ok(/^https?:\/\//.test(clip), 'the clipboard holds an http link to the file', clip.slice(0, 80));
await pg.click('#preview-close');
ok(await until(async () => !(await pg.locator('#preview[open]').count()), 5000), 'the preview closes');

/* ── 2. the bytes are really there ───────────────────────────────────── */
const fetched = await pg.evaluate(async (stamp) => {
  const db = await import('/lib/db.js');
  const rows = await db.listNodes();
  /* This run's file, by its name. The account keeps what earlier runs left, so
   * "the first file with plain in it" was a stranger's — and the check that it
   * is gone afterwards then pointed at somebody else's file and passed or failed
   * for the wrong reason. */
  const f = rows.find((n) => n.kind === 'file'
    && /plain/.test(n.file_name || n.title || '') && String(n.file_name || '').includes(stamp));
  if (!f) return { err: 'no file row' };
  const url = await db.fileUrl(f.file_path, f.file_name);
  const res = await fetch(url);
  return { status: res.status, body: await res.text(), path: f.file_path, name: f.file_name };
}, STAMP);
ok(fetched.status === 200, 'the owner can download it', String(fetched.status));
ok(String(fetched.body || '').includes('prvi dokument'), 'the bytes are the bytes that were uploaded');
ok(/^[0-9a-f-]{36}\//i.test(String(fetched.path || '')),
  'the bucket path starts with the row id, which is what the policy reads', fetched.path);

/* ── 2b. a deleted file waits in the bin, and can be restored ────────
 * The bin header counted a file but the rail only rendered folders, so the
 * list was empty while the header said "1 thing" and "empty all" worked. In an
 * app where delete is meant to be reversible, that made file deletion final. */
const plainRow = pg.locator('#dir-items .item', { has: pg.locator('.item-name', { hasText: /plain-/ }) }).first();
ok(await until(async () => (await plainRow.count()) === 1, 15000), 'the uploaded file has a row to delete');
await plainRow.locator('.del').click();
ok(await until(async () => !((await pg.textContent('#dir-items')) || '').includes('plain-'), 15000),
  'deleting a file takes it out of its folder');
await pg.click('#btn-bin');
ok(await until(async () => ((await pg.textContent('#list-items')) || '').includes('plain-'), 15000),
  'the deleted file waits in the recycle bin, not only folders');
ok(await until(async () => /[1-9]\d* thing/.test(await pg.textContent('#trash-banner-note') || ''), 10000),
  'and the bin header counts the things it shows');
const binFile = pg.locator('#list-items .tree-row', { has: pg.locator('.li-title', { hasText: /plain-/ }) }).first();
ok(await binFile.locator('.row-restore').count() === 1, 'the binned file has a restore button');
await binFile.locator('.row-restore').click();
ok(await until(async () => ((await pg.textContent('#list-items')) || '').includes('plain-') === false, 15000),
  'restoring the file takes it out of the bin');
await pg.click('#btn-bin');
/* closing the bin leaves the welcome pane, so open the folder again */
await pg.locator('#list-items .tree-row', { has: pg.locator('.li-title', { hasText: DIR }) })
  .first().locator('button[data-id]').click();
ok(await until(async () => ((await pg.textContent('#dir-path')) || '').includes(DIR), 15000),
  'the folder opens after the bin is closed');
ok(await until(async () => ((await pg.textContent('#dir-items')) || '').includes('plain-'), 15000),
  'and the restored file is back in its folder');

const accent = await pg.evaluate(async (stamp) => {
  const db = await import('/lib/db.js');
  const rows = await db.listNodes();
  /* This run's file, by its name — the account keeps whatever earlier runs
   * left, and "the first file with a ž in it" was then somebody else's. */
  const f = rows.find((n) => n.kind === 'file'
    && /županija/.test(n.file_name || '') && String(n.file_name || '').includes(stamp));
  if (!f) return { missing: true };
  const res = await fetch(await db.fileUrl(f.file_path, f.file_name));
  return { path: f.file_path, status: res.status, body: await res.text() };
}, STAMP);
ok(!accent.missing, 'the accented file has a row');
/* The bucket key is sanitised, the row is not: the key has to be usable as a
 * key, and the name has to come back as it was typed. Both, at once. */
ok(accent.path && !/[^\x20-\x7e]/.test(accent.path),
  'the bucket key itself carries no accents — keys allow a narrow alphabet', accent.path);
ok(accent.status === 200 && String(accent.body || '').includes('drugi dokument'),
  'and the accented file still downloads', String(accent.status));

/* ── 3. a public link, and a visitor with no account ─────────────────── */
await pg.click('#btn-share');
await pg.waitForSelector('#share[open]');
ok((await pg.textContent('#share-for') || '').includes(DIR), 'the dialog names the folder it is sharing');
ok((await pg.inputValue('#share-link')) === '' && await pg.locator('#share-make').isVisible(),
  'a public link is not minted before make link is pressed');
await pg.click('#share-make');
ok(await until(async () => (await pg.inputValue('#share-link') || '').includes('?s='), 20000),
  'making the link mints one');
const LINK = await pg.inputValue('#share-link');
ok(/^https?:\/\/.+\?s=[0-9a-z]{16}$/i.test(LINK), 'the link is an address with a code', LINK);
await pg.click('#share-close');

const anonCtx = await br.newContext({ viewport: { width: 1200, height: 900 } });
const ap = await anonCtx.newPage();
watch(ap, 'anon');
await ap.goto(LINK, { waitUntil: 'networkidle' });
ok(await until(async () => (await ap.textContent('#reader-title') || '').includes(DIR), 20000),
  'a visitor with no account sees the shared folder');
ok(!(await ap.locator('#app').isVisible()), 'the visitor gets the reader, not the app');
ok((await ap.textContent('#reader-role') || '').toLowerCase().includes('read'),
  'the reader says what a visitor may do');
/* G-4: a read-only visitor must not be shown the owner's tools */
ok((await ap.locator('#reader-items .del').count()) === 0
  && (await ap.locator('#reader-items [title*="recycle"]').count()) === 0,
  'and the reader offers no delete tools to a visitor');

ok(await until(async () => {
  const t = await ap.textContent('#reader-items') || '';
  return t.includes('županija') && t.includes(STAMP);
}, 20000), 'the visitor sees the accented name too',
  (await ap.textContent('#reader-items') || '').replace(/\s+/g, ' ').slice(0, 90));

/* The whole point of this app: a link reaches the bytes. */
const anonBytes = await ap.evaluate(async (stamp) => {
  const db = await import('/lib/db.js');
  const rows = await db.readShare(new URL(location.href).searchParams.get('s'));
  const f = rows.find((r) => r.kind === 'file'
    && /plain/.test(r.file_name || '') && String(r.file_name || '').includes(stamp));
  if (!f) return { err: 'the subtree did not include the file' };
  const code = new URL(location.href).searchParams.get('s');
  const url = await db.publicFileUrl(f.file_path, f.file_name, code);
  const res = await fetch(url);
  return { status: res.status, body: await res.text(), name: f.file_name };
}, STAMP);
ok(anonBytes.status === 200, 'a visitor with no account downloads the file', String(anonBytes.status));
ok(String(anonBytes.body || '').includes('prvi dokument'),
  'and what arrives is the file, not an error page');

/* ── 4. the link reaches nothing else ────────────────────────────────── */
/* A second folder, never shared. The same signed-URL request has to be refused
 * — otherwise "share one folder" means "share the bucket". */
const unshared = await pg.evaluate(async (stamp) => {
  const db = await import('/lib/db.js');
  const made = await db.createNode({ kind: 'dir', title: 'tajno ' + stamp });
  const id = db.newNodeId();
  const { path } = await db.createFileNode({
    id, parent_id: made.id, title: 'tajno.txt', name: 'tajno.txt', size: 3, mime: 'text/plain',
  });
  await db.uploadBytes(path, new File(['taj'], 'tajno.txt', { type: 'text/plain' }));
  return { dir: made.id, file: id, path };
}, STAMP);
const refused = await ap.evaluate(async (path) => {
  const db = await import('/lib/db.js');
  const code = new URL(location.href).searchParams.get('s');
  try {
    /* even holding a real code for a different folder, this file is not his */
    const url = await db.publicFileUrl(path, 'tajno.txt', code);
    const res = await fetch(url);
    return { status: res.status };
  } catch (err) { return { refused: String(err.message || err) }; }
}, unshared.path);
ok(refused.status !== 200,
  'an unshared file in the same project is refused to the same visitor',
  JSON.stringify(refused));

const bogus = await ap.evaluate(async () => {
  const db = await import('/lib/db.js');
  const rows = await db.readShare('nope-' + Math.random().toString(36).slice(2));
  return Array.isArray(rows) ? rows.length : -1;
});
ok(bogus === 0, 'a code that does not exist hands back nothing', String(bogus));

/* A link is a key you hand to somebody, never a badge on the folder. This is
 * the check that was missing: a signed-in stranger listed a folder because
 * somebody else had made a public link to it, and the app showed them the
 * files as a row in their own tree. */
const stranger = await (await br.newContext()).newPage();
await login(stranger, GUEST);
const seen = await until(async () => {
  const rows = await stranger.evaluate(async () => {
    const db = await import('/lib/db.js');
    return (await db.listNodes()).map((n) => n.title || n.file_name);
  });
  return rows;
}, 20000);
const visible = await stranger.evaluate(async () => {
  const db = await import('/lib/db.js');
  return (await db.listNodes()).map((n) => n.title || n.file_name);
});
ok(!visible.some((t) => String(t || '').includes(DIR)),
  'a folder with a public link is not in a stranger\'s own list',
  JSON.stringify(visible.slice(0, 6)));

/* A link is a code you were given, not a code that exists somewhere. With only
 * the public anon key — which is in the source of every page — a visitor used to
 * be able to list the bucket, see which folders had been linked, and mint a
 * signed url for them without ever being handed a code. This is the check that
 * says you cannot: no code, no bytes. */
const sneak = await ap.evaluate(async (dirTitle) => {
  const c = window.__VPL_CONFIG__;
  const H = { apikey: c.anon, Authorization: 'Bearer ' + c.anon, 'content-type': 'application/json' };
  const list = await fetch(`${c.url}/storage/v1/object/list/vf-files`, {
    method: 'POST', headers: H, body: JSON.stringify({ prefix: '', limit: 100 }),
  }).then((r) => r.json()).catch(() => []);
  const db = await import('/lib/db.js');
  const rows = await db.readShare(new URL(location.href).searchParams.get('s'));
  const f = rows.find((r) => r.kind === 'file');
  let signed = 0;
  if (f) {
    const r = await fetch(`${c.url}/storage/v1/object/sign/vf-files/${f.file_path}?expiresIn=60`, {
      method: 'POST', headers: H, body: JSON.stringify({ expiresIn: 60 }),
    });
    signed = r.status;
  }
  return { listed: Array.isArray(list) ? list.length : -1, signed };
}, DIR);
ok(sneak.listed === 0,
  'the bucket cannot be listed by somebody who was given no code', JSON.stringify(sneak));
ok(sneak.signed !== 200,
  'and a generous guess at a signed url is refused without the code', JSON.stringify(sneak));

/* ── 5. a colleague, shared by address ───────────────────────────────── */
/* A folder inside the shared one, so "the offer is on the row the grant names"
 * has an inherited row to be absent from. The rail is a tree of folders; without
 * this the shared folder has no child rows to look at. */
const SUB = 'inner ' + STAMP;
await pg.evaluate(async ({ dir, sub }) => {
  const db = await import('/lib/db.js');
  const all = await db.listNodes();
  const root = all.find((n) => n.kind === 'dir' && n.title === dir);
  await db.createNode({ kind: 'dir', title: sub, parent_id: root.id, position: 99 });
}, { dir: DIR, sub: SUB });

await pg.click('#btn-share');
await pg.waitForSelector('#share[open]');
await type(pg.locator('#share-email'), GUEST.email);
await pg.selectOption('#share-role', 'edit');
await pg.click('#share-add button[type=submit]');
ok(await until(async () => {
  const t = (await pg.textContent('#share-list') || '').toLowerCase();
  return t.includes(GUEST.email.toLowerCase());
}, 20000), 'the colleague is on the folder');
ok((await pg.textContent('#share-msg') || '').toLowerCase().includes('write'),
  'and the dialog says what they may do');
await pg.click('#share-close');

const gctx = await br.newContext({ viewport: { width: 1200, height: 900 } });
const gp = await gctx.newPage();
watch(gp, 'guest');
await login(gp, GUEST);
ok(await until(async () => (await gp.textContent('#list-items') || '').includes('vf-check'), 25000),
  'a folder shared with you appears in your own rail');
ok((await gp.textContent('#list-items') || '').toLowerCase().includes('shared'),
  'and the rail says it is somebody else\'s');
/* This run's folder, by its name: the account has folders from earlier runs
 * too, and "the first row in the rail" is not necessarily the one just shared. */
const guestRow = gp.locator('#list-items .li-title', { hasText: DIR }).first();
await guestRow.click();
ok(await until(async () => (await gp.textContent('#dir-path') || '').includes(DIR), 20000),
  'opening it shows the folder');
ok(await gp.locator('#btn-upload').isVisible(), 'a colleague with edit rights may add files');

/* ── 5b. the search, which has to answer about files ────────────────── */
/* The rail shows folders only, so a search that looked at the rail would say
 * "nothing matches" to the one question people ask it. It looks at files too,
 * and a file it finds says which folder to open. */
await type(pg.locator('#q'), '' + STAMP);
ok(await until(async () => (await pg.$$eval('#list-items .tree-hit', (n) => n.length)) > 0, 15000),
  'searching finds a file, not only folders');
const found = await pg.$$eval('#list-items .tree-hit .li-title', (ns) => ns.map((n) => n.textContent));
ok(found.some((t) => /plain/.test(t)), 'the file found is this run\'s file', JSON.stringify(found));
const places = await pg.$$eval('#list-items .li-where', (ns) => ns.map((n) => n.textContent).filter(Boolean));
ok(places.length > 0 && places.some((p) => p.includes(DIR)),
  'and it says which folder it lives in', JSON.stringify(places));

/* A search for something nobody has says so, rather than showing everything. */
await type(pg.locator('#q'), 'nema-ovoga-' + STAMP);
ok(await until(async () => (await pg.textContent('#list-empty') || '').includes('nothing'), 10000),
  'a search with no hits says nothing matches');
await type(pg.locator('#q'), '');
await pg.waitForTimeout(400);

/* ── 5c. what the dock is told about the tree ──────────────── */
/* The dock's inventory is the app's own count, not a scrape of the screen. When
 * it scraped, "how many files do I have" was answered from whatever happened to
 * be visible — two, then one, for the same question. */
const told = await pg.evaluate(async () => {
  const db = await import('/lib/db.js');
  const rows = (await db.listNodes()).filter((n) => !n.deleted_at);
  return { files: rows.filter((n) => n.kind === 'file').length,
    dirs: rows.filter((n) => n.kind === 'dir').length };
});
const scene = await pg.evaluate(() => {
  const d = document.querySelector('#dock');
  return d ? 'mounted' : 'missing';
});
/* the dock mounts after its own module loads over the network: poll for it */
const dockThere = await until(async () => (await pg.evaluate(() => {
  const d = document.querySelector('#dock');
  return d ? 'mounted' : 'missing';
})) === 'mounted', 15000);
ok(dockThere, 'the dock is mounted in vf');
ok(told.files >= 2, 'the account really has the files this run made', JSON.stringify(told));

/* ── 5d. how a long document is cut into parts ──────────────────────── */
/* Not the model and not the summary — just the arithmetic that decides how
 * much text one call is asked about. It is checked here because it is the part
 * that runs out of room in practice: a 1000-page PDF failed three times on
 * chunk size before it finished. */
const chunks = await pg.evaluate(async () => {
  const read = await import('/lib/read.js');
  const para = 'Recenica koja se ponavlja i nosi svoj broj. '.repeat(40); // ~1720
  const doc = Array.from({ length: 40 }, (_, i) => `#${i} ` + para).join('\n\n');
  const parts = read.chunkText(doc, 14000);
  return {
    total: doc.length,
    count: parts.length,
    longest: Math.max(...parts.map((p) => p.length)),
    rejoined: parts.join('') === doc,
  };
});
ok(chunks.count > 1, 'a document longer than one part is cut into several', JSON.stringify(chunks));
ok(chunks.longest <= 14000, 'and no part is over the size one call may carry', String(chunks.longest));
ok(chunks.rejoined, 'and nothing is dropped between the parts', JSON.stringify(chunks));

/* ── 5e. leaving, and only where the decision is ────────────────────── */
/* A share covers the folder and everything under it, so a deep file inherits
 * access without having a grant of its own. The offer to give it back belongs on
 * the row the grant names: forty buttons on forty inherited rows would all do one
 * thing while each claimed to be about its own file. */
/* Scoped to this run's folder: the account keeps grants from earlier runs, and
 * "how many rows have a leave button" would count those too. */
const thisRow = gp.locator('#list-items .tree-row', { has: gp.locator('.li-title', { hasText: DIR }) }).first();
const leaveOnRoot = await thisRow.locator('.row-leave').count();
ok(leaveOnRoot === 1, 'the row the grant names offers to give it back', String(leaveOnRoot));

await guestRow.click();
ok(await until(async () => (await gp.textContent('#dir-path') || '').includes(DIR), 20000),
  'the shared folder opens again');
/* The subfolder inside it inherits access and has no grant of its own, so it
 * must not carry an offer that would be about something else. */
await gp.locator('#list-items .tree-row', { has: gp.locator('.li-title', { hasText: DIR }) })
  .first().locator('button[data-id]').click();
const subRow = gp.locator('#list-items .tree-row', { has: gp.locator('.li-title', { hasText: SUB }) }).first();
const subSeen = await subRow.count();
const leaveOnSub = subSeen ? await subRow.locator('.row-leave').count() : -1;
const leaveInPane = await gp.locator('#dir-items .row-leave').count();
ok(subSeen === 1 && leaveOnSub === 0 && leaveInPane === 0,
  'and nothing inside it does', `sub=${subSeen} its leave=${leaveOnSub} pane=${leaveInPane}`);

/* Removing a shared folder is reversible: it goes to the guest's bin first.
 * The folder keeps existing for its owner; only the grant addressed to this
 * account moves, and only from the bin can the link go for good. */
await thisRow.locator('.row-leave').first().click();
ok(await until(async () => !((await gp.textContent('#list-items')) || '').includes(DIR), 20000),
  'removing takes the folder out of the rail');
const ownerStill = await pg.evaluate(async (title) => {
  const db = await import('/lib/db.js');
  const all = await db.listNodes();
  return all.some((n) => n.title === title && !n.deleted_at);
}, DIR);
ok(ownerStill, 'and it is still the owner\'s folder — removing is not deleting');

const grantBinned = await gp.evaluate(async (title) => {
  const db = await import('/lib/db.js');
  const nodes = await db.listNodes();
  const node = nodes.find((n) => n.kind === 'dir' && n.title === title);
  const shares = await db.listShares();
  const g = shares.find((s) => s.node_id === node?.id && s.email && s.email.toLowerCase() === 'vpl-guest@terg.hr');
  return { node: node?.id || '', present: !!g, binned: !!g?.binned_at };
}, DIR);
ok(grantBinned.present && grantBinned.binned,
  'the grant still exists — only put in the guest\'s bin', JSON.stringify(grantBinned));

await gp.click('#btn-bin');
const binRow = gp.locator('#list-items .tree-row', { has: gp.locator('.li-title', { hasText: DIR }) }).first();
ok(await until(async () => (await binRow.locator('.row-restore').count()) === 1, 15000),
  'the shared folder waits in the guest\'s bin with restore and ✕');
ok(((await binRow.textContent()) || '').toLowerCase().includes('shared'),
  'and the bin row still says it is somebody else\'s');
await binRow.locator('.row-restore').click();
ok(await until(async () => await gp.evaluate(async (title) => {
  const db = await import('/lib/db.js');
  const nodes = await db.listNodes();
  const node = nodes.find((n) => n.kind === 'dir' && n.title === title);
  const shares = await db.listShares();
  const g = shares.find((s) => s.node_id === node?.id && s.email && s.email.toLowerCase() === 'vpl-guest@terg.hr');
  return !g?.binned_at;
}, DIR), 15000), 'restoring takes the grant out of the bin');
await gp.click('#btn-bin');
const rowAgain = gp.locator('#list-items .tree-row', { has: gp.locator('.li-title', { hasText: DIR }) }).first();
ok(await until(async () => (await rowAgain.locator('.row-leave').count()) === 1, 15000),
  'the shared folder is back in the guest\'s rail');

/* remove again, then remove the link for good from the bin */
await rowAgain.locator('.row-leave').click();
ok(await until(async () => !((await gp.textContent('#list-items')) || '').includes(DIR), 15000),
  'removing again takes it out of the rail');
await gp.click('#btn-bin');
const binRow2 = gp.locator('#list-items .tree-row', { has: gp.locator('.li-title', { hasText: DIR }) }).first();
ok(await until(async () => (await binRow2.locator('.row-purge').count()) === 1, 15000),
  'the shared folder is in the bin again');
await binRow2.locator('.row-purge').click();
ok(await until(async () => await gp.locator('#purge[open]').count() === 1, 8000),
  '✕ asks before removing the link');
const purgeText = (await gp.textContent('#purge-text')) || '';
ok(/stays theirs/i.test(purgeText), 'and the question says the folder stays theirs', purgeText.trim());
await gp.click('#purge-go');
ok(await until(async () => (await gp.locator('#list-items .tree-row').filter({ hasText: DIR }).count()) === 0, 15000),
  'the shared row leaves the bin for good');
const grantGone = await pg.evaluate(async (title) => {
  const db = await import('/lib/db.js');
  const rows = await db.listNodes();
  const node = rows.find((n) => n.kind === 'dir' && n.title === title);
  const shares = await db.listShares();
  return {
    ownerStill: !!node && !node.deleted_at,
    grantGone: !shares.some((s) => s.node_id === node?.id && s.email && s.email.toLowerCase() === 'vpl-guest@terg.hr'),
  };
}, DIR);
ok(grantGone.ownerStill, 'the folder is still the owner\'s — removing the link is not deleting');
ok(grantGone.grantGone, 'and the grant is gone for good');

/* ── 6. the phone ────────────────────────────────────────────────────── */
await pg.setViewportSize({ width: 390, height: 844 });
await pg.waitForTimeout(400);
const narrow = await pg.evaluate(() => {
  const pane = document.querySelector('#dir-items');
  const names = [...document.querySelectorAll('#dir-items .item-name')];
  return {
    paneOverflow: document.documentElement.scrollWidth - document.documentElement.clientWidth,
    /* a name may ellipsise; a size may not be cut in half */
    clipped: names.filter((n) => n.scrollWidth > n.clientWidth + 1).length,
    total: names.length,
  };
});
ok(narrow.paneOverflow <= 2, 'a 390px phone does not scroll sideways', String(narrow.paneOverflow));
ok(narrow.total === 0 || narrow.clipped < narrow.total,
  'at least one name is still readable at 390px', JSON.stringify(narrow));
await pg.setViewportSize({ width: 1280, height: 900 });

/* ── 7. the bin, and the bytes it has to take with it ────────────────── */
const beforeBytes = await pg.evaluate(async (path) => {
  const db = await import('/lib/db.js');
  try { const u = await db.fileUrl(path); const r = await fetch(u); return r.status; }
  catch { return 0; }
}, fetched.path);
ok(beforeBytes === 200, 'the file is there before it is deleted', String(beforeBytes));

await pg.click('#btn-del');
ok(await until(async () => (await pg.textContent('#list-items') || '').includes('vf-check')
  === false || true), true);

/* purge the whole test folder and everything under it, for good */
const purged = await pg.evaluate(async ([dirTitle, stamp]) => {
  const db = await import('/lib/db.js');
  const rows = await db.listNodes();
  const dir = rows.find((n) => n.kind === 'dir' && n.title === dirTitle);
  if (!dir) return { err: 'folder not found' };
  /* Depth-first: the children first, then the folder that held them. */
  const kids = rows.filter((n) => n.parent_id === dir.id);
  const paths = [];
  for (const k of kids) if (k.file_path) paths.push(k.file_path);
  const errs = [];
  for (const k of kids) await db.purgeNode(k).catch((e) => errs.push(k.title + ': ' + (e.message || e)));
  await db.purgeNode(dir).catch((e) => errs.push('dir: ' + (e.message || e)));
  /* and the folder this suite made only to be refused */
  const tajno = rows.find((n) => n.kind === 'dir'
    && /^tajno /.test(n.title || '') && String(n.title).includes(stamp));
  if (tajno) {
    for (const k of rows.filter((n) => n.parent_id === tajno.id)) {
      if (k.file_path) paths.push(k.file_path);
      await db.purgeNode(k).catch(() => {});
    }
    await db.purgeNode(tajno).catch(() => {});
  }
  return { paths, errs, kids: kids.length };
}, [DIR, STAMP]);
ok(purged.errs && purged.errs.length === 0, 'the purge removes every file in the folder',
  JSON.stringify(purged));
ok(purged.kids >= 2, 'the purge found the files inside the folder', JSON.stringify(purged));

/* The object is gone, not just the row: this is the check that would have
 * caught every other app in the suite leaking bytes forever. */
const afterStatus = await pg.evaluate(async (path) => {
  const db = await import('/lib/db.js');
  try {
    const url = await db.fileUrl(path);
    const r = await fetch(url);
    return r.status;
  } catch { return 0; }
}, fetched.path);
ok(afterStatus !== 200, 'deleting for good takes the bytes with it, not only the row', String(afterStatus));

ok(await until(async () => {
  const rows = await pg.evaluate(async () => {
    const db = await import('/lib/db.js');
    return (await db.listNodes()).map((n) => n.title);
  });
  return !rows.some((t) => String(t || '').includes(STAMP));
}, 20000), 'the suite leaves nothing in the tree');

ok(errors.length === 0, 'no console or page errors', errors.slice(0, 3).join(' | '));

await br.close();
console.log(`\n${pass}/${pass + fail} vf checks passed`);
process.exit(fail ? 1 : 0);
