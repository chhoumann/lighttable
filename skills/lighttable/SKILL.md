---
name: lighttable
description: Write a short, proof-backed review of a pull request with the lighttable npm package. A review is a plain-words brief, one real before-and-after example, a verdict and a list of findings that each rest on a proof (a command run at the pinned commit, a quoted line of code, a CI check or a doc). One CLI records runs, verifies the packet against the repo under review (read-only), and serves, builds and screenshot-checks it. Use when asked to review, audit or sign off on a pull request with lighttable. Not for typo fixes or one-line diffs a plain comment covers.
---

# lighttable

A review packet is one folder under `<reviewsDir>` (default `.lighttable/`). The reader lands on the **brief**: what the change is, before, after, one real example, the verdict, and the findings as a decision table. Maps, screens, data, primers and labs exist only when a finding cites them. `lighttable verify` fails anything else.

Follow [WORKFLOW.md](WORKFLOW.md) step by step. It holds the writing rules, the skeptic pass, a whole minimal `review-core.json`, and what to leave out. For every field, read `node_modules/lighttable/dist/types/types/review.d.ts`.

## The loop

1. `npx lighttable init <slug> --repo <owner/repo> --pr <n> --base <sha> --head <sha>`
2. Write `ownerContext`, then the brief, in plain words.
3. List candidate findings, then prove each: `npx lighttable prove <slug> --target-repo <clone> --id <id> --sha head -- <command>`.
4. Try to disprove each finding. Drop what does not survive; cluster what shares a cause.
5. Set severity, recommendation and the verdict.
6. `npx lighttable verify --target-repo <clone>` until it passes.
7. `npx lighttable qa --review <slug>`, then look at the screenshots yourself.
8. `npx lighttable build --review <slug> --out <dir>` and serve it with `lighttable preview --out <dir>`.

## CLI

Usage errors exit 2; failed checks exit 1. Every command takes `--help`.

| Command | Does |
| --- | --- |
| `init <slug> [--dir] [--repo] [--pr] [--title] [--base] [--head]` | Scaffolds `index.tsx`, `README.md`, `data/review-core.json` and `data/receipts.json`. The brief and verdict start empty, which `verify` rejects. |
| `prove <slug> --target-repo <path> --id <id> --sha head\|base [--excerpt] [--label] [--with]... [--setup] -- <command...>` | Exports the pinned commit with `git archive` to a temp folder, runs the command there, writes `receipts/<id>.log`, and records `{ id, label?, command, setup?, probeFiles?, exitCode, sha, excerpt, log, logSha256, durationMs }` in `data/receipts.json`. The target repo is never touched. A failing command still makes a receipt; rerunning an id replaces it and says so. See "Recording runs" below. |
| `prove <slug> --rm <id>` | Deletes a receipt, its log and its probe snapshots, and names any finding that still cites it. |
| `verify [--dir] [--review] [--target-repo <path>] [--sem-jiff]` | Every gate below. With `--target-repo` it also recounts the diff, matches every anchor, hunk and quoted witness against git, and requires the database view when the diff touches migrations. |
| `classify --target-repo <path> [--json] [--write]` | `@plannotator/sem-jiff` moved, renamed, extracted, inlined, reformatted and edited lines over `base..head`. `--write` stores tags on hunks and the file tree. |
| `dev`, `build`, `preview` | Serve with hot reload, build a static site (`--review <slug>` for one packet, otherwise a hub), serve a build. A build runs over HTTP, never `file://`. |
| `qa [--review <slug> \| --all] [--out <dir>]` | Captures every page and state at 1440x900 and 390x844 in light and dark in Google Chrome (`CHROME_PATH` overrides), and fails on the gates listed under "What qa checks". |
| `skill [--copy <dest>]` | Prints or copies this skill. |

## Recording runs

```sh
npx lighttable prove <slug> --target-repo <clone> --id dedupe-head --sha head \
  --label "Two identical requests post one entry" \
  --with ./probes/dedupe.mjs:probes/dedupe.mjs \
  --setup "pnpm install --frozen-lockfile --prefer-offline --ignore-scripts" \
  --excerpt $'entries posted: 1\nwebhooks sent: 1' \
  -- node probes/dedupe.mjs
```

