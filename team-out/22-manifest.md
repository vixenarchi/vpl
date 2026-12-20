# 22 — Manifest and network publication

Round 3, Developer 1. Client side only: two static files, no server code, no database, no keys.

## Files

| File | What it is |
| --- | --- |
| `/agent-manifest.json` | Site manifest. `networks[]` holds `name`, `description`, `front_man` (`router`) and `hocon` (`agents/vpl-network.json`, relative to the site base). Plus top-site `llm` (default router + model) and `peer_policy`. |
| `/agents/vpl-network.json` | Resolved, data-only network definition. Three agents: `router` (front) delegating to `note_reader` (questions about published vn notes) and `requirements_explainer` (a vr ref → sentence, class, pass check). |

Both parse with `python3 -m json.tool`. The network is plain JSON that also reads as HOCON (JSON is a subset), so it satisfies the "resolved HOCON data profile" requirement without a converter step. Fields used are only those the spec names: `metadata`, `tools[].name`, `function.description`, `function.input` (JSON Schema), `instructions`, `tools[]` (string references to sibling agents). No MCP blocks, no coded-tool bundle, no actions — none are needed for MVP conformance.

Grounding is deliberately honest: `note_reader` and `requirements_explainer` have no tools. They answer from note text the visitor shares, and say which note to paste when it is missing, rather than fetching content they cannot lawfully reach. That is the fail-closed behaviour the spec asks for, and it avoids claiming a dataset the client does not have.

## How it is served

Static files from the site base — the same origin that serves the apps, e.g. `https://vn.terg.hr/agent-manifest.json` and `https://vn.terg.hr/agents/vpl-network.json`. Nothing dynamic. A judge can curl both.

CORS: a caller at another origin must be able to `GET` both files. On Cloudflare Pages / any static host, add:

```
/agent-manifest.json
  Access-Control-Allow-Origin: *
/agents/*
  Access-Control-Allow-Origin: *
```

or serve both from the same origin as the runtime, in which case CORS is not required (spec §3.4). Public artifacts must be readable without caller credentials — so no cookie-gated path, no auth in front of `/agents/`.

## What a browser fetches

1. A peer-network URL such as `https://vn.terg.hr/agents/vpl-notes` — the runtime takes the path before the last segment as the site base.
2. `GET <base>/agent-manifest.json`, picks the entry whose `name` matches exactly. No match = fail, no fallback.
3. `GET <base>/agents/vpl-network.json` (resolved against the site base), validates it, then runs it in the caller's browser with the caller's router and limits. Our `llm` block is a default suggestion for our own site only; a peer inherits the caller's router and cannot be overridden by us.

## What still needs a server

Nothing for publication and loading. The two files are enough for the MVP check "publish a manifest and a network and load it".

A server would be needed only if we later want to:

- ground the agents in real notes/requirements on demand (an MCP endpoint or a same-origin read API), which today we do not expose;
- offer default inference without a visitor key (a router endpoint absorbing cost);
- satisfy the cross-origin "load a peer from a second origin" check with a live second host, if `vn.terg.hr` and `vr.terg.hr` are not both deployed.

`links.json` is absent on purpose: this network refers to no external peer networks by symbolic name, so there is nothing to bind.
