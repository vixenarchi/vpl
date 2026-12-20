/* Empty-state button forwards: one shared listener for the two data attributes
 * the welcome cards use. Kept external because inline scripts are refused by
 * the suite's CSP. */
document.addEventListener('click', (e) => {
  const f = e.target.closest && e.target.closest('[data-forward]');
  if (f) { document.getElementById(f.dataset.forward)?.click(); return; }
  const g = e.target.closest && e.target.closest('[data-go]');
  if (!g) return;
  e.preventDefault();
  const field = document.getElementById(g.dataset.go);
  field?.scrollIntoView({ behavior: 'smooth', block: 'center' });
  field?.focus({ preventScroll: true });
});
