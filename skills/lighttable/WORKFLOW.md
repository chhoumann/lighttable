# lighttable workflow

## Steps

1. Record the repo under review's `git rev-parse HEAD` and `git status --short`. Touch it only with read-only git (`show`, `diff`, `log`, `rev-parse`).
2. Pin the full 40-character base and head SHAs, then scaffold:
   `npx lighttable init <slug> --repo <owner/repo> --pr <n> --base <sha> --head <sha>`.
   Keep `.lighttable/` in the reviewed repo's `.gitignore`.
3. Count the change: `git diff --numstat --find-renames=50% --diff-algorithm=myers <base> <head>`. Its row count and line sums are `meta.fileCount`, `additions` and `deletions`, and every other count in the packet must add up to them.
4. Fill `data/*.json` (shapes below). Quote code verbatim at the pinned SHA. Keep notes few and specific. Use fictional people, emails and ids in specimens.
5. `npx lighttable verify --review <slug> --target-repo <path to the reviewed repo>` until it passes.
6. `npx lighttable dev --review <slug>` to read it while writing prose, playgrounds and `qaStates`.
7. `npx lighttable qa --review <slug>` until it passes, and look at the PNGs it writes.
8. `npx lighttable build --review <slug> --out <dir>` for a standalone review to share; it opens from any static host or folder.

## Anchors

A code location is `"<sha>:<path>:<start>-<end>"` or `"<sha>:<path>:<line>"`: a 7 to 40 character SHA, a repo-relative path, 1-based lines. `verify --target-repo` resolves every string in the packet's JSON that has this shape.

## Closed vocabularies

| Field | Values |
| --- | --- |
| `meta.verdict.status` | `APPROVE`, `HOLD`, `BLOCK` |
| any `status` of a node, edge, table, column, index, trigger or relation | `unchanged`, `modified`, `added`, `removed` |
| `decisions[].auditStatus` | `CONFIRMED_IN_CODE`, `PARTIALLY_MATCHES`, `CONTRADICTED_IN_CODE`, `UNVERIFIED_LIVE` |
| `hunks[].annotations[].kind` | `contract`, `security`, `invariant`, `boundary`, `risk`, `note` |
| a dimension's `rating`, a migration's `lockRisk` | `low`, `medium`, `high` |
| `proof.signOffChecklist[].status` | `open`, `pending`, `done` |
| `proof.rolloutSections[].kind` | `table`, `rules`, `notes` |
| a specimen view's `kind` | `compare`, `http`, `table`, `json` |
| a table view row's `change` | `inserted`, `updated`, `removed`, `unchanged` |
| an explainer edge case's `tone` | `good`, `warn`, `bad`, `info`, `unchanged` |
| `journeys.transitions[].kind` | `next`, `branch`, `error`, `recovery`, `exit` |
| `relations[].cardinality` | `1:1`, `1:N`, `N:1`, `N:M` |
| `migrations[].operations[].kind` | `create-table`, `alter-table`, `add-column`, `drop-column`, `add-index`, `alter-fk`, `create-trigger`, `backfill-data`, `other` |
| `migrations[].rollback.door` | `two-way`, `partial`, `one-way` |

## data/review-core.json (required)

```text
meta:
  repository "owner/repo", pullRequest, title, base, head, baseShort?, headShort?,
  fileCount, additions, deletions, pullRequestUrl?,
  ci? { runId?, jobsPassed, jobsFailed, previewRunId?, previewJobsSkipped?, observedAt?, checks?[{ name, status, url? }] },
  verdict? { status, title, summary, conditions?[{ id, code?, title, summary, verification?, anchors? }] },
  stackContext? { stackName?, position (1-based), total, items[{ prNumber, title, role?, url? }] }
subsystems[]:
  { id, label, summary?, fileCount, additions, deletions, explainer?,
    architectureNodeIds?, specimenIds?, decisionIds?, hunkIds?, screenIds? }
decisions[]?:
  { id, title, subsystemId, whatShips, statedRationale, alternativesExplored?,
    auditStatus, auditNote?, origin? { kind, references? }, anchors? }
hunks[]?:
  { id, title, subsystemId?, anchor, language?, annotations?[{ line, kind, text }],
    code (the anchored lines, verbatim) | diff (a unified diff from its @@ header; anchor at the new side's first line) }
proof?:
  provenByExecution?[{ id, code?, where, result, observed_output?, executed_head?, anchors? }]
  independentAudit?, notTestedLiveYet?, openFollowUps?: [{ id, code?, title, summary, verification?, next_step?, anchors? }]
  rolloutSections?[
    { kind: "table", id, title, aside?, columns[{ id, label }], rows[{ id, cells: { <column id>: text | { text, eyebrow?, detail?, mono? } } }], anchors?, anchorsLabel? }
    { kind: "rules", id, title, aside?, rules[{ id, code?, title, summary, verification?, anchors? }] }
    { kind: "notes", id, title, aside?, notes[] } ]
  signOffChecklist?[{ id, completion, status }]
```

A subsystem's `explainer` (rendered at the top of its page; `subsystemExplainers` in index.tsx replaces it):

```text
shift? { before, after, beforeLabel?, afterLabel? }           strings or string arrays
doesNotTouch? { title?, summary, paths? }
primer? { eyebrow?, title, defaultOpen?, intro, goldenRule? { label?, text },
          groups?[{ title, lead?, items[{ title, meta?, body }] }],
          walkthrough? { title, lead?, steps[{ title, meta?, body }] } }
sections?[{ id?, title, symbol?, body, points?[{ label?, detail }], refs?[{ label, hunkId?, line?, anchors? }] }]
edgeCases?[{ condition, outcome, tone?, refs? }]
```

