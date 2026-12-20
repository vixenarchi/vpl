# 21 · Hackathon gap — VPL vs MVP Profile 0.3

Scope: client side only. Base: `team/creative-r2-2026-12-20` (master 0.7.21 + round 2).
Read for this: SPEC-cognizant.md §1 (conformance table), §2 (network + portable data),
§3 (manifest, peer protocol, minimum public files, origin rules), §5 (security), §6 (MVP checks).
No code changed here; this is the gap list and the owner split.

**What VPL already has that the spec wants.** Static publish (`./deploy <app>` → Cloudflare Pages,
one project per domain), no build step, per-browser BYOK in `vendor/ai.js` with five routers,
a shell copied into every app (`tokens.css`, `ui.js`, `settings.js`, `notices.js`), and a CORS door
in `src/serve.py` + `src/apps/api`. That is §3 (browser execution) and §4 (pluggable inference)
half-done, and it is the reason the remaining work is *artifacts and one runtime module*, not a rewrite.

**What VPL has none of.** There is no `agent-manifest.json`, no `*.network.json`, no `links.json`
and no `.well-known/` anywhere in the tree (checked with `find`). Nothing in the client parses a
network, contacts a second origin, asks for consent, or executes a bounded agent loop. §2 and §3.2
are the whole gap.

## 1. Gap table

| # | Spec requirement | What VPL has today | Smallest client-side change | Owner |
|---|---|---|---|---|
| 1 | §3.3 `agent-manifest.json` at site base: name, `front_man`, `hocon`, router metadata | nothing | one static `src/apps/<app>/agent-manifest.json`, served as-is by Pages | Creative Lead |
| 2 | §3.3 resolved network definition, JSON, at the location the manifest names | nothing; apps carry templates + prompts in `app.js` | hand-author `<network>.network.json` (two agents: front + one worker) next to the manifest | Creative Lead |
| 3 | §2 canonical HOCON authoring, no includes/paths | nothing | ship the source `.hocon` beside the resolved JSON as provenance; no HOCON parser in the client | Creative Lead |
| 4 | §3.3 `links.json` peer-network link map (symbolic name → peer URL) | nothing; `apps.json` lists the nine own apps | static `links.json` with one symbolic name (`notes` → `https://vn.terg.hr`) | Creative Lead |
| 5 | §1 peer-policy metadata: which peer origins MAY be contacted | nothing | `policy.origins` array inside the manifest; the runtime reads only this list | Creative Lead |
| 6 | §3.4 CORS on public artifacts for cross-origin callers | CORS only on the model door (`serve.py` POST/OPTIONS, `src/apps/api`); `_headers` sends CSP, no ACAO | add an `Access-Control-Allow-Origin: *` block for `/agent-manifest.json`, `/*.network.json`, `/links.json` in each app's `_headers` + `serve.py` | QA |
| 7 | §3.2 peer load: URL → site base → manifest → **exact name match** → fetch `hocon` → validate → instantiate | nothing | new `src/packages/shell/peer.js` (`fetch(url,{credentials:'omit'})`, exact-match-or-fail, schema check before any model call) | Dev (shell) |
| 8 | §3.2/§5 consent before third-party contact, scoped per origin for the session | nothing; `gate.js` is sign-in only | one consent sheet in the shell, reusing `ui.js` modal + session-scoped per-origin memory | UX |
| 9 | §3.1 agent loop: delegation, tool calls, streaming, bounded depth/invocations/time | `engine.js` is a single-shot transform; `ai.js` does one call | new `src/packages/shell/runtime.js` on top of `ai.js`: loop with a call counter, depth cap, wall clock, hard stop | Dev (shell) |
| 10 | §3.1/§5 MCP as the baseline grounded capability, with approval before discovery and call | `vpl-mcp.mjs` makes VPL an MCP *server*; no client | thin MCP client in `runtime.js` (one streamable-HTTP server, listed tools, approval per call) | Dev (shell) |
| 11 | §3.1 local site action: name, purpose, JSON Schema, effect, visible confirm before a write | nothing | `actions.js` registry exposing one action (vn: create note) rendered in the existing confirm dialog | Dev (shell) |
| 12 | §5/§6 observable execution + fail closed: router, origins, calls, consent, typed errors for invalid network / cycle / over-budget / denied origin | notices + toasts show errors; `settings.js` shows the router; no trace | trace panel in the shell (reuse `jobdesk.js` chrome) fed by the runtime's own event log, typed error codes rendered in it | QA |

