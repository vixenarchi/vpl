/* vpl · vf — reading a file, and summarising one too big to read at once.
 *
 * The dock usually answers about *words on screen*. A file app's screen has no
 * words: it has names. So a question like "what is in here" has nothing to
 * stand on unless the app goes and gets the bytes itself — which is what this
 * module is for.
 *
 * Two sizes of job, one shape:
 *
 *   - a document that fits in a prompt is sent once and answered once;
 *   - a document that does not (a 1000-page PDF is ~15 million characters) is
 *     walked in chunks, each chunk summarised, and the summaries summarised
 *     again. That is map-reduce, not retrieval: nobody chose these passages,
 *     the document's own order did. It is the honest way to say "executive
 *     summary" without pretending a model read 1000 pages in one go.
 *
 * Nothing here is stored. The text exists in this tab for as long as the
 * summary is being made, and then the browser is free to forget it.
 */

import * as engine from '../vendor/engine.js';
import { readAi, aiEndpoint } from '../vendor/ai.js';

/* How much text one call may carry. A model's context is larger than this on
 * paper, but the proxy refuses a body over 512 KB and every provider counts a
 * different way — 24000 characters is roughly 6000 tokens, which is the size
 * every model on the list handles without being asked twice. */
const PER_CALL = 24000;

/* Below this, one call does the whole document. Above it, chunking starts.
 * A little under PER_CALL so the question and the instructions also fit. */
const WHOLE = 18000;

/* Map-reduce has a fan-in problem: 1000 pages is ~50 chunks, and 50 summaries
 * do not fit in one prompt either. So summaries are folded in quiet rounds of
 * at most this many at a time, until one remains. */
const FAN_IN = 8;

/* A 1000-page PDF is roughly 600000 words, which is about 25 parts at the size
 * above — fine. A scanned monster that unpacks to fifteen million characters is
 * 625 parts, and at ~16 seconds each that is nearly three hours of waiting for
 * a summary. At this point the honest thing is to read the beginning and say
 * so, rather than start a job nobody will sit through. */
const MAX_PARTS = 40;

/** Read a file into plain text. Returns { text, kind, note } — never throws
 *  for a format we cannot read, because "no text reader for this" is an
 *  answer and a stack trace is not. */
export async function textOf(file, onProgress) {
  if (!file) return { text: '', kind: 'file', note: 'there was no file to read' };
  return engine.extract(file, (i, n) => {
    if (onProgress) onProgress(`reading page ${i} of ${n}…`);
  });
}

/** A File from a bucket path, through a short signed url. */
export async function fileFrom(url, name, mime) {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`could not fetch the bytes (${res.status})`);
  const blob = await res.blob();
  return new File([blob], name || 'file', { type: mime || blob.type || 'application/octet-stream' });
}

/** Split on paragraph edges where possible, so a chunk does not begin in the
 *  middle of a sentence. Falls back to a hard cut when one paragraph is longer
 *  than a whole chunk (a table, a wall of code). */
export function chunkText(text, size = PER_CALL) {
  const clean = String(text || '').replace(/\r\n/g, '\n');
  if (clean.length <= size) return [clean];
  const out = [];
  let at = 0;
  while (at < clean.length) {
    let end = Math.min(at + size, clean.length);
    if (end < clean.length) {
      const back = clean.lastIndexOf('\n\n', end);
      if (back > at + size * 0.5) end = back;
    }
    out.push(clean.slice(at, end));
    at = end;
  }
  return out;
}

const SYSTEM = [
  'You are reading a document a person has stored in their file app.',
  'You cannot see the file, only its text, and only the part you are given.',
  'Answer about what is actually in the text. Never invent a section, a number, a',
  'name or a date that is not there. If the text you were given does not contain',
  'what was asked, say that plainly.',
  'Answer in the language the person asked in, in plain prose: no code fences,',
  'no headings unless they help, and no preamble like "certainly".',
].join(' ');

/* A reasoning model spends tokens thinking before it says anything, and
 * `max_tokens` pays for both. A budget that suits an ordinary model leaves
 * these ones with `content: null` and `finish_reason: 'length'` — the answer
 * was cut off before it started. So the number the caller asks for is the
 * answer, and this much is added on top for the thinking. */
const THINKING = 8000;

/** One model call. `messages` is the usual chat shape.
 *
 *  A reasoning model answers only after it finishes thinking, and the provider
 *  charges both against `max_tokens`. Too small a budget therefore returns a
 *  perfect 200 with `content: null` and `finish_reason: 'length'` — a polite
 *  silence. Measured on this suite's own model: it will think for 3400 tokens
 *  on a 12 KB part and still not have started answering, but given 16000 it
 *  finishes the same part in 16 seconds with 2000 tokens of thinking. A tight
 *  budget does not make it think less, it makes it think and then stop — so the
 *  room here is deliberately larger than any part should need. */
