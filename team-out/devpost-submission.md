# Devpost submission — the Open Agentic Web Challenge

**Project name:** vpl — nine small apps, one open agent network
**Tagline (≤200 chars):**
> Nine small web apps — notes, requirements, documents — that publish themselves as an open agent network any browser can run, with your own model key.

**Try it:** <https://vpl.terg.hr> (start page) · <https://vn.terg.hr> (notes, publishes the manifest)
**Code:** <https://github.com/vixenarchi/vpl> (Apache-2.0)
**Manifest:** <https://vn.terg.hr/agent-manifest.json>
**Network:** <https://vn.terg.hr/agents/vpl-network.json>

---

## Inspiration

An agent economy on the open web needs no new platform: a website can describe what its agents
can do in one JSON file, and a browser can run them — with the visitor's own model key, not the
site's. We asked how small the "agentic" part can be and still be real. vpl is nine everyday
apps (notes, ideas, requirements, dictionary, documents, compliance, keys, architecture, files)
that share one account and one look, with no build step and no server of ours. Turned into an
agent network, the same static files become something an agent can call.

## What it does

- **A start page** (vpl.terg.hr) lists the nine apps in a wheel — one line each.
- **Every app is a plain static page**; the browser talks to Postgres (Supabase) directly.
- **`vn` publishes an agent network** in the shape the spec asks for: `agent-manifest.json`
  names the network and the definition (`agents/vpl-network.json`) — three agents: a routing
  front agent `router` that delegates to `note_reader` (questions about published notes) and
  `requirements_explainer` (a vr requirement ref: the sentence, its class, what would prove it).
- **The ✦ panel** in the bar is the door: it reads the manifest, lists the networks, and
  "ask this network" loads the definition, takes the front agent's instructions and runs it —
  in the page, on the caller's key — through the suite's own proxy door.
- **BYOK**: the model and the key are the person's; the site host pays for no call.
- **Fail closed**: a manifest that is not JSON, names no networks, or a definition that does
  not name its front agent are each said out loud, never a blank box.

## How we built it

- Static sites (Html + ES modules, no framework, no bundler, no build step) deployed to
  Cloudflare Pages; one Pages project per app.
- Postgres + Row-Level Security on Supabase; the anon key ships to the browser because RLS is
  the lock.
- The agent runtime lives in the shared shell (`src/packages/shell/agentic.js`) and is copied
  into each app. The manifest and the resolved network definition are ordinary files in the
  app's folder — `git push` + `./src/deploy` publishes them.
- A tiny relay (`api.terg.hr`) carries model calls, because most model endpoints do not send
  CORS headers; it requires a real signed-in session and never holds the user's key.

## Challenges

- Making the agent files travel with the static bundle (the deploy only copied the app's own
  folders — `agents/` was silently 404ing until we looked at the content type).
- The relay had to learn the new database host it verifies sessions against; a valid token
  got a 401 until the constants and secrets matched.
- The prompt: a notice row that said `apps: ["*"]` never showed, because the runtime compared
  it to the string `*`.

## Accomplishments

- A full agent network published and runnable **without a server of ours**: manifest → run →
  answer, verified live.
- The suite is nine apps plus a start page, with an install path that is one Docker command
  (`docker pull ghcr.io/vixenarchi/vpl-allinone`), a no-install desktop build (PGlite) and a
  from-zero guide (`INSTALL.md`) — for a person and for an agent.
- Five languages for every label (en, hr, de, ru, pl).

## What's next

- Peer networks: loading another site's manifest, consent per origin, and the caller's trace.
- Registered site actions (a write behind a confirm) and MCP tools as grounded capability.
- Copies: a shared template or library that the receiver keeps as their own.

## Built with

javascript, es-modules, html, css, postgresql, supabase, row-level-security, cloudflare-pages,
cloudflare-functions, docker, pglite, json, agentic-web-mvp, byok, i18n
