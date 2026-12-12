/* Waiting, in one place.
 *
 * Every suite used to carry its own `until`, and a fixed `waitForTimeout(1200)`
 * where a round trip was what it meant. A pause is a guess about the machine:
 * it is right on a quiet laptop and wrong under the parallel gate, and when it
 * is wrong the app gets blamed for the suite's impatience. Six suites were
 * failing this way, each on a different pause.
 *
 * Two things live here:
 *
 *   until(fn, ms)     poll a condition until it holds. The default timeout is
 *                     generous on purpose — a green suite that takes ten
 *                     seconds longer is worth more than a red one that lies.
 *
 *   settle(page)      wait for the page to stop talking to the server: no
 *                     request in flight, and none started for `quiet` ms. This
 *                     is the honest version of "wait for the save". It watches
 *                     window.fetch and XMLHttpRequest, because Supabase is a
 *                     fetch and a debounced save is a timer that ends in one.
 *
 *   saved(page, sel)  wait for a UI element to say the thing is stored, for the
 *                     places where the app already tells the truth and a suite
 *                     should read it instead of guessing.
 */

/** Poll a condition. Resolves with the truthy value, or false on timeout. */
export const until = async (fn, ms = 10000, step = 100) => {
  const t0 = Date.now();
  for (;;) {
    let v;
    try { v = await fn(); } catch { v = false; }
    if (v) return v;
    if (Date.now() - t0 > ms) return false;
    await new Promise((r) => setTimeout(r, step));
  }
};

/* Installed once per page. Counts requests in flight and remembers when the
 * last one ended, without changing what the page does. */
const WATCH = Symbol('vpl.wait.watch');

async function watch(page) {
  if (page[WATCH]) return page[WATCH];
  const state = { inflight: 0, lastEnd: Date.now(), seen: 0 };
  await page.addInitScript(() => {
    const st = { inflight: 0, lastEnd: Date.now(), seen: 0 };
    window.__vplWait = st;
    const wrap = (orig) => function (...args) {
      st.inflight++; st.seen++;
      const done = () => { st.inflight = Math.max(0, st.inflight - 1); st.lastEnd = Date.now(); };
      try {
        const p = orig.apply(this, args);
        if (p && typeof p.then === 'function') p.then(done, done);
        else done();
        return p;
      } catch (e) { done(); throw e; }
    };
    if (window.fetch) window.fetch = wrap(window.fetch);
    const open = XMLHttpRequest.prototype.open;
    XMLHttpRequest.prototype.open = function (...a) {
      st.inflight++; st.seen++;
      this.addEventListener('loadend', () => { st.inflight = Math.max(0, st.inflight - 1); st.lastEnd = Date.now(); });
      return open.apply(this, a);
    };
  });
  page[WATCH] = state;
  return state;
}

/**
 * Wait until the page has been quiet for `quiet` ms: nothing in flight, nothing
 * started recently. Call it after an action that writes, instead of a pause.
 *
 * `min` ms is the floor — a save that is debounced by 800ms starts no request
 * for 800ms, so silence alone would return too early. The floor covers the
 * debounce the app actually uses, and the watch covers the request after it.
 */
export async function settle(page, { quiet = 250, min = 0, timeout = 20000 } = {}) {
  await watch(page);
  const t0 = Date.now();
  /* the floor: the app's own debounce is 700–800ms, so give it room to fire */
  if (min) await page.waitForTimeout(min);
  for (;;) {
    const st = await page.evaluate(() => window.__vplWait
      ? { inflight: window.__vplWait.inflight, lastEnd: window.__vplWait.lastEnd, seen: window.__vplWait.seen }
      : null).catch(() => null);
    if (!st) return true;
    const now = Date.now();
    if (st.inflight === 0 && now - st.lastEnd >= quiet) return true;
    if (now - t0 > timeout) return false;
    await page.waitForTimeout(60);
  }
}

/**
 * Wait until `fn` gives the same answer twice, `hold` ms apart.
 *
 * A quiet network is not the same as a painted list: the request finishes, then
 * the row is created, then the list repaints. Counting in that gap reads the
 * list as it was. This waits for the number itself to stop moving.
 */
export async function stable(fn, { hold = 400, ms = 15000 } = {}) {
  const t0 = Date.now();
  let last;
  let since = Date.now();
  for (;;) {
    const v = await fn().catch(() => undefined);
    const s = JSON.stringify(v);
    if (s !== last) { last = s; since = Date.now(); }
    else if (Date.now() - since >= hold) return v;
    if (Date.now() - t0 > ms) return v;
    await new Promise((r) => setTimeout(r, 100));
  }
}

/** Wait for an element to say, in its own words, that the thing is stored. */
export async function saved(page, sel, ms = 15000) {
  return until(async () => {
    const t = (await page.textContent(sel).catch(() => '')) || '';
    return /\bsaved\b|\bsačuvan|\bok\b/i.test(t) ? t : false;
  }, ms);
}
