# lighttable

Short, proven reviews for pull requests.

[Website](https://lighttable.bagerbach.com) · [Live demo](https://lighttable.bagerbach.com/demo/) · [MIT license](LICENSE)

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/media/brief-dark.png">
  <img alt="The brief of a demo review: what the ledger is, before and after, a real journal entry before and after reversal, the verdict Fix 4 items first, and the findings with how each was proven" src="docs/media/brief-light.png">
</picture>

A diff shows which lines changed, not what a user sees or whether anyone ran the code.
lighttable turns a pull request into a one-page brief a reader with no context can decide on in under five minutes.
Every finding backs its claim with a command run at the pinned commit, a quoted line verified in git, a CI check, or a cited doc.

Each review is a folder of TSX and JSON pinned to one `base..head` range.
The CLI records runs, verifies the packet against the repository without modifying it, and builds, serves, and screenshot-checks the result in Chrome.

## Three rules

1. **Assume no context.** The brief explains what the system does, what a user saw before, what they see after, and one real example. `verify` rejects code symbols in the brief, verdict, and finding titles.
2. **Keep it short.** `verify` caps the brief at 115 words (about 30 seconds) and the full reading path at 1,150 words (five minutes). Any map, code hunk, data sample, screenshot, primer, or lab that no finding cites fails `verify`.
3. **Prove every finding.** `lighttable prove` runs a command in a temporary `git archive` export of the pinned base or head, keeping your checkout untouched, and records the exit code, full log, and SHA-256 digest. `verify` fails unproven findings, modified logs, and quotes that do not match git.

## What a review looks like

These pages come from the bundled demo reviewing two pull requests in `acme/ledger`, a generated sample repository.

**A finding and its run.** Opening a finding shows who it hurts, how, the requested change, and the proving run. **Full log** opens that run beside the page with its exit code, commit, duration, command, and highlighted output.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/media/evidence-dark.png">
  <img alt="An opened blocker about a signing key written in the source code, with its run's log open in the evidence drawer" src="docs/media/evidence-light.png">
</picture>

**Schema and migrations.** When a diff touches migrations, `verify` requires this view and a finding that cites it. It diagrams the tables before and after, then lists each migration in order with its lock risk and rollback path.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/media/database-dark.png">
  <img alt="The schema before and after the change, with added, modified and removed columns marked, above three migrations with their risk" src="docs/media/database-light.png">
</picture>

**System map and structural diff.** Refactors get a before-and-after map of the system, marking each area added, modified, or unchanged with file and line counts. `lighttable classify` runs `@plannotator/sem-jiff` over the diff to tag lines as moved, renamed, extracted, inlined, reformatted, or edited, separating the 41 mechanical lines from the 820 that change behavior.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/media/system-map-dark.png">
  <img alt="A layered map of a refactored ledger service, with each part marked added, modified or unchanged" src="docs/media/system-map-light.png">
</picture>

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/media/file-tree-dark.png">
  <img alt="The changed file tree with moved and edited tags, and the share of mechanical lines" src="docs/media/file-tree-light.png">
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

Add `.lighttable/` to the repo's `.gitignore`. Run `npx lighttable dev --review pr-42` while writing for hot reload.

## What `verify` and `qa` check

Both commands exit 1 when any gate fails. Rows marked `--target-repo` read the reviewed repository read-only, and `verify` fails if `HEAD` or `git status` changes during the run.

| Gate | Fails when |
| --- | --- |
| Brief | context, before, after, example, or verdict is empty |
| Proof | a finding lacks proof, a log misses its SHA-256 digest, or a run did not happen at base or head |
| Quotes (`--target-repo`) | a quoted line is not at its anchor in git |
| Diff (`--target-repo`) | file and line counts disagree with the pinned diff |
| Verdict | `APPROVE` has a blocker or fix-now item, `HOLD` has nothing to fix, or `BLOCK` has no blocker |
| Plain words | a path, `name()`, `snake_case`, `a.b`, backticks, or a camelCase code word appears in the brief, verdict, or finding titles |
| No guessing | hedge words ("could", "might", "probably") on the reading path, or runtime claims ("crash", "race", "slow") on a static-only finding |
| Budgets | brief over 115 words, finding over 76 words, title over 90 characters, or reading path over 1,150 words |
| Cited | any view, hunk, data sample, screenshot, run, primer, or lab is cited by nothing |
| Stored data (`--target-repo`) | the diff touches migrations and no finding cites the database view |
| `qa` pages | console errors, failed requests, broken images, horizontal overflow, contrast below WCAG AA, or overlapping or clipped diagrams in light and dark at 1440x900 and 390x844 |
| `qa` brief | the verdict ends below the first desktop screen or the first two phone screens |

## Write a review in TypeScript

A review folder holds `index.tsx`, `data/*.json`, and `receipts/`, with no Vite config, `index.html`, or CSS needed.
`fromDataPack` builds the brief, maps, schema view, and evidence drawer from JSON.
Interactive labs are plain React components that connect to the review through `useReview()`:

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

`verify` rejects this lab until a finding cites it.
The kit also exports standalone views (`ArchitectureMap`, `ErdDiagram`, `MigrationTimeline`, `DataSpecimen`, `CodeViewer`) with types in `dist/types/index.d.ts`.
See [skills/lighttable/SKILL.md](skills/lighttable/SKILL.md) for the full reference and [skills/lighttable/WORKFLOW.md](skills/lighttable/WORKFLOW.md) for the step-by-step guide.

## Commands

| Command | Purpose |
| --- | --- |
| `init <slug>` | Scaffold a packet with an empty brief that `verify` rejects until filled in. |
| `prove <slug> -- <cmd>` | Run a command in a `git archive` export of base or head and record its exit code, log, and digest. |
| `verify` | Run all content, proof, budget, and citation gates, plus read-only git checks with `--target-repo`. |
| `classify` | Tag moved, renamed, extracted, inlined, reformatted, and edited lines with `@plannotator/sem-jiff`. |
| `dev`, `build`, `preview` | Serve with hot reload, build a static site (`--review` for one packet, otherwise a hub), or preview a build. |
| `qa` | Capture every page and state in Chrome across desktop and phone, light and dark, and run all visual gates. |
| `skill` | Print the bundled agent skill, or copy it with `--copy <dir>`. |

Run `lighttable <command> --help` for flags.

## Run the demo

`examples/demo/` reviews two pull requests in `acme/ledger`, generated by `examples/fixture/build.mjs`. Every receipt was recorded against it with `lighttable prove`.

| | PR #42, a feature (HOLD) | PR #57, a refactor (APPROVE) |
| --- | --- | --- |
| Reading path | 619 words, 2.7 min | 224 words, 1.0 min |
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
