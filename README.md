# Terg · vpl — vixen productivity lite

**Vixen: eleven daily helpers that share one account, one look and one database.**
Notes, ideas, requirements, a dictionary, documents, compliance, keys, architecture, files, a start page and a team chat. Nothing to install — Cloudflare serves the pages, Supabase holds the rows.

No framework. No bundler. No build step. No server of ours to keep warm. **Zero euros to try it.**

[npm-free]: # "there is no package.json at the root, and nothing to install"
[Apache-2.0]: LICENSE

![made without a framework](https://img.shields.io/badge/framework-none-b4531f)
![no build step](https://img.shields.io/badge/build-none-0f7f7a)
[license](https://img.shields.io/badge/license-Apache--2.0-1f1d1a)
[![version](https://img.shields.io/badge/version-0.27.1-1f1d1a)](https://github.com/vixenarchi/vpl/blob/master/CHANGELOG.md)

---

## Try one, right now — nothing to install

| | app | what it is | open |
|:-:|---|---|---|
| ✍️ | **vn** | a tree of notes with a reader — the one everybody starts with | **<https://vn.terg.hr>** |
| 💡 | **vi** | an idea funnel: context → ideate → explore → select one → simulate | **<https://vi.terg.hr>** |
| 📋 | **vr** | requirements: a sheet of testable sentences, must / optional / wish | **<https://vr.terg.hr>** |
| 📖 | **vz** | a dictionary of keys and values, publishable read-only | **<https://vz.terg.hr>** |
| 📄 | **vd** | documents: papers in, the thing you have to write out | **<https://vd.terg.hr>** |
| ✅ | **vc** | compliance: rules and proofs in, one verdict per control out | **<https://vc.terg.hr>** |
| 🔑 | **vp** | a key drawer and credit codes; one credit is one call | **<https://vp.terg.hr>** |
| 📐 | **va** | architecture: the pile in, a box list out, as text or a drawing | **<https://va.terg.hr>** |
| 🗂️ | **vf** | files: folders of documents, sketches and zips, shared by link | **<https://vf.terg.hr>** |
| 🧭 | **vpl** | the start page: the ten in one wheel, one line each — and the public directory | **<https://vpl.terg.hr>** |
| 💬 | **vm** | chat and team: channels, messages, minutes, a recording switch — and the agent | **<https://vm.terg.hr>** |

One account works in all of them. Sign in at any address, open another, and you are already in.

**What 0.27 adds on top of the eleven:** the language and the theme ride with the account
across every app; **an AI client of yours can work in your account over MCP** —
`https://api.terg.hr/mcp`, a `vplmcp_…` token made in **settings → apps**
([the door](src/docs/api.md), [Klica](src/docs/mcp-klica.md)); a **public directory** of what
people published, with *add to mine* ([directory](src/docs/directory.md)); a **chat agent** —
`!do <one sentence>` in vm makes notes and ideas for you ([agent](src/docs/chat-agent.md));
a `?` in the settings head says what the tab you are on does; and a **new account starts with
one note**, *Start here — how vpl works*.

**Run it yourself:** [`INSTALL.md`](INSTALL.md) — Docker in one command (the image ships a
demo login `vpl` / `vpl01!`), the no-install desktop build, or from zero on free Supabase +
Cloudflare Pages / a free GCP e2-micro. Written for a person and for an agent.

**Version 0.27.1** — [what a version means here](src/docs/versioning.md) · [changelog](CHANGELOG.md).

**What costs money:** nothing to start. The parts that talk to a model need a key — yours from any provider — or credits bought at [vp](https://vp.terg.hr), where one credit is one call whatever its size.

---

## What this is, in one screen

```text
src/apps/{vn,vi,vr,vz,vd,vc,vp,va,vf}   one folder per app: html, css, app.js, lib/db.js
src/apps/api                          one CORS door to model providers + a search door
src/packages/shell                    the shared look, settings, rail, dock — copied in by stage
src/supabase/migrations               99 numbered migrations; the whole schema
src/tools                             stage, deploy, test-all, vpl-api, vpl-mcp, secrets-check
src/docs                              the specification, the rules and their proofs, recipes
src/agent                             the worker that takes a va job and writes it back
```

Everything that is code, docs, migrations, tests or tooling lives under **`src/`**. The repository root is this page, three markdown files, a licence and three dotfiles — because a column of folders is a worse first impression than a sentence.

---

## Run it on your machine — three commands

```bash
git clone https://github.com/vixenarchi/vpl && cd vpl
cp src/apps/vn/config.example.js src/apps/vn/config.local.js   # paste your project url + anon key
PORT=8102 ./src/serve vn
```

`./src/serve <app>` stages the shared shell and serves one app with no cache, so a changed file shows up on reload. `./src/serve stop` stops it. Nothing else is installed, ever.

Publish one app: `./src/deploy vn` (Cloudflare Pages, one project per app, one custom domain per project).

---

## Do not trust it — check it

```bash
./src/tools/test-all.sh          # 89 groups in 38 lanes (VPL_JOBS=8 runs 8 lanes at a time)
./src/tools/stage.sh --check     # is every app carrying the current shell?
./src/tools/secrets-check.sh     # every commit, every file: no key in the history
```

The suite needs two accounts of your own project (`VPL_EMAIL` / `VPL_PASS`), and it is built on one rule: **a skip is not a pass** — a group that exits `78` is counted as skipped and the run is not green.

| what is proved | where |
|---|---|
| the bar, the gear, five tabs, the dock, print — per app | `chrome-check` (47–50 × 8) |
| the rail: drag, arrows, Home/End; a shared row says `shared` and carries `remove` (its grant waits in your bin) | `rail-check`, `shared-rail-check`, `rail-share-bin`, `desk-share-bin` |
| each app's own product, walked like a person | `vi-check` 20, `vi-flow` 37, `vr-check` 59, `vz-check` 53, `vd-check` 47, `vc-check` 41, `vp-check` 33, `va-check` 47 |
| the funnel with a model in it: bubble before field, refusals quoted, a dead relay named | `vi-flow` |
| who may do what: six apps × two roles × a stranger | `authz-matrix`, `authz-confirm` |
| a shared thing goes to your bin first, restores, and only ✕ from the bin removes your link | `leave-check`, `vf-check`, `rail-share-bin`, `desk-share-bin` |
| the door, the policy, the redirect walk, the bound | `door-check`, `csp-check`, `fetch-check` |
| no key in any commit, in any file | `secrets-check` |

---

## The rules it is written against

- **One account, one look, one database.** A new app is a folder, not a platform.
- **A page that needs a script to render is slower than the product.** Nothing third-party: no analytics, no beacon, no cookie banner, no font CDN.
- **A token is a person; the service key is never held by a tool.** Row-level security is the lock, not the key.
- **A skip is not a pass.** Exit `78` is counted and printed.
- **A finished job is a record.** A refusal nobody can see is not a refusal.
- **Colour is never the only signal**, and typed text is never centred.

Every rule that has cost somebody a bug is in **[`src/docs/rules.md`](src/docs/rules.md)** — rule, reason, and the test that proves it.

---

## Reading order

| read this | to get |
|---|---|
| [`AGENTS.md`](AGENTS.md) | the page an assistant should read first: three commands, ten rules that bite, where things live |
| [`src/docs/start-here.md`](src/docs/start-here.md) | the tour, in the order the suite was built |
| [`src/docs/versioning.md`](src/docs/versioning.md) | SemVer 0.x: what a feature (0.X) and a fix (0.X.X) bump, and how a version ships |
| [`CHANGELOG.md`](CHANGELOG.md) | what changed in each version |
| [`src/docs/current-deployment.md`](src/docs/current-deployment.md) | what exists and where it runs: every address, every table, every provider |
| [`src/docs/where-things-run.md`](src/docs/where-things-run.md) | the same inventory including the front door and what is still the editor's |
| [`src/docs/cookbook.md`](src/docs/cookbook.md) | recipes: run one app, add a table, add a bin, add a ninth app, deploy, back up |
| [`src/docs/api.md`](src/docs/api.md) | the way an agent works without a browser: `src/tools/vpl-api.mjs` and the five MCP tools |
| [`src/docs/chat.md`](src/docs/chat.md) | chat/team bus: tables, RPCs, CLI, remote-agent connection (e.g. particle1) |
| [`src/docs/rules.md`](src/docs/rules.md) | every rule that cost somebody a bug, with the test that proves it |
| [`src/docs/i18n.md`](src/docs/i18n.md) | languages: the label catalogue (en/hr/de), the runtime, the setting |
| [`src/docs/platforms.md`](src/docs/platforms.md) | where vpl runs: GCP, Cloudflare, Postgres combinations, WASM (PGlite) |
| [`src/docs/evolution_history/`](src/docs/evolution_history/README.md) | the working papers: the journal, the day-one specification, the drift list |

An agent can pick this up as it stands: `src/skills/vpl-notes` (a note, its body, a share) and `src/skills/vpl-apps` (a project, its rows, a share) are two skills with working scripts, and `src/tools/vpl-mcp.mjs` is the same surface over MCP.

---

## Licence, and the address

Apache-2.0 — read it, run it, fork it, sell what you build with it. There is no CLA and no contributor form.

Vixen is one of Terg's two streams; the desk is in Falkendorf, Landkreis Erlangen-Höchstadt, Mittelfranken, Bayern. Nothing here is sold, so there is nothing to declare. One address, read by a person: **[req@terg.hr](mailto:req@terg.hr)**.
