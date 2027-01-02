/* vpl · the theme, read before the first paint
 *
 * This is four lines and it has to be a file rather than a `<style>` or an
 * inline script in the page: the deployed apps now carry a Content-Security-
 * Policy with no 'unsafe-inline' for scripts (C8 in src/docs/security.md), and an
 * inline boot script is exactly what such a policy refuses. Loading it from
 * `vendor/` — a copy of this folder, like the rest of the shell — keeps the
 * policy strict and keeps the flash of the wrong theme away.
 *
 * It runs blocking, before the stylesheet is applied, which is why it is in
 * `<head>` without `defer`.
 */
try {
  var t = localStorage.getItem('vpl.theme');
  /* one origin's memory is not the suite's: a cookie on the parent domain
   * carries the same choice into the next app before the first paint */
  if (!t) {
    var m = document.cookie.match(/(?:^|;\s*)vpl_theme=([^;]+)/);
    if (m) t = decodeURIComponent(m[1]);
  }
  if (t) document.documentElement.dataset.theme = t;
} catch (e) {}
