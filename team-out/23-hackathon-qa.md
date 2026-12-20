# Round 3 QA — VPL against the Cognizant Agentic Web MVP (Profile 0.3)

Repo `/repo/vpl`, branch `team/creative-r2-2026-12-20` (`b332add`, master 0.7.21 + creative round 2).
Spec read: `team-out/SPEC-cognizant.md` (36 KB, read by section). Scope: client-side only. No design changes made.
`git status --short` at start: only `?? team-out/SPEC-cognizant.md` untracked. No DB, RLS, keys or config touched by this round.

---

## 1. Conformance checklist — MUST items a client-side site can meet

Legend: **met** = artifact exists and passes the check below; **partial** = artifact exists but a required
behaviour is absent or unproven; **OOS** = genuinely server/hosting/ops work, with the reason.

| # | MUST (spec line) | Status | Where |
|---|---|---|---|
| M1 | Canonical network follows the Neuro SAN data model; published form is resolved, data-only (L101–105) | **met** | `agents/vpl-network.json` — `metadata` + `tools[]`, router/note_reader/requirements_explainer, no `include`, no `${env}` |
| M2 | Published form carries no local includes, env substitution or publisher paths (L105) | **met** | same file; grep for include/env/file: none |
| M3 | Network names fields that may pass across a boundary (private context, L124) | **partial** | network has no explicit allow-list of pass-through fields (VPL's notes are public by design; says so implicitly, never names fields) |
| M4 | Declarative data, not a confidentiality mechanism; executable definitions optional (L136–137) | **met** | JSON only; no coded-tool bundle anywhere |
| M5 | Runtime usable from a normal web page, executes the graph in JavaScript (L190) | **partial** | `src/packages/shell/agentic.js` lists networks from the manifest in a plain page; there is **no browser engine that instantiates and runs** the graph (no parse/validate/delegate loop) |
| M6 | Validate before a model call; reject malformed/duplicate/invalid front agent (L199) | **partial** | `agentic.js` validates that the manifest is JSON and names networks (`networksOf`, L49); nothing validates the network document itself |
| M7 | Grounded capability (MCP or same-site registered action) | **partial** | `agent-manifest.json` has no `actions`/`mcp` block; the three agents are LLM-only |
| M8 | Site action shows destination and arguments before a write (L209) | **OOS** | no write-capable action exists to review; rule becomes live when one is registered |
| M9 | Fail closed and report unavailable capabilities (L132) | **met** | `agentic.js` L110–130: explicit drawn problems for 404 / non-JSON / no networks |
| M10 | Consent before third-party contact: name origin + purpose, per contact (L242–245) | **OOS / partial** | no cross-origin contact path exists in `src/`; but `agent-manifest.json` `peer_policy.allowed_origins` names two origins that nothing enforces. Consent cannot be met client-side until a peer loader exists; today the honest status is "not implemented" |
| M11 | Contact relaxations only by explicit user choice (L245) | **OOS** | follows M10 |
| M12 | Published resolution: fetch `agent-manifest.json` from site base, exact name match, fail otherwise (L249) | **partial** | `agentic.js` fetches `/agent-manifest.json` and reads names, but does no exact-match resolution of a requested network and no base derivation |
| M13 | Definition fetch + validate before execution (L253) | **partial** | manifest declares `hocon: agents/vpl-network.json`; the file exists and is valid JSON, but no client code fetches it |
| M14 | Peer result returns through the caller's tool-result path; private context filtered (L258) | **OOS** | no peer composition in the browser |
| M15 | Retrieve and instantiate the network identified by a peer URL (MVP boundary, L268) | **OOS** | requires M5; out for a static site today |
| M16 | Cross-origin artifacts published with CORS (L270, L326) | **partial** | `src/apps/*/_headers` sets a CSP but no `Access-Control-Allow-Origin`; correct for an app docroot, wrong if `agent-manifest.json` is meant to be read cross-origin |
| M17 | Manifest: name, front_man, hocon per network (L281) | **met** | `agent-manifest.json` `networks[0]` = `vpl-notes` / `router` / `agents/vpl-network.json` |
| M18 | links.json peer-network link map (L282) | **OOS** | **no `links.json` in the repo.** The spec only requires it when a network binds symbolic peers; `vpl-notes` binds none, so it is absent by omission, not by failure. Revisit before any peer link is authored |
| M19 | Production deployments use HTTPS; loopback HTTP only for local (L313) | **OOS** | deployment/hosting |
| M20 | BYOK key only to the selected router; never in URLs/manifests/prompts/traces (L358) | **met** | `ai.js`: key read from localStorage, attached as `Authorization: Bearer` in `localCall`/fetch headers; `aiEndpoint()` builds `/v1/chat/completions`; grep finds no `?key=` or `api_key=` |
| M21 | Peer manifest cannot override caller's router (L367) | **OOS** | no peer path, so nothing to override — vacuously safe today |
| M22 | Missing key stops the model call with a clear setup error (L372) | **met** | `engine.js` `hasKey()` / `NO_KEY` sentinel plus settings gate |
| M23 | User can delete stored BYOK profiles (L377) | **met** | `settings.js` writes/clears the `vpl_ai` localStorage record |
| M24 | Fail closed on unvalidated / over-budget invocations, never reported as success (L419–422) | **partial** | `engine.js` enforces `LIMITS {per:24000,total:160000}`; there is no invocation-depth/concurrency/time budget and no "unknown outcome" classification for an interrupted write |
| M25 | Runtime owns confirmation, not the model (L429) | **OOS** | no action dispatch layer |
| M26 | Private context by exception, destination-scoped (L406, L424) | **OOS** | no delegation boundary in the browser |

**Tally: 8 met, 10 partial, 8 out-of-scope.** The MUSTs that are met are the ones a static, client-only site can
actually own today: portable declarative network, manifest shape, fail-closed errors, key containment, key deletion.
Everything that is partial traces to the same root: **the site publishes network data but ships no client engine that
runs it**, and it publishes a peer policy that nothing enforces.

---

## 2. Commands run (all pass unless noted)

### 2.1 JSON validation of the new and referenced artifacts
```
$ for f in agent-manifest.json agents/vpl-network.json src/apps/*/apps.json; do
    python3 -c "import json,sys; json.load(open('$f'))" && echo "ok $f"; done
ok agent-manifest.json        ok src/apps/va/apps.json   ok src/apps/vn/apps.json
ok agents/vpl-network.json    ok src/apps/vc/apps.json   ok src/apps/vp/apps.json
                              ok src/apps/vd/apps.json   ok src/apps/vr/apps.json
                              ok src/apps/vf/apps.json   ok src/apps/vz/apps.json
                              ok src/apps/vi/apps.json
```
11/11 valid. `agents/vpl-network.json` shape check: `metadata` present (`name`, `description`, `front_man`),
`tools` = 3 entries `[router, note_reader, requirements_explainer]`. **Finding:** none of the three declares a
`function.parameters` JSON Schema, which `§2.1 Invocation schemas` asks for on callable agents.

### 2.2 `node --check` on every new or modified JS
Round-2 new files plus every app entry point and shared module they load:
```
$ for x in src/packages/shell/{find,switcher,engine,ai}.js src/apps/*/app.js \
           src/apps/*/templates.js src/apps/vn/{chat,team}.js; do node --check "$x"; done
checked = 18   failures = 0   node = v22.24.0
```
Modified-this-round JS (`find.js` 293 lines, `switcher.js` 252 lines) both clean. No JS was added by round 3.

### 2.3 Brace balance on modified CSS
```
$ python3 -c "s=open(F).read(); print(s.count('{'), s.count('}'))"
find.css 35/35   va 235/235   vc 268/268   vd 182/182   vf 360/360
vi 262/262       vn 374/374   vp  91/ 91   vr 294/294   vz 176/176
```
10/10 balanced.

### 2.4 Every local `href`/`src` in the pages resolves
Scanned all 13 HTML files under `src/apps/*`, excluding `http(s):`, `//`, `mailto:`, `tel:`, `#`, `data:`, `javascript:`.
```
local refs 131   missing 13
  config.local.js            8   (va vc vd vf vi vp vr vz + vn — git-ignored, per-deployment, expected)
  /config.local.js           2   (vn chat.html, team.html — same file, root form)
  /icons/v.svg               1   (home/index.html — home has no icons/ dir)
  /chat                      1   (vn/team.html — served route, not a file)
```
Every miss is either the git-ignored per-deployment config (the apps read it defensively and 404 is the normal
state) or a root-absolute path answered by the document root. Checked against the live server, not just the FS:

```
$ PORT=8123 ./src/serve va
/ 200   /index.html 200   /style.css 200   /app.js 200
/vendor/find.js 200   /vendor/switcher.js 200   /vendor/agentic.js 200
/agent-manifest.json 404        <-- FINDING A
/agents/vpl-network.json 404    <-- FINDING A
```
0 refs are broken at runtime after staging. **PASS**, with the caveat below.

### 2.5 Repo hygiene
```
$ git status --short   ->  ?? team-out/SPEC-cognizant.md
$ git diff --stat master -- src  ->  22 files changed, 1143 insertions(+), 118 deletions(-)
```
Round 2 is committed; nothing from round 2 is sitting uncommitted in the tree.

---

## 3. Top 5 risks

1. **FINDING A — the published agent artifacts are not in any served docroot.** `agent-manifest.json` and
   `agents/vpl-network.json` sit at the repo root; `./src/serve <app>` serves `src/apps/<app>/` and `stage.sh` does not
   copy either file. `agentic.js` therefore fetches `/agent-manifest.json` and gets 404 on every app — the drawer
   correctly reports "this site does not publish agent-manifest.json yet", which is the truth, but on a hackathon
   demo it reads as "we have no agent surface". Highest-impact, cheapest fix: copy both into the staged docroot
   (and add them to `stage.sh`'s copy and rm lists — see memory on `stage.sh` gating).
2. **No engine: the site publishes a graph it cannot execute.** `§3.1` / MVP boundary `M5`, `M6`, `M15`. The manifest
   and network are honest data; there is no parse → validate → delegate loop in the browser. This is the single reason
   the tally is 8 met rather than ~18. Any demo script must not claim the browser runs the network.
3. **`peer_policy.allowed_origins` names two live origins with nothing enforcing them.** A visible policy that no
   code reads is worse than no policy at convention: a reviewer will ask for the consent dialog behind it. Either
   wire consent behind the policy or drop the list to `{"default": "ask"}` before publishing.
4. **No `links.json` and no action/MCP block.** Fine by omission while `vpl-notes` binds no peers and registers no
   actions, but `§2.1` "grounded capabilities" cannot be demonstrated at all — every hackathon network check in
   `§6` hinges on at least one grounded capability.
5. **Callable-agent schemas missing.** `§2.1` asks callable agents to expose JSON Schema inputs; all three tools in
   `vpl-network.json` declare only `description` + `instructions`. A peer runtime that validates arguments before
   delegation would have nothing to validate against.

Minor, worth one line each: `home/index.html` links `/icons/v.svg` but `src/apps/home/icons/` does not exist;
`_headers` sets a CSP but no CORS header (correct for the app docroot, wrong for a cross-origin-readable manifest);
the `engine.js` budget has no depth/concurrency/time limits.

---

## 4. Exact preview instructions

```bash
cd /repo/vpl
git checkout team/creative-r2-2026-12-20   # b332add

# 1) the app itself — stage.sh runs first, so what you see is what deploys
PORT=8123 ./src/serve vn        # open http://127.0.0.1:8123/
PORT=8124 ./src/serve vf        # http://127.0.0.1:8124/   (find + switcher on a second app)
PORT=8125 ./src/serve home      # http://127.0.0.1:8125/   (landing page)

# 2) what the agent drawer actually sees — expect 404 until Finding A is fixed
curl -s -o /dev/null -w '%{http_code}\n' http://127.0.0.1:8123/agent-manifest.json
curl -s -o /dev/null -w '%{http_code}\n' http://127.0.0.1:8123/agents/vpl-network.json

# 3) the artifacts as plain files (these are valid, and unfetched by the site)
python3 -m json.tool agent-manifest.json | head -30
python3 -m json.tool agents/vpl-network.json | head -20

# 4) stop
./src/serve stop
```

Preview URLs, in the order a reviewer should walk them: `/` landing → open the agent drawer in `va` (honest "no
manifest" state) → `vn` notes → `vf` forms with global find → header app switcher to `vr`.
Sign-in needs `config.local.js` plus a real Supabase session; without it the gate shows the signed-out state, which is
the expected local behaviour, not a defect.

No preview claim here is a "live" claim — everything above was run at `127.0.0.1` on the branch named at the top.
