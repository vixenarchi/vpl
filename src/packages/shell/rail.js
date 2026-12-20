/* vpl · the rail is resizable — a grip on its edge, a width the browser keeps.
 *
 * Copied into each app's vendor/ by src/tools/stage.sh, never imported across apps.
 *
 * The rail is where the work is chosen, and how much of it a person needs to see
 * depends on the words in it: "untitled spec" needs 14 rem, "Kontrola pristupa
 * — poglavlje 4.2" needs more. The app cannot know which one is on screen, so the
 * edge is a handle.
 *
 * One element, one variable: the module writes `--rail-w` on <html>, and every
 * app's layout already asks for that width in one place. Nothing else changes.
 * A stylesheet rule, not an inline property: an inline `--list-w` beats the
 * phone's own `:root { --list-w: 12rem }`, and a rail dragged wide on a desktop
 * would then squeeze the notice on a phone. The rule lives inside a
 * `min-width` query, so a narrow screen keeps its own numbers.
 *
 * Rules it obeys, because a drag handle is easy to make annoying:
 *   - it is a real separator (role, aria-orientation, arrow keys, Home/End)
 *   - it is hidden on a narrow screen, where the rail is a drawer, not a column
 *   - it is 7 px wide and sits over the edge, so it steals no layout width
 *   - the width is remembered per app (one key), and clamped to the window
 */
const KEY = (app) => `vpl.rail.${app || 'app'}`;
/* a collapsed rail is its own fact, and its own key: resizing a rail and folding
 * it away are two different wishes, and one must not overwrite the other */
const FOLD = (app) => `vpl.rail.folded.${app || 'app'}`;
/* the width is written as a rule, not as an inline property, so it cannot beat
 * the media query a narrow screen relies on */
const STYLE_ID = 'vpl-rail-width';
const MIN = 170;
const MAX = 460;

export function mountRail(rail, { app = '', setVar = '--rail-w', min = MIN, max = MAX } = {}) {
  if (!rail) return null;
  const root = document.documentElement;
  const key = KEY(app);

  /* the handle sits on the rail's edge, so the rail must own that edge — a
   * class, never an inline style: `style="position: relative"` beats the phone's
   * `@media { .list { position: absolute } }` and turns vn's drawer into a
   * column, which squeezes the work area to nothing. A class of equal
   * specificity loses to the app's own media query, which is what we want. */
  rail.classList.add('vpl-rail');

  const grip = document.createElement('div');
  grip.className = 'rail-grip';
  grip.setAttribute('role', 'separator');
  grip.setAttribute('aria-orientation', 'vertical');
  grip.setAttribute('aria-label', 'drag to resize the list');
  grip.setAttribute('aria-valuemin', String(min));
  grip.setAttribute('title', 'drag to resize · double-click to reset');
  grip.tabIndex = 0;
  rail.append(grip);

  const ceiling = () => Math.min(max, Math.max(min, Math.round(window.innerWidth * 0.46)));
  const widthOf = () => Math.round(rail.getBoundingClientRect().width);
  /* a separator that can be moved says how wide it is, or a reader is told
   * "drag to resize" and given no numbers to drag to */
  const setNow = (w) => {
    grip.setAttribute('aria-valuemax', String(ceiling()));
    grip.setAttribute('aria-valuenow', String(w));
  };
  setNow(widthOf());
  const write = (px, save = false) => {
    const w = Math.max(min, Math.min(ceiling(), Math.round(px)));
    let sheet = document.getElementById(STYLE_ID);
    if (!sheet) {
      sheet = document.createElement('style');
      sheet.id = STYLE_ID;
      document.head.append(sheet);
    }
    sheet.textContent = `@media (min-width: 721px) { :root { ${setVar}: ${w}px } }`;
    setNow(w);
    if (save) { try { localStorage.setItem(key, String(w)); } catch {} }
    return w;
  };
  const current = () => widthOf();

  /* ── the items say what they are ────────────────────────────────────
   * A rail is a list of titles, and a title that is cut by the column's width
   * is a title nobody can read: the row's own words become its tooltip, and
   * the row becomes reachable by Tab in the same pass. Only rows that have
   * something to say get a tooltip, so the quiet ones stay quiet. */
  const nameRows = () => {
    for (const item of rail.querySelectorAll('a, button, li')) {
      if (item === grip || item.dataset.vplHint) continue;
      const label = (item.querySelector('.name, .title, .label') || item).textContent.trim();
      if (!label || label.length < 2 || item.getAttribute('title')) continue;
      item.dataset.vplHint = '1';
      item.title = label.length > 42 ? label.slice(0, 42).trimEnd() + '…' : label;
    }
  };
  nameRows();
  /* the list re-renders on every click-away refresh; the new rows get their
   * tooltips on the next frame rather than never */
  new MutationObserver(() => requestAnimationFrame(nameRows))
    .observe(rail, { childList: true, subtree: true });

  /* a remembered width is applied before the first paint of the rail's contents,
   * so the list does not jump under the pointer on load */
  let saved = 0;
  try { saved = Number(localStorage.getItem(key)) || 0; } catch {}
  if (saved >= min) write(saved);

  let startX = 0;
  let startW = 0;
  let dragging = false;

  const onMove = (e) => {
    if (!dragging) return;
    write(startW + (e.clientX - startX));
  };
  const onUp = (e) => {
    if (!dragging) return;
    dragging = false;
    document.body.classList.remove('rail-dragging');
    grip.releasePointerCapture?.(e.pointerId);
    window.removeEventListener('pointermove', onMove);
    window.removeEventListener('pointerup', onUp);
    write(current(), true);
  };

  grip.addEventListener('pointerdown', (e) => {
    if (e.button !== 0) return;
    dragging = true;
    startX = e.clientX;
    startW = current();
    document.body.classList.add('rail-dragging');
    grip.setPointerCapture?.(e.pointerId);
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
    e.preventDefault();
  });

  /* the keyboard is not a second-class way to resize a thing */
  grip.addEventListener('keydown', (e) => {
    const step = e.shiftKey ? 48 : 16;
    if (e.shiftKey && (e.key === 'f' || e.key === 'F')) return;
    let w = null;
    if (e.key === 'ArrowLeft') w = current() - step;
    else if (e.key === 'ArrowRight') w = current() + step;
    else if (e.key === 'Home') w = min;
    else if (e.key === 'End') w = ceiling();
    if (w === null) return;
    e.preventDefault();
    write(w, true);
  });

  grip.addEventListener('dblclick', () => {
    try { localStorage.removeItem(key); } catch {}
    document.getElementById(STYLE_ID)?.remove();
    root.style.removeProperty(setVar);
    write(current(), true);
  });

  /* ── folding it away ────────────────────────────────────────────────
   * A rail full of long titles is a column somebody may want back: one key
   * folds it to a strip, and the browser remembers which way it was left.
   * The class and the `--rail-w` variable agree, so an app that already lays
   * out against the variable needs no second rule. */
  const foldKey = FOLD(app);
  const setFold = (on, save = true) => {
    rail.classList.toggle('rail-folded', on);
    if (save) { try { localStorage.setItem(foldKey, on ? '1' : '0'); } catch {} }
    grip.setAttribute('aria-label', on
      ? 'the list is folded away · press Enter to bring it back'
      : 'drag to resize the list');
  };
  let folded = false;
  try { folded = localStorage.getItem(foldKey) === '1'; } catch {}
  if (folded) setFold(true, false);

  /* one shortcut, printed in the grip's own tooltip, so it is findable without
   * reading a manual: Shift+F folds, Shift+F unfolds, and the pointer never
   * has to find a 9 px edge on a laptop trackpad */
  grip.addEventListener('keydown', (e) => {
    if ((e.key === 'f' || e.key === 'F') && e.shiftKey && !e.ctrlKey && !e.metaKey) {
      e.preventDefault();
      setFold(!rail.classList.contains('rail-folded'));
    }
  });
  rail.addEventListener('dblclick', (e) => {
    /* a double-click on the rail's own edge already resets the width */
    if (e.target === grip) return;
    setFold(!rail.classList.contains('rail-folded'));
  });

  /* a window that shrinks must not leave a rail wider than the room for it */
  window.addEventListener('resize', () => {
    setNow(current());
    if (current() > ceiling()) write(ceiling());
  });

  mountDrawer(rail);

  return {
    width: current,
    reset: () => { document.getElementById(STYLE_ID)?.remove(); root.style.removeProperty(setVar); },
  };
}

