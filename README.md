# lighttable

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/media/readme-hero-dark.png">
  <img alt="lighttable: stay in touch with the critical changes to your system. Its map of its own code, with a loupe showing the references it folds" src="docs/media/readme-hero-light.png">
</picture>

> **This page describes 0.7 and is being rewritten.** The next release replaces review packets with plain MDX documents over captured evidence. The packet commands, `lighttable map` and the React exports are gone. [skills/lighttable/SKILL.md](skills/lighttable/SKILL.md) describes the commands and components as they are now.

[Website](https://lighttable.bagerbach.com) | [Live demo](https://lighttable.bagerbach.com/demo/) | [MIT license](LICENSE)

When code moves fast, reading every diff line by line breaks down.
A raw diff shows which lines moved. It leaves out what changed for users, which domain rules apply, which tradeoffs were chosen, and whether anyone ran the code.
lighttable turns any `base..head` change set into one verified interactive page so a reviewer with zero prior context can understand the concepts, weigh the judgment calls, inspect recorded runs, and send structured feedback.
It also maps a whole TypeScript or JavaScript repository from its imports with `lighttable map`, showing module boundaries, dependency matrices, structural checks, and agent-authored conceptual views checked against the code.

Run whatever coding agents, editors, or branch workflows you prefer.
lighttable runs after work finishes. Each review packet is a folder of JSON (plus optional media and React visuals) pinned to one `base..head` range.
One CLI records reproducible command runs and redacted trace excerpts, verifies every quote, digest, diagram, and word budget read-only against git, and builds, serves, and screenshot-checks the site in Chrome.

## Why an independent four-agent pipeline

When agents author reviews, lighttable separates engineering from explanation so the implementer never grades its own work:

1. **Trace archaeologist.** Reads the implementer's raw working trace directly (Claude Code, Codex, Antigravity, chat logs, or design threads) with no custom format normalizer. It verifies claims against raw tool output, separates routine engineering choices from implicit judgment calls, and records small redacted excerpts via `lighttable trace`.
2. **Independent verifier and evidence producer.** Never modifies the target repository (`HEAD` and `git status` stay untouched), runs reproducible probes with `lighttable prove`, captures missing screenshots or `.mp4`/`.webm` recordings, surfaces failing runs (`exit !== 0`) with a calm `exit N` badge on their citations, and enforces a hard **bounce-back gate**: if a claim breaks or an edge case fails, the change set goes back to the implementer instead of publishing an unfinished review to the human.
3. **Zero-context teacher.** Starts from a fresh context with only the verified dossier and writes the review packet in crisp, direct human English where every fact is said once, using plain-English `story` examples on Screen 1 for backend or infrastructure changes instead of raw test fixtures, teaching unfamiliar concepts before asking for judgment, and keeping supporting evidence quietly browsable in the evidence drawer.
4. **Cold-reader gate (`lighttable reader-text`).** Before any packet is published or shared, `lighttable reader-text` prints the brief page top to bottom as plain Markdown, every diagram, map, flow, schema, and codepath put in words, with no packet files, source code, or traces. A fresh zero-context reader agent audits that Markdown across six comprehension and signal-to-noise checks; any stall, repetition, or visual narration bounces back to the teacher under an anti-inflation rule until a clear pass.

## The reading flow and review surface

- **Zero-context change brief** (`data/review-core.json`): `touches`, `before`, `after`, one concrete before-and-after `example` (a plain-words `story` of one case, a data specimen, screenshots or `.mp4`/`.webm` recordings, or base/head command runs), and calm `judgment` framing, in whole sentences of at most 130 words. What the review did not check follows the example.
- **Key concepts** (`data/primers.json`): a crisp, zero-context TLDR right before **How it works** that explains unfamiliar domain rules in plain words with one concrete scenario or inline data example.
- **Outside-in walkthrough** (`data/walkthrough.json`): prose, callouts, wire payloads, comparison tables, scrub-synced `codepath` players (stepping UI screenshots, timed `.mp4`/`.webm` recordings, or backend payloads alongside exact diff ranges without moving the page), clickable **Pele diagrams** (`flowchart`, `sequenceDiagram`, `stateDiagram-v2`, `classDiagram`, `erDiagram`) with `nodeLinks` or click-to-zoom `nodeHunks`, inline `system-map`, `schema`, `journey`, and `media` blocks, **trace flows** that step one request through the system map (a replaced path on **Before**, its successor on **After**) with module explainers and edge data a click away, optional interactive React `visual` slots, and optional **Check your model** cards (`predict`, `spot-flaw`, `devils-advocate`). Linked line annotations on code diffs open inline provenance cards that jump straight to a centered quote in the agent trace, a proving run, or a decision and restore focus on return. Proof receipts stay tucked behind quiet inline citations until clicked; the file tree and `openQuestions` appear only when the change warrants them.
- **Decisions and interactive options** (`data/decisions.json`): separate `judgment` calls (situation, choice, why, impact, and `trace:`/`receipt:`/`hunk:` citations) from folded `routine` one-liners. When a decision offers paths to choose between, side-by-side `options` cards replace `alternatives` and `recommendation` with summaries, folded trade-offs, screenshots or looping `.mp4`/`.webm` clips, specimens, and at most one recommended pick.
- **Draft-then-send dock and anchored Ask/Note popover**: pick options (`1`-`9` or arrows, `N` to add a note), highlight any text, click diagram nodes (`Alt`-click linked nodes), drag a region on a screenshot, or pause a video at a timestamp to ask an agent or pin a note. Every item stages in one quiet dock at the foot of the page until sent together as a `FeedbackBundle`.

## What a review looks like

These captures come from the bundled demo reviewing two change sets in `acme/ledger`, a generated sample repository.

**Change brief.** What the change touches, what was broken, what changed for users, and the call the reviewer is asked to make, above one real before and after.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/media/brief-dark.png">
  <img alt="The change brief of a demo review: what the change touches, what was broken, what changed for users, and the judgment asked of the reviewer, above a before-and-after ledger table" src="docs/media/brief-light.png">
</picture>

**Key concepts.** A crisp, zero-context TLDR right before How it works, teaching unfamiliar domain rules with concrete scenarios and data tables.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/media/primers-dark.png">
  <img alt="Key concepts: two entries teaching mirror-entry ledger reversals and idempotency keys with concrete scenarios and an outcomes table" src="docs/media/primers-light.png">
</picture>

**Outside-in walkthrough.** Clickable Pele diagrams trace execution flow and open cited code hunks or proving runs in the docked evidence drawer.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/media/walkthrough-dark.png">
  <img alt="Inside the walkthrough: a clickable Pele flow diagram of the reversal commit boundary with the HTTP handler diff docked in the evidence drawer" src="docs/media/walkthrough-light.png">
</picture>

**Decisions, options, and draft dock.** Judgment calls present tradeoffs with trace and run citations, side-by-side option cards, and a bottom dock that batches picks and notes before sending.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/media/decisions-dark.png">
  <img alt="A judgment decision comparing inline webhook delivery against an outbox worker with side-by-side option cards, a picked option, and the bottom draft dock" src="docs/media/decisions-light.png">
</picture>

**Recorded proofs on demand.** Every command run stays behind a quiet citation until clicked, then opens with its commit SHA, exit code, probe source, and highlighted output.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/media/evidence-dark.png">
  <img alt="An open question about a hardcoded webhook signing key with its recorded probe source and command log docked open in the evidence drawer" src="docs/media/evidence-light.png">
</picture>

**Inline system maps, database schemas, and optional structural file tree.** Refactors and migrations place `system-map`, `schema`, and `journey` blocks right inside the walkthrough alongside full-page views. `lighttable classify --write` writes `@plannotator/sem-jiff` structural classifications to `data/structural.json`, separating pure file moves from behavioral edits without touching authored JSON.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/media/system-map-dark.png">
  <img alt="An inline system map inside the acme/ledger #57 walkthrough showing the storage repository split in context with before and after toggles" src="docs/media/system-map-light.png">
</picture>

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/media/database-dark.png">
  <img alt="The database schema view for acme/ledger #42 showing tables before and after with added, modified, and removed columns above three migrations" src="docs/media/database-light.png">
</picture>

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/media/file-tree-dark.png">
  <img alt="The optional structural file tree with src expanded, moved and edited tags, and mechanical line share" src="docs/media/file-tree-light.png">
</picture>

## Quick start

Requires Node.js 22 or newer, plus Google Chrome for `lighttable qa` (set `CHROME_PATH` to use a different binary).

Install the package in a repo to run `npx lighttable`, or run standalone via `npx @chhoumann/lighttable` (never run bare `npx lighttable` without a local install, because npm resolves it to an unrelated package). Install the bundled agent skill to wire the four-agent change-review pipeline and `lighttable map --enrich` workflow into your coding agent:

```sh
npm install --save-dev @chhoumann/lighttable
npx skills add chhoumann/lighttable --skill lighttable
```

`init` keeps its follow-up commands on the CLI you ran. If a shell wrapper runs `exec node /path/to/dist/cli.js`, set `LIGHTTABLE_CLI="$0"` on that command to show the wrapper's name or path instead.

From the repository under review, build a change-set packet pinned to any `base..head` range (pass `--pr <n>` when a GitHub PR exists):

```sh
# Pin the merge base, diff counts, and top-level subsystems (no index.tsx needed)
npx lighttable init journal-reversals --target-repo . --base main --head HEAD

# Record a reproducible run at head (or --sha base)
npx lighttable prove journal-reversals --target-repo . --id tests-head --sha head -- npm test

# Pin a small redacted excerpt of any working trace where a decision was made
npx lighttable trace journal-reversals --id lock-choice --title "Choosing a row lock" --from ./lock-choice.txt --excerpt "I will lock the order row"

# Optional: classify mechanical moves vs behavioral edits into data/structural.json
npx lighttable classify --review journal-reversals --target-repo . --write

# Fill in .lighttable/journal-reversals/data/*.json, then verify read-only against git
npx lighttable verify --review journal-reversals --target-repo .

# Capture every page, diagram, and interactive state in light and dark, desktop and phone
npx lighttable qa --review journal-reversals --out /tmp/journal-reversals-qa

# Export the reading flow as plain Markdown for a zero-context cold-reader audit
npx lighttable reader-text --review journal-reversals

# Build a static site and preview it locally
npx lighttable build --review journal-reversals --out ./journal-reversals-dist
npx lighttable preview --out ./journal-reversals-dist
```

Add `.lighttable/` to `.gitignore`. Run `npx lighttable dev --review journal-reversals` while authoring for hot reload.

In `lighttable dev` only, an [Agentation](https://www.agentation.com/) toolbar sits in the bottom-right corner so you can click any element, note what needs fixing, and copy selector-anchored notes back to your agent. `lighttable build` never includes it.

## Whole-repo architecture maps (`lighttable map`)

Change-set packets show what moved between two commits. `lighttable map` shows the whole codebase around them without writing anything into the repository.

```sh
# Serve Map, Matrix, and Checks from tracked TypeScript and JavaScript imports
npx lighttable map .

# Layer grounded domain concepts, explainers, edge notes, and trace flows
npx lighttable map . --enrich ./map-enrich.json

# Print full JSON or build a standalone static site
npx lighttable map . --json
npx lighttable map . --base main --head HEAD --json
npx lighttable map . --enrich ./map-enrich.json --out ./map-dist
```

`lighttable map [dir]` resolves every tracked `.ts`/`.tsx`/`.js`/`.jsx` import using the repo's `tsconfig` and `package.json`, skips tests, declarations, and stories, and groups files into up to `--max-modules` folder modules (default `24`).
It serves three views:

- **Map**: module dependency graph with implied references folded behind a toggle and shared utilities folded into a Foundation Bar.
- **Matrix**: dependency structure matrix ordered entrypoints-first so upward cycles stand out below the diagonal.
- **Checks**: runtime and type-only cycles (with cheapest break edges), longest runtime chain, coupling hotspots, orphan modules, redundant imports, and single-caller indirections.

`--base <ref>` compares against the working tree or `--head <ref>`. JSON adds `diff.files` with changed export names, `addedEdges`, `removedEdges`, `dependents` and `affectedTests`. Each hop follows one import on the indicated side. Tests stay outside production counts and checks.
`fileEdges[].sites` records import lines and namespace reads. `forwardedEdges` includes the barrel path in `sites[].via`. `new Worker(new URL("./x.ts", import.meta.url))` and its `SharedWorker` form are `worker` edges, as is the same URL passed to `super()` in a subclass. `dynamicBoundaries` lists computed loads, workers whose URL or constructor the source does not settle, and namespace accesses or escapes by file and line.

Passing `--enrich <file>` adds an agent-authored `MapEnrichment` JSON (`schemaVersion: 1`, `concepts`, folder `modules`, `edges`, and `flows`) on top of those same imports, with a **Conceptual** / **Folders** toggle and step-through trace flows.
The CLI makes no LLM calls and checks every claim against the code: missing files, globs matching nothing, overlapping concepts, notes or flow steps on edges with no real import, foundation hubs importing non-foundation concepts, or privacy violations fail with exit `1` and list every error at its JSON path.
With `--base`, a concept's `files` and `modules` may also name what only the base has: a concept that lost a file is `modified`, and one with none left is `removed`. Notes and flows still describe head.
Files no concept claims stay out of the conceptual view and appear as unmapped files in the header and `Checks`.
Live mode watches the enrichment file and reloads on edit.

## What `verify` and `qa` enforce

With a resolvable packet base or `verify --base <ref>`, dependency checks use `--target-repo` or the current repository. In `architecture-diff.json`, an edge binds only when both nodes declare exact paths in `files`. `verify` marks other edges `UNVERIFIED` and skips them. Dynamic boundaries are reported as unverified. Optional `blastRadius` entries claim `{ file, hop }`.

Both commands exit 1 when any gate fails. Rows marked `--target-repo` read git without modifying `HEAD` or `git status`, and `verify` fails if either changes during the run.

| Gate | Fails when |
| --- | --- |
| Schema | a data file holds an unknown field, an out-of-vocabulary value, or a broken ref |
| Brief | `touches`, `before`, `after`, `example`, or `judgment` is empty |
| Proof | a log, probe snapshot, or trace excerpt fails its SHA-256 digest, a trace excerpt exceeds 256 KB or omits its quote, or a run missed `base` or `head` |
| Quotes (`--target-repo`) | a quoted hunk, two-sided diff hunk, line range, or static-witness quote does not match git verbatim at its anchor |
| Diff (`--target-repo`) | file or line counts disagree with the pinned diff, or `data/structural.json` is stale under `--sem-jiff` |
| Decisions | a decision cites no evidence, a routine call carries options or a model check, a judgment call marks more than one option recommended, or a decision with `options` repeats `alternatives` or (with a recommended option) `recommendation` |
| Plain words | a path, `name()`, `snake_case`, `a.b`, backticks, or camelCase code identifier appears in the brief or a title, or outside a backticked code span in a story or a primer/decision/option summary |
| No guessing | hedge words ("could", "might", "probably") appear on the reading path, or runtime claims ("crash", "race", "slow") sit on a static-only open question |
| Budgets | brief over 130 words, a primer or decision card over 172 words (45 s), a walkthrough section over 345 words (90 s), a lead or summary over 38 words (10 s), a paragraph over 57 words (15 s), an open question over 57 words (15 s), a title over 90 characters, any 8 consecutive words repeated across shown strings, or the unfolded Brief page over 1,610 words (7.0 min) |
| Walkthrough | a block misses required fields, a `codepath` step has an invalid range/screen/payload/video marker, a Pele diagram fails to parse or overlaps `nodeLinks` with `nodeHunks`, an inline map focuses missing ids or opens a missing flow, a visual slot is unregistered, a model check marks other than one right answer, or prose contains boilerplate |
| System map | a flow has a bad id or under two steps, visits a missing node, names a source with no real edge or that no earlier step reached, or fits neither **Before** nor **After** whole; or map text hedges or cites a dead ref |
| Privacy | any authored text or trace excerpt contains an em dash, credential pattern, or non-example email address |
| Cited | a map, specimen, screen, or visual goes unshown, or a packet with code hunks, runs, or trace excerpts cites none of a kind; the rest stay browsable in the evidence drawer |
| Stored data (`--target-repo`) | the diff changes migrations or schema files and the reading flow does not show the database schema |
| Projections | an imported `githubnext/projections` comparison fails its digest, mismatches base/head or drawn views, or leaves failing structural rules uncited by a judgment call or open question |
| `qa` pages | console errors, failed requests, broken images, horizontal overflow, WCAG AA contrast failures, or overlapping/clipped diagrams across light and dark at 1440x900 and 390x844 |
| `qa` brief | the first line of what was broken starts below the first screen, the judgment's first line starts below the first desktop screen, or the example starts below the first two screens |
| `qa` interactions | a Pele diagram, inline map, or inline visual has zero size, overflows its frame, or fails a linked-node click; a `codepath` step or linked line note misses its target row or moves the page; a trace excerpt opens offscreen or unhighlighted; a click-to-zoom node diff miscounts or fails to restore view state on Back; a trace flow lights the wrong step, hides its node, or survives Exit; or model checks, option cards, draft dock, and anchor popovers fail |

## Just JSON, with diagrams and media built in

A standard packet needs only `data/*.json`, `receipts/`, `traces/`, and optional `screens/` (images or `.mp4`/`.webm` recordings), with no `index.tsx`, Vite config, `index.html`, or CSS setup.
lighttable loads `data/` directly (`review-core.json`, `receipts.json`, `primers.json`, `decisions.json`, `walkthrough.json`, `traces.json`, `data-specimens.json`, `architecture-diff.json`, `database-schema.json`, `journey-graph.json`, `file-tree.json`, `structural.json`).

In `data/walkthrough.json`, declarative Pele `diagram` blocks draw Mermaid diagrams inline with clickable `nodeLinks` and click-to-zoom `nodeHunks`, while `codepath` blocks scrub through UI screens, video markers, or backend payloads alongside exact diff ranges:

```json
{
  "sections": [
    {
      "id": "one-reversal",
      "title": "What one reversal writes, and in what order",
      "blocks": [
        {
          "kind": "diagram",
          "title": "Reversal request and commit boundary",
          "source": "flowchart TD\n  req[POST /reverse] --> tx[Atomic DB transaction]\n  tx -->|Same key| rep[200 replay]\n  tx -->|Commit| post[Post-commit audit + webhook]",
          "nodeLinks": {
            "rep": "receipt:wire-replay-head"
          },
          "nodeHunks": {
            "tx": ["reversal-tx", "rules-flip"],
            "post": ["reversal-post-commit", "webhook-dispatcher"]
          }
        }
      ]
    }
  ]
}
```

Add `index.tsx` only when a packet needs custom interactive React `visuals`, custom `qaStates`, a packet-level `feedbackTransport`, or custom file-tree `kinds`:

```tsx
import { definePacket, useReview } from "@chhoumann/lighttable"

function ReplayLab() {
  const { openEvidence } = useReview()
  return <button onClick={() => openEvidence({ kind: "receipt", id: "replay-head" })}>Inspect replay run</button>
}

export const packet = definePacket({
  visuals: [{ id: "replay-lab", component: ReplayLab }],
})
```

Read [skills/lighttable/SKILL.md](skills/lighttable/SKILL.md) for the complete four-agent authoring guide.

## Reviewer feedback and Stash batch export

Every reviewable element carries a deterministic `data-lt-anchor` (`brief:*`, `primer:<id>`, `decision:<id>`, `decision:<id>:option:<optionId>`, `walkthrough:<sectionId>:block:<index>`, `step:<id>`, `specimen:<id>:scenario:<id>`, `hunk:<id>`, `hunk:<id>:<old|new|excerpt>:<line>`, `note:<hunk>:<side>:<line>`, `trace:<id>:excerpt`, `system:node:<id>`, `diff:<host>:<node>`, `diagram:<diagramId>:node:<nodeId>`, `media:<screenId>`, `question:<id>`).

Option picks, text-quote notes, diagram node questions, screenshot regions, and `.mp4`/`.webm` video timestamps stage in the bottom dock and go out as one `FeedbackBundle`.
A host serving the built site injects its transport at runtime via `window.__LIGHTTABLE_TRANSPORT__` (or `definePacket({ feedbackTransport })`), so the static build never embeds endpoints or credentials.
Without a host transport, sending downloads the bundle as JSON and reports `Exported`.

In Node, `@chhoumann/lighttable/feedback` provides a pure, zero-UI mapping onto Stash feedback batches:

```ts
import { toStashFeedbackBatch, type FeedbackBundle } from "@chhoumann/lighttable/feedback"

const { idempotencyKey, body } = toStashFeedbackBatch(bundle, revisionId)
```

Each item maps its tightest locator (`image_rect`, `image_xy`, `video_time`, `line_range`, `text_quote`, or `dom_anchor`) cleanly while preserving anchor metadata in the body.

## Optional: structural proofs from Projections

[githubnext/projections](https://github.com/githubnext/projections) extracts structures like a database schema or service graph at two commits and reports structural rule checks. lighttable does not run or depend on it; save its comparison and import it:

```sh
projections compare <base>..<head> -p <id> --output /tmp/comparison.json
npx lighttable extract --review pr-42 --from /tmp/comparison.json --write-db
```

`extract` strips the comparison to changed items and verifies that hand-authored schema or system maps agree with the extraction.

## Commands

| Command | Purpose |
| --- | --- |
| `init <slug>` | Scaffold a JSON-only packet; with `--target-repo`, pins the merge base and writes diff counts and top-level subsystems. |
| `prove <slug> -- <cmd>` | Run a command in a `git archive` export of `base` or `head` with a scrubbed environment (`--env` passes variables) and record exit code, log, probe snapshots, and SHA-256 digests. Omit `-- <cmd>` to update `--excerpt` or `--label` from the saved log. |
| `trace <slug>` | Record a small redacted excerpt (`<= 256 KB`) of any working trace into `traces/`, pinned by SHA-256 with its quote verified verbatim. lighttable never parses the trace format. |
| `verify` | Run all schema, proof, trace, prose, privacy, diagram, pacing, and citation gates, plus read-only git checks with `--target-repo` and structural checks with `--sem-jiff`. |
| `extract` | Import a [githubnext/projections](https://github.com/githubnext/projections) comparison as a projection proof, optionally mapped into `database-schema.json` or `architecture-diff.json`. |
| `classify` | Classify moved, renamed, extracted, inlined, reformatted, and edited lines with `@plannotator/sem-jiff`; `--write` saves `data/structural.json`. |
| `dev`, `build`, `preview` | Serve with hot reload, build a static site (`--review` for one packet, otherwise a hub), or preview a build. |
| `qa` | Capture every page, diagram, map, option card, dock, and popover in Chrome across desktop and phone, light and dark, and run all visual gates. |
| `reader-text` | Print everything a reader meets on each brief page, views included, in reading order as Markdown, for a cold-reader audit without packet files or code. |
| `map [dir]` | Map a TypeScript or JavaScript repository's imports read-only into `Map`, `Matrix`, and `Checks` views. Supports `--enrich <file>` for grounded conceptual views and flows, `--json`, and `--out <distDir>`. |
| `skill` | Print the bundled agent skill, or copy it with `--copy <dir>`. |

Run `lighttable <command> --help` for flags.

## Run the demo

`examples/demo/` reviews two change sets in `acme/ledger`, generated by `examples/fixture/build.mjs`. Every command receipt ran against it with `lighttable prove`.

| | #42, a feature | #57, a refactor |
| --- | --- | --- |
| Change brief | 114 words | 111 words |
| Unfolded Brief page | 1,433 words, 6.2 min | 938 words, 4.1 min |
| Key concepts, judgment calls, routine calls | 2, 3 (2 with options), 3 | 1, 2, 1 |
| Open questions | 6 | 2 |
| How it works | 535 words, 4 sections, 2 codepaths, 2 diagrams, 1 inline map, 2 inline visuals, 2 model checks | 311 words, 3 sections, 1 inline map with 2 trace flows, 1 inline visual, 2 model checks |

```sh
git clone https://github.com/chhoumann/lighttable && cd lighttable
pnpm install && pnpm build
node examples/fixture/build.mjs /tmp/acme-ledger
node dist/cli.js verify --dir examples/demo --target-repo /tmp/acme-ledger --sem-jiff
node dist/cli.js dev --dir examples/demo

# Map lighttable itself into nine grounded concepts with trace flows
node dist/cli.js map . --enrich examples/map/lighttable-enrich.json
```

See [examples/demo/README.md](examples/demo/README.md).

## License

MIT. See [LICENSE](LICENSE).
