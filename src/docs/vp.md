# vp · keys, codes and the door

At https://vp.<your-domain> (production: Pages project `vpl-vp`).

Two halves that share one table:

1. **a key of record** — one model key saved on the account (`vpl_ai`), adopted
   by every app, on every address, in every browser.
2. **codes and the door** — a code is a slip: *N calls, valid until a date*.
   Redeeming it gives a person a key of their own (`vp_…`). Their apps use that
   key against `https://api.<your-domain>/vp`, which spends **the issuer's** provider
   key, one credit per call.

The sentence: *one key in your profile; every app spends it; a code you hand out
has calls and an expiry.*

## The tables

```
vpl_ai      user_id, url, model, api_key, updated_at        one row per person
vp_codes    owner_id, code_hash, label, credits, valid_until,
            revoked, redeemed_by, redeemed_at                the slip
vp_keys     code_id, owner_id, holder_id, key_hash, label,
            credits_left, valid_until, calls, revoked,
            last_used_at                                     what a slip becomes
vp_charges  key_id, app, model, in_tokens, out_tokens, ms,
            status, created_at                               the ledger
```

`vpl_ai` is the only table without an app prefix: it is the one thing every app
may read, and nobody else can read any of it.

**Nothing in the database can reprint a code or a key.** Both are stored as
`sha256` hex; the plaintext exists once, in the answer to `vp_make_codes` /
`vp_redeem`, on the screen. Same rule as share links.

## The door

```
POST https://api.<your-domain>/vp
Authorization: Bearer vp_…
{ model, messages, max_tokens?, temperature? }
```

- Apps build their endpoint by appending `/v1/chat/completions` to the base
  address they are given, so `/vp/v1/chat/completions` is the same door
  (`src/apps/api/functions/vp/[[path]].js`).
- The provider's answer is passed back as it arrived, with
  `X-Vpl-Credits` and `X-Vpl-Calls` on the response.
- The model actually used is **the issuer's**, not the caller's guess; the
  `model` in the request is only a name the app shows.
- Only hosts on `ALLOWED` in `src/apps/api/functions/vp.js` are forwarded to, and
  only origins on `ORIGINS` may call it — both lists live in the one file, and
  the file is short enough to read in a sitting.
- A request with **no Origin** is a server, not a page (an app's own
  `/api/chat` forwarding, `curl`, a script): the vp key is the credential and
  CORS is not authentication, so it is let in. A browser always sends an Origin,
  so a wrong page is still refused.

Refusals, in sentences a person can act on:

- `401 use a vp key here, not a provider key`
- `403 that key is not one of ours` / `that key was revoked` / `that key is out
  of calls` / `that key expired on 31 Mar 2027`
- `403 the person who made this code has no model key saved`
- `403 the issuer's address … is not one this door forwards to`

## The rules that keep it a drawer and not a billing system

- **One credit = one call**, whatever its size. Tokens are logged for
  information, never priced. A price table would make this an invoice.
- **Spend before the call, settle after.** `vp_spend` locks the key row
  (`for update`), refuses when out of calls, decrements and hands back the
  issuer's key. Two parallel calls cannot both pass when one credit is left.
- **A failed call gives the credit back.** `vp_settle` writes the charge with
  the upstream status; status ≥ 400 refunds one credit. The provider's outage is
  not the holder's fault.
- **The ledger holds metadata only** — app, model, tokens, milliseconds, status.
  No prompt, no answer, no address.
- **Codes are one-time.** A redeemed code says when it was taken and by whom;
  the slip is spent even if the key is later revoked.
- **A person needs an account to redeem**, so the calls are theirs and the
  ledger can show them.

## What this costs in trust, said plainly

`vp_spend` and `vp_settle` are `service_role` only, and the proxy holds the
**service-role key** in `vpl-api`'s environment
(`wrangler pages secret put SUPABASE_SERVICE_KEY --project-name vpl-api`). That
is the largest secret in the suite: it can read every table. The function that
holds it is one file, it does one job, and it never echoes the provider key.

The provider key itself becomes a server-side secret for the duration of the
call. That is the price of the convenience, and it is why stage 1 (a key of
record, no proxy) was built and used first.

## The screen

One page, five cards, no navigation:

