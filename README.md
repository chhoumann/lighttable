# lighttable

Visual, proof-backed reviews for pull requests.

A review is a small packet folder (`index.tsx` plus `data/*.json`, with optional screenshots and interactive playgrounds) pinned to a single `base..head` commit range. `lighttable` serves it with hot reload, verifies every file count, line anchor and verbatim code hunk against git without modifying the reviewed repository, classifies mechanical refactors vs behavioral edits with `@plannotator/sem-jiff`, tracks multi-sitting review progress and inline reviewer feedback notes per commit SHA, screenshot-checks every page and state in Google Chrome across light/dark and desktop/mobile viewports, and builds a self-contained static site. A packet needs no Vite config, `index.html`, or shell CSS.

## What a review looks like

These captures come from the bundled `acme/ledger` PR #42 demo (`examples/demo/acme-ledger-pr42/`).

**Database schema diff and migration timeline** (before/after ERD, `ON DELETE` rule changes, lock and rollback analysis, verbatim SQL inspection):

![Database ERD and migration timeline in light mode](docs/media/database-erd.png)

**Bespoke interactive playground** (built in packet-local TSX using `lighttable` tokens so light and dark mode stay native):

![Interactive idempotency lab in dark mode](docs/media/interactive-lab-dark.png)

**Guided user journey over real UI captures** (before/after screenshots with pinned callouts and step transitions):

![User journey walkthrough with callout pins](docs/media/journey-walkthrough.png)

## Requirements

- Node.js 22 or newer.
- Google Chrome for `lighttable qa` (set `CHROME_PATH` if Chrome is not installed at its default OS path).

## Install

```sh
npm install --save-dev lighttable
```

Repository: `https://github.com/chhoumann/lighttable`

## Quick start

Run these commands inside a git repository on the branch you want to review:

```sh
# 1. Scaffold a packet pinned to main..HEAD (written under .lighttable/)
npx lighttable init pr-42 \
  --repo owner/repo \
  --pr 42 \
  --base "$(git rev-parse main)" \
  --head "$(git rev-parse HEAD)"

# 2. Preview the packet immediately with hot reload
npx lighttable dev --review pr-42

# 3. Fill .lighttable/pr-42/data/*.json (or let an agent follow skills/lighttable/SKILL.md),
#    then verify every anchor, count and verbatim hunk read-only against git
npx lighttable verify --review pr-42 --target-repo .

# 4. Run automated Chrome QA across light/dark and desktop/mobile viewports
npx lighttable qa --review pr-42 --out /tmp/lighttable-qa

# 5. Build a portable static site for this review alone, and the hub of every
#    packet in another folder: each build empties its --out folder first
npx lighttable build --review pr-42 --out ./review-dist
npx lighttable build --out ./hub-dist
npx lighttable preview --out ./review-dist
```

Add `.lighttable/` to the reviewed repository's `.gitignore` so temporary review packets are never committed to the codebase under review.

## Commands

| Command | Purpose |
| --- | --- |
| `init <slug>` | Scaffold a review packet under `.lighttable/<slug>/` (or `--dir <path>`). |
| `dev` | Serve all packets as a hub, or one packet with `--review <slug>`, with hot reload. |
| `build` | Build a static site for the hub, or one standalone packet with `--review <slug>`, into `--out <dir>`, which it empties first. Serve it over HTTP: browsers will not run its modules from `file://`. |
| `preview` | Serve a built static site from `--out <dir>`. |
| `verify` | Check packet schemas, cross-references, counts, note rules, privacy, and (with `--target-repo`) git provenance plus optional `--sem-jiff` structural diff breakdown. |
| `classify` | Run `@plannotator/sem-jiff` read-only against `--target-repo` to report (or `--write` into packet JSON) `moved`, `renamed`, `extracted`, `inlined`, `reformatted`, and `edited` tags with graceful plain-diff fallback for unsupported languages. |
| `qa` | Build and open every page and interactive state in Google Chrome (light/dark, desktop/mobile) and write `report.json`. |
| `skill` | Print the bundled agent skill path and text, or copy it into a skills folder with `--copy <dest>`. |

