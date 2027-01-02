/* vpl · the help bubble — what this screen is and how to use it
 *
 * Contextual: the caller says which place it is asking about (a settings tab,
 * an app) and gets one short paragraph in a small box beside the question
 * mark. The sentences are English keys, so t() translates them like every
 * other label; a place with no entry simply offers nothing.
 *
 * Copied into src/apps/<name>/vendor/ by src/tools/stage.sh.
 */
import { t } from './i18n.js';

const HELP = {
  /* settings tabs */
  'settings/model': 'the model this browser talks to: provider, address, model name and key. the key is yours — it goes from this browser to the address above and nowhere else. press test to check it, save to keep it.',
  'settings/search': 'the search the "find facts" button uses: Tavily or Serper with your own key. optional — the apps work without it.',
  'settings/key': 'the model key held by your account. save it here and every app in every browser fills it in; forget wipes this browser only.',
  'settings/theme': 'the look of the suite — paper, ink or comic — and the language. both follow your account, so the next app opens the same way.',
  'settings/you': 'your account: the name we call you, a new password, and — in the app that owns your data — deleting everything.',
  'settings/team': 'the people you share with: grants go to an address, the other side accepts or declines, and every app has this same list.',
  'settings/apps': 'AI clients (Codex, Claude Code, Klica, any MCP client) that work in your account. connect makes a token shown once; revoke ends it at once.',

  /* apps */
  'app/vn': 'notes: a tree of notes on the left, the note on the right. the model reads only what you open or attach.',
  'app/vi': 'ideas: a funnel — put the material in, the model proposes ideas, you keep or drop them.',
  'app/vr': 'requirements: testable sentences with strength (must, optional, wish). one sheet, shared with the team.',
  'app/vz': 'dictionary: key/value entries, publishable by one link.',
  'app/vd': 'documents: papers in, the document you have to write out. every figure must come from your papers.',
  'app/vc': 'compliance: rules (standards) and proof in, a verdict per control — pass, fail or unknown.',
  'app/vp': 'keys and codes: your model keys in one drawer, and credit codes (vp_) that spend them.',
  'app/va': 'architecture: boxes and arrows, in templates you can share.',
  'app/vf': 'files: folders, sketches and zips — the papers the other apps read.',
  'app/vpl': 'the start page: one wheel, one circle per app. pick a circle to go in.',
  'app/vm': 'chat and team: channels, messages, minutes and a recording switch. make your own channel with ＋; put away someone else’s with −.',
  'app/vpl-settings': 'settings: every app has this same dialog. seven tabs — model, search, key, theme, you, team, apps.',
};

/** The text for a place, or '' when there is none. */
export function helpFor(place) {
  const key = HELP[place];
  return key ? t(key) : '';
}

/** One bubble, fixed at the bottom-right, painted on demand. */
let bubble = null;
function box() {
  if (bubble) return bubble;
  bubble = document.createElement('div');
  bubble.className = 'help-bubble';
  bubble.hidden = true;
  bubble.setAttribute('role', 'note');
  document.body.append(bubble);
  return bubble;
}

export function showHelp(place, where) {
  const text = helpFor(place);
  if (!text) return;
  const b = box();
  b.textContent = text;
  b.hidden = false;
  const r = where && where.getBoundingClientRect ? where.getBoundingClientRect() : null;
  if (r) {
    b.style.right = Math.max(12, window.innerWidth - r.right) + 'px';
    b.style.bottom = Math.max(12, window.innerHeight - r.top + 8) + 'px';
  } else {
    b.style.right = '1rem';
    b.style.bottom = '1rem';
  }
  clearTimeout(b._t);
  b._t = setTimeout(() => { b.hidden = true; }, 20000);
}

export function hideHelp() {
  if (bubble) bubble.hidden = true;
}

/** A `?` button is added wherever a caller wants one. */
export function helpButton(place, cls = '') {
  const btn = document.createElement('button');
  btn.type = 'button';
  btn.className = 'help-b' + (cls ? ' ' + cls : '');
  btn.textContent = '?';
  btn.title = t('what is this?');
  btn.setAttribute('aria-label', t('what is this?'));
  btn.onclick = (e) => { e.stopPropagation(); showHelp(place, btn); };
  return btn;
}
