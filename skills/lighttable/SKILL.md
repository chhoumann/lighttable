---
name: lighttable
description: Write a short, proof-backed pull request review with @chhoumann/lighttable. A review pairs a plain-language brief, one real before-and-after example, and a verdict with findings backed by command runs, quoted git lines, CI checks, or docs. One CLI records runs, verifies the packet read-only against git, and builds, serves, and screenshot-checks it. Use when asked to review, audit, or sign off on a pull request with lighttable; skip for typo fixes or one-line diffs.
---

# lighttable

A review packet lives in one folder under `<reviewsDir>` (default `.lighttable/`).
Readers land on the **brief**: what changed, before, after, one real example, the verdict, and a decision table of findings.
Maps, screens, data samples, primers, and labs appear only when a finding cites them; `lighttable verify` rejects anything uncited.

Follow [WORKFLOW.md](WORKFLOW.md) step by step for the writing rules, skeptic pass, minimal `review-core.json`, and what to cut.
Read `node_modules/@chhoumann/lighttable/dist/types/types/review.d.ts` for the full schema.

## The loop

1. `npx lighttable init <slug> --repo <owner/repo> --pr <n> --base <sha> --head <sha>`
2. Write `ownerContext`, then the brief in plain words.
3. List candidate findings and prove each: `npx lighttable prove <slug> --target-repo <clone> --id <id> --sha head -- <command>`.
4. Try to disprove every finding. Drop weak ones and cluster shared causes.
5. Set severity, recommendation, and verdict.
6. Run `npx lighttable verify --target-repo <clone>` until it passes.
7. Run `npx lighttable qa --review <slug>`, then inspect the screenshots yourself.
8. Build with `npx lighttable build --review <slug> --out <dir>` and preview with `lighttable preview --out <dir>`.

## CLI

Usage errors exit 2; failed checks exit 1. Every command supports `--help`.

| Command | Does |
| --- | --- |
| `init <slug> [--dir] [--repo] [--pr] [--title] [--base] [--head]` | Scaffolds `index.tsx`, `README.md`, `data/review-core.json`, and `data/receipts.json`. Brief and verdict start empty, which `verify` rejects. |
| `prove <slug> --target-repo <path> --id <id> --sha head\|base [--excerpt] [--label] [--with]... [--setup] -- <command...>` | Exports the pinned commit via `git archive` to a temp folder, runs the command there without touching the target repo, saves `receipts/<id>.log`, and writes `{ id, label?, command, setup?, probeFiles?, exitCode, sha, excerpt, log, logSha256, durationMs }` to `data/receipts.json`. Failing commands still produce receipts; rerunning an id replaces it. |
| `prove <slug> --rm <id>` | Deletes a receipt, its log, and its probe snapshots, and lists any findings that still cite it. |
| `verify [--dir] [--review] [--target-repo <path>] [--sem-jiff]` | Runs all packet gates below. With `--target-repo`, recounts the diff, verifies anchors, hunks, and quoted witnesses against git, and requires the database view when migrations change. |
| `classify --target-repo <path> [--json] [--write]` | Runs `@plannotator/sem-jiff` over `base..head` to tag moved, renamed, extracted, inlined, reformatted, and edited lines. `--write` saves tags to hunks and the file tree. |
| `dev`, `build`, `preview` | Serves with hot reload, builds a static site (`--review <slug>` for one packet, otherwise a hub), or previews a build over HTTP (never `file://`). |
| `qa [--review <slug> \| --all] [--out <dir>]` | Captures every page and state at 1440x900 and 390x844 in light and dark using Chrome (`CHROME_PATH` overrides) and runs the visual gates below. |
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

