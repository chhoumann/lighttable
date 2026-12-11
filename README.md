# lighttable

Clear, proven reviews for pull requests.

[Website](https://lighttable.bagerbach.com) | [Live demo](https://lighttable.bagerbach.com/demo/) | [MIT license](LICENSE)

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/media/brief-dark.png">
  <img alt="The brief of a demo review: verdict Fix 4 items first at the top, plain-language summary, a before-and-after journal entry table, the walkthrough's sections nested under Brief in the sidebar, and the Quiz me button in the top bar" src="docs/media/brief-light.png">
</picture>

A diff shows which lines changed, not what users see, why the design works this way, or whether anyone ran the code.
lighttable turns a pull request into one page that opens on the verdict and a before-and-after example, walks through the change with clickable flow diagrams and tradeoffs, and backs every finding with a command run at the pinned commit, a quoted line verified in git, a CI check, or a cited doc.

Each review is a folder of JSON (plus optional React visuals) pinned to one `base..head` range.
One CLI records runs, verifies the packet read-only against git, and builds, serves, and screenshot-checks the site in Chrome.

## Three rules

1. **Assume no context.** The first screen states what the system does, what users saw before, what they see after, and one concrete example under the verdict. `verify` rejects code symbols there and in finding titles, and `qa` fails a brief whose verdict or example starts below the fold.
2. **Explain the change, stay concise.** Below the fold, the walkthrough gets room to explain a complex PR (up to 15 minutes of reading, paced at 30 seconds per paragraph and 4 minutes per section) using flow diagrams, wire payloads, comparison tables, tradeoffs, and optional model checks. The decision path stays tight at 115 words for the brief and 1,150 words across all findings, and any uncited view, hunk, specimen, screen, run, or visual fails `verify`.
3. **Prove every finding.** `lighttable prove` runs commands in a temporary `git archive` export of the pinned base or head, leaving your checkout untouched and your tokens out of its environment, and records the exit code, full log, and SHA-256 digests of the log and any probe it copied in. `verify` fails unproven findings, modified logs or probes, and quotes that do not match git.

## The walkthrough

Below the first screen, the brief explains the change in sections authored in `data/walkthrough.json`:

- **Sections** of kind `first-principles`, `what-changed`, `tradeoffs`, `rollout`, or `custom`, mixing plain prose, callouts, wire payloads, comparison tables, **Pele diagrams** (`{ "kind": "diagram", "source": "...", "nodeLinks": { ... } }` for flowcharts, sequences, state machines, class diagrams, and ERDs with clickable nodes that open code or receipts), and optional **inline React visuals** when a mechanism needs interactive controls.
- **Inline citations.** Walkthrough prose cites any run, code hunk, data specimen, screen, projection, or view as `[the replay run](receipt:replay-head)` or `[the fingerprint](hunk:reversal-tx#33)`. Citations render as quiet links into the evidence drawer, and `verify` fails broken targets.
- **Check your model.** Skippable cards after dense sections ask the reader to predict an outcome, spot a flaw in a plausible claim, or argue the other side. Picking an answer states plainly whether it matches the code, with zero flattery, then reveals the mechanism and the run that proves it.
- **Tradeoffs.** A `tradeoffs` section separates design decisions into `shortcut`, `nonstandard-better`, and `unverified` assumptions, naming what the PR does, the standard practice or reason, its impact, and for unverified assumptions the concrete check that settles them.
- **Quiz me on this PR.** A `conceptMap` of three to eight pillars powers a top-bar drawer that copies or downloads a ready-to-paste Socratic tutor prompt grounded in the PR's pillars, tradeoffs, and proven runs (one question at a time, a 0 to 5 skill map, no flattery, `just tell me`, `save state`, and `resume from:`).

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/media/walkthrough-dark.png">
  <img alt="Inside the walkthrough: a clickable Pele flow diagram of the reversal commit boundary with the atomic transaction code docked in the evidence drawer" src="docs/media/walkthrough-light.png">
</picture>

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/media/quiz-dark.png">
  <img alt="The walkthrough's devil's advocate model check and tradeoffs section beside the open Quiz me on this PR drawer listing the concept map and ready-to-paste Socratic tutor prompt" src="docs/media/quiz-light.png">
</picture>

## What a review looks like

These captures come from the bundled demo reviewing two pull requests in `acme/ledger`, a generated sample repository.

**A finding and its run.** Expanding a finding shows who it hurts, how, the requested change, and the proving run. Clicking **Full log** docks that run beside the page with its exit code, commit, duration, command, and highlighted output.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/media/evidence-dark.png">
  <img alt="An opened blocker about a hardcoded webhook signing key, with its run log docked open in the evidence drawer" src="docs/media/evidence-light.png">
</picture>

**Schema and migrations.** When a diff touches migrations or schema files, `verify` requires this view and a finding that cites it. It diagrams the tables before and after, then lists every migration in order with its lock risk and rollback path.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/media/database-dark.png">
  <img alt="The schema before and after the change, with added, modified, and removed columns marked, above three migrations with their risk" src="docs/media/database-light.png">
</picture>

**System map and structural diff.** Refactors get a before-and-after map of the system marking each area added, modified, or unchanged with file and line counts. `lighttable classify --write` saves structural diff classifications to `data/structural.json` (moved, renamed, extracted, inlined, reformatted, or edited), separating the 41 mechanical lines from the 820 behavioral lines without touching authored files.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/media/system-map-dark.png">
  <img alt="A layered map of a refactored ledger service in context, with each area marked added, modified, or unchanged" src="docs/media/system-map-light.png">
</picture>

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/media/file-tree-dark.png">
  <img alt="The changed file tree with src expanded, moved and edited tags, and the share of mechanical lines" src="docs/media/file-tree-light.png">
</picture>

## Quick start

Requires Node.js 22 or newer, plus Google Chrome for `lighttable qa` (set `CHROME_PATH` to use a different binary).

Install the package locally to run `npx lighttable`, or run standalone without installing via `npx @chhoumann/lighttable` (never run bare `npx lighttable` without a local install, because npm resolves it to an unrelated package). Add the bundled skill if you author reviews with a coding agent:

```sh
npm install --save-dev @chhoumann/lighttable
npx skills add chhoumann/lighttable --skill lighttable
```

Then run from the repository you are reviewing:

```sh
# Pin the merge base, diff counts, and top-level subsystems (no index.tsx needed)
npx lighttable init pr-42 --target-repo . --pr 42 --base main --head HEAD

# Record a run at head (or --sha base)
npx lighttable prove pr-42 --target-repo . --id tests-head --sha head -- npm test

# Optional: save structural vs behavioral diff classification to data/structural.json
npx lighttable classify --review pr-42 --target-repo . --write

# Fill in .lighttable/pr-42/data/review-core.json (and walkthrough.json), then verify against git
npx lighttable verify --review pr-42 --target-repo .

# Capture every page and interactive state in light and dark, desktop and phone
npx lighttable qa --review pr-42 --out /tmp/pr-42-qa

# Build a static site and preview it locally
npx lighttable build --review pr-42 --out ./pr-42-dist
npx lighttable preview --out ./pr-42-dist
```

Add `.lighttable/` to `.gitignore`. Run `npx lighttable dev --review pr-42` while authoring for hot reload.

In `lighttable dev` only, an [Agentation](https://www.agentation.com/) toolbar sits in the bottom-right corner: click any element of the review, write what is wrong with it, and copy the notes with each element's selector. `lighttable build` never includes it.

## What `verify` and `qa` check

Both commands exit 1 when any gate fails. Rows marked `--target-repo` inspect the reviewed repository read-only, and `verify` fails if `HEAD` or `git status` changes during the run.

| Gate | Fails when |
| --- | --- |
| Brief | context, before, after, example, or verdict is empty |
| Proof | a finding lacks proof, a log or probe fails its SHA-256 digest, or a run did not execute at base or head |
| Quotes (`--target-repo`) | a quoted line does not appear verbatim at its anchor in git |
| Diff (`--target-repo`) | file and line counts disagree with the pinned diff, or `data/structural.json` is off-range or stale under `--sem-jiff` |
| Verdict | `APPROVE` has a blocker or fix-now item, `HOLD` has nothing to fix, or `BLOCK` has no blocker |
| Plain words | a path, `name()`, `snake_case`, `a.b`, backticks, or camelCase code identifier appears in the brief, verdict, or finding titles |
| No guessing | hedge words ("could", "might", "probably") on the reading path, or runtime claims ("crash", "race", "slow") on a static-only finding |
| Budgets | brief over 115 words, finding over 76 words, title over 90 characters, or reading path over 1,150 words |
| Walkthrough | a block misses required fields, a Pele diagram fails to parse or links an unknown node, a citation points at nothing, a visual slot is unregistered, an unverified tradeoff omits `howToVerify`, a model check misses prompt/reveal or marks other than one right answer, `conceptMap` is not 3 to 8 distinct pillars, prose contains boilerplate, or pacing exceeds 30 seconds per paragraph, 4 minutes per section (6 for `tradeoffs`), or 15 minutes total |
| Cited | any view, hunk, data sample, screenshot, run, or visual is uncited |
| Stored data (`--target-repo`) | the diff touches migrations or schema files and no finding cites the database view |
| Projections | a stored comparison fails its digest, was extracted off base or head, disagrees with its proof, or disagrees with the drawn schema or map on what changed; failing structural rules sit on a confirmed finding of an approved packet |
| `qa` pages | console errors, failed requests, broken images, horizontal overflow, contrast below WCAG AA, or overlapping or clipped diagrams in light and dark at 1440x900 and 390x844 |
| `qa` brief | the verdict ends below the first screen, or the example starts below the first desktop screen or the first two phone screens |
| `qa` walkthrough | a Pele diagram or inline visual has zero size, overflows its frame, or fails a linked-node click, a model check fails to reveal, or the "Quiz me" drawer fails to open, across all four viewports |

## Just JSON, with diagrams built in

A standard review folder holds only `data/*.json` and `receipts/`, with no `index.tsx`, Vite config, `index.html`, or CSS setup needed.
lighttable loads `data/` itself (`review-core.json`, `receipts.json`, `walkthrough.json`, `data-specimens.json`, `architecture-diff.json`, `database-schema.json`, `journey-graph.json`, `file-tree.json`, `structural.json`).

In `data/walkthrough.json`, declarative Pele `diagram` blocks draw Mermaid flowcharts, sequence, state, class, and ER diagrams inline, with clickable `nodeLinks` that open code or receipts in the evidence drawer:

```json
{
  "sections": [
    {
      "id": "one-reversal",
      "kind": "what-changed",
      "title": "What one reversal writes, and in what order",
      "blocks": [
        {
          "kind": "diagram",
          "title": "Reversal request and commit boundary",
          "source": "flowchart TD\n  req[POST /reverse] --> tx[Atomic DB transaction]\n  tx -->|Same key| rep[200 replay]\n  tx -->|Commit| post[Post-commit audit + webhook]",
          "nodeLinks": {
            "tx": "hunk:reversal-tx#42",
            "rep": "receipt:wire-replay-head"
          },
          "caption": "Click any outlined node to open its code or proving run."
        }
      ]
    }
  ]
}
```

Add an `index.tsx` only when a packet needs interactive React `visuals`, custom `qaStates`, file-tree `kinds`, or a `feedbackEndpoint`. Export `packet = definePacket({ ... })` and let lighttable load `data/` automatically:

```tsx
import { definePacket, useReview } from "@chhoumann/lighttable"

function ReplayLab() {
  const { openEvidence } = useReview()
  return <button onClick={() => openEvidence({ kind: "receipt", id: "replay-head" })}>Send it again</button>
}

export const packet = definePacket({
  visuals: [{ id: "replay-lab", component: ReplayLab }],
})
```

A walkthrough block `{ "kind": "visual", "slot": "replay-lab", "caption": "..." }` mounts the component inline; `verify` fails an unregistered slot or an unplaced visual.
The kit also exports standalone views (`PeleDiagram`, `ArchitectureMap`, `FileTreeDiff`, `DatabaseSchemaDiff`, `ErdDiagram`, `MigrationTimeline`, `DataSpecimen`, `CodeViewer`, `UserJourneyCanvas`, `InteractiveStepper`) with types in `dist/types/index.d.ts`.
Read [skills/lighttable/SKILL.md](skills/lighttable/SKILL.md) for the agent authoring guide.

## Optional: proofs from Projections

[githubnext/projections](https://github.com/githubnext/projections) extracts a structure, such as a database schema or a public API, at two commits and lists what changed. lighttable does not run it or depend on it. Save its comparison and import it:

```sh
projections compare <base>..<head> -p <id> --output /tmp/comparison.json
npx lighttable extract --review pr-42 --from /tmp/comparison.json --write-db
```

`extract` keeps only what changed (in the demo, 129 KB becomes 59 KB) and prints a `projection` proof to cite. The evidence drawer shows its counts, digest, rules verdict, and the changes. `verify` checks the stored file against its proof and the pinned commits, and fails a hand-drawn schema or map that disagrees with the extraction.

## Commands

| Command | Purpose |
| --- | --- |
| `init <slug>` | Scaffold a JSON-only packet; with `--target-repo`, pins the merge base and writes diff counts and top-level subsystems. |
| `prove <slug> -- <cmd>` | Run a command in a `git archive` export of base or head with a scrubbed environment (`--env` passes a variable) and record its exit code, log, and SHA-256 digests. Omit `-- <cmd>` to re-pick `--excerpt` or `--label` from the saved log without rerunning. |
| `verify` | Run all content, proof, diagram, pacing, and citation gates, plus read-only git checks with `--target-repo` and structural checks with `--sem-jiff`. |
| `extract` | Import a [githubnext/projections](https://github.com/githubnext/projections) comparison as a projection proof, optionally mapped into the database schema or system map. |
| `classify` | Tag moved, renamed, extracted, inlined, reformatted, and edited lines; `--write` saves `data/structural.json` without editing authored files. |
| `dev`, `build`, `preview` | Serve with hot reload, build a static site (`--review` for one packet, otherwise a hub), or preview a build. |
| `qa` | Capture every page, diagram, and state in Chrome across desktop and phone, light and dark, and run all visual gates. |
| `skill` | Print the bundled agent skill, or copy it with `--copy <dir>`. |

Run `lighttable <command> --help` for flags.

## Run the demo

`examples/demo/` reviews two pull requests in `acme/ledger`, generated by `examples/fixture/build.mjs`. Every receipt was recorded against it with `lighttable prove`.

| | PR #42, a feature (HOLD) | PR #57, a refactor (APPROVE) |
| --- | --- | --- |
| Reading path | 673 words, 2.9 min | 240 words, 1.0 min |
| Walkthrough | 1,312 words, 5.7 min, 5 sections, 2 diagrams, 2 inline visuals | 682 words, 3.0 min, 4 sections, 1 inline visual |
| Tradeoffs and model checks | 3 and 3 | 3 and 2 |
| Findings resting on a run | 9 of 11, plus a projection proof | 3 of 4 |

```sh
git clone https://github.com/chhoumann/lighttable && cd lighttable
npm install && npm run build
node examples/fixture/build.mjs /tmp/acme-ledger
node dist/cli.js verify --dir examples/demo --target-repo /tmp/acme-ledger --sem-jiff
node dist/cli.js dev --dir examples/demo
```

See [examples/demo/README.md](examples/demo/README.md).

## License

MIT. See [LICENSE](LICENSE).
