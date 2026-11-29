/* The two hosts this Pages project is allowed to answer for.
 *
 * It used to carry the marketing site too: www.terg.hr was a transparent proxy
 * onto the host the site was built and edited on, rewriting canonicals and
 * dropping the headers that described somebody else's connection. That job is
 * gone — the site is built from its own repository now (vixenarchi/w3) and
 * answers at www.terg.hr directly, from its own deployment.
 *
 * What is left is one rule worth keeping: the reader.
 *
 *   read.terg.hr   the reader, and the files a page needs — nothing else
 *   anything else  the files of this deployment (the eight applications live on
 *                  their own subdomains and never arrive here)
 */

/* The reader's own address. It gets the files of this deployment and nothing
 * else: a reader is not a site, so every other path on this host goes to it —
 * the note list is on the front door, not here. */
const READER_HOST = 'read.terg.hr';

/* a page is not a file: stylesheets, scripts, fonts and data are, and so is the
 * reader itself. Everything else on this host is a page from somewhere else. */
const IS_FILE = /\.(css|js|mjs|json|svg|png|woff2?|ico|txt)$/i;

export async function onRequest(context) {
  const { request, env } = context;
  const url = new URL(request.url);

  if (url.hostname === READER_HOST) {
    if (url.pathname.startsWith('/read') || IS_FILE.test(url.pathname)) {
      const own = await env.ASSETS.fetch(request);
      if (own.status !== 404) return own;
    }
    return Response.redirect(url.origin + '/read', 302);
  }

  return env.ASSETS.fetch(request);
}
