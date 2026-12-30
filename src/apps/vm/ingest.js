/* INGEST-01: turn a file into text the person's own model can read.
 * Parsing happens in the browser. Nothing is uploaded to VPL; the only
 * outbound call is the model endpoint the person configured. */
const LIMIT = 180000;

function loadScript(src) {
  return new Promise((resolve, reject) => {
    if ([...document.scripts].some((s) => s.src === src)) return resolve();
    const s = document.createElement('script');
    s.src = src;
    s.onload = () => resolve();
    s.onerror = () => reject(new Error('could not load parser: ' + src));
    document.head.append(s);
  });
}

async function dataUrl(file) {
  return new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(String(r.result));
    r.onerror = () => reject(r.error || new Error('could not read file'));
    r.readAsDataURL(file);
  });
}

async function pdfText(file) {
  const pdfjs = await import('https://cdn.jsdelivr.net/npm/pdfjs-dist@4.10.38/build/pdf.min.mjs');
  pdfjs.GlobalWorkerOptions.workerSrc = 'https://cdn.jsdelivr.net/npm/pdfjs-dist@4.10.38/build/pdf.worker.min.mjs';
  const doc = await pdfjs.getDocument({ data: new Uint8Array(await file.arrayBuffer()) }).promise;
  const out = [];
  for (let i = 1; i <= doc.numPages; i++) {
    const page = await doc.getPage(i);
    const content = await page.getTextContent();
    out.push('[page ' + i + ']\n' + content.items.map((x) => x.str).join(' '));
  }
  return { text: out.join('\n\n'), kind: 'pdf' };
}

async function xlsxText(file) {
  await loadScript('https://cdn.jsdelivr.net/npm/xlsx@0.18.5/dist/xlsx.full.min.js');
  if (!window.XLSX) throw new Error('spreadsheet parser did not load');
  const wb = window.XLSX.read(await file.arrayBuffer(), { type: 'array' });
  const out = [];
  for (const name of wb.SheetNames) {
    const csv = window.XLSX.utils.sheet_to_csv(wb.Sheets[name], { blankrows: false });
    out.push('[sheet ' + name + ']\n' + csv);
  }
  return { text: out.join('\n\n'), kind: 'xlsx' };
}

async function docxText(file) {
  await loadScript('https://cdn.jsdelivr.net/npm/mammoth@1.9.0/mammoth.browser.min.js');
  if (!window.mammoth) throw new Error('document parser did not load');
  const result = await window.mammoth.extractRawText({ arrayBuffer: await file.arrayBuffer() });
  return { text: result.value || '', kind: 'docx' };
}

async function sha256(buf) {
  const d = await crypto.subtle.digest('SHA-256', buf);
  return [...new Uint8Array(d)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

export async function extractFile(file) {
  const name = file.name || 'attachment';
  const raw = await file.arrayBuffer();
  const hash = await sha256(raw);
  const type = (file.type || '').toLowerCase();
  const ext = name.toLowerCase().split('.').pop();
  let got;
  if (type.startsWith('image/')) {
    const url = await dataUrl(file);
    return { name, type, kind: 'image', text: '', image: url, hash, notCaptured: 'Image is sent only if the chosen model accepts image input.' };
  }
  if (ext === 'pdf' || type === 'application/pdf') got = await pdfText(file);
  else if (['xlsx', 'xls'].includes(ext) || /spreadsheet/.test(type)) got = await xlsxText(file);
  else if (ext === 'docx' || /wordprocessingml/.test(type)) got = await docxText(file);
  else got = { text: await file.text(), kind: ext || 'text' };

  let text = String(got.text || '').replace(/\r\n/g, '\n').trim();
  let notCaptured = '';
  if (text.length > LIMIT) {
    text = text.slice(0, LIMIT);
    notCaptured = 'The file was longer than the safe context; only the first ' + LIMIT + ' characters were sent.';
  }
  if (!text && got.kind !== 'image') throw new Error('no readable text found in ' + name);
  return { name, type, kind: got.kind, text, image: got.image || '', hash, notCaptured: [got.notCaptured, notCaptured].filter(Boolean).join(' ') };
}

export const INGEST_ACCEPT = '.pdf,.xlsx,.xls,.csv,.txt,.md,.docx,.json,image/*';
