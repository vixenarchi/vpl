# www.terg.hr — the front door

**Status, 27 Nov 2026: the page exists and is published** at
<https://vpl-www.pages.dev> — built in another session, and its source now lives
in this repository as `src/apps/www` (taken over from the deployment, so the page can
be edited and republished from one place: `./src/deploy www`).

What is still missing is the domain: `terg.hr` and `www.terg.hr` do not resolve,
so every canonical URL on the page points at an address nobody can reach yet.
Attaching the two custom domains to the `vpl-www` project and adding the apex
redirect is the whole remaining step — plus the six imprint fields below.

This is the plan for that page, written so it can be built and published in one
sitting. It is deliberately small: **one page, one stylesheet, no JavaScript, no
third-party anything.**

## What the page is for

One person arriving from a link needs three things in the first screen:

1. **What this is** — a suite of small tools that share one account.
2. **Where to start** — notes is the app a newcomer opens first.
3. **What it costs and what it does not do** — free, no ads, no tracking, no
   cookie banner, data is theirs and exportable.

Everything else is a list of the eight, one line each, with the real addresses.

## Shape

```
header      vpl · vixen productivity lite        [ sign in ]  (→ vn.terg.hr)
hero        one sentence + one paragraph, no animation
apps        eight rows: name · what it does in one line · address
how         three short paragraphs: one account / one database / nothing to install
honest      what it does not do (no teams, no realtime, no analytics, no AI
            without your own key)
footer      imprint · privacy · a plain mail address
```

Rules carried over from the apps: **lowercase headings**, a serif for the
display line and a sans for text, colour only as a second signal, nothing
centred that is typed, no image that is not a word.

## Files

```
src/apps/www/
  index.html      the page
  style.css       its own stylesheet, using the same tokens as the shell
  vendor/tokens.css   copied by src/tools/stage.sh www (add "www" to its app list)
  imprint.html    the legal page (needs the six fields below)
  privacy.html    what is stored and where — Supabase in the EU, no cookies,
                  no analytics, mail only for confirmations
  _headers        CSP, same policy as the apps, and no beacon
```

**No JavaScript at all** on this page: a marketing page that needs a script to
render is a page that is slower than the product.

## The six fields only the owner can give

A Croatian `.hr` site must show an imprint. Placeholders must not be published.

- full legal name (or "obrt" name) and address
- contact e-mail (and phone if they want one)
- VAT / OIB, or "nije u sustavu PDV-a"
- the person responsible for content
- hosting provider and country (Cloudflare Pages + Supabase, EU region)
- the date the page was last changed

## Publishing

1. `./src/deploy www` → Pages project **vpl-www** (the deploy script takes any folder
   under `src/apps/`).
2. Custom domains in the Pages project: `www.terg.hr` **and** `terg.hr`
   (Cloudflare writes the CNAME records itself; the apex is flattened).
3. One redirect rule so there is exactly one canonical address:
   `terg.hr/* → https://www.terg.hr/$1`, **301**.
4. Purge the cache once, then check with a real browser: the page renders with no
   console output, and `documentElement.outerHTML` contains no
   `cloudflareinsights` (the beacon that was switched off on 27 Nov).
5. Add the two new addresses to Supabase *Redirect URLs* only if a confirmation
   mail ever needs to land on the front door — today it lands on `vn.terg.hr`.

## What stays off the page

- No analytics, no cookie banner, no chat widget, no newsletter form.
- No price table: there is no paid tier yet. When there is one, it goes here and
  in `src/docs/next.md`, not in the footer.
- No screenshots of the apps that will be stale in a week. Words and links.

## Done when

- `curl -s -o /dev/null -w '%{http_code}' https://www.terg.hr/` → **200**
- `curl -sI https://terg.hr/` → **301** to `https://www.terg.hr/`
- a browser on the page logs **nothing** (no CSP refusal, no failed request)
- the eight links go to the eight apps and each answers 200
- the imprint shows real fields, not placeholders

## The reader: a shared note, shown as an article

`/read/?s=<code>` — a code from `vn` (`https://vn.terg.hr/#/s/<code>`), or the
whole vn link pasted into the same place. `lib/share.js` normalises it and calls
`vn_read_share(code)`, a `security definer` function that answers one code with
the rows behind it and nothing else; asking for a list of codes is refused by the
database, not by this page. `lib/md.js` renders the note (headings, lists, quotes,
code, links — escaped first, http(s) links only), so a shared note is a capability
to show one page, never to run script on it.

`articles.json` is the order of the record: `[{code, date, title, blurb}]`. `/news`
renders it newest first above the build log, and the front page shows the latest
one. A list that cannot load leaves the hand-written first entry in place, so the
page never shows an empty hole where the record should be.

The only page on the site that talks to the database is this one, which is why
`_headers` allows `connect-src` to exactly one host — the project's own — and
`www-read.mjs` fails the gate if any other host is contacted.

## www.terg.hr is a window onto another host

The front door does not live here any more. `functions/[[path]].js` fetches every
request from `terg.lovable.app` and returns it under our own name, so the address
bar says `www.terg.hr` while the page, its bundle, its fonts and all of its routes
— `/`, `/news`, `/news/<slug>`, `/tools`, `/team`, and any route added tomorrow —
come from there. Nothing is listed and nothing is rewritten per path: a proxy with
a route table is a table somebody has to maintain.

- request headers: the connection ones are dropped and `Host` is set to the real
  host, because the origin, not us, decides what it is;
- response headers: `set-cookie`, `cf-ray`, `nel`, `report-to`, `alt-svc` and
  `x-deployment-id` are dropped — a cookie pinned to a host the visitor never
  sees is a cookie that lies;
- a `Location` that would leave our host is rewritten back onto it, because the
  address is the one thing this project owns outright;
- a dead upstream is a sentence and a 502, never a stack trace.

`terg.hr` still 301s to `www.terg.hr`. Both are checked from outside by
`WWW_PUBLIC=1 node www-read.mjs` (a gate group): six routes must answer with the
app in them, the bundle must come through, and the apex must still point at www.

**What is not served here any more:** the static front page, `news.html`, and the
marketing pages in this folder. They remain in the repository because you cannot
test a page that is not here, and because the reader below may get its own
address; the proxy answers before any of them is reached.

**The reader has its own address: `read.terg.hr`** (a custom domain on the same
Pages project). On that host the function serves what this deployment actually
has — `/read`, and any path that ends in a file extension, so the stylesheet,
scripts, fonts and `articles.json` arrive — and sends every other path to
`/read`: a reader is not a site, and the marketing pages belong to the front
door. The list was a list that forgot `/read.js` on its first try, which is why
the rule is "a file or the reader" and not an enumeration.

**Published notes live in their own account** (`notes@terg.hr`, credentials in
`~/.config/vpl/content.env`, outside the repository). The suite signs in as the
test account and does what tests do; content is not a test fixture.
