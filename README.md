# lighttable

Proven pull request reviews that explain the change before they judge it.

[Website](https://lighttable.bagerbach.com) · [Live demo](https://lighttable.bagerbach.com/demo/) · [MIT license](LICENSE)

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/media/brief-dark.png">
  <img alt="The brief of a demo review: verdict Fix 4 items first at the top, plain-language summary, a real before-and-after journal entry table, the walkthrough's sections nested under Brief in the sidebar, the start of the walkthrough, and the Quiz me button in the top bar" src="docs/media/brief-light.png">
</picture>

A diff shows which lines changed, not what a user sees, why the design works this way, or whether anyone ran the code.
lighttable turns a pull request into one page that opens on the verdict and a real before-and-after example, walks through the change from first principles, and closes with proven findings.
Every finding backs its claim with a command run at the pinned commit, a quoted line verified in git, a CI check, or a cited doc, and the walkthrough links directly to those runs and hunks inline.

Each review is a folder of TSX and JSON pinned to one `base..head` range.
One CLI records runs, verifies the packet read-only against git, and builds, serves, and screenshot-checks the site in Chrome.

## Three rules

1. **Assume no context.** The first screen states what the system does, what a user saw before, what they see after, and one real example under the verdict. `verify` rejects code symbols there and in finding titles, and `qa` fails a brief whose verdict or example starts below the fold.
2. **Teach, then decide.** The walkthrough gets room to explain a complex PR (up to 15 minutes of reading) while keeping a steady pace: 30 seconds per paragraph and 4 minutes per section. The decision path stays tight at 115 words for the brief and 1,150 words across all findings. Any map, code hunk, data sample, screenshot, primer, lab, or visual that nothing cites fails `verify`.
3. **Prove every finding.** `lighttable prove` runs commands in a temporary `git archive` export of the pinned base or head, leaving your checkout untouched and your tokens out of its environment, and records the exit code, full log, and SHA-256 digests of the log and any probe it copied in. `verify` fails unproven findings, modified logs or probes, and quotes that do not match git.

## The walkthrough

Below the first screen, the brief teaches the change in sections authored in `data/walkthrough.json`:

- **Sections** of kind `first-principles`, `what-changed`, `tradeoffs`, `rollout`, or `custom`, mixing plain prose, everyday analogies, callouts, wire payloads, comparison tables, and **inline visuals** (plain React components rendered right where the reader needs them).
- **Inline citations.** Walkthrough prose cites any run, code hunk, data specimen, screen, or view as `[the replay run](receipt:replay-head)` or `[the fingerprint](hunk:reversal-tx#33)`. Citations render as quiet links into the evidence drawer, and `verify` fails broken targets.
- **Check your model.** Skippable cards after dense sections ask the reader to predict an outcome, spot a flaw in a plausible claim, or argue the other side. Picking an answer states plainly whether it matches the code, with zero flattery, then reveals the mechanism and the run that proves it.
- **Tradeoffs.** A `tradeoffs` section separates design decisions into `shortcut`, `nonstandard-better`, and `unverified` assumptions, naming what the PR does, the standard practice or reason, its impact, and for unverified assumptions the concrete check that settles them.
- **Quiz me on this PR.** A `conceptMap` of three to eight pillars powers a top-bar drawer that copies or downloads a ready-to-paste Socratic tutor prompt grounded in the PR's pillars, tradeoffs, and proven runs (one question at a time, a 0 to 5 skill map, no flattery, `just tell me`, `save state`, and `resume from:`).

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/media/walkthrough-dark.png">
  <img alt="Inside the walkthrough: an inline interactive reversal endpoint simulator showing a 409 idempotency conflict above a revealed Check your model card" src="docs/media/walkthrough-light.png">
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

**System map and structural diff.** Refactors get a before-and-after map of the system marking each area added, modified, or unchanged with file and line counts. `lighttable classify` runs `@plannotator/sem-jiff` over the diff to tag lines as moved, renamed, extracted, inlined, reformatted, or edited, separating the 41 mechanical lines from the 820 behavioral lines.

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

Install the package and agent skill in the repository you want to review:

```sh
npm install --save-dev @chhoumann/lighttable
npx skills add chhoumann/lighttable --skill lighttable
```

Then run from that repository:

```sh
# Pin the commit range
npx lighttable init pr-42 --repo owner/repo --pr 42 --base "$(git rev-parse main)" --head "$(git rev-parse HEAD)"

# Record a run at head (or --sha base)
npx lighttable prove pr-42 --target-repo . --id tests-head --sha head -- npm test

# Write the brief and findings in .lighttable/pr-42/data/review-core.json, then verify against git
npx lighttable verify --review pr-42 --target-repo .

# Capture every page and interactive state in light and dark, desktop and phone
npx lighttable qa --review pr-42 --out /tmp/pr-42-qa

# Build a static site and preview it locally
npx lighttable build --review pr-42 --out ./pr-42-dist
npx lighttable preview --out ./pr-42-dist
```

Add `.lighttable/` to `.gitignore`. Run `npx lighttable dev --review pr-42` while authoring for hot reload.

In `lighttable dev` only, an [Agentation](https://www.agentation.com/) toolbar sits in the bottom-right corner: click any element of the review, write what is wrong with it, and copy the notes, with each element's selector, into your agent's chat. `lighttable build` never includes it.

## What `verify` and `qa` check

Both commands exit 1 when any gate fails. Rows marked `--target-repo` inspect the reviewed repository read-only, and `verify` fails if `HEAD` or `git status` changes during the run.

| Gate | Fails when |
| --- | --- |
| Brief | context, before, after, example, or verdict is empty |
| Proof | a finding lacks proof, a log fails its SHA-256 digest, or a run did not execute at base or head |
| Quotes (`--target-repo`) | a quoted line does not appear verbatim at its anchor in git |
| Diff (`--target-repo`) | file and line counts disagree with the pinned diff |
| Verdict | `APPROVE` has a blocker or fix-now item, `HOLD` has nothing to fix, or `BLOCK` has no blocker |
| Plain words | a path, `name()`, `snake_case`, `a.b`, backticks, or camelCase code identifier appears in the brief, verdict, or finding titles |
| No guessing | hedge words ("could", "might", "probably") on the reading path, or runtime claims ("crash", "race", "slow") on a static-only finding |
| Budgets | brief over 115 words, finding over 76 words, title over 90 characters, or reading path over 1,150 words |
| Walkthrough | a block misses required fields, a citation points at nothing, a visual slot is unregistered, an unverified tradeoff omits `howToVerify`, a model check misses prompt/reveal or marks other than one right answer, `conceptMap` is not 3 to 8 distinct pillars, prose contains boilerplate, or a paragraph runs over 30 seconds, a section over 4 minutes (a `tradeoffs` section over 6), or the whole over 15 minutes |
| Cited | any view, hunk, data sample, screenshot, run, primer, lab, or visual is uncited |
| Stored data (`--target-repo`) | the diff touches migrations or schema files and no finding cites the database view |
| Projections | a stored comparison fails its digest, was extracted off base or head, disagrees with its proof, or disagrees with the drawn schema or map on what changed; failing structural rules sit on a confirmed finding of an approved packet |
| `qa` pages | console errors, failed requests, broken images, horizontal overflow, contrast below WCAG AA, or overlapping or clipped diagrams in light and dark at 1440x900 and 390x844 |
| `qa` brief | the verdict ends below the first screen, or the example starts below the first desktop screen or the first two phone screens |
| `qa` walkthrough | an inline visual has zero size or overflows its frame, a model check fails to reveal, or the "Quiz me" drawer fails to open, across all four viewports |

## Write a review in TypeScript

A review folder holds `index.tsx`, `data/*.json`, and `receipts/`, with no Vite config, `index.html`, or CSS setup needed.
`fromDataPack` builds the brief, walkthrough, maps, schema view, and evidence drawer from JSON.
Inline visuals are plain React components connected to the review through `useReview()`:

```tsx
import { defineReview, fromDataPack, useReview } from "@chhoumann/lighttable"
import databaseSchema from "./data/database-schema.json"
import receipts from "./data/receipts.json"
import core from "./data/review-core.json"
import walkthrough from "./data/walkthrough.json"

function ReplayLab() {
  const { openEvidence } = useReview()
  return <button onClick={() => openEvidence({ kind: "receipt", id: "replay-head" })}>Send it again</button>
}

export const review = defineReview({
  ...fromDataPack({ core, receipts, databaseSchema, walkthrough }),
  visuals: [{ id: "replay-lab", component: ReplayLab }],
})
```

A walkthrough block `{ "kind": "visual", "slot": "replay-lab", "caption": "..." }` mounts the component inline; `verify` fails an unregistered slot or an unplaced visual.
The kit also exports standalone views (`ArchitectureMap`, `ErdDiagram`, `MigrationTimeline`, `DataSpecimen`, `CodeViewer`) with types in `dist/types/index.d.ts`.
Read [skills/lighttable/SKILL.md](skills/lighttable/SKILL.md) for the full reference and [skills/lighttable/WORKFLOW.md](skills/lighttable/WORKFLOW.md) for the authoring guide.

## Writing reviews with agents

Agents carry the investigative and writing load so the human reviewer gets understanding fast. For any non-trivial PR, split a review across three specialized agents:

1. **Auditor:** pins the commit range, runs probes with `lighttable prove`, applies a skeptic pass to every candidate, and writes `data/review-core.json` and `data/receipts.json`.
2. **Editorial writer:** reads the receipts and code and writes `data/walkthrough.json` (first principles, what changed, tradeoffs, rollout, model checks, and concept map), citing only proven runs and verified hunks.
3. **Visual engineer:** builds the one or two inline interactive visuals the walkthrough needs, registers them in `index.tsx`, and adds `qaStates` covering their key states.

Once the auditor finishes, the writer and visual engineer run in parallel on disjoint files with no merge conflicts. `verify` and `qa` gate the combined packet. See [skills/lighttable/WORKFLOW.md](skills/lighttable/WORKFLOW.md) for each role's brief.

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
| `init <slug>` | Scaffold a packet with an empty brief that `verify` rejects until filled in. |
| `prove <slug> -- <cmd>` | Run a command in a `git archive` export of base or head, with a scrubbed environment (`--env` passes a variable), and record its exit code, log, and SHA-256 digests. |
| `verify` | Run all content, proof, pacing, and citation gates, plus read-only git checks with `--target-repo`. |
| `extract` | Import a [githubnext/projections](https://github.com/githubnext/projections) comparison as a projection proof, optionally mapped into the database schema or system map. |
| `classify` | Tag moved, renamed, extracted, inlined, reformatted, and edited lines with `@plannotator/sem-jiff`. |
| `dev`, `build`, `preview` | Serve with hot reload, build a static site (`--review` for one packet, otherwise a hub), or preview a build. |
| `qa` | Capture every page and state in Chrome across desktop and phone, light and dark, and run all visual gates. |
| `skill` | Print the bundled agent skill, or copy it with `--copy <dir>`. |

Run `lighttable <command> --help` for flags.

## Run the demo

`examples/demo/` reviews two pull requests in `acme/ledger`, generated by `examples/fixture/build.mjs`. Every receipt was recorded against it with `lighttable prove`.

| | PR #42, a feature (HOLD) | PR #57, a refactor (APPROVE) |
| --- | --- | --- |
| Reading path | 673 words, 2.9 min | 224 words, 1.0 min |
| Walkthrough | 1,262 words, 5 sections, 2 inline visuals | 682 words, 4 sections, 1 inline visual |
| Tradeoffs and model checks | 3 and 3 | 3 and 2 |
| Findings resting on a run | 9 of 11, plus a projection proof | 3 of 4 |

```sh
git clone https://github.com/chhoumann/lighttable && cd lighttable
npm install && npm run build
node examples/fixture/build.mjs /tmp/acme-ledger
node dist/cli.js verify --dir examples/demo --target-repo /tmp/acme-ledger
node dist/cli.js dev --dir examples/demo
```

See [examples/demo/README.md](examples/demo/README.md).

## License

MIT. See [LICENSE](LICENSE).
