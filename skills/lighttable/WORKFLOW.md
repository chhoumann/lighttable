# lighttable review workflow and data specification

Follow these steps in order when reviewing a pull request with `lighttable`. Every step exists to keep the review grounded in pinned source code rather than guesses or PR-body claims.

---

## Step 1: Pin the range and leave the target repo read-only

**Why:** Review claims rot if a branch moves, and a reviewer must never dirty the developer's working tree.

1. Record the target repo's current state and verify you never mutate it:
   ```sh
   git -C <target-repo> rev-parse HEAD
   git -C <target-repo> status --short
   ```
2. Resolve full 40-character `base` and `head` SHAs:
   ```sh
   BASE=$(git -C <target-repo> rev-parse <base-ref>)
   HEAD=$(git -C <target-repo> rev-parse <head-ref>)
   ```
3. Scaffold the packet (outside the reviewed repo, or inside a gitignored `.lighttable/` folder):
   ```sh
   npx lighttable init <slug> \
     --dir .lighttable \
     --repo <owner/repo> \
     --pr <number> \
     --title "<PR title>" \
     --base "$BASE" \
     --head "$HEAD"
   ```

## Step 2: Extract ground truth from `base..head`

**Why:** `lighttable verify --target-repo` enforces exact parity between your packet counts, anchors, verbatim code hunks and git.

1. Count the diff using the exact flags `verify` uses:
   ```sh
   git -C <target-repo> diff --numstat --find-renames=50% --diff-algorithm=myers "$BASE" "$HEAD"
   git -C <target-repo> diff --name-status --find-renames=50% --diff-algorithm=myers "$BASE" "$HEAD"
   ```
   Row count is `meta.fileCount`; sum of added/deleted columns (treating `-` binary entries as 0) are `meta.additions` and `meta.deletions`. Partition every changed file into disjoint `subsystems[]` whose counts sum to `meta`.
2. Read the changed code and its untouched neighbors with read-only git (`git show`, `git diff`, `git log`).
3. **Never check out or run commands inside `<target-repo>` directly.** To run the PR's tests or open its UI in a browser, export the pinned commit to a temp directory:
   ```sh
   mkdir -p /tmp/review-head
   git -C <target-repo> archive "$HEAD" | tar -x -C /tmp/review-head
   (cd /tmp/review-head && npm test)
   ```
   Record the exact command, observed output and full 40-character SHA for `proof.provenByExecution`. Never claim something was executed unless you ran it yourself and read the output.
4. **Extract verbatim hunks programmatically** via `git show <sha>:<path>` so line ranges and whitespace match byte-for-byte.
5. **Run structural diff classification (recommended on refactors and multi-file PRs)** via `@plannotator/sem-jiff` in Node:
   ```sh
   npx lighttable classify --dir .lighttable --review <slug> --target-repo <target-repo> --write
   ```
   This reads git blobs read-only in Node, tags files and hunks as `moved`, `renamed`, `extracted`, `inlined`, `reformatted`, or `edited`, computes the mechanical-motion vs behavioral-edit line summary, and falls back cleanly to plain diffs for languages without a `sem-jiff` grammar (such as SQL, CSS, HTML or Markdown). Refine hunk `structuralTags` and `structuralSpans` where cross-file extractions occurred.

## Step 3: Independent verification and the five merge-risk dimensions

**Why:** A PR description is a claim, not proof. Comparing the PR description against the real diff catches silent breaking changes, dropped columns, missing indexes and untested paths before merge.

Evaluate the PR across all five dimensions in `data/implications-risk.json` (include all five together, or omit all five):

1. **`alignment`**: Compare the PR description line-by-line against the actual diff (`matchesDescription`, `omissionsOrGaps`, `unrelatedOrDriveByChanges`, `documentedAssumptions`). Call out every mismatch explicitly.
2. **`impact`**: Separate `sensitivePaths` (high blast radius: schema drops, locks, auth, wire breaks) from `isolatedViews` (what cannot break).
3. **`verification`**: Group checks by `methods[]` (`executed` suites and probes vs gap groups whose items all have `status` starting with `"not-"`).
4. **`rollbackCost`**: Classify each rollback `areas[]` item with `classification: "two-way-door"` (reversible) or `"one-way-door"` (irreversible / coordinated recovery), and write an ordered `incidentRecoveryPlaybook` a responder can follow at 2am.
5. **`errorDetection`**: Contrast `loudlyObserved` (structured errors, audit rows, alarms) against `silentOrBlindSpots` (swallowed exceptions, missing audit rows, stranded states).

