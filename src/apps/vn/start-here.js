/* The start-here note, as a string: fetching ./start-here.md from the page
 * landed on the single-page fallback and the note arrived as the whole HTML.
 * A module string is always the text. */
export const START_HERE = `# Start here — how vpl works

One account, eleven apps, one idea: whatever the model writes, it reads from **your** papers.

## The 11 apps

- **vpl** · start — the front page · **vn** · notes — a tree of notes with a reader
- **vi** · ideas — an idea funnel · **vr** · requirements — a sheet of testable sentences
- **vz** · dictionary — keys and values, publishable by link · **vd** · documents — papers in,
  the document you have to write out
- **vc** · compliance — rules and proof in, a verdict per control · **vp** · keys & codes —
  a key drawer and credit codes
- **va** · architecture — boxes and arrows · **vf** · files — folders, sketches, zips
- **vm** · chat & team — team messages with a document dropped in

The switcher (top-left, ▾) jumps between them; all share one sign-in (Google or e-mail +
password) and one place for your model key.

## Sharing

Every job, note and standard has a **share** button — two ways, and they are different:

- **a link** — anyone who has it can read, no account needed.
- **a person** — type an address and pick **can read** or **can write**: a reader sees the inputs
  and outputs, a writer may add inputs, write outputs and generate. The name, the template and
  the sharing stay with the owner.

Sharing by address is a **grant** (it appears in their list), not a link. Taking a copy of
someone's shared item is **copy to mine**.

## The bin

Deleting puts things in the **recycle bin**, per app (🗑️ in the bar): **restore** or delete for
good — no undo after that. In vn a deleted note takes everything nested under it.

## Settings (⚙) — seven tabs

1. **model** — provider, address, model name, key
2. **search** — the optional search key used by “find facts”
3. **key** — the model key kept with your account, so it follows you into every browser
4. **theme** — light / dark / poster; **language** (en, hr, de, ru, pl)
5. **you** — your name, password, and the delete-account door
6. **team** — the people in your space
7. **apps** — connected AI clients (see below)

## Settings → apps: connecting Codex or Claude Code (MCP)

An AI client of yours can talk to your account with its own token.

- type a **name**, press **connect** → a token starting \`vplmcp_\` is shown **once**; copy it then.
- the door is \`https://api.terg.hr/mcp\`, header \`Authorization: Bearer <token>\` (JSON-RPC 2.0:
  \`initialize\`, \`tools/list\`, \`tools/call\`); tools: \`whoami\`, \`notes_list\`, \`notes_search\`,
  \`notes_read\`, \`notes_write\`.
- each row shows when it was last used, and **revoke** kills it immediately.

## The AI panel (✦)

✦ **run an agent** — a small panel over the current app: the model reads what is on the screen
and answers inside the job. No model button works until a model key is saved in ⚙.

## The one rule

**Every number must come from your papers.** The model reads the pile you gave it and proposes; a
number it made up is the one thing this suite cannot catch for you. Read the answer, change what
is not true, then print or share it.

## Letting your own AI client in (MCP)

Your notes can be reached by an AI client of yours — Codex, Claude Code, Klica, any MCP client.

1. **Settings → apps** → type a name → press **connect**. A token \`vplmcp_…\` appears
   (it is shown once — copy it).
2. In the client add an MCP server: URL **https://api.terg.hr/mcp**, header
   **Authorization: Bearer <token>**. In **Klica** press *MCP servers*, fill name, url and
   token, press *add*.
3. You get \`whoami\`, \`notes_list\`, \`notes_search\`, \`notes_read\` and \`notes_write\`.
   *revoke* in the same tab ends the token at once — a revoked token answers 401.

The token speaks for you: it can read and write what this account can, and nothing else.

**Klica (our own client, a small standalone build)**: https://vf.terg.hr/?s=74b9ace05a6a4089 —
unzip, run it, press *MCP servers*, fill name, url and the token, press *add*.
`;
