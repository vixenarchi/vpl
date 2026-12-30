# The agentic side — what a site publishes, and what the panel does

vpl is nine static apps. The same files also make each app's site a small **agent network**
in the shape the Open Agentic Web MVP asks for: one public JSON that names the network, one
resolved definition, and a runtime that runs it in the browser on the visitor's own key.

## The three files

| file | where it is served | what it says |
| --- | --- | --- |
| `agent-manifest.json` | `/agent-manifest.json` | version, name, the networks (`name`, `description`, `front_man`, `hocon`), the default llm, the peer policy |
| the network definition | the `hocon` path — today `/agents/vpl-network.json` | `metadata` (name, description, `front_man`) and `tools`: each with `name`, `function` (description + input schema), `instructions`, and the `tools` it may delegate to |
| the runtime | `vendor/agentic.js` (staged from `src/packages/shell/agentic.js`) | reads the manifest, lists the networks, runs the front agent |

Both are plain files in the app folder (`src/apps/vn/agent-manifest.json`,
`src/apps/vn/agents/vpl-network.json`). `./src/deploy` copies the app root, `lib/`, `icons/`,
`vendor/`, `functions/`, `assets/`, `img/`, `fonts/`, **`agents/`** and `.well-known` — so
publishing a network is `git push` + `./src/deploy <app>`. No build, no registry, no server.

## The network we publish (vpl-notes)

```
router (front)  ──►  note_reader            questions about the published notes
                └──►  requirements_explainer  one vr requirement ref: its sentence,
                                              its class (must/optional/wish), a check
```

`router` carries the instructions that decide which of the two answers, and nothing else:
a question that fits neither is refused in one sentence.

## The panel (✦ in the bar)

`vendor/agentic.js` adds a ✦ button to the bar of every app (the shell is copied in).
It opens a dialog that:

1. fetches `/agent-manifest.json`, says in one sentence what each network does;
2. on **ask this network** fetches the definition the manifest names, checks that the
   `front_man` is one of its tools, and asks that agent — `system` = its instructions,
   `user` = your question;
3. calls the model with **the visitor's own key** (settings → model): through the suite's
   door (`api.terg.hr/chat`, `proxy` in `config.local.js`) because most model endpoints do
   not send CORS headers, and straight out if there is no door. The key is never stored on
   the server; the door relays one call.

Everything it cannot do is said out loud — a 404 manifest, a manifest that is not JSON,
a definition with no front agent, no model key.

## Fail closed

- the manifest is read with `cache: 'no-store'`; a network list that is a map or a list is
  both accepted (the reference implementation uses a map);
- a missing `hocon`, a definition that is not JSON or a `front_man` that is not in `tools`
  each stop before any model call;
- the answer is shown only if the model door answered `choices`; an `error` from the door is
  printed as it came.

## Trying it

```bash
./src/serve vn             # http://127.0.0.1:8102
# sign in, press ✦, "ask this network", type: what does vr-12 say?
```

Live: <https://vn.terg.hr/agent-manifest.json> ·
<https://vn.terg.hr/agents/vpl-network.json> ·
the start page <https://vpl.terg.hr/>