- `--with <src>[:<dest>]` (repeatable) copies a local probe into the export at `<dest>` and snapshots it into `receipts/probes/<id>-<name>`, so the receipt reruns after your scratch folder is gone. Name the probe in the command by its `<dest>`, never by a path on your machine.
- `--setup <shell command>` prepares the export (install dependencies, link a cache) before the command. It is recorded as `setup` but kept out of the command and the log, so the brief shows the probe, not the install.
- `--label <text>` names the run in plain words; the brief shows it instead of the command.
- `--excerpt` may span several lines (`$'line one\nline two'` in bash or zsh); it must appear in the output exactly, line breaks included. `prove` prints the full excerpt it recorded.
- Run the same probe at `--sha base` and `--sha head` to show a before and after. A finding's `see` link to the base run reads "The same run at the base" only when the commands match; otherwise it shows the run's label. Give any `see` entry a `label` to choose its text.

## Packet layout

```text
<reviewsDir>/<slug>/
  index.tsx                 exports review = defineReview({ ...fromDataPack({ core, receipts, ... }) })
  data/review-core.json     meta + verdict, ownerContext, brief, findings, unchecked, history,
                            subsystems (where the files went), cited hunks, primers
  data/receipts.json        written by lighttable prove
  receipts/<id>.log         each run's whole output
  receipts/probes/          snapshots of the files prove copied in with --with
  data/*.json               optional views, each only when a finding cites it:
                            data-specimens.json, journey-graph.json (+ screens/),
                            architecture-diff.json, implications-risk.json
                            (uiComponentFlow, backendSideEffectPaths, refactorFileTree),
                            database-schema.json
  playgrounds/*.tsx         optional labs, registered as extraRoutes and cited by a finding
```

Gitignore `<reviewsDir>/` when it sits inside the repo under review.

## `review-core.json`

| Field | Rule |
| --- | --- |
| `meta.verdict` | `{ status: "APPROVE" \| "HOLD" \| "BLOCK", title }`. The brief already prints "Ship", "Fix N items first" or "Do not ship" from the status, so the title must not repeat it: no leading "Ship." or "Hold:". It names the smallest action, or for a ship what makes it safe, in one or two sentences. |
| `ownerContext` | `{ deploy, audience, rules? }`: how the change ships, who can reach it, the team's standing rules. Optional, but every finding is weighed against it. |
| `brief` | `{ context, problem, change, example }`: what this is, before, after. `example` is `{ kind: "specimen", specimenId, scenarioId? }`, `{ kind: "screens", beforeScreenId, afterScreenId }` or `{ kind: "receipts", baseReceiptId, headReceiptId }` (a refactor shows the same output twice). |
| `findings[]` | `{ id, severity: "blocker" \| "concern" \| "confirmed", title, claim, ask?, impact?, productionEngineerCheck?, recommendation?, reason?, disproveNote?, proof, see? }`. Wrap code in backticks inside the claim, ask, reason and notes; the brief renders it as code. |
| `findings[].proof` | `{ kind: "executed", receiptId }`, `{ kind: "static-witness", anchor, quote }`, `{ kind: "ci-check", name, url, conclusion, headSha }` or `{ kind: "doc-citation", url, quote, title? }` |
| `findings[].see` | Views it cites: `{ kind: "hunk", id, line? }`, `specimen`, `screen`, `receipt`, `primer`, `route` (an extra route), or `{ kind: "view", view: "system" \| "ui-flow" \| "side-effects" \| "file-tree" \| "database", id? }`. Any entry takes an optional `label` for its link text. |
| `unchecked[]` | Facts about what was not tested: "Migrations were not run on a real database." Never a guess about risk. |
| `history` | One note on earlier rounds, folded at the bottom. |
| `subsystems[]` | `{ id, label, summary, fileCount, additions, deletions, skim?, structuralBreakdown? }`. Counts sum to the whole diff. |
| `primers[]` | `{ id, title, intro, scenario: { actors, steps }, example, analogy? }`. Named people, real data. |

## What `verify` enforces