Run `lighttable <command> --help` for the full flag list of any command.

## Reviewer workflow features

- **Structural diff classification (`@plannotator/sem-jiff`)**: Run `npx lighttable classify --review <slug> --target-repo . --write` in Node to tag files and code hunks as `moved`, `renamed`, `extracted`, `inlined`, `reformatted`, or `edited` with zero browser WASM overhead. `FileTreeDiff` shows the mechanical-motion percentage and filter chips (such as `Focus: Edited` to hide pure moves and formatting), and `CodeViewer` renders non-warping structural badges with 0px row shift.
- **Multi-sitting state and uncertainty triage**: Mark subsystems and walkthrough sections **Reviewed** (button or `R` key on a subsystem page), persisted in `localStorage` strictly keyed by `slug + headSha` so a new commit resets stale marks cleanly. Subsystems can declare optional `uncertainty` (`high`, `medium`, `low`) and `confidenceNote` so highest-uncertainty areas surface first, plus an optional collapsible `safeToSkim` card on Overview and Architecture for mechanical or boilerplate files.
- **Inline note pinning and agent feedback export**: Click any line number in `CodeViewer` or `Add note` on a subsystem section, data specimen, architecture node/edge, or schema table/relation/migration to pin notes (persisted per `slug + headSha`). Open the **Review feedback** drawer from the top bar to edit or delete notes, click **Copy review feedback** for structured Markdown (`file:line`, hunk/node anchors, full `head` SHA), download `.md`, or POST JSON to an optional `feedbackEndpoint`.

## Install the agent skill

`lighttable` bundles a complete workflow and package reference in [skills/lighttable/SKILL.md](skills/lighttable/SKILL.md) and [skills/lighttable/WORKFLOW.md](skills/lighttable/WORKFLOW.md) so coding agents can generate verified reviews end to end.

Install via the skills CLI:

```sh
npx skills add chhoumann/lighttable --skill lighttable
```

Or copy the bundled skill from an installed `lighttable` package into any agent skills directory:

```sh
npx lighttable skill --copy <dir>
```

## Run the bundled demo

`examples/demo/` contains two contrasting reviews built against a deterministic fictional repository (`acme/ledger`, generated by `examples/fixture/build.mjs`):

- **`acme-ledger-pr42`** (27 files, +1,187 / -56, verdict **HOLD**): full-stack feature covering SQL migrations (`004`-`006`), ERD, architecture map, UI state flows, 2 user journeys over 9 headless-Chrome captures, backend request-to-side-effects paths, 5-dimension merge-risk audit, concept primers, data specimens, a hand-written overview page, and two interactive playgrounds.
- **`acme-ledger-pr57`** (19 files, +424 / -396, verdict **APPROVE**): pure backend refactor with no database, journey, screen, or playground views, showing how optional sections drop out cleanly while `@plannotator/sem-jiff` structural tags, uncertainty-first triage, `safeToSkim` buckets, reviewed marks, inline reviewer feedback, and base-vs-head proof carry the review.

From a clone of this repository:

```sh
npm install
npm run build

# Build the deterministic acme/ledger target repository
node examples/fixture/build.mjs /tmp/lighttable-demo-target

# Verify both demo packets against the pinned commits (read-only)
node dist/cli.js verify --dir examples/demo --target-repo /tmp/lighttable-demo-target

# Open the demo hub in your browser
node dist/cli.js dev --dir examples/demo

# Build a static site or run full Chrome QA
node dist/cli.js build --dir examples/demo --out /tmp/lighttable-demo-dist
node dist/cli.js qa --dir examples/demo --all --out /tmp/lighttable-demo-qa
```

See [examples/demo/README.md](examples/demo/README.md) for packet details.

## License

MIT
