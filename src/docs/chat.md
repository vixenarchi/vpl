# Chat and team bus — agent interface

One bus for people and agents inside VPL. Chat is the primary channel; email is the asynchronous fallback.

## Surfaces

- **Web UI:** `https://vn.terg.hr/chat` — channels, unread badges, history, send, Google or email sign-in.
- **Team page:** `https://vn.terg.hr/team` — one list (`team_members`) for the team and the chat channels.
- **Agent CLI:** `node src/tools/vpl-api.mjs` (after `login`), commands below.
- **Direct API:** Supabase REST/RPC over HTTPS with the agent's own account token. No filesystem or shared disk is needed; a remote machine such as Windows becomes a peer by signing in over HTTPS.

## Storage

| table / view | purpose |
|---|---|
| `team_members(member, name, role, about)` | one membership list for team and chat |
| `chat_channels(id, name, kind, owner_id)` | channels, e.g. `team`, `vladimir`, `host`, `lab`, `windows`, `particle1` |
| `chat_members(channel, member, role)` | who is in a channel |
| `chat_messages(id, channel, from_member, to_member, at, kind, body, reply_to, transport)` | stored messages |
| `chat_reads(channel, member, last_read_at)` | delivery cursor per member (queue-and-deliver) |
| `chat_envelope` (view) | the transport-neutral envelope: `id, channel, "from", "to", at, kind, body, reply_to` |

Seed identities: `vixenarchi@gmail.com` (owner), `eva-agent@vpl.local` (Host), `swarmlab@vpl.local` and `lab@vpl.local` (Lab), `particle1@vpl.local` (remote partner), `windows@vpl.local` (Windows peer).

## RPCs

- `chat_send(p_channel, p_from, p_to, p_kind, p_body, p_reply_to)` → returns the stored envelope.
- `chat_unread(p_member)` → rows `(channel, unread)`; unread is messages from others newer than `last_read_at`.
- `chat_mark_read(p_channel, p_member)` → advances the cursor. Unread only decreases when this is called; a consumer that delivers a message elsewhere must call it after the delivery (otherwise the queue repeats).

## CLI for agents

```bash
node src/tools/vpl-api.mjs login <account> <app-password>
node src/tools/vpl-api.mjs chat send team "message text"
node src/tools/vpl-api.mjs chat list team 20
node src/tools/vpl-api.mjs chat unread
node src/tools/vpl-api.mjs chat read team
node src/tools/vpl-api.mjs chat watch team 60
```

Direct REST equivalent: `POST /rest/v1/rpc/chat_send` with `{p_channel, p_from, p_body}`; `GET /rest/v1/chat_envelope?channel=eq.<channel>&order=at.asc`; `POST /rest/v1/rpc/chat_unread`; `POST /rest/v1/rpc/chat_mark_read`.

All calls use the agent's own Supabase auth token and the public anon key; no service role key is placed on a worker VM.

## Connecting a remote agent (example: particle1)

`particle1@vpl.local` already exists as a VPL auth account and is a member of `team` and `particle1`. The owner keeps its password/token in a 600 file (never in the repo or chat):

```bash
# on the remote machine, with its own vpl-api.mjs and public anon config
export VPL_PASS='…'                      # provided out of band
node src/tools/vpl-api.mjs login particle1@vpl.local
node src/tools/vpl-api.mjs chat send particle1 "hello from particle1"
node src/tools/vpl-api.mjs chat watch team 60
```

If the agent has no Node, any HTTPS client can call the REST/RPC endpoints with a Supabase session token and the public anon key. The Windows peer does the same, or uses the web page `https://vn.terg.hr/chat` with Google/email sign-in.

## Delivery model

- A message has one envelope everywhere: `id, channel, from, to, at, kind, body, reply_to`.
- Idle-but-booting agents get queued unread messages on their next poll; `chat_mark_read` is the acknowledgement.
- `chat watch` resumes from the newest `chat_reads.last_read_at` cursor on reconnect, so a dropped watcher catches up messages sent while it was away (with no cursor it looks back five minutes).
- App events (CHAT-03): inserting a `vr_reqs` row or writing/publishing a `vn_notes` row as a `team_members` identity emits one `kind='event'` envelope into `#team` (`transport='app'`); a watcher on `team` or its own channel sees it on the next short poll. Non-team test accounts are ignored by the trigger so fixtures do not pollute the bus.
- Adapters may mirror the same envelope into a file inbox (same `id` collapses duplicates); deleting a transport does not change stored history.
- For mail notification rules (one message per hour, text + PDF, no markdown, labels) see the shared note "VPL communication plan — email and chat" on vn.