Keep each dimension's `verdict` to 1-2 crisp sentences (~150 characters) because it renders inside the compact 5-column risk strip on both Overview and Implications.

Form your overall `meta.verdict` (`APPROVE`, `HOLD`, or `BLOCK`) strictly from evidence, with concrete numbered `conditions[]` whenever holding or blocking.

## Step 4: Pick only the change maps that match what changed

**Why:** Empty or forced diagrams dilute trust. `lighttable` drops any tab or page whose data is omitted.

| What changed in the PR | Include | Omit if unchanged |
| --- | --- | --- |
| System / module boundaries | `data/architecture-diff.json` (include untouched neighbor nodes so blast radius is clear) | Leave `nodes: []` for single-module tweaks |
| Database tables, FKs, indexes or migrations | `data/database-schema.json` + verbatim SQL in `review-core.json` `hunks` | Omit `database-schema.json` completely |
| Frontend components / UI state machines | `implications-risk.json` -> `uiComponentFlow` | Omit or leave `[]` |
| Visible user-facing UI states | Real browser captures in `screens/` + `data/journey-graph.json` with SHA-256 digests | Omit `journey-graph.json` and `screens/` |
| Backend request pipelines / side effects | `implications-risk.json` -> `backendSideEffectPaths` (with every failure exit) | Omit or leave `[]` |
| Structural refactor / file moves & renames | `implications-risk.json` -> `refactorFileTree` (with `status` and `oldPath`) | Omit on feature PRs unless file moves matter |

## Step 5: Write deep explainers, concept primers and concrete specimens

**Why:** A reviewer who has never seen this codebase needs the mental model before reading lines of code.

- **Uncertainty-first triage and Safe to skim**: When some subsystems carry subtler invariants or lower authoring certainty than others, set `subsystems[].uncertainty` (`"high"`, `"medium"`, `"low"`) and `subsystems[].confidenceNote` in `review-core.json` so the highest-scrutiny chapters appear first. Put mechanical or boilerplate files (pure `R100` moves, import rewires, generated snapshots) in top-level `safeToSkim[]` (`{ label, count?, reason, paths? }`) so they are explicitly accounted for in a compact collapsible card on Overview and Architecture without cluttering core subsystem prose.
- **Subsystem explainers**: For every subsystem, fill `shift` (before -> after), `doesNotTouch` (untouched neighbors and paths), `sections` (mechanics with `refs` into verbatim hunks), and honest `edgeCases`. Do NOT prefix `sections[].title` with `"1. "`, `"2. "` because `SubsystemExplainer` auto-numbers `01`, `02`, `03` in the left gutter.
- **Plain-English concept primers**: Add `explainer.primer` (or `<ConceptPrimer>` via `subsystemIntros`) whenever a reader benefits from background first (for example double-entry immutability, expand-and-contract migrations, idempotency fingerprints, transactional outbox, HMAC replay windows).
- **Concrete data specimens**: Add `data/data-specimens.json` showing before/after rows (`table`), request/response pairs (`http`), before/after JSON (`compare`), or event payloads (`json`) with fictional but source-shaped data. Use only fictional emails (`@acme.example`, `@example.com`) and zero real secrets or PII.
- **Decisions & proof**: Audit each major design choice in `decisions[]` (`CONFIRMED_IN_CODE`, `PARTIALLY_MATCHES`, `CONTRADICTED_IN_CODE`, `UNVERIFIED_LIVE`). Split `proof` cleanly into `provenByExecution`, `independentAudit`, `notTestedLiveYet`, optional `rolloutSections`, `openFollowUps`, and `signOffChecklist`.

## Step 6: Build bespoke interactive playgrounds

**Why:** Static prose cannot always convey how a state machine, lock schedule, idempotency rule or post-commit fault behaves under different inputs.

