# lighttable

Write in Markdown and point at evidence.
Lighttable compiles freeform MDX, raw `<Html>` visuals, and immutable SHA-256 captures into one static page where every claim opens its source.

[Website](https://lighttable.bagerbach.com) | [Live demo](https://lighttable.bagerbach.com/demo/) | [Agent skill](skills/lighttable/SKILL.md) | [MIT license](LICENSE)

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/media/demo-hero-dark.png">
  <img alt="A Lighttable document showing inline replay badges beside cited numbers and the Provenance Drawer docked open with a command, its SHA-256 digest, and a side-by-side original versus replayed diff" src="docs/media/demo-hero-light.png">
</picture>

## What it does

A Lighttable document is a folder containing `index.mdx` (or `index.md`) and a `captures/` directory.
Each capture records a command run, a git diff, a file slice at a commit, or a local text snapshot once, pinned with a SHA-256 digest.

Inside the document, every inline `<Cite>` value, chart bar, waterfall span, diff hunk, and verified map edge links back to its capture.
Clicking one opens the Provenance Drawer beside the page without losing your reading position, showing the exact command, commit SHA, exit code, digest, and highlighted output.

When the codebase moves on, `lighttable replay` re-runs every repository-bound command in a fresh `git archive` export of a newer commit without editing the original captures.
Values that moved read `5 (from 3)` in the sentence that cites them, broken checks or test runners that silently ran zero tests flip to `stale`, and the drawer diffs the original output against the new run side by side.

For `base..head` walkthroughs, `<UndiscussedFiles capture="change" />` mechanically lists every changed file from the diff that the document never names or displays.
`lighttable build` enforces truth only: unresolved `lt:` references, tampered SHA-256 captures, invalid MDX, files outside the document folder, or leaked credentials and private emails fail the build.
Nothing counts words, enforces templates, or polices prose.

## Quick start

Requires Node.js 22 or newer.

Install locally to run `npx lighttable`, or run standalone with `npx @chhoumann/lighttable` (never run bare `npx lighttable` without a local install, because npm resolves it to an unrelated package):

```sh
npm install --save-dev @chhoumann/lighttable
npx skills add chhoumann/lighttable --skill lighttable
```

Create a document, record evidence, and build or preview:

```sh
npx lighttable init doc

# Record a command run in a clean export of a commit (failing runs are recorded too)
npx lighttable capture --dir doc --id stats --repo ../shop --ref v1.2 -- node stats.mjs
npx lighttable capture --dir doc --id tests --repo ../shop --ref v1.2 \
  --setup 'pnpm i --frozen-lockfile' --expect-exit 0 -- pnpm test

# Record a git diff, a file slice at a commit, or a local text file
npx lighttable capture --dir doc --id change --kind git-diff --repo ../shop --base v1.1 --head v1.2
npx lighttable capture --dir doc --id policy --kind git-blob --repo ../shop --ref v1.2 --path src/policy.ts --lines 1-20
npx lighttable capture --dir doc --id trace  --kind file --path ./trace.json

# Author with live reload, check claims against a newer commit, then emit static HTML
npx lighttable dev --dir doc
npx lighttable replay --dir doc --ref main
npx lighttable build --dir doc
```

Write standard Markdown and point at captures by id, JSON pointer, or line range:

````mdx
# Why checkout waits on retries

Checkout tries the payment provider up to <Cite ref="lt:stats#/retries" /> times and waits
<Cite ref="lt:stats#/worstCaseMs" /> ms at most. [The retry tests](lt:tests) cover the first and last attempt.

<Diff capture="change" file="src/payments/retry.ts" view="split" />

<UndiscussedFiles capture="change" />

```html live caption="Backoff schedule inside the 2,000 ms budget"
<svg viewBox="0 0 640 56">
  <line x1="0" x2="640" y1="28" y2="28" stroke="var(--border)" />
  <circle cx="8" cy="28" r="7" fill="var(--chart-3)" />
  <circle cx="70" cy="28" r="7" fill="var(--chart-3)" />
  <circle cx="195" cy="28" r="7" fill="var(--chart-3)" />
</svg>
```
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
| `<StateMachine states transitions matrix? />` | Lifecycle diagram with guards and an inspector, plus a decision table for what several facts settle together. |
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
It teaches the CLI flags, `lt:` reference syntax, component contracts, `<Html>` theme variables, and a lean authoring approach: pick the smallest set of views that makes the point clear, bind numbers with `<Cite>` instead of retyping them, and check desktop and mobile builds in muted headless Chromium before sharing.

## Run the demo

Browse the hosted interactive demo at [lighttable.bagerbach.com/demo/](https://lighttable.bagerbach.com/demo/), or run `examples/demo` locally:

```sh
git clone https://github.com/chhoumann/lighttable && cd lighttable
pnpm install && pnpm build
node dist/cli.js serve --dir examples/demo
```

## License

MIT. See [LICENSE](LICENSE).
