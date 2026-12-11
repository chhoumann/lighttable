---
name: lighttable
description: Write a proof-backed, explainer-first pull request review with @chhoumann/lighttable. Opens on a verdict and one real before-and-after example, teaches the change from first principles with inline citations, interactive visuals, tradeoffs, and "check your model" cards, and lists findings backed by command runs, quoted git lines, CI checks, or docs. One CLI records runs, verifies the packet read-only against git, and builds, serves, and screenshot-checks it. Use when asked to review, audit, explain, or sign off on a pull request with lighttable; skip for typo fixes or one-line diffs.
---

# lighttable

A review packet lives in one folder under `<reviewsDir>` (default `.lighttable/`).
Readers land on the **brief**. Its first screen puts the verdict, plain-language summary, and one real example above the fold.
Under it, the **walkthrough** teaches the change section by section with inline citations, real data, tables, interactive visuals, tradeoffs, and skippable model checks.
Findings follow as a compact decision table, and the top-bar **Quiz me** drawer exports a Socratic tutor prompt.
Maps, screens, data samples, primers, labs, and visuals appear only when cited by the brief, walkthrough, or a finding; `lighttable verify` fails anything uncited.

Follow [WORKFLOW.md](WORKFLOW.md) for the multi-agent split, writing rules, skeptic pass, walkthrough guide, minimal `review-core.json`, and what to leave out.
Read `node_modules/@chhoumann/lighttable/dist/types/types/review.d.ts` for the full schema.

## The loop

1. `npx lighttable init <slug> --repo <owner/repo> --pr <n> --base <sha> --head <sha>`
2. Write `ownerContext`, then write the brief in plain words.
3. List candidate findings and prove each with `npx lighttable prove <slug> --target-repo <clone> --id <id> --sha head -- <command>`.
4. Try to disprove every finding. Drop weak ones and cluster shared causes.
5. Set severity, recommendation, and verdict.
6. Write `data/walkthrough.json` from proven facts, and build any inline visual it needs. On any non-trivial PR, split the audit, walkthrough, and visuals across three agents (WORKFLOW.md, "Split the work").
7. Run `npx lighttable verify --target-repo <clone>` until every gate passes.
8. Run `npx lighttable qa --review <slug>`, then inspect the screenshots by eye.
9. Build with `npx lighttable build --review <slug> --out <dir>` and preview with `npx lighttable preview --out <dir>`.

## CLI

Usage errors exit 2; failed checks exit 1. Every command supports `--help`.