- Build 1-2 real interactive instruments under `playgrounds/` for the behaviors hardest to verify mentally. Make them answer a concrete reviewer question where changing controls or stepping forward genuinely redraws what is shown (not passive slideshows).
- Mount them in `index.tsx` via `subsystemPlaygrounds` or as standalone pages via `extraRoutes`. Replace `pages.overview` only if a hand-written overview tells the story better than the default.
- Style with packet-prefixed CSS classes and `lighttable` tokens (see [SKILL.md](SKILL.md)), and register `qaStates` in `index.tsx` covering every meaningful interactive state.

## Step 7: Verify structurally and against git

```sh
npx lighttable verify --dir .lighttable --review <slug> --target-repo <path-to-target-repo>
```

Iterate until `verify` exits `0` with zero `FAIL` lines and confirms the target repo's `HEAD` and `git status --short` are unchanged.

## Step 8: Mandatory two-pass visual QA

**Why:** Passing JSON checks does not guarantee readable diagrams, clear pin placement, clean dark mode or comfortable mobile layout.

1. **Pass 1**: run Chrome QA across all four viewports:
   ```sh
   npx lighttable qa --dir .lighttable --review <slug> --out /tmp/lighttable-qa-pass1
   # or --all for a multi-packet hub
   ```
2. Read `/tmp/lighttable-qa-pass1/report.json` to inspect every gate failure.
3. **Open and visually inspect the PNGs** (every page in desktop light, plus at least overview, database view, each playground, journey canvas, one explainer and implications across desktop dark, mobile light and mobile dark). Record every visual or editorial weakness: clipped tab/pill labels, cramped tables, overlapping pins over text, diagonal edge tangles, double-numbered headings, tall walls of text, or unclear playground states.
4. **Fix every item** without weakening checks, hiding content or dropping evidence.
5. **Pass 2**: re-run QA to a fresh folder:
   ```sh
   npx lighttable qa --dir .lighttable --review <slug> --out /tmp/lighttable-qa-pass2
   ```
   Confirm exit `0` (every gate total in `summary` is 0: console errors, exceptions, failed requests, broken images, overflow, cut strips, plural counts of one, contrast violations, code viewer shift, overlaps, canvases opening clipped or emptier than they need, selections pushing the drawing out, touch traps) and inspect the pass 2 PNGs to confirm every pass 1 issue is resolved.

## Step 9: Build a portable static site

`build` empties its `--out` folder before writing, so a second build into the same folder deletes the first. Give the standalone review and the hub their own folders.

```sh
# One standalone review (no other packet's code, data or images)
npx lighttable build --dir .lighttable --review <slug> --out ./review-dist

# The full multi-review hub, in another folder
npx lighttable build --dir .lighttable --out ./hub-dist

# Preview either one locally
npx lighttable preview --out ./review-dist
npx lighttable preview --out ./hub-dist
```

The built site loads ES modules, which a browser will not run from `file://`: opening `index.html` directly shows an empty page. Serve it with `lighttable preview` or any static HTTP host.

---

## Anchors and closed vocabularies

### Code anchors

Every code reference uses `"<sha>:<repo-relative-path>:<start>-<end>"` or `"<sha>:<repo-relative-path>:<line>"` (7-40 hex SHA, 1-based line numbers). `verify --target-repo` checks every string in `data/*.json` matching this pattern.

### Closed vocabularies (`dist/types/types/vocab.d.ts`)

| Field | Allowed values |
| --- | --- |
| `meta.verdict.status` | `APPROVE`, `HOLD`, `BLOCK` |
| `status` on architecture nodes/edges, ERD tables/columns/indexes/triggers/relations | `unchanged`, `modified`, `added`, `removed` |
| `decisions[].auditStatus` | `CONFIRMED_IN_CODE`, `PARTIALLY_MATCHES`, `CONTRADICTED_IN_CODE`, `UNVERIFIED_LIVE` |
| `hunks[].annotations[].kind` | `contract`, `security`, `invariant`, `boundary`, `risk`, `note` |
| Dimension `rating`, migration `lockRisk`, `subsystems[].uncertainty` | `low`, `medium`, `high` |
| `structuralTags`, `structuralSpans[].tag`, `tagCounts` keys | `moved`, `renamed`, `extracted`, `inlined`, `reformatted`, `edited` |
| `proof.signOffChecklist[].status` | `open`, `pending`, `done` |
| `proof.rolloutSections[].kind` | `table`, `rules`, `notes` |
| Specimen `view.kind` | `compare`, `http`, `table`, `json` |
| Table specimen `rows[].change` | `inserted`, `updated`, `removed`, `unchanged` |
| Explainer `edgeCases[].tone`, `kinds[].tone` | `good`, `warn`, `bad`, `info`, `unchanged` |
| `journeys.transitions[].kind` | `next`, `branch`, `error`, `recovery`, `exit` |
| `databaseSchema.relations[].cardinality` | `1:1`, `1:N`, `N:1`, `N:M` |
| `databaseSchema.migrations[].operations[].kind` | `create-table`, `alter-table`, `add-column`, `drop-column`, `add-index`, `alter-fk`, `create-trigger`, `backfill-data`, `other` |
| `databaseSchema.migrations[].rollback.door` | `two-way`, `partial`, `one-way` |