- **make codes** — how many, calls each, until when, a label. The slips appear
  once; `copy all` and `print the slips` are there because a slip is a thing you
  hand over. If there is no model key on the account, a warning says so before
  you make codes that would be refused.
- **codes you made** — label, calls, expiry, and whether it is `waiting`,
  `taken 3 Nov 2026` or `revoked`; `revoke` stops a slip before it is used.
- **use a code** — paste it, and the page answers with the address, the model
  and the key, plus **use it in this browser** (writes `vpl.ai` with the door as
  the address, so every app on this origin uses it at once).
- **keys** — everything held or given out: calls left, expiry, calls used,
  `yours` / `given out` / `spent` / `revoked`.
- **what was spent** — the last fifty charges: model, tokens, milliseconds,
  `answered` or `refused 402`.

## Limits

- **50 codes at a time**, at least one call each, expiry can be empty
  ("no expiry") and cannot be in the past.
- **Calls are not parallel-managed**: each key's allowance is enforced per call,
  so two apps using the same key at the same moment simply spend two credits.
- **No streaming, no images**, `max_tokens` capped at 4096 in the door.
- **Codes are for people, not machines**: no API for making codes, no webhooks.

## Tests

```
PORT=8106 OAUTH_PORT=0 ./src/serve vp
cd src/apps/vn/test && VP_URL=http://127.0.0.1:8106 node vp-check.mjs   # 33
node vp-proxy.mjs                                                   # 19
```

`vp-check` proves the drawer end to end with two accounts: slips are shown once,
the database holds only hashes, a guest takes a code and gets the door, the door
refuses a provider key (401), a foreign key (403), and answers CORS; revoking is
visible to both sides; a used code and a made-up code each get a sentence.
`vp-proxy` runs the real function with both ends faked, so the success path —
the issuer's model, the credit cap, the ledger row, the refund on 503, the
refusal to forward off-list — is proven without spending anything.

## Not built, and refused on purpose

- credit prices, money, invoices, refunds, reconciliation against provider bills;
- teams, seats, organisations, national scope;
- per-request rate limits beyond the allowance itself;
- key rotation, IP allowlists, usage charts, dashboards;
- a code that can be read again (the slip is the record).

The reason is the same as everywhere in this suite: the moment credits have a
price, vp stops being this app.

## The first real call, and everything it found

On 2026-11-23 the chain was finally used the way it is meant to be: an agent
with a shell, a vp key as its model, and a real provider behind the door. It
took four fixes, all of them invisible to the proxy tests because those fake the
database.

- **`vp_spend` never worked.** `column reference "credits_left" is ambiguous` —
  the function returns a table with a `credits_left` column, so inside its own
  `UPDATE` the bare name matched both the output parameter and the table column.
  Every real call failed with a 400 while every faked one passed. The column is
  qualified now, and the lesson is written into `src/tools/test-vp-live.sh`: one real
  call, one real credit, two seconds.
- **The model is the issuer's, not the caller's guess.** The door documented
  that and the SQL did the opposite (`coalesce(p_model, a.model)`), so an agent
  that calls its model `nemotron` sent `nemotron` upstream and got a 404 for a
  model that does not exist. Now the caller's `model` is only a label on the
  ledger row; what reaches the provider is what the person who saved the key
  chose.
- **An agent needs tools, so the door relays them.** The body is still an
  allowlist — `model`, `messages`, `max_tokens` (capped 4096), `temperature`,
  `top_p`, `stop`, `tools` (capped 64), `tool_choice`, `response_format`,
  `parallel_tool_calls`, `stream`, `stream_options.include_usage` — and
  everything else a client sends (`store`, `metadata`, provider knobs) is
  dropped. Without `tools` an agent through the door is a chatbot with a shell it
  cannot reach.
- **A stream is relayed whole, not chunk by chunk.** The door has to read the
  bytes to count the tokens anyway, so it buffers the SSE transcript, reads the
  last `usage` it finds, settles, and hands the transcript over as
  `text/event-stream`. Slower to arrive, honest about the cost; the suite is one
  call at a time by design.

One thing this deliberately does not fix: **Gemini behind the door cannot carry
an agent's tools**, because its OpenAI-compatible surface demands a
`thought_signature` on every function-call part it is handed back, and a generic
OpenAI client does not echo one. Gemini works as *pi's own provider* (pi's Google
client keeps the signature) and works through the door for plain chat; an agent
that uses tools wants an OpenAI-shaped upstream — NVIDIA `nim`, DeepSeek,
OpenRouter — which is what the agent now uses.

