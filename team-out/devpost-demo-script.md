# Demo video — shot list (under 2 minutes, narrated)

> The challenge asks for a video **under two minutes**, narrated by the entrant, on YouTube.
> Below is the shot list: what is on screen, and one sentence to say over it.

| # | screen | say |
| --- | --- | --- |
| 1 | `https://vpl.terg.hr` — the wheel of nine | "Nine small web apps — notes, requirements, documents, files — one account, one look, and no server of ours in the middle." |
| 2 | Open `vn.terg.hr`, sign in | "The browser talks to Postgres directly; row-level security is the lock, the anon key is public by design." |
| 3 | `curl -s https://vn.terg.hr/agent-manifest.json \| jq` | "The same site publishes an agent network in one JSON file — a manifest the spec asks for, served from the same static bundle. `git push` and a deploy, nothing else." |
| 4 | `jq '.tools[].name'` on `agents/vpl-network.json` | "Three agents: a router, a note reader, a requirement explainer — with their instructions and input schemas in the file." |
| 5 | ✦ button in the bar → the panel lists `vpl-notes` | "The ✦ panel in every app is the visitor's door: it reads the manifest and lists what the site can do." |
| 6 | "ask this network" → type: *what does vr-12 say?* → answer appears | "Asking runs the front agent in this page, on my own model key — through the suite's tiny relay; the site host pays for no call." |
| 7 | DevTools → Network: request to `api.terg.hr/chat`, no key stored | "The key never leaves the browser as stored state: the relay forwards one call and keeps nothing." |
| 8 | Break the manifest (rename it) → the panel says so | "A missing manifest, a definition with no front agent, no model key — each is said out loud, never a blank box." |
| 9 | `./deploy vn` terminal | "Publishing a new network is the same two commands as publishing the app: no build step, no registry, no server." |
| 10 | close on `https://vpl.terg.hr` | "Nine apps, one open agent network — built on the web we already have." |

**Length:** ~90 seconds (each shot 8–10 s).
**Do before recording:** make sure the test account is signed in on `vn.terg.hr`, a model key is in
settings (⚙ → model), and the manifest + network are live (curl both).