### Built-in `kinds` (override or extend in `index.tsx`'s `kinds`)

- **`ComponentStateFlow` node kinds**: `component` (info), `example-component` (info), `hook` (good), `server-action` (warn), `store` (unchanged), `route` (unchanged).
- **`ComponentStateFlow` edge kinds**: `props`, `query`, `mutation` (warn), `state-transition` (good), `redirect` (info), `http` (warn), `user-trigger` (info).
- **`RequestSideEffects` step kinds**: `request`, `auth-check` (good), `input-check` (good), `db-lock` (warn), `db-write` (info), `external-http` (bad), `telemetry`, `response` (good). Filter chips match step `kind` via regex: Input & guards (`/auth|input|guard|policy|valid/i`), State & storage (`/db-|sqlite|storage|filesystem|lock|state|write/i`), External & output (`/external|http|telemetry|publication|response|output/i`). A path shows only the chips its steps match, so a CLI or plugin path can use its own kinds (relabel them in `kinds`) without empty server-shaped filters.
- **`FileTreeDiff` node kinds**: `modified-shared` (warn), `new-feature` (good), `refactor-move` (info), `tests` (unchanged).

---

## Data file specifications (minimal valid examples)

For every optional field, read `node_modules/lighttable/dist/types/types/review.d.ts`.

### `data/review-core.json` (required)

Required: `meta` (`repository`, `pullRequest`, `title`, `base`, `head`, `fileCount`, `additions`, `deletions`) and `subsystems[]` (`id`, `label`, `fileCount`, `additions`, `deletions`). Optional: `meta.verdict`, `meta.ci`, `meta.stackContext`, `meta.structuralSummary`, `subsystems[].uncertainty`, `subsystems[].confidenceNote`, `subsystems[].explainer`, `safeToSkim[]`, `decisions[]`, `hunks[]` (including optional `structuralTags` and `structuralSpans`), `proof`.

