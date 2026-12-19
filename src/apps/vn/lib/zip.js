/* lib/zip.js — a zip read and written in the browser, with no library.
 *
 * A zip is a file format with a very small amount of structure: each entry has a
 * local header, the payload, and the whole thing is indexed by a central
 * directory at the end. The only part that needs real code is the compression,
 * and the platform ships it: `DecompressionStream('deflate-raw')` reads and
 * `CompressionStream('deflate-raw')` writes. So there is no dependency here, no
 * CDN, and nothing to keep up to date.
 *
 * It is written lazily on purpose. A folder of documentation is a hundred and
 * thirty notes and a megabyte of text: reading the central directory first means
 * the caller learns every name before it decides to read a single body, and
 * `entries()` hands them over one at a time, so peak memory is one note and not
 * the whole archive.
 *
 * Nothing here decides what is imported — that is `_tree.js` on the server and
 * `vn_import_bundle` in the database. This file only turns bytes into paths and
 * text, and text back into bytes.
 */

const utf8 = new TextDecoder('utf-8');
const enc = new TextEncoder();

/* ── reading ─────────────────────────────────────────────────────────────── */

/** The end-of-central-directory record, searched from the back, since it is the
 *  last thing in the file and may be followed by a comment of up to 64 KB. */
function findEocd(view) {
  const max = Math.min(view.byteLength, 65_557);
  for (let i = view.byteLength - 22; i >= view.byteLength - max; i--) {
    if (i < 0) break;
    if (view.getUint32(i, true) === 0x06054b50) return i;
  }
  return -1;
}

export function isZip(bytes) {
  return bytes && bytes.byteLength >= 22 && new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength).getUint32(0, true) === 0x04034b50;
}

/** Every entry the archive declares, without reading any body. */
export function list(bytes) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const eocd = findEocd(view);
  if (eocd < 0) throw new Error('this is not a zip: no end-of-central-directory record');

  const count = view.getUint16(eocd + 10, true);
  let at = view.getUint32(eocd + 16, true);
  const out = [];

  for (let i = 0; i < count; i++) {
    if (view.getUint32(at, true) !== 0x02014b50) break;
    const method = view.getUint16(at + 10, true);
    const compressed = view.getUint32(at + 20, true);
    const size = view.getUint32(at + 24, true);
    const nameLen = view.getUint16(at + 28, true);
    const extraLen = view.getUint16(at + 30, true);
    const commentLen = view.getUint16(at + 32, true);
    const localAt = view.getUint32(at + 42, true);
    const name = utf8.decode(bytes.subarray(at + 46, at + 46 + nameLen));

    at += 46 + nameLen + extraLen + commentLen;
    if (name.endsWith('/')) continue;          // a directory: the tree makes its own
    if (name.startsWith('__MACOSX/')) continue; // a mac's own noise
    out.push({ name, method, compressed, size, localAt });
  }
  return out;
}

/** One entry's text. Decompression is streamed, so a big note never exists twice. */
export async function read(bytes, entry) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (view.getUint32(entry.localAt, true) !== 0x04034b50) throw new Error(`bad local header for ${entry.name}`);
  const nameLen = view.getUint16(entry.localAt + 26, true);
  const extraLen = view.getUint16(entry.localAt + 28, true);
  const start = entry.localAt + 30 + nameLen + extraLen;
  const raw = bytes.subarray(start, start + entry.compressed);

  if (entry.method === 0) return utf8.decode(raw);      // stored, not deflated
  if (entry.method !== 8) throw new Error(`${entry.name}: compression method ${entry.method} is not supported`);

  const stream = new Blob([raw]).stream().pipeThrough(new DecompressionStream('deflate-raw'));
  return utf8.decode(await new Response(stream).arrayBuffer());
}

/** The whole set as [{ path, body }], handing each one over as it is read so the
 *  caller can show progress rather than wait at a spinner. */
export async function* entries(bytes, onEach) {
  for (const entry of list(bytes)) {
    let body;
    try {
      body = await read(bytes, entry);
    } catch (e) {
      onEach?.({ path: entry.name, error: String(e.message || e) });
      continue;
    }
    const item = { path: entry.name, body };
    onEach?.(item);
    yield item;
  }
}

/* ── writing ─────────────────────────────────────────────────────────────── */

/* CRC-32, because a zip reader checks it and a wrong one looks like corruption.
 * The table is built once, on demand. */
let table = null;
function crc32(bytes) {
  if (!table) {
    table = new Uint32Array(256);
    for (let i = 0; i < 256; i++) {
      let c = i;
      for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
      table[i] = c >>> 0;
    }
  }
  let c = 0xffffffff;
  for (let i = 0; i < bytes.length; i++) c = table[(c ^ bytes[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

const u16 = (n) => { const b = new Uint8Array(2); new DataView(b.buffer).setUint16(0, n, true); return b; };
const u32 = (n) => { const b = new Uint8Array(4); new DataView(b.buffer).setUint32(0, n, true); return b; };

/* A zip header carries an MS-DOS date and time, not an epoch: 2-second time
 * units and a date starting at 1980. Writing zeros left every entry at
 * 1980-00-00 00:00 — an invalid date that unzip and sync tools refuse. */
function dosParts(d = new Date()) {
  const year = Math.max(1980, Math.min(2107, d.getFullYear()));
  const time = (d.getHours() << 11) | (d.getMinutes() << 5) | (d.getSeconds() >> 1);
  const date = ((year - 1980) << 9) | ((d.getMonth() + 1) << 5) | d.getDate();
  return [time, date];
}

async function deflate(bytes) {
  const stream = new Blob([bytes]).stream().pipeThrough(new CompressionStream('deflate-raw'));
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

/** [{ path, body }] → a Blob a browser can hand to a download. */
export async function make(files, { onEach } = {}) {
  const parts = [];
  const central = [];
  let offset = 0;
  const [whenTime, whenDate] = dosParts();

  for (const file of files) {
    const nameBytes = enc.encode(file.path);
    const data = enc.encode(file.body ?? '');
    const crc = crc32(data);
    const packed = await deflate(data);

    const local = [
      u32(0x04034b50), u16(20), u16(0x0800), u16(8), u16(whenTime), u16(whenDate),
      u32(crc), u32(packed.length), u32(data.length), u16(nameBytes.length), u16(0),
      nameBytes,
    ];
    for (const part of local) parts.push(part);

    central.push([
      u32(0x02014b50), u16(20), u16(20), u16(0x0800), u16(8), u16(whenTime), u16(whenDate),
      u32(crc), u32(packed.length), u32(data.length),
      u16(nameBytes.length), u16(0), u16(0), u16(0), u16(0), u32(0), u32(offset),
      nameBytes,
    ]);

    parts.push(packed);
    offset += 30 + nameBytes.length + packed.length;
    onEach?.(file);
  }

  const centralStart = offset;
  for (const entry of central) {
    for (const part of entry) { parts.push(part); offset += part.length; }
  }
  parts.push(
    u32(0x06054b50), u16(0), u16(0),
    u16(files.length), u16(files.length),
    u32(offset - centralStart), u32(centralStart), u16(0),
  );

  return new Blob(parts, { type: 'application/zip' });
}
