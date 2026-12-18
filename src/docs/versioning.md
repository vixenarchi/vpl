# Versions

The suite carries **one** version, in [`VERSION`](../../VERSION) at the root. It
follows [Semantic Versioning 2.0.0](https://semver.org/spec/v2.0.0.html) and
sits below 1.0: `0.y.z` means initial development, anything may change.

## The numbers, for this product

This is not a library, so the number is about what a person can see and what they
have stored:

| change | bump | example |
|---|---|---|
| a **feature** — a new app, a new capability, a visible change of behaviour, or a change to data formats, sharing or the API | **0.X** (`0.y.z` → `0.y+1.0`) | document reading in `vf`: 0.1.0 → 0.2.0 |
| a **fix** — a defect, wording, style, performance, dedup, docs | **0.X.X** (`0.y.z` → `0.y.z+1`) | bold at a word boundary: 0.1.0 → 0.1.1 |
| a breaking change (before launch) | allowed in **0.X** | never silently in a fix |
| the public launch — data guarantee, stable addresses, stable formats | **1.0.0** | when the release checklist is true |

One version covers the nine apps, `api`, the shell, the agent, migrations and
tools: they are deployed from one commit and gated by one suite. Apps do not
carry separate version numbers.

## What a version consists of

1. **`VERSION`** — one line, `0.1.0`, machine-readable; everything else points here.
2. **`CHANGELOG.md`** — a `## [0.y.z] - YYYY-MM-DD` section per version; work in
   flight is listed under `## [Unreleased]` until it ships.
3. **`v0.y.z`** — an annotated git tag on the commit that ships it:
   `git tag -a v0.1.0 -m "vpl 0.1.0: …"`.

`src/tools/test-all.sh` runs a `version` group: `VERSION` must be SemVer, must
have a `## [<version>]` entry in `CHANGELOG.md`, the README badge must carry
the same number, and the tag `v<version>` must exist. Without all four the gate
is not green.

## How a change ships (from 0.1.0 on)

1. make the change and prove it — `./src/tools/test-all.sh`, or the app's suite
2. bump `VERSION` — 0.X for a feature, 0.X.X for a fix — update the README
   badge/line, and move the `CHANGELOG.md` lines under `## [new] - today`
3. commit them together, tag `v<new>` on that commit, push commits **and** tags
   (`git push && git push --tags`)
4. deploy the apps whose app code changed

A version that exists only in a file and not in a tag is a wish; a tag that does
not answer to the file fails the gate. A change pushed without a bump is
invisible in the history.

## Before SemVer

Tags `v1.0-suite` … `v1.5.1-editor` (23–24 November) were hand-written working
snapshots from the first two days, not Semantic Versions (word suffixes and
same-day jumps). They stay in the history as they were; SemVer starts at
`v0.1.0`.