- `--with <src>[:<dest>]` (repeatable) copies a local probe into the export at `<dest>` and snapshots it to `receipts/probes/<id>-<name>` so the run stays reproducible. Reference `<dest>` in the command, never a local path.
- `--setup <shell command>` prepares the export (installing dependencies or linking caches) before the probe runs. It is recorded in `setup` but excluded from the command and log so the brief stays focused on the probe.
- `--label <text>` names the run in plain words; the brief displays it instead of the raw command.
- `--excerpt` accepts multi-line strings (`$'line one\nline two'` in bash or zsh) and must appear verbatim in the output. `prove` prints the recorded excerpt.
- Run the same probe at `--sha base` and `--sha head` for before-and-after proof. A finding's `see` link to the base run reads "The same run at the base" only when commands match; otherwise it uses the run's label (or `see[].label` if set).

## Packet layout

```text
<reviewsDir>/<slug>/
  index.tsx                 exports review = defineReview({ ...fromDataPack({ core, receipts, ... }) })
  data/review-core.json     meta + verdict, ownerContext, brief, findings, unchecked, history,
                            subsystems (file accounting), cited hunks, primers
  data/receipts.json        written by lighttable prove
  receipts/<id>.log         full output per run
  receipts/probes/          snapshots of files passed via --with
  data/*.json               optional views, included only when cited:
                            data-specimens.json, journey-graph.json (+ screens/),
                            architecture-diff.json, implications-risk.json
                            (uiComponentFlow, backendSideEffectPaths, refactorFileTree),
                            database-schema.json
  playgrounds/*.tsx         optional labs registered in extraRoutes and cited by a finding
```

Add `<reviewsDir>/` to `.gitignore` when it sits inside the reviewed repo.

## `review-core.json`

| Field | Rule |
| --- | --- |
| `meta.verdict` | `{ status: "APPROVE" \| "HOLD" \| "BLOCK", title }`. The UI prints "Ship", "Fix N items first", or "Do not ship" from `status`, so never repeat it ("Ship.", "Hold:") in `title`. State the smallest action, or why it is safe to ship, in one or two sentences. |
| `ownerContext` | `{ deploy, audience, rules? }`: deploy model, audience, and standing team rules. Optional, but every finding is judged against it. |
| `brief` | `{ context, problem, change, example }`: what the system is, before, after. `example` is `{ kind: "specimen", specimenId, scenarioId? }`, `{ kind: "screens", beforeScreenId, afterScreenId }`, or `{ kind: "receipts", baseReceiptId, headReceiptId }` (for refactors, identical output at base and head). |
| `findings[]` | `{ id, severity: "blocker" \| "concern" \| "confirmed", title, claim, ask?, impact?, productionEngineerCheck?, recommendation?, reason?, disproveNote?, proof, see? }`. Wrap code identifiers in backticks inside `claim`, `ask`, `reason`, and notes. |
| `findings[].proof` | `{ kind: "executed", receiptId }`, `{ kind: "static-witness", anchor, quote }`, `{ kind: "ci-check", name, url, conclusion, headSha }`, or `{ kind: "doc-citation", url, quote, title? }` |
| `findings[].see` | Cited views: `{ kind: "hunk", id, line? }`, `specimen`, `screen`, `receipt`, `primer`, `route` (extra route), or `{ kind: "view", view: "system" \| "ui-flow" \| "side-effects" \| "file-tree" \| "database", id? }`. Optional `label` overrides the link text. |
| `unchecked[]` | Facts about what was not tested ("Migrations were not run on a live database."). Never risk speculation. |
| `history` | One folded note summarizing earlier review rounds. |
| `subsystems[]` | `{ id, label, summary, fileCount, additions, deletions, skim?, structuralBreakdown? }`. Counts must sum to the full diff. |
| `primers[]` | `{ id, title, intro, scenario: { actors, steps }, example, analogy? }`. Named people and concrete data. |

## What `verify` enforces

