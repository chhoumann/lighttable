# lighttable

Short, proven reviews for pull requests.

[Website](https://lighttable.bagerbach.com) · [Live demo](https://lighttable.bagerbach.com/demo/) · [MIT license](LICENSE)

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/media/brief-dark.png">
  <img alt="The brief of a demo review: what the ledger is, before and after, a real journal entry before and after reversal, the verdict Fix 4 items first, and the findings with how each was proven" src="docs/media/brief-light.png">
</picture>

A diff shows which lines changed. It does not show what a user sees now, or whether anyone ran the code. lighttable turns a pull request into a one-page brief that a reader with no context can decide on in five minutes or less. Every finding rests on a command that ran at the pinned commit, a line of code checked against git, a CI check or a quoted doc.

A review is a folder of TSX and JSON pinned to one `base..head` range. One CLI records the runs, checks the review against the repository under review without changing it, and serves, builds and screenshot-checks it in Google Chrome.

## Three rules

1. **Assume the reader has no context.** The brief says what the system is, what a user saw before and what they see after, then shows one real example. `verify` rejects code symbols in the brief, the verdict and the finding titles.
2. **Keep it short.** `verify` holds the brief to 115 words, about 30 seconds of reading, and everything a reviewer reads to decide to 1,150 words, about five minutes. A map, code hunk, data sample, screenshot, primer or lab that no finding cites fails `verify`.
3. **Prove every finding.** `lighttable prove` runs a command in a `git archive` export of the pinned base or head, so your checkout is never touched, and stores the exit code and the full log with its SHA-256 digest. `verify` fails a finding with no proof, a log that no longer matches its digest, and a quote that is not at its line in git.

## What a review looks like

These are pages from the bundled demo, which reviews two pull requests in `acme/ledger`, a generated, fictional repository.

**A finding and its run.** A finding opens to who it hurts, how, the change it asks for and the run that proves it. **Full log** opens the run beside the page: exit code, commit, duration, command and output, with the quoted line marked.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/media/evidence-dark.png">
  <img alt="An opened blocker about a signing key written in the source code, with its run's log open in the evidence drawer" src="docs/media/evidence-light.png">
</picture>

**Schema and migrations.** When a diff touches migrations, `verify` requires this view and a finding that cites it. It draws the tables before and after the change, and lists the migrations in order with their risk and whether each can be undone.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/media/database-dark.png">
  <img alt="The schema before and after the change, with added, modified and removed columns marked, above three migrations with their risk" src="docs/media/database-light.png">
</picture>

**System map and structural diff.** A refactor gets a map of the system before and after, with each part marked added, modified or unchanged and its file and line counts. `lighttable classify` runs `@plannotator/sem-jiff` over the diff and tags lines as moved, renamed, extracted, inlined, reformatted or edited, so a reviewer can skim the 41 mechanical lines and read the 820 that change behavior.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/media/system-map-dark.png">
  <img alt="A layered map of a refactored ledger service, with each part marked added, modified or unchanged" src="docs/media/system-map-light.png">
</picture>

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/media/file-tree-dark.png">
  <img alt="The changed file tree with moved and edited tags, and the share of mechanical lines" src="docs/media/file-tree-light.png">
</picture>

## Quick start

You need Node.js 22 or newer, and Google Chrome for `lighttable qa` (`CHROME_PATH` points at another Chrome).

Install the package and the agent skill in the repository you review. The skill teaches a coding agent the steps below.

```sh
npm install --save-dev @chhoumann/lighttable
npx skills add chhoumann/lighttable --skill lighttable
```

Then, inside that repository:

```sh
# Pin the range
npx lighttable init pr-42 --repo owner/repo --pr 42 --base "$(git rev-parse main)" --head "$(git rev-parse HEAD)"

# Record a run at the head (or --sha base)
npx lighttable prove pr-42 --target-repo . --id tests-head --sha head -- npm test

# Write the brief and findings in .lighttable/pr-42/data/review-core.json, then check them against git
npx lighttable verify --review pr-42 --target-repo .

# Screenshot every page in light and dark, at desktop and phone size
npx lighttable qa --review pr-42 --out /tmp/pr-42-qa

# Build a static site and serve it
npx lighttable build --review pr-42 --out ./pr-42-dist
npx lighttable preview --out ./pr-42-dist
```

Add `.lighttable/` to the reviewed repository's `.gitignore`. While you write, `npx lighttable dev --review pr-42` serves the review with hot reload.

## What `verify` and `qa` check

Each command exits 1 when a gate fails. The rows marked with `--target-repo` read the repository under review, and `verify` fails if that repository's HEAD or `git status` changes during the check.

| Gate | Fails when |
| --- | --- |
| Brief | the context, before, after, example or verdict is empty |
| Proof | a finding has no proof, a run's log does not match its SHA-256 digest, or a run is at neither pinned commit |
| Quotes (`--target-repo`) | a quoted line of code is not at its anchor in git |
| Diff (`--target-repo`) | the file and line counts differ from the pinned diff |
| Verdict | `APPROVE` with a blocker or a fix-now item, `HOLD` with nothing to fix, or `BLOCK` with no blocker |
| Plain words | a path, `name()`, `snake_case`, `a.b` or a camelCase word from the code appears in the brief, the verdict or a finding title |
| No guessing | "could", "might", "probably" and their kin on the reading path, or "crash", "race" or "slow" on a finding that nothing ran |
| Budgets | the brief is over 115 words, a finding over 76, a title over 90 characters, or the reading path over 1,150 words |
| Cited | a view, hunk, data sample, screenshot, run, primer or lab is cited by nothing |
| Stored data (`--target-repo`) | the diff touches migrations and no finding cites the database view |
| `qa` pages | a page has a console error, failed request, broken image, horizontal overflow, text below WCAG AA contrast, or an overlapping or clipped diagram, in light and dark at 1440x900 and 390x844 |
| `qa` brief | the verdict ends below the first desktop screen or the first two phone screens |

## Write a review in TypeScript

A review is a folder: `index.tsx`, `data/*.json` and `receipts/`. It has no Vite config, `index.html` or CSS. The brief, the maps, the schema view and the evidence drawer come from the JSON you pass to `fromDataPack`. A lab is a React component that reaches the review through `useReview()`:

```tsx
import { defineReview, fromDataPack, Section, useReview } from "@chhoumann/lighttable"
import databaseSchema from "./data/database-schema.json"
import receipts from "./data/receipts.json"
import core from "./data/review-core.json"

function ReplayLab() {
  const { openEvidence } = useReview()
  return (
    <Section title="Send the same reversal twice">
      <button onClick={() => openEvidence({ kind: "receipt", id: "replay-head" })}>Show the run</button>
    </Section>
  )
}

export const review = defineReview({
  ...fromDataPack({ core, receipts, databaseSchema }),
  extraRoutes: [{ id: "replay-lab", label: "Replay lab", component: ReplayLab }],
})
```

`verify` rejects this lab until a finding cites it. The kit also exports each view on its own, such as `ArchitectureMap`, `ErdDiagram`, `MigrationTimeline`, `DataSpecimen` and `CodeViewer`, with types in `dist/types/index.d.ts`. [skills/lighttable/SKILL.md](skills/lighttable/SKILL.md) is the full reference and [skills/lighttable/WORKFLOW.md](skills/lighttable/WORKFLOW.md) the procedure.

## Commands

| Command | Purpose |
| --- | --- |
| `init <slug>` | Scaffold a packet whose empty brief `verify` rejects until it is written. |
| `prove <slug> -- <cmd>` | Run a command in a `git archive` export of the pinned base or head and record its exit code, log and digest as a receipt. |
| `verify` | Check the brief, every proof, the verdict, plain wording, reading budgets and citations, and with `--target-repo` the diff counts, anchors, hunks and quotes against git, read-only. |
| `classify` | Tag moved, renamed, extracted, inlined, reformatted and edited lines with `@plannotator/sem-jiff`. |
| `dev`, `build`, `preview` | Serve with hot reload, build a static site (one review with `--review`, otherwise a hub), serve a build. |
| `qa` | Capture every page and state in Chrome at desktop and phone size, light and dark, and run the checks above. |
| `skill` | Print the bundled agent skill, or copy it with `--copy <dir>`. |

Run `lighttable <command> --help` for flags.

## Run the demo

`examples/demo/` reviews two pull requests in `acme/ledger`, which `examples/fixture/build.mjs` generates. Every run in it was recorded with `lighttable prove` against that repository.

| | PR #42, a feature (HOLD) | PR #57, a refactor (APPROVE) |
| --- | --- | --- |
| Reading path | 697 words, 3.0 min | 263 words, 1.1 min |
| Findings resting on a run | 9 of 10 | 3 of 4 |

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