The numbers from that first run: a terraform job, **157 s**, six files,
`terraform validate` saying *Success*, and **44 credits** spent — one job is
dozens of calls, which is exactly why the ledger counts calls instead of pricing
tokens.

## Making a slip, and what it costs

A `vp_` key is a slip of N calls with a date on it. It is the only credential
this suite issues itself, and it is the one to use for anything automated — an
agent in a container, a test harness, a script — because it is boundary-limited
and every call lands in `vp_charges`.

```bash
# mint a new slip for the agent account, and write ~/.config/vpl/agent.env
MODEL_KEY=… node src/tools/agent-vp-setup.mjs --credits 200 --days 180
```

`MODEL_KEY` (or `AGENT_MODEL_BASE` + `AGENT_MODEL`) is the **provider** key the
door will spend: it is saved into `vpl_ai` for the agent's own account and never
leaves the database again. `--credits` is how many model calls the slip carries;
one credit is one call whatever its size.

### Counting what is left

`credits_left` lives on `vp_keys`, and the issuer may read their own rows. Sign
in as the agent and look:

```bash
# one row per slip; `calls` is how many were actually made
curl -s "$URL/rest/v1/vp_keys?select=label,credits_left,calls,valid_until,revoked" \
  -H "apikey: $ANON" -H "Authorization: Bearer $TOKEN"
```

**Reading `agent-slips.env` while writing it truncates it first.** A one-liner
like `open(spare,'w').writelines(l for l in open(spare) …)` empties the file
before it reads it, and since a slip's plaintext is shown once, those calls are
gone for good. Read the lines into a variable, then write. It cost three slips
the first time it happened.

Spare slips are kept in `~/.config/vpl/agent-slips.env` (mode 600), one
`VPL_MODEL_KEY=` line each, 300 calls apiece. When a slip empties, move a line
into `agent.env` — that is the whole recovery procedure, and it takes a second
rather than a re-mint.

The plaintext of a key is shown **once**, when it is minted. Nothing can recover
it afterwards — `vp_keys.key_hash` is a hash and `vp_codes.code_hash` is another
— so a slip that runs out is replaced, never looked up. Re-minting is normal and
cheap; keeping the old one around is what makes a rail look broken.

### What "out of calls" means, and what it does not

`{"error":"that key is out of calls"}` is the door saying the slip is spent. It
is not a sign that the app, the model or the provider is broken, and it is the
one failure that looks like a code bug from inside a page. When you see it:

1. check `credits_left` as above;
2. if it is 0, mint a new slip and put it in `~/.config/vpl/agent.env`;
3. reload the app — the key is read from the account, not baked into a page.

A long job eats calls fast, which surprises people who think of a "call" as a
chat message. Summarising a 1000-page document in parts is ~40 calls before any
folding: the ledger is doing exactly what it says, and the number to raise is
`--credits`.

## The models this suite actually spends

Two different things share the word "model key", and mixing them up is how a
GCP bill gets blamed on a repository that never called it:

| what | where it lives | who spends it |
| --- | --- | --- |
| provider key (NVIDIA `nim`, Gemini, OpenAI…) | `vpl_ai`, one row per account | nothing directly — the door or the page uses it |
| `vp_` slip | `~/.config/vpl/agent.env`, and `vp_keys` as a hash | `api.terg.hr/vp`, one credit per call |

The agent's provider is recorded in the same row as its key, so "which model did
this cost" is a query, not a guess:

```bash
curl -s "$URL/rest/v1/vpl_ai?select=url,model" -H "apikey: $ANON" -H "Authorization: Bearer $TOKEN"
# https://integrate.api.nvidia.com/v1 | nvidia/nemotron-3.5-lightning-30b-a3b
```

**Nothing in this repository calls Cloud Run.** There is a `eva-granite`
service in `europe-west1` on the same GCP account (image `granite4.2-3b:v1`) and
it answers `403` to the public because it wants an identity token. No file under
`src/` mentions `granite`, `run.app`, or a GCP project id. So: the suite's
spending goes to whatever `vpl_ai` names, and GCP credit is spent by whatever
*else* you pointed at that service — not by the gate and not by the apps.
