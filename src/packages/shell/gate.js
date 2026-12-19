/* vpl · shell — the sign-in gate's own markup.
 *
 * Nine apps carried the same thirty lines: the same form, the same three
 * buttons, the same Google mark. What is theirs is the name in the heading and
 * the two words under it, and both are already in the page's title
 * ("vd · documents"). So the page keeps an empty <section id="gate"> and this
 * fills it.
 *
 * Loaded as a module before app.js: module scripts run in order, so the
 * elements exist before any app code looks them up.
 */
const section = document.getElementById('gate');
if (section) {
  const [name = '', word = ''] = (document.title || '').split(' · ');
  const esc = (s) => String(s).replace(/[&<>"]/g, (c) => (
    { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  section.innerHTML = `
  <button id="gate-theme" class="corner-theme" type="button" aria-label="light or dark">◐</button>
  <form id="gate-form" class="gate-form">
    <div class="gate-brand">
      <span class="gate-mark" aria-hidden="true">v</span>
      <h1>${esc(name)}</h1>
      <span class="gate-sub">vixen ${esc(word)}</span>
    </div>
    <label for="email">e-mail or username</label>
    <input id="email" type="text" autocomplete="username" spellcheck="false"
           autocapitalize="none" autocorrect="off"
           placeholder="e-mail or username — you@example.com">
    <label for="pass">password</label>
    <input id="pass" type="password" autocomplete="current-password">
    <p id="gate-msg" class="gate-msg" aria-live="polite"></p>
    <div class="confirm-row">
      <button id="btn-register" class="ghost" type="button">create account</button>
      <button id="btn-login" class="primary" type="submit">sign in</button>
    </div>
    <button id="btn-google" type="button" class="google">
      <svg viewBox="0 0 24 24" width="16" height="16" aria-hidden="true">
        <path fill="#4285F4" d="M23 12.2c0-.8-.1-1.6-.2-2.3H12v4.4h6.2c-.3 1.4-1.1 2.6-2.4 3.4v2.8h3.9c2.3-2.1 3.3-5.2 3.3-8.3z"/>
        <path fill="#34A853" d="M12 24c3.2 0 5.9-1.1 7.9-2.9l-3.9-2.8c-1.1.7-2.5 1.2-4 1.2-3.1 0-5.7-2.1-6.6-4.9H1.4v3C3.4 21.5 7.4 24 12 24z"/>
        <path fill="#FBBC05" d="M5.4 14.6c-.2-.7-.4-1.4-.4-2.2s.1-1.5.4-2.2v-3H1.4C.5 8.9 0 10.4 0 12s.5 3.1 1.4 4.4l4-2.6z"/>
        <path fill="#EA4335" d="M12 4.8c1.8 0 3.3.6 4.6 1.8l3.4-3.4C17.9 1.2 15.2 0 12 0 7.4 0 3.4 2.5 1.4 6.2l4 3C6.3 6.4 8.9 4.8 12 4.8z"/>
      </svg>
      continue with Google
    </button>
    <p class="gate-fine">one account for the whole suite</p>
  </form>`;
}