export async function ask(messages, { signal, max = 900 } = {}) {
  const send = async (budget) => {
    const body = JSON.stringify({
      url: aiEndpoint(readAi().url),
      key: readAi().key,
      model: engine.modelName(),
      messages,
      max_tokens: budget,
      temperature: 0.2,
    });
    let res = await fetch('/api/chat', {
      method: 'POST', headers: { 'content-type': 'application/json' }, body, signal,
    });
    if ((res.status === 404 || res.status === 405) && engine.PROXY) {
      res = await fetch(engine.PROXY, {
        method: 'POST', headers: { 'content-type': 'application/json' }, body, signal,
      });
    }
    const text = await res.text();
    if (!res.ok) {
      let d = null;
      try { d = JSON.parse(text); } catch { /* not json */ }
      const why = (d && (d.error?.message || d.error || d.raw)) || text || `http ${res.status}`;
      throw new Error(String(why).slice(0, 200));
    }
    let data = null;
    try { data = JSON.parse(text); } catch { return { answer: engine.stripFence(text), cut: false }; }
    const choice = data?.choices?.[0];
    const answer = choice?.message?.content ?? data?.content ?? '';
    return { answer: engine.stripFence(String(answer || '')).trim(), cut: choice?.finish_reason === 'length' };
  };

  let got = await send(max + THINKING);
  /* The retry adds room for thinking, not room for a longer answer: a budget
   * big enough to make the model think for two minutes is a budget that trips
   * the proxy's own timeout and reports a network error for what was really a
   * very thorough silence. */
  if (!got.answer && got.cut) got = await send(max + THINKING * 3);
  if (!got.answer && got.cut) {
    throw new Error('the model spent its whole budget thinking about this part — try a shorter document, or a model that does not reason first');
  }
  return got.answer;
}

/** Summarise one part, hard enough that eight of them still fit in a prompt. */
async function digestPart(part, index, total, { signal, onStep }) {
  if (onStep) onStep(`reading part ${index + 1} of ${total}…`);
  return ask([
    { role: 'system', content: SYSTEM },
    {
      role: 'user',
      content: `This is part ${index + 1} of ${total} of one document.\n\n`
        + 'Write down what this part covers, in at most 200 words: the names, the numbers, '
        + 'the decisions and the claims that a person who never reads it would need. '
        + 'If it is a table of contents or filler, say so in one line.\n\n'
        + `---\n${part}\n---`,
    },
  ], { signal, max: 400 });
}

/** Fold several summaries into fewer, until one remains. */
async function foldOnce(notes, round, { signal, onStep }) {
  if (onStep) onStep(`folding summaries, round ${round}…`);
  return ask([
    { role: 'system', content: SYSTEM },
    {
      role: 'user',
      content: 'These are summaries of consecutive parts of one document, in order. '
        + 'Merge each group of them into one summary of the same kind, keeping every name, '
        + 'number, decision and claim. Do not add anything they do not say.\n\n'
        + notes.map((n, i) => `### part ${i + 1}\n${n}`).join('\n\n'),
    },
  ], { signal, max: 700 });
}

/**
 * A summary of a whole document, chunked when it has to be.
 *
 * `text` is what `textOf` returned. `question` is the person's own words, or a
 * default that asks for an executive summary. Returns plain text.
 *
 * The callbacks exist because a 1000-page document takes minutes and silence
 * for minutes looks like a broken button: `onStep` says what is happening, and
 * `signal` lets the person stop it.
 */
export async function summarise(text, { question = '', signal, onStep } = {}) {
  return (await summariseLong(text, { question, signal, onStep })).answer;
}

/** The same walk, but it also gives back the condensed body — the digests of
 *  every part, folded — so the person can keep asking questions about a
 *  document that never fit in one prompt. `answer` is the summary they asked
 *  for; `digest` is the document, small enough to stay in context. */
export async function summariseLong(text, { question = '', signal, onStep } = {}) {
  const body = String(text || '').trim();
  if (!body) return { answer: '', digest: '' };

  const wanted = question.trim()
    || 'Give an executive summary: what this document is, what it decides or claims, '
      + 'the numbers that matter, and anything a reader would be sorry to miss.';

  if (body.length <= WHOLE) {
    if (onStep) onStep('reading…');
    return {
      answer: await ask([
        { role: 'system', content: SYSTEM },
        { role: 'user', content: `The document:\n\n---\n${body}\n---\n\n${wanted}` },
      ], { signal, max: 1200 }),
      digest: body,
    };
  }

  const all = chunkText(body);
  const capped = all.length > MAX_PARTS;
  const parts = capped ? all.slice(0, MAX_PARTS) : all;
  const notes = [];
  for (let i = 0; i < parts.length; i++) {
    if (signal?.aborted) throw new DOMException('stopped', 'AbortError');
    notes.push(await digestPart(parts[i], i, parts.length, { signal, onStep }));
  }
  if (capped && onStep) {
    onStep(`this one is ${all.length} parts long — reading the first ${MAX_PARTS}`);
  }

  /* Only the summaries go forward, in groups, so the final prompt is about a
   * document's shape rather than its length. */
  let round = 1;
  let layer = notes;
  while (layer.length > FAN_IN) {
    if (signal?.aborted) throw new DOMException('stopped', 'AbortError');
    const next = [];
    for (let i = 0; i < layer.length; i += FAN_IN) {
      next.push(await foldOnce(layer.slice(i, i + FAN_IN), round, { signal, onStep }));
    }
    layer = next;
    round++;
  }

  if (onStep) onStep('putting it together…');
  const digest = layer.map((n, i) => `### part ${i + 1}\n${n}`).join('\n\n');
  const caveat = capped
    ? `\n\nNote: this document is longer than one sitting (${all.length} parts). `
      + `This summary covers the first ${MAX_PARTS} of them and says nothing about the rest — `
      + 'treat it as a summary of the beginning, not of the whole.'
    : '';
  return {
    answer: await ask([
      { role: 'system', content: SYSTEM },
      {
        role: 'user',
        content: `These are summaries of a ${parts.length}-part document, in order.\n\n`
          + digest
          + `\n\nFrom them, answer this:\n${wanted}`,
      },
    ], { signal, max: 1400 }) + caveat,
    digest,
  };
}

/** The one-line shape of a document, for an answer that has to be short. */
export function shapeOf(text) {
  const n = String(text || '').length;
  const words = engine.countWords(text);
  return { chars: n, words };
}