```json
{
  "meta": {
    "repository": "acme/api",
    "pullRequest": 12,
    "title": "Add idempotent refund endpoint",
    "base": "1111111111111111111111111111111111111111",
    "head": "2222222222222222222222222222222222222222",
    "baseShort": "111111111",
    "headShort": "222222222",
    "fileCount": 2,
    "additions": 48,
    "deletions": 4,
    "verdict": {
      "status": "HOLD",
      "title": "Hold until missing idempotency index is added",
      "summary": "Core refund math is sound, but refund retries scan the full table.",
      "conditions": [
        { "id": "c1", "code": "C1", "title": "Add unique index on (client_id, key)", "summary": "Prevents duplicate rows under concurrent retries." }
      ]
    }
  },
  "subsystems": [
    {
      "id": "refunds-api",
      "label": "Refunds API",
      "summary": "Handles POST /v1/orders/:id/refunds with client-scoped idempotency.",
      "fileCount": 2,
      "additions": 48,
      "deletions": 4,
      "hunkIds": ["h-refund"],
      "decisionIds": ["d-lock"],
      "explainer": {
        "shift": { "before": "Orders could only be charged.", "after": "Orders support partial and full idempotent refunds." },
        "doesNotTouch": { "summary": "Charge flow is unchanged.", "paths": ["src/charge.ts"] },
        "primer": {
          "eyebrow": "Background",
          "title": "Why retries need an idempotency key",
          "intro": "Network timeouts cause clients to resend POST requests; storing a key prevents refunding twice.",
          "goldenRule": { "text": "One user intent, one idempotency key." }
        },
        "sections": [
          {
            "id": "s-lock",
            "title": "Row lock before balance check",
            "symbol": "refundOrder",
            "body": "Locks the order row inside the transaction before checking remaining balance.",
            "refs": [{ "label": "refundOrder()", "hunkId": "h-refund", "line": 14 }]
          }
        ],
        "edgeCases": [
          { "condition": "Refund exceeds remaining balance", "outcome": "Rolls back with 409 CONFLICT.", "tone": "good" }
        ]
      }
    }
  ],
  "decisions": [
    {
      "id": "d-lock",
      "title": "Lock order row before calling payment provider",
      "subsystemId": "refunds-api",
      "whatShips": "Acquires FOR UPDATE lock before reading refundable balance.",
      "statedRationale": "Prevents concurrent double-refund races.",
      "auditStatus": "CONFIRMED_IN_CODE",
      "anchors": ["222222222:src/refund.ts:12-20"]
    }
  ],
  "hunks": [
    {
      "id": "h-refund",
      "title": "Transactional refund lock",
      "subsystemId": "refunds-api",
      "anchor": "222222222:src/refund.ts:12-16",
      "language": "typescript",
      "code": "export async function refundOrder(id: string) {\n  return db.tx(async (tx) => {\n    const order = await tx.lockOrder(id)\n    return order\n  })\n}",
      "annotations": [
        { "line": 14, "kind": "invariant", "text": "Row lock serializes concurrent refunds against the same order." }
      ]
    }
  ],
  "proof": {
    "provenByExecution": [
      {
        "id": "p-test",
        "code": "T01",
        "where": "npm test (exported 222222222)",
        "result": "12/12 unit tests passed.",
        "observed_output": "tests 12 | pass 12 | fail 0",
        "executed_head": "2222222222222222222222222222222222222222"
      }
    ],
    "independentAudit": [
      { "id": "a-idx", "code": "A01", "title": "Missing index", "summary": "No SQL index backs idempotency lookup." }
    ],
    "notTestedLiveYet": [
      { "id": "g-pg", "code": "G01", "title": "Not run against Postgres", "summary": "Lock timing only verified in unit mocks." }
    ],
    "signOffChecklist": [
      { "id": "so-1", "completion": "Unit suite passes at head", "status": "done" },
      { "id": "so-2", "completion": "Add unique idempotency index", "status": "open" }
    ]
  }
}
```