| Gate | Fails when |
| --- | --- |
| Brief | any brief field or verdict title is empty, or `example` points to a missing target |
| Proof | a finding has no proof; a receipt log or probe snapshot is missing, fails its SHA-256 check, lacks its excerpt, or ran off base/head; a CI check ran at another SHA; a doc citation has no quote |
| Witness | with `--target-repo`, a quote is not found at its anchor |
| Confirmed | a `confirmed` finding relies on a static witness alone |
| Earned severity | a blocker omits `impact.whoIsHurt`, `how`, `likelihood`, or `productionEngineerCheck`, or is not `fix-now` |
| Decision | a blocker or concern omits `recommendation` (`fix-now`, `known-limit`, `drop`) or `reason` |
| Verdict | `APPROVE` has a blocker or fix-now item; `HOLD` has no fix-now item; `BLOCK` has no blocker |
| Plain words | any symbol (path, `name()`, `snake_case`, `a.b`, backticks, or camelCase code identifier) appears in the brief, verdict, or finding titles |
| No guessing | hedge words (`could`, `might`, `may`, `possibly`, `probably`, `likely`, `seems to`) in the brief, verdict, titles, claims, or `unchecked`; runtime words (`crash`, `race`, `leak`, `slow`, `timeout`, `under load`) on a static witness |
| No filler | a finding that reports nothing ("looks good", "no issues") |
| No internal codes | codes like `T01` or `C2`, or tallies like "22/22 tests", anywhere on the reading path |
| Budgets | brief (`context` + `problem` + `change` + `verdict.title`) over 30 s (115 words), a finding body (`claim`, `ask`, `reason`, `impact`, `productionEngineerCheck`, `disproveNote`) over 20 s (76 words), a title over 90 characters, or the reading path over 5 min (1,150 words), all at 230 wpm |
| Cited | any hunk, specimen, screen, receipt, primer, extra route, or map view cited by nothing |
| Stored data | with `--target-repo`, the diff changes migrations or a schema file and no finding cites the database view |

`verify` also checks ids, closed vocabularies, cross-references, diff counts, screenshot digests, sparse code notes, and absence of em dashes, credentials, or personal emails outside verbatim code and logs.
Each run prints both the reading budget spent and off-path word count.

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

`fromDataPack` also accepts `specimens`, `journeys`, `architecture`, `implications`, and `databaseSchema`.
Other `defineReview` options: `kinds` (labels and tones for map `kind` strings) and `feedbackEndpoint` (POST target for exported notes; also settable via `?feedbackEndpoint=<url>`).
Extra route ids cannot collide with `brief`, `architecture`, `journeys`, `finding`, or `primer`.

Routes: `#/` (brief), `#/finding/<id>` (brief with finding expanded), `#/architecture[/<tab>][/<node>]`, `#/journeys[/<journey>/<screen>]`, `#/primer/<id>`, and `#/<extra route>`.
Hub builds prefix routes with `#/r/<slug>`.
Inside a lab, `useReview()` provides `review`, `href(route)`, `navigate(route)`, `openEvidence(target)`, reviewed state (`isFindingReviewed`, `toggleFindingReviewed`), and notes.

## Kit exports

`ArchitectureMap`, `ComponentStateFlow`, `RequestSideEffects`, `FileTreeDiff`, `DatabaseSchemaDiff`, `ErdDiagram`, `MigrationTimeline`, `UserJourneyCanvas`, `DataSpecimen`, `ConceptPrimer`, `CodeViewer`, `Cite`, `InteractiveStepper`, `PeleDiagram`, `PanZoomCanvas`, `PageHeader`, `Section`, `Prose`, `StatusMark`, `useReview`, `defineReview`, `fromDataPack`.
Props live in `dist/types/index.d.ts`.
Style labs with the kit's CSS variables (`--ink`, `--surface`, `--line`, `--accent`, `--added`, `--removed`, `--modified`) under a packet-prefixed class so light and dark themes both work.

## What `qa` checks

Every capture checks for console errors, failed requests, broken images, horizontal overflow, WCAG AA contrast, clipped tab strips, broken singulars ("1 files"), code-row shift when opening notes, canvas overlaps, clipped or empty canvases, selections pushed out of view, and phone touch scrolling.
On the brief, the verdict must finish within the first 1440x900 desktop screen and the first two 390x844 phone screens.
Read `report.json`, then inspect the PNGs yourself: automated gates cannot catch awkward wording, visual crowding, or a weak example.
