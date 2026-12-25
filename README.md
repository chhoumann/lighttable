# lighttable

Understand the whole change before you ship it.

Lighttable turns a big pull request into an architecture atlas: one static page with the system before and after, every flow, every trust boundary and every table.
Each claim opens the code, diff or test run behind it.

[Website](https://lighttable.bagerbach.com) | [A real atlas](https://lighttable.bagerbach.com/demo/) | [Agent skill](skills/lighttable/SKILL.md) | [MIT license](LICENSE)

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/media/demo-hero-dark.png">
  <img alt="The system map of the Dash #309 atlas in its Changed view: five zones of boxes and arrows, with new parts in green, changed parts in amber and the rest dimmed" src="docs/media/demo-hero-light.png">
</picture>

## What is in an atlas

- **One page first.** What changed in plain words, the few ideas that explain most of the code, and what was decided and why.
- **The system, before and after.** A map that switches between Before, After, Changed and Since last update. Click a box to read its role, its files and its evidence.
- **How it runs.** Who trusts whom, each flow step by step with its refusals, and how things change state.
- **What is stored.** Tables, columns and JSON shapes, with the rules that only the migration knows.
- **The why.** Short explainers where a new reader would stop and ask.

Every claim points at a capture: a command that ran, a git diff, or a piece of code at a commit, sealed with SHA-256.
Clicking one slides the evidence in beside the page, and Escape puts you back where you were.

Record a command before the change and `lighttable replay` it after, and the page reads `5 (from 3)`.
Replay it again when `main` has moved on, and claims that no longer hold say `(stale)`, including a test run that silently ran no tests.

The build fails when a reference leads nowhere, a capture was edited, a component cannot draw, a file lies outside the folder, or a secret would be published.
It has no opinion on your prose.

## Quick start

Requires Node.js 22 or newer.

Install locally to run `npx lighttable`, or run standalone with `npx @chhoumann/lighttable` (never run bare `npx lighttable` without a local install, because npm resolves it to an unrelated package):

```sh
npm install --save-dev @chhoumann/lighttable
npx skills add chhoumann/lighttable --skill lighttable
```

Then ask your agent for an atlas of a pull request. By hand, it goes like this:

```sh
npx lighttable init doc

# Record a command run in a clean export of a commit (failing runs are recorded too)
npx lighttable capture --dir doc --id stats --repo ../shop --ref v1.2 -- node stats.mjs
npx lighttable capture --dir doc --id tests --repo ../shop --ref v1.2 \
  --setup 'pnpm i --frozen-lockfile' --expect-exit 0 -- pnpm test

# Record a git diff, a file slice at a commit, or a local text file
npx lighttable capture --dir doc --id change --kind git-diff --repo ../shop --base v1.1 --head v1.2
npx lighttable capture --dir doc --id retry --kind git-diff --repo ../shop --base v1.1 --head v1.2 --path src/retry.ts
npx lighttable capture --dir doc --id policy --kind git-blob --repo ../shop --ref v1.2 --path src/policy.ts --lines 1-20
npx lighttable capture --dir doc --id trace  --kind file --path ./trace.json

# Author with live reload, check claims against a newer commit, then emit static HTML
npx lighttable dev --dir doc
npx lighttable replay --dir doc --ref main
npx lighttable build --dir doc
```

Write standard Markdown and point at captures by id, JSON pointer, or line range:

````mdx
# Orders settle in the background

The Worker retries up to <Cite ref="lt:stats#/retries" /> times. [The retry tests](lt:tests) cover the first and last attempt.

<SystemMap title="From the cart to the bank" zones={["App", "Worker"]}
  nodes={[
    { id: "app", zone: "App", label: "Web app", what: "Sends the order." },
    { id: "api", zone: "Worker", label: "Orders API", change: "modified", before: "Charged in the request.", after: "Queues a job.", refs: "lt:change#/files/0" },
  ]}
  edges={[{ from: "app", to: "api", label: "POST /orders" }]} />

<ConceptCallout title="Why queue the charge?" refs="lt:policy">
  The bank can take seconds. A job survives a closed tab, and a request does not.
</ConceptCallout>

<Diff capture="retry" view="split" />
````

`lighttable build` outputs `doc/dist/index.html`, a self-contained static page that hosts anywhere and also opens straight from disk.

## Commands

| Command | Purpose |
| --- | --- |
| `init <docDir>` | Create `<docDir>/index.mdx` to start from. |
| `capture` | Record `cmd`, `git-diff`, `git-blob`, or `file` evidence once into `captures/<id>.json` (spills past 64 KB to `.raw`, hashed together). Supports `--repo`, `--ref`, `--base`, `--head`, `--path`, `--lines`, `--setup`, `--env`, `--expect-exit`, `--label`, and `--replace`. |
| `replay` | Re-run `--repo` command captures in fresh per-command `git archive` exports at `--ref` (default `HEAD`) and write `captures/replay.json` with a SHA-256 digest. Marks each capture `fresh`, `changed`, or `stale` (including zero-test silent passes). |
| `build` | Verify all truth gates, render the document once in Node, and write a static page to `--out` (default `<docDir>/dist`). |
| `dev` | Serve from a temp directory with SSE live reload, inline error messages, and the dev-only [Agentation](https://www.agentation.com/) critique toolbar (`0` bytes in `build` or `serve`). |
| `serve` | Build `<docDir>/dist` and serve it on `127.0.0.1`. |

Run `lighttable <command> --help` for the full flag list.

## Built-in components

All components are registered in MDX with zero imports.
The exact prop shapes are in the [agent skill](skills/lighttable/SKILL.md#atlas-components).
Documents can also import local `./component.tsx` modules (with plain CSS) and local images inside the document folder.

| Component | Draws |
| --- | --- |
| `<Cite ref label? />` | Clickable inline value or claim bound to `lt:<id>`, `#/json/pointer`, or `#L10-L20` (`#L` is refused on `git-diff`; use `#/files/0/hunks/0`). Reads `5 (from 3)` or `(stale)` after replay. |
| `<Waterfall capture title? toggles? pointer? />` | Trace timeline over spans (`name`, `service`, `startMs`, `durationMs`, `status`, `matchKind`). Spans with `matchKind: "heuristic"` get striped bars and a live switch that recalculates totals. |
| `<Chart capture xKey yKey type? title? pointer? />` | Bar (`"bar"`) or stacked (`"stacked"`) SVG chart over captured JSON rows. Clicking a bar opens its exact row and key. |
| `<Diff capture file? view? title? />` | Syntax-highlighted `git-diff` with word-level change marks, clickable hunk headers, and live Unified / Split switching. |
| `<Code capture highlight={[start, end]} title? />` | Syntax-highlighted `git-blob`, `file`, or `cmd` output with optional line range highlight. |
| `<OnePageModel ideas summary? decisions? updates? />` | A system on one page: what it is, the few ideas that explain it, what was settled and why, and what changed since the last update. |
| `<SystemMap nodes edges zones? />` or `<SystemMap capture />` | Zoned architecture map that switches between Before, After, Changed, and Since last update. Clicking a node shows its role, before and after, files, connections, and evidence. An underlined arrow opens the capture behind it. |
| `<TrustMatrix hops />` | Every trust hop: caller, target, credential, what is checked, and what a refusal looks like. |
| `<SequenceDiagram actors steps />` | Numbered messages between lifelines, with `alt`, `opt`, and `loop` frames, notes, and steps that open. A numbered list on a phone. |
| `<StateMachine states transitions matrix? />` | Lifecycle diagram with guards and an inspector, plus a decision table for what several facts settle together. A long table can start folded. |
| `<SchemaView tables enums? payloads? />` | Tables, columns, migration-only rules, enums, and JSON shapes, with a Changed only filter. |
| `<ConceptCallout title refs? collapsible?>` | Teaches one idea where the reader needs it. |
| `<UndiscussedFiles capture title? />` | Changed files in a `git-diff` that the document never mentions or shows, collapsible by file. |
| `<Callout tone? title?>` | Opt-in note (`info`, `warn`, `danger`). |
| `<Html title? caption?>` / ```` ```html live ```` | Raw HTML, SVG, CSS, and JavaScript inside a sandboxed null-origin iframe (no JSX escaping) that inherits the page's live light/dark CSS tokens and fonts, labeled `Author HTML`. |

## What fails a build

Every failure reports its exact `file:line:column`:

1. An `lt:` reference with no matching capture, JSON pointer, or line range (or a `<Diff file>` missing from the diff).
2. A capture, `.raw` payload, or `replay.json` whose bytes no longer match its SHA-256 digest.
3. Invalid MDX syntax, an unknown component, or a component runtime or prop error (`index.md` accepts plain Markdown).
4. Any image, import, CSS asset, or capture symlink resolving outside the document folder.
5. Credentials, URL passwords, or private email addresses in prose, captures, replay output, images, or imported assets (`*.example`, `*.test`, `users.noreply.github.com`, systemd units, package versions, and decorators pass).

## Bundled agent skill

`npx skills add chhoumann/lighttable --skill lighttable` installs [skills/lighttable/SKILL.md](skills/lighttable/SKILL.md) for coding agents.
It teaches how to build an atlas of a change, the props of every component, the `lt:` reference syntax and the CLI.

## Run the demo

The demo is an atlas of a real pull request: 120 files across a server, a web app and an iPhone app. Read it at [lighttable.bagerbach.com/demo/](https://lighttable.bagerbach.com/demo/), or run it locally:

```sh
git clone https://github.com/chhoumann/lighttable && cd lighttable
pnpm install && pnpm build
node dist/cli.js serve --dir examples/demo
```

## License

MIT. See [LICENSE](LICENSE).
