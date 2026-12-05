---
name: lighttable
description: Write a visual, proof-backed review of a pull request with the lighttable npm package. A review is a packet folder of index.tsx and data/*.json pinned to one base..head range; lighttable serves, builds, verifies against the repo under review (read-only) and screenshot-checks it in Chrome. Use when asked to review, explain or sign off on a large or multi-subsystem PR with lighttable. Not for small diffs a normal code review covers.
---

# lighttable

A review packet is a folder. lighttable is the app around it: no Vite config, no index.html, no main.tsx and no CSS setup in the packet.

Read [WORKFLOW.md](WORKFLOW.md) for the steps and every data file's fields.

## Commands

All take `--help`. Unknown commands and flags fail. `<reviewsDir>` defaults to `.lighttable`.

| Command | Flags | Does |
| --- | --- | --- |
| `lighttable init <slug>` | `--dir <reviewsDir>` `--repo <owner/repo>` `--pr <n>` `--title <text>` `--base <sha>` `--head <sha>` | Creates `<reviewsDir>/<slug>/` with `index.tsx`, `README.md` and four empty but valid `data/*.json` files. Without `--base`/`--head` the SHAs are zeros, which `verify` rejects. |
| `lighttable dev` | `--dir` `--review <slug>` `--port <n>` (default 5173) | Vite dev server with hot reload. Adding or removing a packet folder updates the hub without a restart. |
| `lighttable build` | `--dir` `--review <slug>` `--out <distDir>` (default `<reviewsDir>/dist`) | Static site with a relative base. Without `--review`: the hub of every packet. With it: that review alone, holding no other packet's code, data or images. Empties `--out` first. |
| `lighttable preview` | `--dir` `--out <distDir>` `--port <n>` (default 4173) | Serves a built site. |
| `lighttable verify` | `--dir` `--review <slug>` `--target-repo <path>` | Checks every packet, or one. Exit 1 on any failure; each `FAIL` line names its defect. |
| `lighttable qa` | `--dir` `--review <slug>` or `--all` `--out <screenshotsDir>` (default `$TMPDIR/lighttable-qa`) | Builds, serves and drives Google Chrome. `--review` checks that review's standalone build; `--all` (the default) checks the hub. Writes 2x PNGs and `report.json`. Exit 1 on any failed capture. |
| `lighttable skill` | `--copy <dest>` | Prints this file's path and text, or copies `skills/lighttable/` to `<dest>/lighttable`. |

`qa` finds Chrome at `CHROME_PATH`, else `/Applications/Google Chrome.app/Contents/MacOS/Google Chrome` (macOS), `%PROGRAMFILES%\Google\Chrome\Application\chrome.exe` (Windows), or the first of `/usr/bin/google-chrome`, `google-chrome-stable`, `chromium`, `chromium-browser` (Linux).

## Packet layout

```text
<reviewsDir>/<slug>/          slug: lowercase letters, digits, dashes, not "dist"; it is the review's id
  index.tsx                   export const review = defineReview({ ... })
  README.md                   scope and how to check it
  data/review-core.json       required
  data/architecture-diff.json
  data/implications-risk.json
  data/data-specimens.json
  data/journey-graph.json     only with screens/
  data/database-schema.json   only for a PR that changes a database
  screens/*.{webp,png,jpg,jpeg,avif,gif,svg}   journey screenshots, found automatically
  playgrounds/*.tsx           your own components; any extra files may live here
```

A folder is a packet when it has `index.tsx`. Anything left empty drops out of the review: no screens, no journeys page; no `database-schema.json`, no database tab; no five implications dimensions, no implications page.

## index.tsx

```tsx
import { defineReview, fromDataPack } from "lighttable"
import architecture from "./data/architecture-diff.json"
import implications from "./data/implications-risk.json"
import specimens from "./data/data-specimens.json"
import core from "./data/review-core.json"

export const review = defineReview({
  ...fromDataPack({ core, architecture, implications, specimens }),
})
```

`fromDataPack({ core, architecture?, implications?, specimens?, journeys?, databaseSchema? })` parses every closed vocabulary and throws on a value outside it. Packets may import `react`, `react-dom`, `lucide-react` and `@ui-sdk/*`; lighttable resolves them to its own copies.

## defineReview options

`defineReview(packet)` returns the packet and throws when an extra route takes a reserved id. A packet's fields:

| Field | Type | Does |
| --- | --- | --- |
| `meta`, `subsystems`, `implications`, `architecture`, `uiComponentFlows`, `backendSideEffectPaths`, `fileTree`, `databaseSchema`, `journeys`, `specimens`, `decisions`, `hunks`, `proof` | data model | What `fromDataPack` returns. Spread it, or write the objects in TSX. |
| `id` | `string` | Optional; must equal the folder name. |
| `pages` | `{ overview?, implications?, architecture?, journeys?, decisions?, proof? }` of components | Replaces a core page. |
| `subsystemIntros` | `Record<subsystemId, ReactNode>` | Prose under the subsystem page's explainer. |
| `subsystemExplainers` | `Record<subsystemId, ReactNode>` | Replaces the explainer from `subsystems[].explainer`. |
| `subsystemPlaygrounds` | `Record<subsystemId, ReactNode>` | Full-width component on the subsystem page. |
| `extraRoutes` | `{ id, label, icon?, component, keywords? }[]` | A page of its own, in the rail under "This PR", at `#/<id>`. Reserved ids: `overview`, `implications`, `architecture`, `journeys`, `decisions`, `proof`, `subsystem`. |
| `kinds` | `Record<kind, { label, tone? }>` | Names and colors this PR's `kind` strings in UI flows, side-effect steps and file trees. |
| `qaStates` | `QaState[]` | States `qa` captures and checks, below. |

## qaStates

```ts
{ id: string; route: string; steps?: ({ click: string } | { scrollTo: string })[]; expect?: string }
```

`route` is relative to the review: `""` for the overview, `"subsystem/<id>"`, `"architecture/database"`, `"<extra route id>"`. Steps run in order after the page settles; `click` and `scrollTo` take a CSS selector that must match. `expect` is a selector that must match afterwards. Each state is captured in all four viewports.

## Routes

Hub build: `#/` is the hub and a review lives under `#/r/<slug>/`. Standalone build: the review is at `#/`. Inside a review: `implications[/<dimension>]`, `architecture[/<tab>][/<node>]` with tabs `system`, `database`, `ui-flow`, `side-effects`, `file-tree`, `journeys[/<journey>/<screen>]`, `subsystem/<id>`, `decisions[/<id>]`, `proof[/<item>]`, `<extra route id>`.

## Exports

| Export | Purpose |
| --- | --- |
| `defineReview` | Declares a packet; checks extra route ids. |
| `fromDataPack` | Turns `data/*.json` into packet fields, parsing closed vocabularies. |
| `ArchitectureMap` | Layered before/after system map (`graph`). |
| `DatabaseSchemaDiff` | ERD plus migration timeline for a schema (`schema`). |
| `ErdDiagram` | The ERD alone (`schema`, `defaultMode` `diff`/`after`/`before`). |
| `MigrationTimeline` | The migrations alone (`schema`). |
| `UserJourneyCanvas` | Screens and transitions as a canvas and a walkthrough (`graph`). |
| `ImplicationsDashboard` | The five merge-risk dimensions (`implications`). |
| `ComponentStateFlow` | UI component state flows (`flows`). |
| `RequestSideEffects` | Backend request paths with failure exits (`paths`). |
| `FileTreeDiff` | Changed-file tree with kinds and counts (`root`). |
| `SubsystemExplainer` | Before/after shift, blast radius, primer, sections, edge cases. |
| `ConceptPrimer` | Collapsible plain-language primer for an unfamiliar domain. |
| `DataSpecimen` | Before/after data in `compare`, `http`, `table` or `json` views (`specimen`). |
| `InteractiveStepper` | Step-through frame for a simulation (`title`, `steps`, `stage`). |
| `PeleDiagram` | A Mermaid diagram rendered to SVG (`source`). |
| `CodeViewer` | A verbatim hunk with its notes (`hunk`). |
| `Cite` | Inline link that opens a hunk, anchor or specimen in the evidence drawer (`hunk`, `anchor` or `specimen`). Needs the review shell around it. |
| `PanZoomCanvas` | Pan and zoom frame for your own drawing (`label`, `bounds`). |
| `PageHeader`, `Section`, `Prose` | Page title block, titled section, measured prose. |
| `StatusMark`, `AuditMark` | Colored status dot with text for a change status or an audit status. |

Types: every data model type (`ReviewMeta`, `SubsystemEntry`, `CodeHunk`, `ArchitectureGraph`, `JourneyGraph`, `DataSpecimenItem`, `ImplicationsAssessment`, `QaState`, `ExtraRoute`, `KindStyle`, ...), `DatabaseSchema` (the `database-schema.json` shape), `ReviewPacket`, `DataPack`, and each component's props type.

## Styling a playground

Import your own CSS from the packet. Use the tokens so both themes pass `qa`'s contrast check:

- Surfaces: `--bg`, `--bg-subtle`, `--surface`, `--surface-2`, `--surface-sunken`, `--overlay`
- Text: `--ink`, `--ink-2`, `--ink-3`, `--ink-inverse`
- Lines: `--line`, `--line-strong`, `--focus`
- Accent: `--accent`, `--accent-soft`
- Status: `--added`, `--added-mark`, `--added-soft`, `--modified`, `--modified-mark`, `--modified-soft`, `--removed`, `--removed-mark`, `--removed-soft`, `--unchanged`, `--unchanged-mark`
- Type: `--font-sans`, `--font-mono`, `--text-xs`, `--text-sm`, `--text-ui`, `--text-body`, `--text-lead`, `--text-h3`, `--text-h2`, `--text-h1`
- Shape: `--radius-sm`, `--radius`, `--radius-lg`, `--shadow-pop`

Classes: `lt-page` (an extra route's page frame), `lt-button` with `data-variant="solid"` or `"ghost"` and `data-icon-only`, `lt-prose`, `lt-mono`, `lt-meta`, `lt-eyebrow`, `lt-lead`, `lt-status` with `data-tone`, `lt-num-add`, `lt-num-del`, `lt-visually-hidden`. Prefix your own classes with the packet's name.

## What verify enforces

Data files parse; ids are unique; closed vocabularies hold; every reference resolves; `meta` counts equal the subsystems' sums, `architecture-diff.json` `totals` and the `refactorFileTree` root; each file-tree directory adds up; migrations and tables list each other both ways; migration `order` runs 1..n; screens exist and match `assetSha256`; at most `max(2, ceil(lines / 3))` notes per hunk, no more than 3 on consecutive lines, each at least 12 characters, inside the excerpt, and not restating the line (`Returns ...`, `Sets ...`); no em dash, credential or real email in any packet text file (an email passes only at a domain ending in `.example`, `.test`, `.invalid` or `.localhost`, at `example.com`, `example.org` or `example.net`, or at `users.noreply.github.com`). With `--target-repo`: `git diff --numstat --find-renames=50% --diff-algorithm=myers base head` equals `meta`, every `<sha>:<path>:<start>-<end>` anchor exists, every `code` hunk equals its lines byte for byte and every `diff` hunk's new side matches, and the target repo's HEAD and `git status --short` are unchanged afterwards.
