// The front door needs two values and nothing else: where the database is, and
// the key that may ask it a question. The anon key is public by design — it is
// served in this file to every visitor of the page, and row-level security is
// the lock. Nothing here is a secret.
//
// It is used by exactly one page: /read, the article reader, which shows a note
// somebody shared with a link. The other pages are words on paper and do not
// need a network at all.
window.__VPL_CONFIG__ = {
  url: 'https://YOUR-PROJECT.supabase.co',
  anon: 'YOUR-ANON-KEY',
};
