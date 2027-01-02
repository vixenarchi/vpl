# The chat agent (1.1.2027)

In `vm` (chat) a message that starts with `!do ` (or `/agent `) is not sent as a
message: it is a **request for work**.

```
!do I got a 100k grant from the department of environment — create ideas,
    documents and a pilot
```

## How it works

1. The text goes to the model set in the apps' settings (the person's own key,
   through `api.terg.hr/chat` or a local endpoint).
2. The system prompt asks for **one JSON object**:
   `{"steps":[{"tool":"note","args":{"title":"…","body":"…"}}],"say":"one sentence"}`.
   Tools: `note` (a note in vn — ideas, documents, plans, pilots), `idea` (a note
   tagged `idea`), `requirement` (a testable sentence).
3. The chat **runs the steps as the signed-in person** — plain inserts through
   the same client the app uses, so row-level security decides.
4. A summary lands in the channel: `say · note: <title> (<id>) · …`. A step
   whose fields are missing, or a tool the agent does not know, is skipped and
   said so.

## What it is not

- It is not a server-side agent: the loop lives in the browser tab, on the
  person's key, and nothing runs after the tab is closed.
- It writes notes only today. `vr`, `vi`, `vd` get their own branches the day
  the step shape can name a project.
- A sentence the model misreads produces the wrong notes — the answer in the
  channel names every row it made, so it can be undone (vn's bin).