Two rows are deliberately *not* in the table because the spec makes them optional or because VPL
already passes: coded-tool bundles (§5, optional, and VPL has no server-executed code to sandbox) and
`.well-known/nsdeploy` discovery (§3.3, explicitly not required).

## 2. The three things that would impress a hackathon judge

1. **Two publishers, one browser, visible handshake.** `vf` loads a network published by `vn` cross-origin,
   runs it in the caller's tab, and the trace panel shows: origin contacted, consent decision, the exact
   network name matched in the peer's manifest, agents invoked, cost in calls. The judge sees §6's
   cross-origin check happen on stage — not a slide claiming it.
2. **The key never moves, and the page proves it.** The trace shows "router: caller, key: caller-only" while
   the peer network runs. VPL's BYOK is already per browser and per origin (`vendor/ai.js`), so this is a
   demonstration of a property that exists rather than a new mechanism — and the peer fetch is
   `credentials: 'omit'`, so there is no path for it to travel.
3. **Publishing is `git push` + `./deploy`, and here is the proof.** The agent artifacts are static files in the
   same Pages bundle as the app. A judge can `curl` the manifest off a live terg.hr host, `jq` the resolved
   network, and read the HOCON next to it. No build, no registry, no server — the spec's "ordinary HTTPS
   host" line, taken literally.

Runner-up worth one sentence on stage: fail-closed. Point the loader at a manifest whose network name does
not match, or a peer policy that denies the origin, and the app says so out loud instead of doing something
quiet (§6, last bullet).

## 3. Owner split

- **Creative Lead** — rows 1–5. Artifact authoring: manifest shape, resolved network JSON, source HOCON,
  `links.json`, peer policy. Spec-facing text and naming. No client JS.
- **Dev (shell)** — rows 7, 9, 10, 11. `peer.js`, `runtime.js`, the MCP client, the action registry.
  Everything that talks to a model or fetches a peer.
- **UX** — row 8, plus the surfaces of 11 and 12. Consent sheet, action confirmation copy, trace panel layout
  drawn from `tokens.css` values.
- **QA** — rows 6, 12 verification. `_headers` and `serve.py` CORS, then the §6 checks as a script:
  cross-origin load, denied origin, name mismatch, cycle, over-budget, key-absence assertion. Remember
  `src/tools/stage.sh --check` gates the shell copy list — a new shell module is invisible until it is in
  both the `check_one` case-list and the `rm` list.

## 4. What we are *not* doing before the hackathon

No HOCON parser (JSON is valid HOCON, and we hand-author both). No coded-tool bundles or Web Worker sandbox.
No server, no registry, no database change. No multi-hop mesh — one caller, one peer, shown properly.

---

**Must-haves:** static `agent-manifest.json` + resolved `*.network.json` on a live terg.hr host; CORS that lets
another origin fetch them; a shell loader that matches the network name exactly and fails loudly when it does not.

**Differentiators:** two VPL apps running each other's network in one tab with a live trace; the BYOK key provably
never leaving the caller; publication as static files with nothing to build or register.

**Owner split:** Creative Lead owns the artifacts (rows 1–5), Dev (shell) the loader/runtime/MCP/actions
(rows 7, 9–11), UX the consent and trace surfaces (row 8), QA the CORS headers and the §6 conformance checks
(rows 6, 12).