| Gate | Fails when |
| --- | --- |
| Brief | a brief field is empty, `example` points at nothing, or the verdict title is empty |
| Proof | a finding has no proof; a receipt's log or probe snapshot is missing, its digest differs, its excerpt is not in the log, or it ran at neither pinned SHA; a CI check ran at another SHA; a doc citation has no quote |
| Witness | with `--target-repo`, a quote is not at its anchor |
| Confirmed | a `confirmed` finding rests on a static witness alone |
| Earned severity | a blocker lacks `impact.whoIsHurt`, `how`, `likelihood` or `productionEngineerCheck`, or is not `fix-now` |
| Decision | a blocker or concern lacks `recommendation` (`fix-now`, `known-limit`, `drop`) and `reason` |
| Verdict | `APPROVE` with a blocker or a fix-now item; `HOLD` with no fix-now item; `BLOCK` with no blocker |
| Plain words | a symbol (path, `name()`, `snake_case`, `a.b`, backticks, a camelCase word from the code) in the brief, verdict or a finding title |
| No guessing | could, might, may, possibly, probably, likely, seems to and kin in the brief, verdict, a title, a claim or `unchecked`; a runtime word (crash, race, leak, slow, under load) on a static witness |
| No filler | a finding that reports nothing ("looks good", "no issues") |
| No internal codes | a code such as T01 or C2, or a tally such as "22/22 tests", anywhere on the reading path |
| Budgets | the brief (context + problem + change + verdict title) over 30 s (115 words), a finding's body (claim, ask, reason, impact, production check and skeptic note; the failure lists which were counted) over 20 s (76 words), a title over 90 characters, the reading path over 5 min (1,150 words), all at 230 words a minute |
| Cited | a hunk, specimen, screen, receipt, primer, extra route or map view that no finding and no example cites |
| Stored data | with `--target-repo`, the diff touches migrations or a schema file and no finding cites the database view |

`verify` also checks ids, closed vocabularies, cross references, counts, screenshot digests, sparse code notes, and no em dash, credential or real email outside verbatim code and logs. Every run prints the reading budget spent and the words off the path.

## `index.tsx`

```tsx
import { defineReview, fromDataPack } from "@chhoumann/lighttable"
import receipts from "./data/receipts.json"
import core from "./data/review-core.json"
import { RetryLab } from "./playgrounds/RetryLab"

export const review = defineReview({
  ...fromDataPack({ core, receipts }),
  extraRoutes: [{ id: "retry-lab", label: "Retry lab", component: RetryLab }],
  qaStates: [{ id: "retry-exhausted", route: "retry-lab", steps: [{ click: "[data-exhaust]" }], expect: '[data-result="dead-letter"]' }],
})
```

`fromDataPack` also takes `specimens`, `journeys`, `architecture`, `implications` and `databaseSchema`. Other `defineReview` options: `kinds` (labels and tones for `kind` strings in maps) and `feedbackEndpoint` (POSTs exported reviewer notes; also `?feedbackEndpoint=<url>`). Extra route ids may not be `brief`, `architecture`, `journeys`, `finding` or `primer`.

Routes: `#/` the brief, `#/finding/<id>` the brief with that finding open, `#/architecture[/<tab>][/<node>]`, `#/journeys[/<journey>/<screen>]`, `#/primer/<id>`, `#/<extra route>`. A hub build prefixes `#/r/<slug>`. In a lab, `useReview()` gives `review`, `href(route)`, `navigate(route)`, `openEvidence(target)`, the reviewed marks (`isFindingReviewed`, `toggleFindingReviewed`) and the notes.

## Kit exports

`ArchitectureMap`, `ComponentStateFlow`, `RequestSideEffects`, `FileTreeDiff`, `DatabaseSchemaDiff`, `ErdDiagram`, `MigrationTimeline`, `UserJourneyCanvas`, `DataSpecimen`, `ConceptPrimer`, `CodeViewer`, `Cite`, `InteractiveStepper`, `PeleDiagram`, `PanZoomCanvas`, `PageHeader`, `Section`, `Prose`, `StatusMark`, `useReview`, `defineReview`, `fromDataPack`. Props are in `dist/types/index.d.ts`. A lab styles itself with the kit's CSS variables (`--ink`, `--surface`, `--line`, `--accent`, `--added`, `--removed`, `--modified`) under a packet-prefixed class, so both themes work.

## What `qa` checks

On every capture: console errors, failed requests, broken images, horizontal overflow, text contrast (WCAG AA), tabs cut off by their strip, "1 files" plurals, code rows that shift when a note opens, canvas overlaps, clipped or empty canvases, selections pushed out of view, and touch scrolling on phones. On the brief: the verdict must end inside the first 1440x900 screen and the first two 390x844 screens. Read `report.json`, then open the PNGs: the gates do not see clumsy wording, crowding or an example that does not explain the change.
