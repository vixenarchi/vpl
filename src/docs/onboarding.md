# Onboarding — the first ten minutes of a new account (1.1.2027)

What a person meets from the moment they sign up, what they can do without
asking anybody, and where the help lives.

## 1. The account and the eleven apps

One account opens all eleven: `vn` notes, `vi` ideas, `vr` requirements,
`vz` dictionary, `vd` documents, `vc` compliance, `vp` keys & codes,
`va` architecture, `vf` files, `vpl` start, `vm` chat & team.
Sign in at any address, open another, and you are already in (one SSO cookie on
`.terg.hr`).

## 2. The first note

A new account is never an empty screen: it starts with one note —
**“Start here — how vpl works”** (English). It is a normal note: it can be read,
moved, deleted, and the same text is what the `vpl` gate links to; nothing is
created again once you have had it once.

## 3. Settings (⚙ or the gear at the top right)

Seven tabs, the same in every app:

| tab | what it is |
|---|---|
| **model** | provider, address, model name and the key this browser uses |
| **search** | the search behind “find facts” (Tavily or Serper) |
| **key** | the model key held by your *account*: one key for every app and machine |
| **theme** | paper / ink / comic, the language (en, hr, de, ru, pl), the chat line |
| **you** | the name we call you, a new password, deleting everything |
| **team** | the people you share with |
| **apps** | AI clients (Codex, Claude Code, Klica, any MCP client) that may work in your account |

Every tab has a **`?`** in the head: one short paragraph about where you are.

## 4. The key

- **key** tab → *save to my account* — then every app fills it in by itself.
- Without a key the apps still open; only the model parts ask for it.
- The key goes from the browser straight to the address shown; it is not stored
  by us.

## 5. Sharing, and the bin

- A share goes to **a person** (an address or a username): the other side
  accepts or declines; it lands in their bin.
- A **public link** is read-only for whoever opens it.
- Deleting puts a thing in the **bin** of its app; from there it can come back
  or go for good.

## 6. The public directory

On `vpl.terg.hr` below the wheel: everything people published (notes, dictionary
entries), searchable, with **add to mine** — a copy into your own space.

## 7. Your own AI client (MCP)

1. **Settings → apps** → a name → **connect** → token `vplmcp_…` (shown once).
2. In the client: URL **https://api.terg.hr/mcp**, header `Authorization: Bearer <token>`.
3. In **Klica**: *MCP servers* → name, url, token → *add*. Download:
   <https://vf.terg.hr/?s=74b9ace05a6a4089>.
4. Tools: `whoami`, `notes_list`, `notes_search`, `notes_read`, `notes_write`.
   *revoke* in the same tab ends a token at once.

## 8. The chat agent

In `vm` a message that starts with `!do ` is a request for work:

```
!do I got a 100k grant — create ideas, documents and a pilot
```

The model plans steps (`note`, `idea`, `requirement`) and the chat runs them as
you; the room gets a line naming every row it made.

## 9. Help while working

- **`?`** in the settings head — what this tab does.
- **`help`** typed in the chat — what this screen does.

## 10. Where the documentation lives

`README.md` (the tour), `INSTALL.md` (run it yourself), `src/docs/` (one page per
subject: `directory.md`, `chat-agent.md`, `mcp-klica.md`, `api.md`, `i18n.md`,
`limitations.md`, …), and `CHANGELOG.md` for what changed when.