/* ── the rail on a phone is a drawer ──────────────────────────────────
 * The grip above is a desk gesture; a phone needs a door. mobile.css already
 * says what the drawer looks like (a class on <body>, never an inline style,
 * so the desk keeps its column). This adds only the hand that opens it: when a
 * phone is what is looking, a button appears in the bottom bar, it marks itself
 * while the drawer is out, Escape and a picked row both put it away.
 *
 * The phone is `max-width: 430px`, the same number as the stylesheet: one
 * breakpoint in the project, not two.
 */
const PHONE = '(max-width: 430px)';

function mountDrawer(rail) {
  const body = document.body;
  const mq = window.matchMedia ? window.matchMedia(PHONE) : { matches: false };
  let btn = null;

  const shut = () => {
    body.classList.remove('vpl-rail-open');
    if (btn) btn.setAttribute('aria-expanded', 'false');
  };
  const open = () => {
    body.classList.add('vpl-rail-open');
    if (btn) btn.setAttribute('aria-expanded', 'true');
  };

  const attach = () => {
    /* the bar is dock.js's, and it may mount after this file: follow it */
    const slot = document.getElementById('vpl-bar-rail');
    if (!slot) { btn = null; return; }
    if (btn && btn.isConnected) return;
    btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'vpl-tab';
    btn.setAttribute('aria-label', 'open the list');
    btn.setAttribute('aria-expanded', 'false');
    btn.setAttribute('aria-controls', rail.id || '');
    btn.title = 'the list';
    btn.textContent = '☰';
    btn.addEventListener('click', () => {
      if (body.classList.contains('vpl-rail-open')) shut(); else open();
    });
    slot.append(btn);
  };

  attach();
  if (!btn) {
    const wait = new MutationObserver(() => { attach(); if (btn) wait.disconnect(); });
    wait.observe(document.body, { childList: true, subtree: true });
    setTimeout(() => wait.disconnect(), 15000);
  }

  /* a row in the list is the answer the drawer was asking for */
  rail.addEventListener('click', (e) => {
    if (mq.matches && e.target.closest('a, li, .proj-row, .row')) shut();
  });
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && body.classList.contains('vpl-rail-open')) shut();
  });
  /* a page that grows into a desk keeps no phone drawer open behind it */
  const onSize = () => { if (!mq.matches) shut(); };
  if (mq.addEventListener) mq.addEventListener('change', onSize);
  else if (mq.addListener) mq.addListener(onSize);
}