Note on `hunks[]`: supply either `code` (exact anchored lines) OR `diff` (unified diff starting at `@@`, anchored at the new side's first line), never both. Give proof items a `code` (like `T01`, `A01`) when prose or risk items reference them; `receiptIds` in `implications-risk.json` always reference proof items by `id`.

### `data/architecture-diff.json` (optional)

Required when present: `layers[]`, `nodes[]`, `edges[]`. Optional: `totals` (if set, must match `meta`), `layout`. Nodes lay out left-to-right in array order inside their layer; order connected peers so edges drop vertically or join adjacent siblings cleanly. A node card shows `label`, `subtitle` (a path or one-line role) and its file stats; its inspector shows `beforeSummary` (Before and diff views), `afterSummary` (After and diff views), `dataCrossing` and a Code button for `anchors`. Fill them, or the cards and inspector read empty.

```json
{
  "layers": [
    { "id": "api", "label": "HTTP API" },
    { "id": "data", "label": "Storage" }
  ],
  "nodes": [
    {
      "id": "n-api",
      "label": "Refunds handler",
      "subtitle": "src/routes/refunds.ts",
      "layer": "api",
      "status": "added",
      "subsystemId": "refunds-api",
      "fileCount": 1,
      "additions": 30,
      "deletions": 0,
      "afterSummary": "POST /orders/:id/refunds checks the balance and records the refund.",
      "anchors": ["222222222:src/routes/refunds.ts:1-30"]
    },
    {
      "id": "n-db",
      "label": "Orders store",
      "subtitle": "src/store/orders.ts",
      "layer": "data",
      "status": "modified",
      "subsystemId": "refunds-api",
      "fileCount": 1,
      "additions": 18,
      "deletions": 4,
      "beforeSummary": "Read an order's balance without a lock.",
      "afterSummary": "Locks the order row before a refund reads its balance.",
      "dataCrossing": "Order id in; balance in cents out.",
      "anchors": ["222222222:src/store/orders.ts:40-57"]
    }
  ],
  "edges": [
    { "id": "e-1", "source": "n-api", "target": "n-db", "label": "lockOrder()", "status": "added" }
  ],
  "totals": { "fileCount": 2, "additions": 48, "deletions": 4 }
}
```

### `data/implications-risk.json` (optional)

The five dimensions (`alignment`, `impact`, `verification`, `rollbackCost`, `errorDetection`) are all-or-nothing. The three change maps (`uiComponentFlow`, `backendSideEffectPaths`, `refactorFileTree`) are each independent and optional.

```json
{
  "alignment": {
    "rating": "low",
    "verdict": "Diff matches the PR description with no undocumented behavior changes.",
    "matchesDescription": [{ "id": "al-1", "title": "Endpoint implemented", "detail": "Matches spec.", "receiptIds": ["p-test"] }],
    "omissionsOrGaps": [],
    "unrelatedOrDriveByChanges": [],
    "documentedAssumptions": []
  },
  "impact": {
    "rating": "medium",
    "verdict": "Touches shared orders lock path; charge endpoint stays isolated.",
    "sensitivePaths": [{ "id": "im-1", "title": "Row lock duration", "detail": "Lock held across balance check." }],
    "isolatedViews": [{ "id": "im-2", "title": "Charge path untouched", "detail": "Zero diff lines in src/charge.ts." }]
  },
  "verification": {
    "rating": "medium",
    "verdict": "Unit tests pass; live Postgres lock contention is untested.",
    "methods": [
      { "id": "m-unit", "label": "Unit tests", "items": [{ "id": "v-1", "title": "12/12 pass", "detail": "Ran npm test.", "status": "executed", "receiptIds": ["p-test"] }] },
      { "id": "m-gaps", "label": "Live gaps", "items": [{ "id": "v-2", "title": "No Postgres run", "detail": "Mocks only.", "status": "not-executed", "receiptIds": ["g-pg"] }] }
    ]
  },
  "rollbackCost": {
    "rating": "low",
    "verdict": "Additive endpoint; reversible via feature flag or deploy revert.",
    "areas": [
      { "id": "rb-1", "title": "Refund route", "detail": "Safe to revert.", "classification": "two-way-door" }
    ],
    "incidentRecoveryPlaybook": [
      { "id": "rp-1", "sequence": 1, "title": "Disable route", "detail": "Return 503 on /refunds at gateway." }
    ]
  },
  "errorDetection": {
    "rating": "low",
    "verdict": "Domain errors return structured 4xx JSON.",
    "loudlyObserved": [{ "id": "ed-1", "title": "409 conflict JSON", "detail": "Returns error code." }],
    "silentOrBlindSpots": []
  },
  "uiComponentFlow": [
    {
      "id": "refund-dialog",
      "title": "Refund dialog",
      "entryNodeId": "button",
      "nodes": [
        { "id": "button", "kind": "component", "symbol": "RefundButton", "summary": "Opens the dialog from the order page." },
        { "id": "dialog", "kind": "component", "symbol": "RefundDialog", "summary": "Collects the amount and shows the API error." },
        { "id": "hook", "kind": "hook", "symbol": "useRefund", "summary": "Posts the refund and tracks pending and error state.", "anchors": ["222222222:src/useRefund.ts:5-31"] }
      ],
      "edges": [
        { "id": "e-open", "source": "button", "target": "dialog", "kind": "user-trigger", "label": "Click Refund" },
        { "id": "e-submit", "source": "dialog", "target": "hook", "kind": "mutation", "label": "Submit amount", "anchors": ["222222222:src/RefundDialog.tsx:40-44"] },
        { "id": "e-conflict", "source": "hook", "target": "dialog", "kind": "state-transition", "label": "409 conflict" }
      ]
    }
  ],
  "backendSideEffectPaths": [
    {
      "id": "p-refund",
      "title": "Refund an order",
      "entrypoint": "POST /v1/orders/:id/refunds",
      "steps": [
        { "id": "s1", "sequence": 1, "kind": "db-lock", "summary": "Lock order row FOR UPDATE." },
        { "id": "s2", "sequence": 2, "kind": "db-write", "summary": "Insert refund row and commit." }
      ],
      "failureExits": [
        { "id": "fx1", "afterStepId": "s1", "condition": "Insufficient refundable balance", "outcome": "409 CONFLICT; zero rows written." }
      ]
    }
  ]
}
```

**Important quirks for `implications-risk.json`:**
- `rollbackCost.areas[].classification`: `"two-way-door"` renders under Two-way doors; any other string (e.g. `"one-way-door"`) renders under One-way doors.
- `verification.methods[]`: a group where EVERY item's `status` starts with `"not-"` renders as a gap card.
- `backendSideEffectPaths[].title`: keep each to about 30 characters. With two or more paths the titles share one tab strip, and on a 390 px phone a longer title is cut off, which `qa` fails as `stripsCut`. Put the detail in `entrypoint` and the steps.
- `uiComponentFlow`: keep each flow to one state machine, and split unrelated machines into separate tabbed flows. A row holds up to three siblings (fewer on a narrow screen); more wrap onto the next row, and back-edges route around the wrapped rows. `entryNodeId` names the node the rows start from, tagged Entry. A node shows its kind, its `symbol` in monospace and two lines of its `summary`. An arrow shows the edge's own `label`, in its kind's color, and the legend above the canvas names each node and edge kind. A long label wraps, narrower between two nodes side by side, and stops at five lines with an ellipsis, so name the event (`Retry`, `409 conflict`) rather than describe it. Clicking a node or a label opens the inspector with the full text, the kind and the `anchors`.
- `refactorFileTree`: root must have `path: "."` and counts equal to `meta`. When a directory lists leaf files (`status` string set, e.g. `"A"`, `"M"`, `"D"`, `"R095"` with `oldPath`) AND subdirectories in `children[]`, `directCounts` must equal the sum of the direct leaf children, and the directory's own counts must equal the sum of all children (leaves + subdirectories). When a directory omits leaf files and only summarizes them in `directCounts`, its counts must equal `directCounts + sum(children)`.

### `data/data-specimens.json` (optional)

Each specimen has `id`, `title`, optional `subsystemId`, `summary`, `provenance`, `anchors`, `takeaways[]`, and one or more `scenarios[]` with `view.kind` in `"compare" | "http" | "table" | "json"`.

```json
{
  "specimens": [
    {
      "id": "spec-refund-http",
      "title": "POST /v1/orders/ord_51/refunds",
      "subsystemId": "refunds-api",
      "scenarios": [
        {
          "id": "created",
          "label": "201 Created",
          "view": {
            "kind": "http",
            "request": { "line": "POST /v1/orders/ord_51/refunds HTTP/1.1", "headers": { "idempotency-key": "ref-01" }, "body": { "amountCents": 2000 } },
            "response": { "line": "HTTP/1.1 201 Created", "body": { "refundId": "re_101", "status": "succeeded" } }
          }
        }
      ],
      "takeaways": [
        { "path": "refundId", "text": "Returned identically on idempotent retries." }
      ]
    },
    {
      "id": "spec-order-row",
      "title": "Order ord_51 after a full refund",
      "subsystemId": "refunds-api",
      "scenarios": [
        {
          "id": "full",
          "label": "Full refund",
          "view": {
            "kind": "compare",
            "before": { "id": "ord_51", "status": "paid", "refundedCents": 0 },
            "after": { "id": "ord_51", "status": "refunded", "refundedCents": 2000 }
          }
        }
      ],
      "takeaways": [
        { "path": "after.status", "text": "A full refund closes the order." }
      ]
    }
  ]
}
```

In `compare`, `before` and `after` sit directly under `view`, and the fields that differ are marked; `beforeLabel` and `afterLabel` rename the two panes from "Before" and "After".

Hovering a takeaway highlights what its `path` names in every view but `table`. In `json` the path runs into the value (`payload.items[0].amount`). In `compare` an optional `before.` or `after.` picks a side (`after.lifecycleState`). In `http` an optional `request.` or `response.` picks a message, then the path names a header or runs into the body, optionally after `headers.` or `body.` (`response.body.providerRef`, `x-acme-signature`). A path without a side or message prefix applies to both. Keep scenario labels short so tabs do not crowd the `View in code` button.

### `data/journey-graph.json` (optional; pair with `screens/`)

Place captured screenshots inside `<slug>/screens/` (`lighttable` discovers them automatically and populates `journeys.assets`). Include `assetSha256` (and optionally `asset2xFile` + `asset2xSha256`) so `verify` checks image integrity.

```json
{
  "journeys": [
    { "id": "j1", "title": "Refund flow", "actors": ["Agent"], "screenIds": ["s1", "s2"] }
  ],
  "screens": [
    {
      "id": "s1",
      "journeyId": "j1",
      "title": "Order page",
      "caption": "Shows the new Refund button.",
      "assetFile": "order-page.png",
      "assetSha256": "<64-char sha256 hex>",
      "subsystemIds": ["refunds-api"],
      "pins": [
        {
          "id": "p1",
          "x": 86,
          "y": 28,
          "label": "Refund button",
          "explanation": "Opens the refund dialog.",
          "region": { "x": 78, "y": 32, "w": 16, "h": 6 },
          "target": { "x": 86, "y": 35 }
        }
      ]
    },
    {
      "id": "s2",
      "journeyId": "j1",
      "title": "Refund confirmed",
      "caption": "Balance drops after 201 Created.",
      "assetFile": "refund-confirmed.png",
      "assetSha256": "<64-char sha256 hex>",
      "pins": []
    }
  ],
  "transitions": [
    { "id": "t1", "source": "s1", "target": "s2", "kind": "next", "label": "Submit refund" }
  ]
}
```

Pin coordinates are percentages (`0..100`) from the image's top-left corner. When `region` is provided, place `x`/`y` in whitespace or a margin clear of underlying screenshot text and point `target` inside the highlighted region. Keep journey titles short (~30-35 chars) so tabs stay legible on 390 px mobile.

### `data/database-schema.json` (optional; only for database PRs)

Table, relation and migration ids share one namespace. Put each migration's verbatim SQL in `review-core.json` `hunks[]` and set `migrations[].hunkId` so clicking "Inspect" opens the exact SQL. Keep migration `title` values short (~35 chars) so the timeline pills do not truncate. List each table's indexes in `indexes[]`, the ones the engine creates for a primary key or `UNIQUE` constraint included: a changed index shows in the table card's footer and every index in its inspector.

```json
{
  "engine": "PostgreSQL 16",
  "summary": "Adds order_refunds table and tightens foreign key rules.",
  "tables": [
    {
      "id": "orders",
      "name": "orders",
      "status": "unchanged",
      "summary": "Existing orders table.",
      "columns": [{ "name": "id", "type": "TEXT", "isPrimaryKey": true, "status": "unchanged" }],
      "touchedByMigrations": []
    },
    {
      "id": "order_refunds",
      "name": "order_refunds",
      "status": "added",
      "summary": "Stores partial and full refunds.",
      "columns": [
        { "name": "id", "type": "TEXT", "isPrimaryKey": true, "status": "added" },
        { "name": "order_id", "type": "TEXT", "nullable": false, "isForeignKey": true, "references": "orders.id", "status": "added" }
      ],
      "indexes": [{ "name": "order_refunds_order_id_idx", "columns": ["order_id"], "status": "added", "note": "The order page lists refunds by order." }],
      "touchedByMigrations": ["mig-001"],
      "hunkId": "h-mig-001"
    }
  ],
  "relations": [
    {
      "id": "rel-refunds-order",
      "fromTable": "order_refunds",
      "fromColumn": "order_id",
      "toTable": "orders",
      "toColumn": "id",
      "cardinality": "N:1",
      "status": "added",
      "onDeleteAfter": "RESTRICT",
      "touchedByMigrations": ["mig-001"]
    }
  ],
  "migrations": [
    {
      "id": "mig-001",
      "order": 1,
      "title": "Create order_refunds table",
      "path": "db/migrations/001_order_refunds.sql",
      "summary": "Creates order_refunds with RESTRICT foreign key to orders.",
      "touchedTables": ["order_refunds"],
      "touchedRelations": ["rel-refunds-order"],
      "operations": [{ "kind": "create-table", "target": "order_refunds", "detail": "New table with FK to orders.id." }],
      "lockLevel": "SHARE ROW EXCLUSIVE on orders",
      "lockRisk": "low",
      "rollback": { "door": "two-way", "note": "DROP TABLE order_refunds while empty." },
      "hunkId": "h-mig-001"
    }
  ]
}
```
