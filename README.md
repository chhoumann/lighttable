# lighttable

Understand the whole change before you ship it.

Lighttable turns a large change into a shared architecture atlas: one standalone page showing the system before and after, every flow, every trust boundary, and every table.
Every claim opens the code, diff, or test run behind it, sealed with SHA-256.

[Website](https://lighttable.bagerbach.com) | [Live atlas (Dash #309)](https://lighttable.bagerbach.com/demo/) | [Agent skill](skills/lighttable/SKILL.md) | [MIT license](LICENSE)

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/media/demo-hero-dark.png">
  <img alt="The system map of the Dash #309 atlas in its Changed view: five zones of boxes and arrows, with new parts in green, changed parts in amber and the rest dimmed" src="docs/media/demo-hero-light.png">
</picture>

## What is in an atlas

- **One page first.** What changed in plain English, the core ideas behind the code, and the decisions with their tradeoffs.
- **The system map.** Switches between Before, After, Changed, and Since last update. Click any component to inspect its role, files, connections, and evidence.
- **How it runs.** Trust boundaries, end-to-end flows with refusal paths, and state lifecycles paired with decision tables.
- **What is stored.** Tables, columns, enums, and JSON payloads, including indexes and triggers that exist only in migrations.
- **The why, in place.** Short first-principles notes placed right where a reader would pause to ask why a mechanism exists.

Every claim binds to a SHA-256 sealed capture: a command run, a git diff, or a code slice at an exact commit.
Clicking any citation slides the evidence drawer open beside the page, and pressing Escape returns focus to where you were reading.

Capture a command at the base commit and run `lighttable replay` at the head, and inline values read `5 (from 3)` with both runs in the drawer.
Replay again after `main` moves forward, and broken claims mark themselves `(stale)`, including test runs that exited 0 while running zero tests.

`lighttable build` fails if a reference does not resolve, a capture was modified, a component fails to render, an image cannot be shown, an asset escapes the document folder, or a secret would be published.
It never polices your prose.

## Quick start

Requires Node.js 22 or newer.

Install locally to run `npx lighttable`, or run standalone with `npx @chhoumann/lighttable` (never run bare `npx lighttable` without a local install, because npm resolves it to an unrelated package):

```sh
npm install --save-dev @chhoumann/lighttable
npx skills add chhoumann/lighttable --skill lighttable
```

Then ask your agent to build an atlas of any large change. By hand:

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

Write standard MDX and bind claims to captures by ID, JSON pointer, or line range:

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

`lighttable build` writes a static folder, `doc/dist`: `index.html` with the scripts, styles, fonts and media it loads beside it. Host the whole folder anywhere, or open its `index.html` straight from disk.

### One file, for a pull request or a mail

```sh
npx lighttable build --dir doc --single-file --out atlas.html
```

`--single-file` writes one HTML file that holds its scripts, styles, fonts and images, and nothing beside it. An `--out` that ends in `.html` or `.htm` is the file itself; any other is a folder that gets an `index.html`.
It works from disk, on any server, and in a sandbox that inserts the page with `innerHTML`, such as a GitHub PR artifact:

```sh
gh extension install github/gh-pr-artifact
gh pr-artifact publish 123 atlas.html --type embedded_html --commit <head-sha>
```

`--commit` names the commit the atlas is about. Build and publish again after a push, because a pull request lists only the artifacts of its newest commit.

- **1 MiB.** A PR artifact holds 1,048,576 bytes of UTF-8. Every `--single-file` build prints the size of its file, and one over the limit names its largest parts: captures, images, and the document with what it imports. An image counts each time it is shown. The reader app and its fonts take about 740 KB, which leaves about 300 KB for the document.
- **Nothing from the web.** Strict sandboxes block every external address, so the build names each one the page would load: images, styles, and what `<Html>` blocks load. It cannot see an address that code puts together as it runs. Keep a copy of an image in the document folder and it travels in the file.
- **Links out do not open** in a PR artifact, and neither video nor audio plays there. Links within the page work.
- Only the Latin letters of the fonts travel along. Others use the reader's system fonts.

## Commands

| Command | Purpose |
| --- | --- |
| `init <docDir>` | Create `<docDir>/index.mdx` to start from. |
| `capture` | Record `cmd`, `git-diff`, `git-blob`, or `file` evidence once into `captures/<id>.json` (outputs past 64 KB spill to `.raw`, hashed together). Supports `--repo`, `--ref`, `--base`, `--head`, `--path`, `--lines`, `--setup`, `--env`, `--expect-exit`, `--label`, and `--replace`. |
| `replay` | Re-run `--repo` command captures in fresh per-command `git archive` exports at `--ref` (default `HEAD`) and write `captures/replay.json` with a SHA-256 digest. Marks each capture `fresh`, `changed`, or `stale` (including zero-test silent passes). |
| `build` | Verify all six build gates, render the document once in Node, and write a standalone static page to `--out` (default `<docDir>/dist`). `--single-file` writes [one HTML file](#one-file-for-a-pull-request-or-a-mail) instead of a folder. |
| `dev` | Serve from a temp directory with SSE live reload, inline error messages, and the dev-only [Agentation](https://www.agentation.com/) critique toolbar (`0` bytes in `build` or `serve`). |
| `serve` | Build `<docDir>/dist` and serve it locally on `127.0.0.1`. |

Run `lighttable <command> --help` for the full flag list.

## Built-in components

All components are auto-registered in MDX with zero imports.
The exact prop shapes are in the [agent skill](skills/lighttable/SKILL.md#atlas-components).
Documents can also import local `./component.tsx` modules (with plain CSS).

| Component | Draws |
| --- | --- |
| `<Cite ref label? />` | Clickable inline value or claim bound to `lt:<id>`, `#/json/pointer`, or `#L10-L20` (`#L` is refused on `git-diff`; use `#/files/0/hunks/0`). Renders `5 (from 3)` or `(stale)` after replay. |
| `<Waterfall capture title? toggles? pointer? />` | Trace timeline over spans (`name`, `service`, `startMs`, `durationMs`, `status`, `matchKind`). Spans with `matchKind: "heuristic"` get striped bars and a live switch that recalculates totals. |
| `<Chart capture xKey yKey type? title? pointer? />` | Bar (`"bar"`) or stacked (`"stacked"`) SVG chart over captured JSON rows. Clicking a bar opens its exact row and key. |
| `<Diff capture file? view? title? />` | Syntax-highlighted `git-diff` with word-level change marks, clickable hunk headers, and live Unified / Split switching. |
| `<Code capture highlight={[start, end]} title? />` | Syntax-highlighted `git-blob`, `file`, or `cmd` output with optional line range highlight. |
| `<OnePageModel ideas summary? decisions? updates? />` | A system on one page: plain-English summary, 3 to 5 core ideas, decisions with tradeoffs, and what changed since the last update. |
| `<SystemMap nodes edges zones? />` or `<SystemMap capture />` | Zoned architecture map switching between Before, After, Changed (which it opens on), and Since last update. Clicking a node inspects its role, before/after state, files, connections, and evidence. Underlined arrows open their backing capture. Becomes a list of parts and their arrows where a drawing would be too small to read. |
| `<TrustMatrix hops />` | Every trust hop: caller, target, credential, enforced checks, and refusal behavior. |
| `<SequenceDiagram actors steps />` | Numbered message flows across lifelines, with `alt`, `opt`, and `loop` frames, notes, and inspectable steps. Collapses to a numbered list on mobile. |
| `<StateMachine states transitions matrix? />` | Lifecycle graph with guards, effects, and an inspector, plus an optional decision table (foldable for long tables). |
| `<SchemaView tables relations? migrations? enums? payloads? />` | Tables as boxes joined by their foreign keys (`N:1, CASCADE → RESTRICT`), in Before, After, and Combined views. Picking a migration lights up what it touches, and picking a table lists its columns, constraints, and evidence. |
| `<ConceptCallout title refs? collapsible?>` | Short first-principles explanation placed inline where a design question comes up. |
| `<UndiscussedFiles capture title? />` | Lists changed files from a `git-diff` that the atlas never mentions or displays, collapsible per file. |
| `<Callout tone? title?>` | Opt-in note (`info`, `warn`, `danger`). |
| `<Html title? caption?>` / ```` ```html live ```` | Raw HTML, SVG, CSS, and JavaScript inside a sandboxed null-origin iframe (no JSX escaping) that inherits the page's live light/dark CSS tokens and fonts, labeled `Author HTML`. |

Controls sit below each figure on a phone; vertical swipes on figures scroll the page, but swipes inside long code blocks scroll the code first and then the page; and no change is shown by color alone.

## Images

Standard Markdown images work wherever Markdown does, including inside `<Callout>` and `<ConceptCallout>`, using paths relative to the document file inside the document folder.

```mdx
![Checkout screen with coupon discount applied](shots/checkout.png "Checkout screen after coupon discount")

![Gateway routing diagram](diagrams/routing.svg "Gateway routing paths")
```

Supported formats are PNG, JPEG, WebP, GIF, and SVG, read from the file's bytes (SVGs require `xmlns="http://www.w3.org/2000/svg"`).
An image on a line of its own becomes a figure with its title as the caption, while an image in a sentence or table cell stays inline with its title on hover and in the lightbox.
Clicking an image opens a lightbox (with a second click to open screenshots bigger than the window at full size), while an image inside a link such as `[![alt](chart.png)](lt:latency)` keeps the click for the link.
The build copies local images into `dist/media/`, writes their width and height so nothing moves while they load, and fails with `file:line:column` on missing, invalid, or out-of-folder files or disallowed URL schemes.
In the dark theme, images sit on a light surface so transparent diagrams drawn in dark ink stay readable.
`https://` images stay on the web without known dimensions, `<img src="./shot.png" />` is copied without a figure or lightbox, and `<Html>` blocks cannot load document files or web images.
Only `src` is checked and copied: a local file named in `srcSet` or a `<video poster>` does not reach the page.

## What fails a build

Every failure reports its exact `file:line:column`:

1. An `lt:` reference with no matching capture, JSON pointer, or line range (or a `<Diff file>` missing from the diff).
2. A capture, `.raw` payload, or `replay.json` whose bytes no longer match its SHA-256 digest.
3. Invalid MDX syntax, an unknown component, or a component runtime or prop error (`index.md` accepts plain Markdown).
4. An image that is missing, unreadable, not a PNG, JPEG, WebP, GIF, or SVG, or at an address other than a local path, `https://`, or `data:image/`.
5. Any image, import, CSS asset, or capture symlink resolving outside the document folder.
6. Credentials, URL passwords, or private email addresses in prose, captures, replay output, images, or imported assets (`*.example`, `*.test`, `users.noreply.github.com`, systemd units, package versions, and decorators pass).

## Bundled agent skill

`npx skills add chhoumann/lighttable --skill lighttable` installs [skills/lighttable/SKILL.md](skills/lighttable/SKILL.md) for coding agents.
It covers the atlas workflow, component props, `lt:` reference syntax, and CLI commands.

## Run the demo

The demo is an atlas of Dash #309: 120 files across a server, a web app, and an iPhone app, plus its 6-file fleet companion change. Read it at [lighttable.bagerbach.com/demo/](https://lighttable.bagerbach.com/demo/), or run it locally:

```sh
git clone https://github.com/chhoumann/lighttable && cd lighttable
pnpm install && pnpm build
node dist/cli.js serve --dir examples/demo
```

## License

MIT. See [LICENSE](LICENSE).