Give a proof item a `code` such as `T01` only when prose cites it by that code. Risk items cite proof items by `id` in `receiptIds`.

## data/architecture-diff.json

```text
layers[{ id, label, y? }]                    top to bottom
nodes[{ id, label, subtitle?, layer, status, subsystemId?, fileCount?, additions?, deletions?,
        beforeSummary?, afterSummary?, dataCrossing?, anchors?, position? { x, y } }]
edges[{ id, source, target, label, status, beforeNote?, afterNote?, specimenId? }]
layout? { nodeWidth, nodeHeight }
totals? { fileCount, additions, deletions }  must equal meta
```

Nodes sit in their layer in array order. Leave `nodes` empty and the system map has no tab.

## data/implications-risk.json

```text
frameworkUrl?
alignment { rating, verdict, anchors?, prDescription?, matchesDescription[], omissionsOrGaps[], unrelatedOrDriveByChanges[], documentedAssumptions[] }
impact { rating, verdict, anchors?, sensitivePaths[], isolatedViews[] }
verification { rating, verdict, anchors?, methods[{ id, label, items[] }] }
rollbackCost { rating, verdict, anchors?, areas[], incidentRecoveryPlaybook[{ id, sequence, title, detail, anchors? }] }
errorDetection { rating, verdict, anchors?, loudlyObserved[], silentOrBlindSpots[] }
uiComponentFlow[{ id, title, entryNodeId, nodes[{ id, kind, symbol, summary, anchors? }], edges[{ id, source, target, kind, label, anchors? }] }]
backendSideEffectPaths[{ id, title, entrypoint, steps[{ id, sequence, kind, summary, anchors? }], failureExits[{ id, afterStepId, condition, outcome, anchors? }] }]
refactorFileTree { path ("." at the root), kind, summary, fileCount, additions, deletions,
                   status? (a file: "A", "M", "D", "R100", ...), oldPath?, directCounts? { fileCount, additions, deletions }, children[] }
```

The five dimensions come together or not at all. Their list items are risk items: `{ id, title, detail, anchors?, relationship?, classification?, receiptIds?, sourceUrl?, executionHead?, captureManifest?, status? }`. A rollback area with `classification: "two-way-door"` reads as reversible; any other reads as one-way. A verification method whose items all have a `status` starting with `not-` reads as a gap.

Built-in kinds: UI flow nodes `component`, `example-component`, `hook`, `server-action`, `store`, `route`; UI flow edges `props`, `query`, `mutation`, `state-transition`, `redirect`, `http`, `user-trigger`; file tree `modified-shared`, `new-feature`, `refactor-move`, `tests`. Name any other kind in index.tsx's `kinds`.

## data/data-specimens.json

```text
specimens[{ id, title, summary?, subsystemId?, provenance?, anchors?,
            scenarios[{ id, label, note?, view }], takeaways?[{ path, text }] }]
view:
  { kind: "compare", before, after, beforeLabel?, afterLabel? }
  { kind: "http", request { line, headers?, body? }, response { line, headers?, body? } }
  { kind: "table", table, columns[], rows[{ change, cells { <column>: value }, changedColumns? }] }
  { kind: "json", value, label? }
```

A takeaway's `path` uses dots and `[index]`, e.g. `response.body.id`.

## data/journey-graph.json

```text
journeys[{ id, title, actors?, summary?, screenIds[] }]
screens[{ id, journeyId, title, actor?, route?, scenario?, caption,
          assetFile, assetSha256?, asset2xFile?, asset2xSha256?, provenance?, sourceComponents?, subsystemIds?,
          pins[{ id, x, y, label, explanation, region? { x, y, w, h }, target? { x, y } }] }]
transitions[{ id, source, target, kind, label }]    target: a screen id or an endpoint id
endpoints?[{ id, journeyId, label }]
provenance?
```

`assetFile` names a file in `screens/`. Pin coordinates are percentages of the image from its top left; with a `region`, `x`/`y` is where the marker sits and `target` the point it is about.

## data/database-schema.json

```text
engine, summary
tables[{ id, name, group?, status, summary, beforeSummary?, afterSummary?,
         columns[{ name, type, nullable?, defaultValue?, isPrimaryKey?, isForeignKey?, references?, status, beforeType?, note? }],
         indexes?[{ name, columns[], unique?, status, note? }],
         triggers?[{ name, timing, status, summary, anchors? }],
         touchedByMigrations[], hunkId?, anchors?, position? { x, y } }]
relations[{ id, fromTable, fromColumn, toTable, toColumn, cardinality, status,
            onDeleteBefore?, onDeleteAfter?, constraintName?, label?, touchedByMigrations?, note? }]
migrations[{ id, order, title, path, summary, touchedTables[], touchedRelations?,
             operations[{ kind, target, detail }], lockLevel, lockRisk,
             backfill? { summary, beforeRow?, afterRow? }, rollback { door, note }, hunkId?, anchors? }]
```

Table, relation and migration ids share one namespace. A composite key lists its columns comma-separated in `fromColumn`/`toColumn`. Put each migration's source in `hunks` and point `hunkId` at it, so Inspect opens it.

## What qa checks

For each of desktop-light, desktop-dark (1440x900) and mobile-light, mobile-dark (390x844): the hub (hub builds only), every page in each review's rail as a full-page capture, and these states: the review switcher, the evidence index, a code note (rows must not move on hover or click), each architecture tab and mode, each database view, the first journey's canvas, walkthrough and lightbox, the command palette, and every `qaStates` entry. A capture fails on any console error or exception, failed request, broken image, horizontal overflow, text under WCAG AA contrast (4.5:1, or 3:1 for large text), overlapping canvas nodes, labels or markers, or an edge running through a node it does not join.
