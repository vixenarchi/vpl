# Klica and the MCP door (1.1.2027)

Klica is the suite's own small AI client (standalone build, ~24 KB of code). It
speaks **MCP over HTTP** to `https://api.terg.hr/mcp`.

## In vpl

1. **Settings → apps** → a name → **connect** → the token `vplmcp_…` appears
   (shown once).
2. Copy it. `revoke` in the same tab ends it at once (a revoked token answers
   401).

## In Klica (standalone v2)

- button **MCP servers** → name, url `https://api.terg.hr/mcp`, token → *add*;
  the list shows the tools (`whoami`, `notes_list`, `notes_search`,
  `notes_read`, `notes_write`), each callable as `mcp__<server>__<tool>`;
- `pi mcp add vpl --url https://api.terg.hr/mcp --header "Authorization=Bearer <token>"`
  does the same in the docker build;
- a wrong token reports `mcp bad: HTTP 401 bad or revoked token` and the rest of
  the client keeps working.

## Download

A public `vf` folder: <https://vf.terg.hr/?s=74b9ace05a6a4089> — unzip, run,
*MCP servers*, name/url/token, *add*. The Windows stick (node + pi + llama +
klica, ~800 MB) stays local.
