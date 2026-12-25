/* Playwright's action timeout is 30 seconds, which is a guess about a laptop.
 *
 * On a two-core runner a click that lands after a save, or a dialog that opens
 * after the list is rebuilt, is not a broken click — it is a slow one. The
 * walks already say *what* they check; this raises only how long they are
 * willing to wait for it, for every page every walk opens, without an edit in
 * thirty files: the module is preloaded (NODE_OPTIONS=--import) and wraps
 * chromium.launch so each context and page gets the ceiling from the
 * environment.
 *
 *   VPL_ACTION_TIMEOUT=60000 ./src/tools/test-all.sh
 *
 * With VPL_ACTION_TIMEOUT unset nothing happens: the default stays 30 s.
 */
const ms = Number(process.env.VPL_ACTION_TIMEOUT || 0);

if (ms > 0) {
  const { chromium } = await import('playwright');
  const launch = chromium.launch.bind(chromium);
  chromium.launch = async (...args) => {
    const browser = await launch(...args);
    const newContext = browser.newContext.bind(browser);
    browser.newContext = async (...a) => {
      const ctx = await newContext(...a);
      try { ctx.setDefaultTimeout(ms); } catch {}
      const newPage = ctx.newPage.bind(ctx);
      ctx.newPage = async (...p) => {
        const page = await newPage(...p);
        try { page.setDefaultTimeout(ms); } catch {}
        return page;
      };
      return ctx;
    };
    return browser;
  };
}
