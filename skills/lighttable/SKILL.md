---
name: lighttable
description: Write a visual, proof-backed review of a pull request with the lighttable npm package. A review is a packet folder of index.tsx, data/*.json, optional screens/ and custom interactive playgrounds/, pinned to one base..head commit range; one CLI serves, builds, verifies against the repo under review (read-only) and screenshot-checks every page in Chrome. Use when asked to review, audit, explain or sign off on a large, multi-subsystem, risky or unfamiliar pull request with lighttable. Do not use for tiny one-file diffs, typo fixes or trivial changes a plain code review covers.
---

# lighttable

A review packet is one folder under `<reviewsDir>` (default `.lighttable/`). `lighttable` supplies the entire web app shell, router, command palette, evidence drawer, themes and build pipeline. A packet never needs a Vite config, `index.html`, `main.tsx` or CSS reset.

Read [WORKFLOW.md](WORKFLOW.md) for the end-to-end review procedure, minimal valid examples of every `data/*.json` file, closed vocabularies and built-in `kinds`. For exhaustive TypeScript field and prop lists in an installed consumer repo, inspect `node_modules/lighttable/dist/types/index.d.ts`, `node_modules/lighttable/dist/types/types/review.d.ts` and `node_modules/lighttable/dist/types/types/vocab.d.ts`.

## Review workflow at a glance

Follow the full procedure in [WORKFLOW.md](WORKFLOW.md) in order:

1. **Pin and scaffold**: record the target repo's `HEAD` and `git status --short`, resolve full 40-character `base` and `head` SHAs, and run `npx lighttable init <slug> --repo <owner/repo> --pr <n> --title "<PR title>" --base <sha> --head <sha>`.
2. **Extract ground truth read-only**: inspect `base..head` with read-only git (`diff --numstat --find-renames=50% --diff-algorithm=myers`, `diff`, `show`, `log`). To run tests or capture UI screenshots, export commits with `git archive` to a temp folder so the target checkout stays untouched.
3. **Verify independently and score five merge-risk dimensions**: compare the PR description against the real diff (`alignment`), assess blast radius (`impact`), separate executed checks from gaps (`verification`), classify reversible vs one-way rollback paths with a recovery playbook (`rollbackCost`), and list loud signals vs blind spots (`errorDetection`).
4. **Pick only the change maps that match the PR**: include `database-schema.json` only when a database changes, `uiComponentFlow` and `journey-graph.json` + `screens/` only when UI changes, `backendSideEffectPaths` when backend request paths change, and `refactorFileTree` for structural refactors. Leave absent views out so their tabs drop cleanly.
5. **Write deep explainers, concept primers and real specimens**: explain each subsystem's before/after shift, untouched neighbors, numbered mechanics citing verbatim code hunks, and honest edge cases. Add plain-English primers for unfamiliar domain concepts and source-shaped specimens with fictional identities.
6. **Build bespoke interactive playgrounds**: for the one or two behaviors hardest to grasp from static prose (state machines, concurrency, lock schedules, idempotency, retry boundaries), build real stateful React instruments in `playgrounds/` and register `qaStates` for their key states.
7. **Run `lighttable verify --target-repo`**: fix every structural, count, anchor, verbatim hunk, digest, note-density and privacy failure until it exits 0.
8. **Run two-pass visual `lighttable qa`**: pass 1 captures all four viewports (desktop/mobile, light/dark); read `report.json` AND open the PNG screenshots yourself to catch visual/editorial flaws beyond gate failures; fix everything; run pass 2 until all gates and screenshots are clean.
9. **Run `lighttable build`**: produce a portable static site (`--review <slug>` for one packet alone, or omit `--review` for the multi-review hub). Each build empties its `--out` folder first, so give the standalone review and the hub different folders, e.g. `--out ./review-dist` and `--out ./hub-dist`. The site loads ES modules, which a browser will not run from `file://`, so serve it with `lighttable preview --out <dir>` or any static HTTP host rather than opening `index.html` directly.

## CLI commands

Every command accepts `--help` / `-h`. Top-level also accepts `--version` / `-v`. Usage errors exit `2`; verification, QA or runtime failures exit `1`. `<reviewsDir>` defaults to `.lighttable`.

| Command | Flags | Behavior |
| --- | --- | --- |
| `lighttable init <slug>` | `--dir <reviewsDir>` `--repo <owner/repo>` `--pr <n>` `--title <text>` `--base <sha>` `--head <sha>` | Creates `<reviewsDir>/<slug>/` with `index.tsx`, `README.md` and four empty valid `data/*.json` files, and says to gitignore `<reviewsDir>/` when a git repository holds it without ignoring it. `<slug>` must match `^[a-z0-9][a-z0-9-]*$` and cannot be `"dist"`. Without `--base`/`--head`, writes 40-zero placeholders that `verify` rejects. |
| `lighttable dev` | `--dir <reviewsDir>` `--review <slug>` `--port <n>` | Vite dev server (default port `5173`; strict when `--port` is passed) with hot reload. Adding or removing a packet folder or screen updates without restarting. |
| `lighttable build` | `--dir <reviewsDir>` `--review <slug>` `--out <distDir>` | Static site with relative `./` base (default `--out <reviewsDir>/dist`). Without `--review`: hub of all packets. With `--review`: standalone bundle holding no other packet's code, data or images. Empties `--out` first (refuses paths that would delete `<reviewsDir>`). Serve it over HTTP (`lighttable preview` or any static host), not from `file://`. |
| `lighttable preview` | `--dir <reviewsDir>` `--out <distDir>` `--port <n>` | Serves a built site (default `--out <reviewsDir>/dist`, default port `4173`). |
| `lighttable verify` | `--dir <reviewsDir>` `--review <slug>` `--target-repo <path>` `--sem-jiff` | Checks all packets (or one). With `--target-repo`, verifies diff counts, anchors, verbatim hunks and that the target repo's `HEAD` and `git status --short` did not change. Add `--sem-jiff` to run `@plannotator/sem-jiff` read-only and print the mechanical vs behavioral diff summary. |
| `lighttable classify` | `--dir <reviewsDir>` `--review <slug>` `--target-repo <path>` `--json` `--write` | Runs `@plannotator/sem-jiff` read-only over `meta.base..meta.head` in `--target-repo`, reporting `moved`, `renamed`, `extracted`, `inlined`, `reformatted` and `edited` tags plus mechanical-motion ratio (falling back cleanly to plain diff for unsupported languages). Pass `--write` to store optional structural metadata in `data/review-core.json` and `data/implications-risk.json`, or `--json` for machine output. |
| `lighttable qa` | `--dir <reviewsDir>` `--review <slug>` `--all` `--out <screenshotsDir>` | Builds, serves and drives Google Chrome over CDP across 4 viewports (default `--all` for hub; `--review <slug>` for standalone; default `--out $TMPDIR/lighttable-qa`). Writes 2x PNGs and `report.json`. |
| `lighttable skill` | `--copy <dest>` | Prints the bundled `SKILL.md` path and contents, or copies `skills/lighttable/` to `<dest>/lighttable`. |

Chrome lookup order for `qa`: `CHROME_PATH` env var, then `/Applications/Google Chrome.app/Contents/MacOS/Google Chrome` (macOS), `%PROGRAMFILES%\Google\Chrome\Application\chrome.exe` (Windows), or the first existing binary among `/usr/bin/google-chrome`, `/usr/bin/google-chrome-stable`, `/usr/bin/chromium`, `/usr/bin/chromium-browser` (Linux).

## Packet layout

```text
<reviewsDir>/<slug>/
  index.tsx                         required; exports `review = defineReview({ ... })`
  README.md                         scope and commands to verify/run this packet
  data/
    review-core.json                required
    architecture-diff.json          optional (omit or empty nodes -> System map tab drops)
    implications-risk.json          optional (5 risk dimensions + UI flow / side effects / file tree)
    data-specimens.json             optional
    journey-graph.json              optional (only when capturing screens/)
    database-schema.json            optional (only when a database schema changes)
  screens/
    *.{png,webp,jpg,jpeg,avif,gif,svg}   auto-discovered; no import.meta.glob needed
  playgrounds/
    *.tsx, *.css                    custom interactive components, pages and packet-prefixed CSS
```

When `<reviewsDir>/` sits inside the repository under review (for example `.lighttable/`), add it to that repository's `.gitignore`; `init` says so when a git repository holds the folder without ignoring it. A `<reviewsDir>` outside any repository needs nothing. Never commit review packets inside the repository under review unless the repository explicitly wants them there.

## `index.tsx` and `defineReview` options

`index.tsx` imports the JSON files it uses, passes them through `fromDataPack()`, and exports `const review = defineReview({ ... })`. Packets may import `react`, `react-dom`, `lucide-react`, `@ui-sdk/react/*` and `lighttable`; `lighttable` resolves them to its own single module instance so hooks and review context work even under pnpm strict node_modules.

```tsx
import { defineReview, fromDataPack } from "lighttable"
import { Activity } from "lucide-react"
import architecture from "./data/architecture-diff.json"
import databaseSchema from "./data/database-schema.json"
import specimens from "./data/data-specimens.json"
import implications from "./data/implications-risk.json"
import journeys from "./data/journey-graph.json"
import core from "./data/review-core.json"
import { RetrySimulator } from "./playgrounds/RetrySimulator"
import { CustomOverview } from "./playgrounds/CustomOverview"

const data = fromDataPack({ core, architecture, implications, specimens, journeys, databaseSchema })

function Overview() {
  return <CustomOverview meta={data.meta} subsystems={data.subsystems} implications={data.implications!} />
}

export const review = defineReview({
  ...data,
  pages: { overview: Overview },
  subsystemPlaygrounds: {
    "webhooks": <RetrySimulator />,
  },
  extraRoutes: [
    { id: "retry-trace", label: "Retry trace", icon: Activity, component: RetrySimulator, keywords: ["webhook", "timeout"] },
  ],
  kinds: {
    "db-write": { label: "Store write", tone: "warn" },
    "external-call": { label: "Signed webhook", tone: "warn" },
  },
  qaStates: [
    {
      id: "sim-timeout",
      route: "subsystem/webhooks",
      steps: [{ click: '[data-sim-mode="timeout"]' }, { scrollTo: "[data-sim-result]" }],
      expect: '[data-sim-result="deferred"]',
    },
  ],
})
```

### `defineReview(packet)` fields

| Field | Type | Purpose |
| --- | --- | --- |
| `meta`, `subsystems`, `implications`, `architecture`, `uiComponentFlows`, `backendSideEffectPaths`, `fileTree`, `databaseSchema`, `journeys`, `specimens`, `decisions`, `hunks`, `proof` | data model | Returned by `fromDataPack({ core, architecture?, implications?, specimens?, journeys?, databaseSchema? })`. `fromDataPack` validates every closed vocabulary and throws on typos. |
| `id` | `string` | Optional; must match the packet folder name when set. |
| `pages` | `Partial<Record<"overview" \| "implications" \| "architecture" \| "journeys" \| "decisions" \| "proof", ComponentType>>` | Replaces a built-in core page. Inside it, `useReview()` returns the packet as `review` and `href(route)` for links (see below). |
| `subsystemExplainers` | `Record<subsystemId, ReactNode>` | Replaces the JSON `subsystems[].explainer` rendered at the top of that subsystem page. |
| `subsystemIntros` | `Record<subsystemId, ReactNode>` | Extra prose or a `<ConceptPrimer>` rendered under the explainer (measured to `66ch`). |
| `subsystemPlaygrounds` | `Record<subsystemId, ReactNode>` | Full-width bespoke interactive component rendered on that subsystem page. |
| `extraRoutes` | `{ id: string; label: string; icon?: ComponentType<{ size?: number }>; component: ComponentType; keywords?: string[] }[]` | Adds a standalone page under "This PR" in the left rail at `#/<id>` (standalone) or `#/r/<slug>/<id>` (hub). Reserved ids that throw: `overview`, `implications`, `architecture`, `journeys`, `decisions`, `proof`, `subsystem`. |
| `kinds` | `Record<string, { label: string; tone?: "good" \| "warn" \| "bad" \| "info" \| "unchanged" }>` | Overrides display labels and status tones for `kind` strings in UI flows, backend side-effect steps and file trees. |
| `feedbackEndpoint` | `string` | Optional HTTP endpoint URL (also configurable via `?feedbackEndpoint=<url>`) where the Review feedback drawer can POST structured JSON (`repository`, `pullRequest`, `reviewId`, `base`, `head`, `noteCount`, `markdown`, `notes`). |
| `qaStates` | `QaState[]` | Interactive states `lighttable qa` drives, asserts and screenshots across all four viewports. |

### `qaStates`

```ts
interface QaState {
  id: string
  route: string // relative to review: "", "subsystem/<id>", "architecture/database", "<extraRouteId>"
  steps?: ({ click: string } | { scrollTo: string } | { fill: string; value: string })[]
  expect?: string // CSS selector that must exist after steps finish
}
```

Steps execute sequentially after the route settles. Every `click` and `scrollTo` selector must match a rendered element. Put `{ scrollTo: "<target>" }` after `{ click: "..." }` steps when clicks occur lower on a long page, so 390 px mobile captures frame the resulting state rather than staying scrolled down on a button.

### Hash routes and hub/standalone links

In a hub build, `#/` is the review hub and each review lives under `#/r/<slug>/`. In a standalone `--review <slug>` build, `#/` is that review's overview. Sub-routes inside a review:
- `""` (overview)
- `implications[/<dimension>]` (`alignment`, `impact`, `verification`, `rollbackCost`, `errorDetection`)
- `architecture[/<tab>][/<nodeOrTableOrMigrationId>]` (`system`, `database`, `ui-flow`, `side-effects`, `file-tree`)
- `journeys[/<journeyId>[/<screenId>]]`
- `subsystem/<subsystemId>`
- `decisions[/<decisionId>]`
- `proof[/<itemId>]`
- `<extraRouteId>`

In a custom page or a playground, `useReview()` returns the packet as `review` and `href(route)`, which builds a link that works in both hub and standalone builds (`navigate(route)` goes there from code):

```tsx
import { useReview } from "lighttable"

export function Overview() {
  const { review, href } = useReview()
  return (
    <ul>
      {review.subsystems.map((subsystem) => (
        <li key={subsystem.id}>
          <a href={href({ page: "subsystem", id: subsystem.id })}>{subsystem.label}</a>
        </li>
      ))}
      <li>
        <a href={href({ page: "architecture", tab: "database" })}>Database</a>
      </li>
    </ul>
  )
}
```

A route is one of `{ page: "overview" }`, `{ page: "implications", dimension? }`, `{ page: "architecture", tab?, nodeId? }`, `{ page: "journeys", journeyId?, screenId? }`, `{ page: "subsystem", id }`, `{ page: "decisions", id? }`, `{ page: "proof", itemId? }` and `{ page: "extra", id }` for an extra route.

## Public exports (`import ... from "lighttable"`)

| Export | Purpose | Key props |
| --- | --- | --- |
| `defineReview` | Validates extra route ids and returns the packet | `(packet: ReviewPacket)` |
| `fromDataPack` | Parses `data/*.json` closed vocabularies into packet fields | `({ core, architecture?, implications?, specimens?, journeys?, databaseSchema? })` |
| `ArchitectureMap` | Layered Before/After system graph | `graph`, `selectedId?`, `onSelect?` |
| `DatabaseSchemaDiff` | Combined ERD + Migration timeline | `schema`, `focusId?`, `onFocusChange?`, `maxHeight?` |
| `ErdDiagram` | Standalone ERD canvas | `schema`, `defaultMode?` (`"diff"` \| `"after"` \| `"before"`), `maxHeight?` |
| `MigrationTimeline` | Standalone ordered migration steps | `schema` |
| `UserJourneyCanvas` | Spatial screen canvas + guided walkthrough + lightbox | `graph`, `journeyId?`, `screenId?`, `onNavigate?`, `defaultMode?` (`"canvas"` \| `"walkthrough"`) |
| `ImplicationsDashboard` | Five merge-risk dimensions + recovery playbook | `implications`, `activeDimension?` |
| `ComponentStateFlow` | UI component/state flow graph | `flows` |
| `RequestSideEffects` | Backend request pipeline with failure exits | `paths` |
| `FileTreeDiff` | Searchable, rename-aware directory/file diff tree with optional `@plannotator/sem-jiff` structural chips (`Focus: Edited`, `Moved`, `Renamed`, `Extracted`, `Inlined`, `Reformatted`, `Edited`) | `root` |
| `SubsystemExplainer` | Before/after shift, untouched paths, primer, mechanics, edge cases, per-section reviewed toggles and note pins | `subsystemId?`, `shift?`, `doesNotTouch?`, `primer?`, `sections?`, `edgeCases?` |
| `ConceptPrimer` | Collapsible plain-English primer for unfamiliar concepts | `eyebrow?`, `title`, `defaultOpen?`, `intro`, `goldenRule?`, `groups?`, `walkthrough?` |
| `DataSpecimen` | Interactive tabbed `compare`, `http`, `table` or `json` data viewer | `specimen` |
| `InteractiveStepper` | Keyboard-accessible step-through frame for simulations | `title`, `steps`, `intro?`, `stage?: (index: number) => ReactNode` (`-1` is Start) |
| `PeleDiagram` | Renders Mermaid diagrams to themed SVG (`sequenceDiagram`, `flowchart`, etc.) | `source`, `title?`, `caption?`, `onNodeClick?` |
| `CodeViewer` | Syntax-highlighted verbatim code or unified diff with inline note popovers, non-warping structural badges (`MOVED`, `EXTRACTED`, etc.) and 0px-shift line-number reviewer note pinning | `hunk` |
| `Cite` | Inline prose button that opens a hunk, anchor or specimen in the evidence drawer | `hunk` (+ `line?`), OR `anchor` (+ `title?`), OR `specimen`; requires review shell |
| `useReview` | Hook for a custom page or playground: the review it renders in | Returns `review` (the packet), `href(route)`, `navigate(route)`, `openEvidence(target)`, multi-sitting reviewed helpers (`reviewedSubsystems`, `reviewedCount`, `isSubsystemReviewed`, `toggleSubsystemReviewed`) and reviewer note helpers (`notes`, `saveNote`, `deleteNote`, `clearNotes`, `openFeedback`); requires review shell |
| `PanZoomCanvas` | Pan/zoom canvas frame for custom diagrams. A mouse drag pans and Ctrl/Cmd+wheel zooms; on a touchscreen one finger scrolls the page past it and two fingers pan and pinch it | `label`, `bounds: { left, top, right, bottom }`, `autoHeight?: { min, max }` (content taller than `max` shrinks to fit it down to the minimum zoom, then the frame grows instead), `children` |
| `PageHeader`, `Section`, `Prose` | Page title header, ruled section wrapper, `66ch` prose block | `PageHeader({ eyebrow?, title, lead?, children? })`, `Section({ title, aside?, id?, children })`, `Prose({ children })` |
| `StatusMark`, `AuditMark` | Colored status dot + label (no pills) | `StatusMark({ status: ChangeStatus, children? })`, `AuditMark({ status: AuditStatus })` |

Type exports: every data-model type from `dist/types/types/review.d.ts` (`ReviewMeta`, `SubsystemEntry`, `SafeToSkimItem`, `StructuralTag`, `StructuralBreakdown`, `CodeStructuralSpan`, `ReviewerNote`, `CodeHunk`, `ArchitectureGraph`, `JourneyGraph`, `DataSpecimenItem`, `ImplicationsAssessment`, `QaState`, `ExtraRoute`, `KindStyle`, etc.), `DatabaseSchema` (alias for the `database-schema.json` data shape, since `DatabaseSchemaDiff` is the component name), `ReviewPacket`, `DataPack`, and every component's `*Props` type plus `ArchitectureMode`, `ErdMode`, `JourneyMode`, `StepperStep`, `PanZoomCanvasHandle`, `ConceptGroup`, `ConceptItem`, `ConceptWalkthrough`, `ExplainerSection`, `ExplainerPoint`, `ExplainerRef`, `ExplainerEdgeCase`.

### Structural classification, multi-sitting triage and reviewer feedback

- **Structural diff classification (`@plannotator/sem-jiff`)**: Run `npx lighttable classify --dir .lighttable --review <slug> --target-repo <path> --write` in Node during packet authoring. Tree-sitter WASM runs only in Node during `classify` or `verify --sem-jiff`, keeping built static sites fast and self-contained. Unsupported file extensions fall back cleanly to plain diffs (`semJiffSupported: false`). All structural fields (`meta.structuralSummary`, `refactorFileTree` `structuralTags` / `structuralBreakdown`, and `hunks[]` `structuralTags` / `structuralSpans`) are strictly optional.
- **Uncertainty-first triage, Safe to skim, and Reviewed marks**: Subsystems may set `uncertainty: "high" | "medium" | "low"` and `confidenceNote`. When present, the navigation rail and Overview order highest-uncertainty subsystems first (with a toggle back to packet order). Top-level `safeToSkim` in `review-core.json` renders a compact collapsible **Safe to skim** card on Overview and Architecture so mechanical or boilerplate files stay accounted for without crowding core chapters. Reviewers can toggle **Reviewed** per subsystem (header button or `R` key) and per walkthrough section, persisted in `localStorage` under `lighttable:reviewed:<slug>:<headSha>` so a new commit resets stale marks cleanly.
- **Inline reviewer notes and agent feedback loop**: Reviewers can click any line number in `CodeViewer` (`[data-line-pin="<line>"]`) or `Add note` on `SubsystemExplainer`, `DataSpecimen`, `ArchitectureMap` and `DatabaseSchemaDiff` items to pin notes in `localStorage` under `lighttable:notes:<slug>:<headSha>`. Zero extra chrome appears when no notes exist. Opening the **Review feedback** drawer (`[data-feedback-button]`) lets reviewers edit, delete or clear notes, **Copy review feedback** as clean Markdown (`file:line`, hunk/node/table anchors, full `head` SHA), **Download .md**, or POST JSON to `feedbackEndpoint`.

### Worked playground snippets

Using `InteractiveStepper` + `Cite` + `StatusMark`:

```tsx
import { Cite, InteractiveStepper, StatusMark, type StepperStep } from "lighttable"
import { useState } from "react"
import "./my-packet.css"

export function CommitBoundarySim() {
  const [mode, setMode] = useState<"ok" | "timeout">("timeout")
  const steps: StepperStep[] = [
    {
      id: "commit",
      label: "Transaction commits",
      phase: "DB",
      content: (
        <p>
          Row writes commit before external I/O in <Cite hunk="service-tx" line={42}>reverseEntry</Cite>.
        </p>
      ),
    },
    {
      id: "webhook",
      label: mode === "ok" ? "Webhook returns 200" : "Webhook times out (504)",
      phase: "Post-commit",
      content: <p>{mode === "ok" ? "Marked delivered." : "Marked deferred; ledger stays durable."}</p>,
    },
  ]
  return (
    <div className="mypkt-sim" data-sim-mode={mode}>
      <button type="button" className="lt-button" data-variant={mode === "timeout" ? "solid" : undefined} onClick={() => setMode("timeout")}>
        Timeout 504
      </button>
      <InteractiveStepper
        key={mode}
        title="Post-commit boundary"
        steps={steps}
        stage={(index) => (
          <StatusMark status={index === 1 && mode === "timeout" ? "modified" : "added"}>
            {index === -1 ? "Idle" : index === 0 ? "Committed (pending)" : mode === "ok" ? "Delivered" : "Deferred"}
          </StatusMark>
        )}
      />
    </div>
  )
}
```

Using `PeleDiagram` and `PanZoomCanvas` on an extra route:

```tsx
import { PageHeader, PanZoomCanvas, PeleDiagram, Section } from "lighttable"

const SEQ = `sequenceDiagram
  Client->>API: POST /v1/entries/je_1004/reverse
  API->>DB: BEGIN + compensating entry + outbox + COMMIT
  API->>Webhook: POST signed event (post-commit)
  API-->>Client: 201 Created`

export function FlowPage() {
  return (
    <div className="lt-page">
      <PageHeader eyebrow="acme/ledger #42" title="Request timeline" />
      <Section title="Sequence">
        <PeleDiagram source={SEQ} title="Reversal sequence" />
      </Section>
      <Section title="Lock lanes">
        <PanZoomCanvas label="Transaction lanes" bounds={{ left: 0, top: 0, right: 520, bottom: 120 }} autoHeight={{ min: 150, max: 240 }}>
          <div className="mypkt-lane" style={{ position: "absolute", left: 0, top: 12, width: 320 }}>Tx A holds lock</div>
        </PanZoomCanvas>
      </Section>
    </div>
  )
}
```

## Styling a playground

Import a packet-local CSS file (e.g. `import "./mypkt.css"`). Prefix every class with your packet slug so nothing collides with the shell. Use `lighttable`'s CSS custom properties so both light and dark themes automatically hold WCAG AA contrast (`>= 4.5:1` body, `>= 3:1` large text):

- **Surfaces**: `--bg`, `--bg-subtle`, `--surface`, `--surface-2`, `--surface-sunken`, `--overlay`
- **Text**: `--ink`, `--ink-2`, `--ink-3`, `--ink-inverse`
- **Borders & focus**: `--line`, `--line-strong`, `--focus`
- **Accent**: `--accent`, `--accent-soft`
- **Semantic status** (every text token passes 4.5:1 on surfaces; `*-mark` is for dots/borders, `*-soft` for tinted backgrounds): `--added`, `--added-mark`, `--added-soft`, `--modified`, `--modified-mark`, `--modified-soft`, `--removed`, `--removed-mark`, `--removed-soft`, `--unchanged`, `--unchanged-mark`
- **Code & Pele**: `--code-bg`, `--code-gutter`, `--code-row-active`, `--code-add-bg`, `--code-del-bg`, `--pele-bg`, `--pele-fg`, `--pele-muted`, `--pele-line`, `--pele-surface`, `--pele-accent`
- **Typography & measure**: `--font-sans`, `--font-mono`, `--text-xs` (12px), `--text-sm` (13px), `--text-ui` (14px), `--text-body` (16px), `--text-lead` (18px), `--text-h3` (16px), `--text-h2` (21px), `--text-h1` (30px), `--measure` (`66ch`)
- **Shape & elevation**: `--radius-sm`, `--radius`, `--radius-lg`, `--shadow-pop`, `--shadow-drawer`

Built-in utility classes you can reuse directly: `lt-page` (page padding + grid), `lt-button` (optional `data-variant="solid"` or `"ghost"`, `data-icon-only=""`), `lt-link-button`, `lt-prose`, `lt-mono`, `lt-meta`, `lt-eyebrow`, `lt-lead`, `lt-status` (with `data-tone="added"|"modified"|"removed"|"good"|"warn"|"bad"|"info"|"unchanged"`), `lt-num-add`, `lt-num-del`, `lt-visually-hidden`.

**Form controls**: `lighttable/styles.css` styles native `<input>`, `<select>`, `<textarea>` and any `<button>` with no class of its own from the same tokens in both themes, including focus, disabled and placeholder states, so a playground needs no CSS for them. These rules have zero specificity, so a class of yours overrides any of them. A `<button>` with a class of its own gets no base look, so give it `className="lt-button"` or style it fully.

**Mobile (`390 px`)**: collapse multi-column grids to `minmax(0, 1fr)` under `@media (max-width: 720px)`, put `min-width: 0` on grid/flex children, and wrap wide tables in `overflow-x: auto` so `qa`'s horizontal overflow gate (`scrollWidth` within the configured `390` or `1440` px) passes. Break long unspaced identifiers (`overflow-wrap: anywhere`), since one line too wide for a phone makes its viewport grow to fit.

## What `verify` enforces and how to fix failures

`lighttable verify` prints `PASS` or `FAIL` per check group and lists every defect at the bottom:

1. **Data files & entry**: `review-core.json` exists; every present `data/*.json` parses; `index.tsx` exports `export const review = defineReview(`; no `extraRoutes` uses a reserved id.
2. **Schema, ids, closed vocabularies & references**: `meta.repository` matches `owner/repo`; `meta.pullRequest` is a positive integer; `meta.base` and `meta.head` are 7-40 hex SHAs and not all zeros; every collection id is unique; every closed vocabulary matches `vocab.ts`; every cross-reference (`subsystemId`, `architectureNodeIds`, `specimenIds`, `decisionIds`, `hunkIds`, `screenIds`, `receiptIds`, `entryNodeId`, `afterStepId`, `journey.screenIds`, `transition.source`/`target`) resolves.
3. **Database symmetry** (when `database-schema.json` exists): `engine` and `summary` non-empty; table, relation and migration ids share one namespace (no duplicate ids across the three); every table has >=1 unique column; index columns exist on their table; relation `fromTable.fromColumn` and `toTable.toColumn` exist (comma-separated for composite keys); migration `order` runs `1..n` without gaps or repeats; `migration.touchedTables` and `table.touchedByMigrations` agree in both directions (same for `touchedRelations`).
4. **Counts agreement**: `meta` (`fileCount`, `additions`, `deletions`) equals the sum of `subsystems[]`, equals `architecture-diff.json` `totals` (if present), and equals `refactorFileTree` root (if present). Every directory in `refactorFileTree` with `children` and `directCounts` must add up cleanly (see [WORKFLOW.md](WORKFLOW.md)).
5. **Screens & digests**: every `assetFile` (and `asset2xFile`) exists under `<slug>/screens/` and matches `assetSha256` / `asset2xSha256` when supplied.
6. **Sparse, specific code notes**:
   - At most `max(2, ceil(lines / 3))` annotations per hunk.
   - At most 3 consecutive line numbers annotated.
   - Every `code` hunk note `line` falls within `start..end` of the hunk's anchor.
   - Every note text is at least 12 trimmed characters.
   - No filler narration: note text must NOT start with `allocate`, `declare`, `initialize`, `define`, `assign`, `return`, `end`, `close`, `start`, `import`, `call`, `set`, or `get` (with optional trailing `s`, case-insensitive). Rewrite `"Sets X..."` or `"Initializes Y..."` to explain the invariant or risk instead (e.g. `"Writes X inside the transaction so..."`).
7. **Privacy & typography scan** (all `.json`, `.md`, `.ts`, `.tsx`, `.mts`, `.js`, `.mjs`, `.jsx`, `.css`, `.html`, `.txt`, `.svg` files in the packet):
   - Zero em dash characters (`U+2014`) in anything you write, escaped `\u2014` in JSON included. Use a plain dash `-`, comma or new sentence. A hunk's `code` or `diff` keeps the target repo's own em dashes, since it must match git.
   - Zero credential patterns (private key headers, `ghp_`/`github_pat_`, `sk-`, `xox*`, `AKIA*`, `AIza*`, JWTs).
   - Zero real-looking emails. Allowed domains: `*.example`, `*.test`, `*.invalid`, `*.localhost`, `example.com`, `example.org`, `example.net`, `users.noreply.github.com`.
8. **Git provenance** (with `--target-repo <path>`):
   - `git diff --numstat --find-renames=50% --diff-algorithm=myers base head` equals `meta.fileCount`, `additions`, `deletions`.
   - Every string in any `data/*.json` matching `<7-40 hex>:<path>:<start>[-<end>]` resolves to an existing blob and valid 1-based line range.
   - Every `code` hunk matches its anchored lines byte-for-byte, with or without a final newline (a range may end on a blank line); every `diff` hunk's new side (excluding `@@`, `-`, `\ No newline at end of file`) matches starting at the anchor's start line. A mismatch names the first line that differs and shows both sides.
   - Target repo `HEAD` and `git status --short` are unchanged before and after `verify`.

## What `qa` checks and how to read failures

For each of four viewports (`desktop-light` 1440x900, `desktop-dark` 1440x900, `mobile-light` 390x844, `mobile-dark` 390x844), `qa` captures:
- Full-page PNGs of the hub (`--all` only) and every page in each review's navigation rail.
- Interactive viewport PNGs of: review switcher (hub only), evidence index, code-note hover/click (`CodeViewer` rows must stay same height and shift <= 0.5 px), every architecture tab and mode (`diff`/`after`/`before` + node click), every database view (`diff`/`after`/`before`, migration step, table inspector, SQL inspect drawer), UI state flow (every flow tab is checked, the first is captured), backend side effects, file tree, first journey (canvas, walkthrough, lightbox), command palette, and every `qaStates` entry.

A capture fails in `report.json` on any of the gates below. Each `FAIL` line in the terminal names the gates it failed with the element or value at fault (for example `contrast: button.cv-note-dot "1" 2.87:1, needs 4.5:1`), and `report.json`'s `summary` holds a total for each gate.
- `consoleErrors`, `exceptions` or `failedRequests` > 0 (`problems` in the capture)
- `brokenImages` > 0 (missing asset or zero `naturalWidth`)
- `overflowFailures`: `documentElement.scrollWidth` wider than `window.innerWidth` or the configured viewport width (`390` on mobile, `1440` on desktop), so a phone viewport that grew to fit a wide line still fails (inspect `overflow.offenders` to find the offending selector)
- `stripsCut`: a tab or segment cut off or hidden by its strip. Strips wrap onto another row when they run out of width; a packet's own strip should too.
- `pluralCounts`: a count of one with a plural noun, as in `1 files` or `1 of 1 decisions` (a number after a word, like `step 1 runs`, is left alone)
- `contrastViolations`: WCAG AA < 4.5:1 normal or < 3:1 large text, form fields' values and visible placeholders included; the code-note state lights every note marker in turn, so each annotation kind's colors are checked. Inspect `contrast.violations` and switch to `lighttable` tokens.
- `codeViewerMaxShiftPx > 0.5`
- `canvas` overlap: `edgeLabelOverlaps`, `labelsOnNodes`, `unmaskedLabels`, `nodeOverlaps`, `markerOverlaps`, or `edgesThroughNodes` (for `ArchitectureMap`, reorder nodes within a layer so connected peers sit vertically aligned or adjacent).
- `fit` opening view: `canvasesOpenClipped` (every `[data-canvas-node]` and `[data-edge-label]` inside `.lt-canvas` must open whole inside the frame within 0.5 px) or `canvasesOpenEmpty` (the content bounding box must span at least 50% of the frame across or down on open, unless the canvas could not have done better: its drawing at its maximum zoom in a frame no taller than its `autoHeight.min`, as for a one-table Before view). Each view frames only what it shows, so a Before view with one module opens on that module. On a 390 px phone the ERD, the architecture map and the UI flow lay out fewer columns to fit the frame's width, and a drawing too tall for its frame at the minimum zoom gets a taller frame rather than smaller text, so every node opens whole.
- `selectionsPushOut`: selecting a map node or ERD table must leave it clear of its inspector and keep in the frame everything the frame showed whole before the click, unless the canvas has zoomed out to its minimum. A whole drawing that does not fit beside the inspector zooms out to fit; on a phone the inspector sits under the canvas and nothing moves.
- `touchTraps` (phones): on the first canvas in view, a one-finger swipe must scroll the page and leave the drawing still, and a two-finger spread must zoom the drawing without scrolling the page. One finger always belongs to the page; two fingers pan and pinch the drawing. `touchChecked` counts the canvases tried.