| Command | Does |
| --- | --- |
| `init <slug> [--dir] [--repo] [--pr] [--title] [--base] [--head]` | Scaffolds `index.tsx`, `README.md`, `data/review-core.json`, and `data/receipts.json`. Brief and verdict start empty, which `verify` rejects. |
| `prove <slug> --target-repo <path> --id <id> --sha head\|base [--excerpt] [--label] [--with]... [--setup] [--env]... -- <command...>` | Exports the pinned commit via `git archive` to a temp folder, runs the command there without touching the target repo, saves `receipts/<id>.log`, and writes `{ id, label?, command, setup?, probeFiles?, probeSha256?, exitCode, sha, excerpt, log, logSha256, durationMs }` to `data/receipts.json`. Failing commands still produce receipts; rerunning an id replaces it. |
| `prove <slug> --rm <id>` | Deletes a receipt, its log, and its probe snapshots, and lists any findings that still cite it. |
| `verify [--dir] [--review] [--target-repo <path>] [--sem-jiff]` | Runs all packet gates below. With `--target-repo`, recounts the diff, verifies anchors, hunks, and quoted witnesses against git, and requires the database view when migrations change. |
| `extract --review <slug> --from <comparison.json> [--id] [--enforce <file>] [--write-db \| --write-map]` | Imports a [githubnext/projections](https://github.com/githubnext/projections) comparison as a projection proof. See [Projections](#projections-optional). |
| `classify --target-repo <path> [--json] [--write]` | Runs `@plannotator/sem-jiff` over `base..head` to tag moved, renamed, extracted, inlined, reformatted, and edited lines. `--write` saves tags to hunks and the file tree. |
| `dev`, `build`, `preview` | Serves with hot reload, builds a static site (`--review <slug>` for one packet, otherwise a hub), or previews a build over HTTP (never `file://`). `dev` alone mounts an [Agentation](https://www.agentation.com/) toolbar: click an element, write a note, and copy the notes with their selectors for the agent fixing the packet. No build includes it. |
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

- `--with <src>[:<dest>]` (repeatable) copies a local probe into the export at `<dest>` and snapshots it to `receipts/probes/<id>-<name>` with its SHA-256 in `probeSha256` (in `probeFiles` order), so the run stays reproducible and `verify` fails if the snapshot changes. Reference `<dest>` in the command, never a local path.
- `--setup <shell command>` prepares the export (installing dependencies or linking caches) before the probe runs. It is recorded in `setup` and kept out of the command and log.
- `--env <name>[=<value>]` (repeatable) passes one environment variable to `--setup` and the command. Both run the PR's code, so by default they see only `PATH`, `HOME`, `TMPDIR`/`TEMP`/`TMP`, `USER`, `SHELL`, `LANG`, `LC_ALL`, `TERM`, `TZ`, `NODE_ENV`, `CI`, `FORCE_COLOR`, `NO_COLOR` and `XDG_*`, never your tokens. Name only what the command needs, e.g. `--env DATABASE_URL`.
- `--label <text>` names the run in plain words; the brief, evidence index, and command palette display it instead of the raw command.
- `--excerpt` accepts multi-line strings (`$'line one\nline two'` in bash or zsh) and must appear verbatim in the output. `prove` prints the recorded excerpt.
- Run the same probe at `--sha base` and `--sha head` when before-and-after proof matters. A finding's `see` link to the base run reads "The same run at the base" only when commands match; otherwise it uses the run's label (or `see[].label` if set).

## Projections (optional)

[githubnext/projections](https://github.com/githubnext/projections) extracts a structure (a database schema, a public API, a service map) at two revisions and lists what changed. lighttable never runs it and does not depend on it; it imports what it saved.

```sh
projections compare <base>..<head> -p <id> --output /tmp/comparison.json
projections enforce <head> -p <id> > /tmp/enforce.txt   # optional: its rules at head (or --json, or --sarif FILE)
npx lighttable extract --review <slug> --from /tmp/comparison.json --enforce /tmp/enforce.txt [--write-db | --write-map]
```

- `extract` accepts only `projections.comparison` version 0, strips it to the changed items plus the context Projections names for them, and writes `projections/<id>.json`. An `architecture/v0` or `graph/v0` comparison also keeps the unchanged components one relationship away from the change, and the connections among them. It prints the proof to paste into a finding.
- `--write-db` maps `database/v0` into `data/database-schema.json`; `--write-map` maps `architecture/v0` or `graph/v0` into `data/architecture-diff.json`, folding more than 8 alike leaves on one node into a count. When a map holds unchanged nodes, `ArchitectureMap` shows them muted under **In context** and hides them under **Changed only**. An existing file keeps its prose, ids and migrations; the extraction sets which tables, columns, nodes and edges exist and their status. The drawing records its `sourceProjection`, which shows as a link that opens the comparison.
- Cite a stored comparison from prose as `[label](projection:<id>)`, or from a finding's `see` as `{ kind: "projection", id }`. Either opens it in the evidence drawer, with each rule `enforce` judged and its verdict.
- Both revisions must be the packet's pinned base and head. Pick the severity as for any proof: a failing `enforce` on an `APPROVE` packet must sit on a concern or blocker.
- When a packet cites a `database/v0` projection and draws `database-schema.json` (or an `architecture/v0` projection and `architecture-diff.json`), every table (component) the extraction changes is drawn with the same status, and nothing drawn as changed is missing from it.

## Packet layout

```text
<reviewsDir>/<slug>/
  index.tsx                 exports review = defineReview({ ...fromDataPack({ core, receipts, ... }) })
  data/review-core.json     meta + verdict, ownerContext, brief, findings, unchecked, history,
                            subsystems (file accounting), cited hunks, primers
  data/receipts.json        written by lighttable prove
  data/walkthrough.json     optional: walkthrough sections and the concept map
  receipts/<id>.log         full output per run
  receipts/probes/          snapshots of files passed via --with
  projections/<id>.json     written by lighttable extract
  data/*.json               optional views, included only when cited:
                            data-specimens.json, journey-graph.json (+ screens/),
                            architecture-diff.json, implications-risk.json
                            (uiComponentFlow, backendSideEffectPaths, refactorFileTree),
                            database-schema.json
  visuals/*.tsx             optional inline visuals, registered in visuals and placed by a walkthrough block
  playgrounds/*.tsx         optional full-page labs registered in extraRoutes and cited by a finding
```

Add `<reviewsDir>/` to `.gitignore` when it sits inside the reviewed repo.

## `review-core.json`

| Field | Rule |
| --- | --- |
| `meta.verdict` | `{ status: "APPROVE" \| "HOLD" \| "BLOCK", title }`. The UI renders "Ship", "Fix N items first", or "Do not ship" from `status`, so never repeat that label in `title`. State the smallest action, or why it is safe to ship, in one or two sentences. |
| `ownerContext` | `{ deploy, audience, rules? }`: deploy model, audience, and standing team rules. Optional, but every finding is judged against it. |
| `brief` | `{ context, problem, change, example }`: what the system is, before, after. `example` is `{ kind: "specimen", specimenId, scenarioId? }`, `{ kind: "screens", beforeScreenId, afterScreenId }`, or `{ kind: "receipts", baseReceiptId, headReceiptId }` (for refactors, identical output at base and head). |
| `findings[]` | `{ id, severity: "blocker" \| "concern" \| "confirmed", title, claim, ask?, impact?, productionEngineerCheck?, recommendation?, reason?, disproveNote?, proof, see? }`. Wrap code identifiers in backticks inside `claim`, `ask`, `reason`, and notes. |
| `findings[].proof` | `{ kind: "executed", receiptId }`, `{ kind: "static-witness", anchor, quote }`, `{ kind: "ci-check", name, url, conclusion, headSha }`, `{ kind: "doc-citation", url, quote, title? }`, or the `{ kind: "projection", id, projectionId, schema, comparator, file, sha256, toolchain?, counts?, enforce? }` that `lighttable extract` prints |
| `findings[].see` | Cited views: `{ kind: "hunk", id, line? }`, `specimen`, `screen`, `receipt`, `primer`, `route` (extra route), `projection` (a stored comparison), or `{ kind: "view", view: "system" \| "ui-flow" \| "side-effects" \| "file-tree" \| "database", id? }`. Optional `label` overrides the link text. |
| `unchecked[]` | Facts about what was not tested ("Migrations were not run on a live database."). Never risk speculation. |
| `history` | One folded note summarizing earlier review rounds. |
| `subsystems[]` | `{ id, label, summary, fileCount, additions, deletions, skim?, structuralBreakdown? }`. Counts must sum to the full diff. |
| `primers[]` | `{ id, title, intro, scenario: { actors, steps }, example, analogy? }`. Named people and concrete data. |

## `walkthrough.json`

`{ sections: WalkthroughSection[], conceptMap?: ConceptPillar[] }`. Every string except titles, names, and labels is rich text: backticks for code, and `[label](<ref>)` for an inline citation, where `<ref>` is `hunk:<id>[#<line>]`, `receipt:<id>`, `specimen:<id>`, `screen:<id>`, `primer:<id>`, `route:<id>`, `projection:<id>`, or `view:<tab>[/<id>]`. A `projection:<id>` citation opens the stored comparison in the evidence drawer.

| Field | Rule |
| --- | --- |
| `sections[]` | `{ id, kind: "first-principles" \| "what-changed" \| "tradeoffs" \| "rollout" \| "custom", title, lead?, blocks?, checks? }`, in reading order. Only a `tradeoffs` section holds `tradeoffs`, and it must hold at least one. |
| `blocks[]` | `{ kind: "prose", text }`, `{ kind: "analogy", title?, text }`, `{ kind: "callout", title, text }`, `{ kind: "specimen", specimenId, scenarioId?, caption? }`, `{ kind: "payload", title, view, caption? }` (an inline compare, http, table, or json view), `{ kind: "table", columns, rows, caption? }` (one string cell per column; the first column may go unnamed), or `{ kind: "visual", slot, caption, heightHint? }`. |
| `tradeoffs[]` | `{ id, kind: "shortcut" \| "nonstandard-better" \| "unverified", title, whatWeDid, standardOrWhy, impact, howToVerify?, evidence? }`. `standardOrWhy` states the standard practice (`shortcut`), why this choice fits better (`nonstandard-better`), or what is unknown (`unverified`). Every `unverified` entry requires `howToVerify`: the concrete next check. |
| `checks[]` | `{ id, kind: "predict" \| "spot-flaw" \| "devils-advocate", title?, prompt, choices?, reveal, evidence? }`. `choices` is two or more `{ id, label, correct?, feedback? }` with exactly one `correct`; omit `choices` for an open question. |
| `conceptMap[]` | Three to eight distinct `{ id, name, summary, sectionId? }` pillars representing the mental model a reviewer needs. Powers the **Quiz me** drawer. |

**Analogies, sparingly.** Explain the mechanism in plain words first. Add an `analogy` block only when a concept is genuinely unfamiliar, as one short sentence, and at most one per packet. Never stretch a metaphor across paragraphs or stack several: each one makes the reader translate back to the code, and plain mechanics are almost always clearer.

Register every visual in `index.tsx` with `visuals: [{ id: "<slot>", component: <Component> }]` and pass `walkthrough` to `fromDataPack({ ..., walkthrough })`. `defineReview` throws on unregistered slots.

## What `verify` enforces

| Gate | Fails when |
| --- | --- |
| Brief | any brief field or verdict title is empty, or `example` points to a missing target |
| Proof | a finding lacks proof; a receipt log or probe snapshot is missing, fails its SHA-256 check, lacks its excerpt, or ran off base/head; a CI check ran at another SHA; a doc citation has no quote |
| Witness | with `--target-repo`, a quote is not found verbatim at its anchor |
| Projection | a stored comparison is missing, fails its SHA-256 check, is not a stripped `projections.comparison` version 0, was extracted off base or head, or disagrees with its proof's schema, comparator, release, counts or rules verdict; a file in `projections/` is cited by no proof, `projection:<id>` citation or `sourceProjection`; a citation or `sourceProjection` names a file that is not stored; failing rules sit on a `confirmed` finding of an `APPROVE` packet; the drawn schema or map disagrees with the extraction on what changed |
| Confirmed | a `confirmed` finding relies on a static witness alone |
| Earned severity | a blocker omits `impact.whoIsHurt`, `how`, `likelihood`, or `productionEngineerCheck`, or is not `fix-now` |
| Decision | a blocker or concern omits `recommendation` (`fix-now`, `known-limit`, `drop`) or `reason` |
| Verdict | `APPROVE` has a blocker or fix-now item; `HOLD` has no fix-now item; `BLOCK` has no blocker |
| Plain words | any symbol (path, `name()`, `snake_case`, `a.b`, backticks, or camelCase code identifier) appears in the brief, verdict, or finding titles |
| No guessing | hedge words (`could`, `might`, `may`, `possibly`, `probably`, `likely`, `seems to`) in the brief, verdict, titles, claims, or `unchecked`; runtime words (`crash`, `race`, `leak`, `slow`, `timeout`, `under load`) on a static witness |
| No filler | a finding that reports nothing ("looks good", "no issues") |
| No internal codes | codes like `T01` or `C2`, or tallies like "22/22 tests", anywhere on the reading path |
| Budgets | brief (`context` + `problem` + `change` + `verdict.title`) over 30 s (115 words), a finding body (`claim`, `ask`, `reason`, `impact`, `productionEngineerCheck`, `disproveNote`) over 20 s (76 words), a title over 90 characters, or the reading path over 5 min (1,150 words), all at 230 wpm |
| Walkthrough | a section, block, tradeoff, check, or pillar breaks the rules above; a citation points at nothing or is not a valid ref; boilerplate ("let's dive into", "it's worth noting", "seamless"), internal codes, or process tallies appear in its prose |
| Pacing | a walkthrough paragraph over 30 s (115 words), a section over 4 min (920 words; a `tradeoffs` section 6 min, 1,380 words), or the walkthrough over 15 min (3,450 words). A model check's folded `reveal` and `feedback` count against the paragraph cap only. |
| Cited | any hunk, specimen, screen, receipt, primer, extra route, visual, or map view cited by nothing; walkthrough citations count |
| Stored data | with `--target-repo`, the diff changes migrations or a schema file and no finding cites the database view |

`verify` also checks ids, closed vocabularies, cross-references, diff counts, screenshot digests, sparse code notes, and absence of credentials anywhere, em dashes outside verbatim code and logs, and personal emails outside `receipts/` (run logs and probe snapshots). A URL's userinfo (`https://user:pass@host`) is not an email.
Each run prints the reading budget spent, the off-path word count, and the walkthrough's length, visuals, tradeoffs, and model checks.

## `index.tsx`

```tsx
import { defineReview, fromDataPack } from "@chhoumann/lighttable"
import receipts from "./data/receipts.json"
import core from "./data/review-core.json"
import walkthrough from "./data/walkthrough.json"
import { RetryLab } from "./visuals/RetryLab"

export const review = defineReview({
  ...fromDataPack({ core, receipts, walkthrough }),
  visuals: [{ id: "retry-lab", component: RetryLab }],
  qaStates: [{ id: "retry-exhausted", route: "", steps: [{ scrollTo: '[data-visual="retry-lab"]' }, { click: "[data-exhaust]" }], expect: '[data-result="dead-letter"]' }],
})
```

`fromDataPack` also accepts `specimens`, `journeys`, `architecture`, `implications`, and `databaseSchema`.
Other `defineReview` options: `extraRoutes` (full-page labs at `#/<id>`, shown once a finding cites them), `kinds` (labels and tones for map `kind` strings), and `feedbackEndpoint` (POST target for exported notes; also settable via `?feedbackEndpoint=<url>`).
Prefer an inline visual over an extra route: it renders at the moment of confusion instead of behind a link.
Extra route ids cannot collide with `brief`, `architecture`, `journeys`, `finding`, or `primer`.

Routes: `#/` (brief), `#/finding/<id>` (brief with finding expanded), `#/architecture[/<tab>][/<node>]`, `#/journeys[/<journey>/<screen>]`, `#/primer/<id>`, and `#/<extra route>`.
Hub builds prefix routes with `#/r/<slug>`.
Inside a visual or lab, `useReview()` provides `review`, `href(route)`, `navigate(route)`, `openEvidence(target)`, reviewed state (`isFindingReviewed`, `toggleFindingReviewed`), and notes. A component that also renders outside a review uses `useOptionalReview()`, which returns null there.

## Visual craft rules

Every inline visual renders inside the brief's one reading column, in the frame the walkthrough draws for it. Build it to read at a glance:

- **One frame.** The walkthrough draws the only border around a visual, with 24px of padding, and an `InteractiveStepper` inside it drops its own. Draw no outer border, and no cards inside cards.
- **Space and hairlines, not boxes.** Separate zones with 20-28px of space and `1px solid var(--line)` rules. Mark the one thing in focus with a soft tint (`--accent-soft`, `--added-soft`), not another bordered box.
- **No side bars.** Never use a thick left border or a colored stripe for status. Say it with a status pill or `StatusMark`'s dot and a plain word.
- **Rows, not narrow columns.** Never squeeze text into three or four tall columns. List parallel things as rows (name and status on the left, details on the right) or use two zones at most; both stack on a phone.
- **Clear controls.** Switch modes with plain `aria-pressed` buttons inside `<div className="lt-segmented">`, which draws the kit's segmented control. Keep `lt-button` for actions.
- **Data as data.** Show JSON, requests and responses as `specimen` or `payload` blocks. They render with `@pierre/diffs` in both themes and scroll long values instead of breaking them mid-word. A `compare` view draws wider than the column so both sides of its diff stay readable, and an `http` view stacks the request over the response.
- **The kit's tokens.** Style everything under a packet-prefixed class with `--ink`, `--surface`, `--line`, `--accent`, `--added`, `--removed` and `--modified`, so light and dark both pass `qa`'s contrast gate. Use no em dashes in labels or copy.

## Kit exports

`ArchitectureMap`, `ComponentStateFlow`, `RequestSideEffects`, `FileTreeDiff`, `DatabaseSchemaDiff`, `ErdDiagram`, `MigrationTimeline`, `UserJourneyCanvas`, `DataSpecimen`, `ConceptPrimer`, `CodeViewer`, `Cite`, `InteractiveStepper`, `PeleDiagram`, `PanZoomCanvas`, `PageHeader`, `Section`, `Prose`, `StatusMark`, `useReview`, `useOptionalReview`, `defineReview`, `fromDataPack`.
The Projections importer is pure and exported too: `parseComparison`, `stripComparison`, `changeCounts`, `changeRows`, `fieldDiff`, `parseEnforce`, `mapDatabaseComparisonToErd`, `mapArchitectureComparisonToGraph`, and `mapApiComparisonToTable`.
Props live in `dist/types/index.d.ts`.

## What `qa` checks

Every capture checks for console errors, failed requests, broken images, horizontal overflow, WCAG AA contrast, clipped tab strips, broken singulars ("1 files"), code-row shift when opening notes, canvas overlaps, clipped or empty canvases, selections pushed out of view, and phone touch scrolling.
On the brief, the verdict must end within the first screen, and the example must start within the first 1440x900 desktop screen and the first two 390x844 phone screens.
On a brief with a walkthrough, `qa` scrolls to every inline visual and fails one with zero size or overflow past its frame, interacts with every model check, and opens the **Quiz me** drawer across all four viewports.
Read `report.json`, then inspect the PNGs by eye: automated checks cannot catch awkward wording, visual crowding, or a weak example.
