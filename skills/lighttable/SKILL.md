---
name: lighttable
description: "Write or replay a @chhoumann/lighttable architecture atlas: one standalone page explaining a large change or subsystem (before/after map, trust boundaries, flows, states, schema) where every claim opens a SHA-256 sealed command, diff, or code capture. Use for large changes, system explainers, and incident or telemetry deep dives. Not for chat reviews, GitHub comments, typo fixes, or one-line diffs."
---

# Lighttable

A Lighttable atlas is a folder containing `index.mdx` (or `index.md`) and immutable SHA-256 sealed evidence in `captures/`.
Any valid Markdown or MDX builds: there are no word-count rules, required templates, or multi-agent rituals.
Run commands via `npx lighttable` after `npm i -D @chhoumann/lighttable`, or standalone with `npx @chhoumann/lighttable` (never bare `npx lighttable` without a local install).

## When to use it

- **Atlases of large changes:** help someone deeply understand a multi-subsystem change before it ships.
- **System explainers:** trace how a subsystem works using captured outputs, code slices, and interactive diagrams.
- **Incident and telemetry deep dives:** lay out traces, latency splits, and failing commands where every number opens the raw capture.
- **`base..head` change walkthroughs:** explain a substantial diff, attach verified runs, and surface uncovered changed files mechanically with `<UndiscussedFiles>`.

## Building an atlas

1. **Read the change at its exact commits first.** Map what each component did before, what it does now, and which tradeoffs were chosen. Treat descriptions and commit messages as claims to verify against code.
2. **Capture minimal evidence as you go.** Record the 10 to 30 code slices, single-file diffs (`git-diff --path <file>`), and command runs that carry the explanation. Everything captured ships inside the built HTML, so omit sensitive internals from private repos.
3. **Measure deltas by replay.** Capture a JSON-printing command at the base commit (`--repo` and `--ref`), then `replay` it at the head commit. `<Cite>` renders `5 (from 3)` and the drawer shows what moved between the runs.
4. **Order the page for comprehension:** two short paragraphs of framing with before and after, `<SystemMap>` within the first screen, `<OnePageModel>`, `<TrustMatrix>`, a `<SequenceDiagram>` per key flow, `<StateMachine>`, and `<SchemaView>`. Omit views the change does not touch.
5. **Pair every visual with plain prose.** Never drop a bare heading straight into a diagram, table, or card grid. Open every major section and subsection (including each `<SequenceDiagram>` and `<StateMachine>`) with 2 to 4 crisp sentences explaining what the visual shows, why that design matters (what breaks without it), and how to read it or how it connects to the previous section. Keep the framing above `<SystemMap>` brief so the map still starts on the first screen.
6. **Explain the why in place.** Add a short, first-principles `<ConceptCallout>` right where a reader would pause and ask why a mechanism exists.
7. **Close with verification and rollout boundaries.** Cite what actually ran, list what was not verified, and call out anything merged but not yet live.

[The live demo](https://lighttable.bagerbach.com/demo/) (`examples/demo/index.mdx`) is a complete atlas of a 120-file change built with this workflow.

## Commands

```sh
lighttable init doc                         # create doc/index.mdx
lighttable dev --dir doc [--port 5173]      # live reload + dev-only Agentation toolbar
lighttable build --dir doc [--out doc/dist] # verify truth gates -> standalone static page
lighttable build --dir doc --single-file --out atlas.html # the same page as one HTML file
lighttable serve --dir doc [--port 4180]    # build and serve on 127.0.0.1
```

### Share one file (`build --single-file`)

Use it where a folder cannot go: a GitHub PR artifact, a mail, a chat. The file holds its scripts, styles, Latin fonts and images. An `--out` that ends in `.html` or `.htm` is the file itself; any other is a folder that gets an `index.html`.

```sh
lighttable build --dir doc --single-file --out atlas.html
gh pr-artifact publish 123 atlas.html --type embedded_html --commit <head-sha> # gh extension install github/gh-pr-artifact
```

- Pass the full SHA of the pull request's head as `--commit`, and build and publish again after each push.
- Stay within 1 MiB (1,048,576 bytes of UTF-8), or GitHub refuses the file. About 300 KB of that is for the document. The build prints the size, and over the limit it notes the largest parts: capture fewer lines (`--lines`, `--path`), delete captures nothing cites, shrink images, and show a large one once.
- Act on a `the page loads from the web` note: the sandbox of a PR artifact blocks every external address. Keep images in the document folder, and write what an `<Html>` block needs into the block instead of loading it from a CDN.
- Links out do not open in a PR artifact, and video and audio do not play, so put what the reader needs on the page. Links within the page work.

### Record evidence (`capture`)

Captures are written once to `captures/<id>.json` (outputs over 64 KB spill to `captures/<id>.raw`, hashed together). Pass `--replace` to re-record an existing `--id`. Failing commands are recorded with their exit code.

```sh
# Command run in a clean `git archive` export of --ref (default HEAD)
lighttable capture --dir doc --id stats --repo ../app --ref v1.2 -- node stats.mjs
lighttable capture --dir doc --id tests --repo ../app --ref v1.2 \
  --setup 'pnpm i --frozen-lockfile' --expect-exit 0 -- pnpm test

# Pass env vars into an export: NAME inherits and redacts its value; NAME=VALUE records whole
lighttable capture --dir doc --id check --repo ../app --env API_TOKEN --env BUDGET_MS=2000 \
  --label "Budget check" --expect-exit 0 -- node check.mjs

# Git diff, git blob, or local text file
lighttable capture --dir doc --id change --kind git-diff --repo ../app --base v1.1 --head v1.2
lighttable capture --dir doc --id toast  --kind git-diff --repo ../app --base v1.1 --head v1.2 --path src/toast.ts
lighttable capture --dir doc --id policy --kind git-blob --repo ../app --ref v1.2 --path src/policy.ts --lines 1-20
lighttable capture --dir doc --id trace  --kind file --path ./trace.json
```

Commands with `--repo` run in an isolated export with no `.git`, no preinstalled dependencies (use `--setup`), and a scrubbed environment (use `--env`).

### Check drift (`replay`)

```sh
lighttable replay --dir doc [--repo ../app] [--ref main] [--ids a,b] [--jobs 4]
```

Re-runs `cmd` captures recorded with `--repo` in fresh per-command exports of `--ref` without editing originals, writing `captures/replay.json` with a SHA-256 digest:

- `fresh`: same output and exit code, or `--expect-exit` still holds (and JSON output did not change). A single-value `<Cite>` stays `fresh` if its value did not move inside changed output.
- `changed`: same exit code with different output, or a failing run that moved exit codes. A claim whose value moved reads `5 (from 3)`: the newer value, then the captured one.
- `stale`: held when captured and fails now, `--setup` failed, or the command exited cleanly while its test runner ran zero tests (silent pass detection across Vitest, Jest, `node --test`, pytest, unittest, RSpec, dotnet, cargo, Mocha, Playwright, Bun, PHPUnit, and Go).

## Citations (`lt:` syntax)

- `lt:<id>` points at the whole capture.
- `lt:<id>#/json/pointer` reads a JSON value (parsed `cmd` stdout or `file` JSON; non-JSON `cmd` exposes `/exitCode`, `/durationMs`, `/stdout`, `/stderr`; `git-diff` exposes `/base`, `/head`, `/fileCount`, `/additions`, `/deletions`, `/files`).
- `lt:<id>#L10-L20` (or `#L10`) points at 1-based inclusive text lines (file line numbers for `git-blob`).
- `#L` is refused on `git-diff` because diffs have two sets of line numbers. Point at `#/files/0` or `#/files/0/hunks/0` instead.

Cite in prose with `<Cite ref="lt:stats#/failed" />` (renders the captured value directly so numbers cannot drift) or `[three failures](lt:stats#/failed)`. `lt:` strings inside code fences, inline code, HTML/JSX comments, escaped prose, or `<Html>` blocks stay plain text.

## Components (auto-registered, zero imports)

Pick the smallest set of views that makes the key point clear; you will rarely use all of them.

| Component | Purpose & key props |
| --- | --- |
| `<Cite ref label? />` | Inline clickable value or claim. After a replay a moved value reads `5 (from 3)`, a labeled one `label (now 5)`, and a broken one `label (stale)`. |
| `<Waterfall capture title? toggles? pointer? />` | Time-axis trace over `[{ id?, name, service?, startMs, durationMs, status?, matchKind?, detail? }]` (root array or under `spans`). Spans with `matchKind: "heuristic"` get striped bars and a live toggle by default; custom `toggles` take `[{ label, field, value, on? }]`. |
| `<Chart capture xKey yKey type? title? pointer? />` | Bar (`type="bar"`, default) or stacked (`type="stacked"`) chart over a JSON array (root or under `rows`). `yKey` accepts a string or string array. |
| `<Diff capture file? view? title? />` | Syntax-highlighted diff for a `git-diff` capture or one `file`; `view` is `"unified"` (default) or `"split"`, with a live toggle. |
| `<Code capture highlight={[start, end]} title? />` | Syntax-highlighted `git-blob`, `file`, or `cmd` output with optional line highlight. |
| `<UndiscussedFiles capture title? />` | Mechanical guard listing changed files in a `git-diff` that the document neither mentions nor displays. |
| `<Callout tone? title?>` | Opt-in note block (`tone`: `"info"`, `"warn"`, or `"danger"`). |

### Atlas components

For explaining how a system is built and what a change does to it. Each component takes its data as props, scales to its own layout width (up to 1160px for diagrams, 960px for structured blocks like `<OnePageModel>` and `<TrustMatrix>`, and 704px for `<ConceptCallout>`), and works across light, dark, desktop, and mobile views. On a touchscreen or a window up to 760px wide, a figure's controls (view switches, migrations, toggles, and zoom) sit below the drawing, and its view switches and toggles stay at the bottom of the window while it scrolls. New, changed, and removed parts also show a `+`, `~`, or `-` sign alongside their color, and none of this needs configuration.

Shared by all of them:

- `refs`: evidence for one item. Takes `"lt:policy#/retries"`, `{ ref: "lt:policy", label: "The policy" }`, or a list of either. Every reference is checked at build time, even inside closed panels.
- `change`: `"added"`, `"modified"`, or `"removed"`, compared with before. Omit it for unchanged items.
- `title?` stands above the component. Leave it out right under a heading that already names it.
- Text props take a string (backticks mark `code`) or JSX.
- Long arrays read cleanest in an `export const nodes = [...]` block above the component.

| Component | Use when | Props |
| --- | --- | --- |
| `<OnePageModel>` | Distilling a large change into 3 to 5 core design rules, settled tradeoffs, and updates since the last review. | `summary` (or children), `ideas: [{ title, body, refs? }]` (3 to 5), `decisions?: [{ choice, why, tradeoff?, refs? }]` for what was settled, `updates?: { since?, items: [text or { text, refs? }] }`, `title?`, `ideasTitle?` |
| `<SystemMap>` | Showing which services, apps, or stores were added or changed and how calls move across system layers. | `zones?: ["Client", "Edge"]` (bands, top to bottom), `nodes: [{ id, label?, group?, zone?, what?, before?, after?, update?, files?, refs?, change?, since? }]`, `edges: [{ from, to, label?, before?, detail?, refs?, change?, since? }]`, `view?`, `title?`. Or `capture="<id>"` holding `{ nodes, edges }`. |
| `<TrustMatrix>` | Tracing credentials, validation rules, and refusal responses across every network or privilege boundary. | `hops: [{ from, to, boundary?, credential, enforces: text or [text], rejects, refs?, change? }]`, `title?` |
| `<SequenceDiagram>` | Walking step by step through a multi-actor flow, especially where retries, fallbacks, or refusal branches matter. | `actors: [{ id, label?, sub? }]`, `steps` (see below), `title?` |
| `<StateMachine>` | Explaining valid lifecycle transitions, guards, side effects, or ordered decision-table rules. | `states: [{ id, label?, initial?, terminal?, detail?, refs?, change? }]`, `transitions: [{ from, to, on, guard?, effect?, detail?, refs?, change? }]`, `matrix?: { title?, fold?, axes: [name], outcome?, refs?, groups: [{ label?, rules: [{ when: [one per axis], then, why?, refs?, change? }] }] }`, `title?`. Give states, a matrix, or both. |
| `<SchemaView>` | Documenting table changes, foreign keys, migrations, triggers, enums, and structured JSON payloads. | `tables: [{ name, note?, columns: [{ name, type, constraints?, nullable?, default?, note?, refs?, change?, before?: { type?, constraints?, nullable?, default? } }], rules?: [{ name, rule, refs?, change? }], refs?, change? }]`, `relations?: [{ from: "payments(order_id)", to: "orders(id)", cardinality?, onDelete?, enforced?, refs?, change?, before?: { cardinality?, onDelete? } }]`, `migrations?: [{ name, title?, touches: ["refunds", "orders(total)"], refs?, change? }]`, `enums?: [{ name, values: [text or { value, change? }], refs?, change? }]`, `payloads?: [{ name, shape: object or text, note?, refs?, change? }]`, `title?` |
| `<ConceptCallout title refs? collapsible? open?>` | Answering a single "why does this mechanism exist?" question inline right where a reader would pause. | Children explain one idea in two to four sentences. Title it with the reader's question, such as `"Why bind a verdict to a revision?"`. |

- **SystemMap** adds Before, After, and Changed views once any item sets `change`, and opens on Changed unless `view` says otherwise. Before and After draw the system plainly; Changed marks what is new, changed, or removed and dims the rest. Since last update appears once any item sets `since`. Clicking a node inspects its role, before/after state, connections, files, and evidence. Underlined arrows open their backing capture, and the legend counts arrows backed by `cmd`, `git-diff`, or `git-blob` captures. Assign a `zone` to every node or omit `zone` on all of them. An arrow that carried something else before the change is `"modified"` with its old label in `before`; an old part with no arrow in the Before view usually means one is missing.
- **SequenceDiagram** steps take messages (`{ from, to, label, reply?, refused?, detail?, refs? }`), control frames (`{ frame: "alt" | "opt" | "loop", branches: [{ when, steps }] }`), or notes (`{ note, over?: [actorId] }`). `reply` draws dashed, `refused` draws red and ends in a cross, and any message with `detail` or `refs` opens an inspector.
- **StateMachine** keeps what must hold (`guard`) apart from what follows (`effect`): `complete [ready] / revision + 1`. Decision tables with many rows work best with `fold: true` so they start collapsed under their title.
- **SchemaView** draws the tables with their foreign keys and lists the columns of the one that is picked. Mark a new or dropped table once with `change`; mark single columns only in a table that stays. Give what a column or a foreign key was in `before`, as in `{ name: "total", type: "bigint", before: { type: "integer" } }` or `{ from: "payments(order_id)", to: "orders(id)", onDelete: "RESTRICT", before: { onDelete: "CASCADE" } }`. `cardinality` is `"N:1"` unless you say otherwise. Set `enforced: false` on a link that only the code keeps, and leave out tables the change does not touch or join. `touches` in a migration takes some columns and rules of a table, as in `"orders(total)"`, or a bare `"orders"` for the ones that no other migration names. Where a later migration alters a column, name it in the one that made it too: `["orders", "orders(total)"]`. Set `nullable: false` on a column the schema declares `NOT NULL` and `nullable: true` on one that allows null; leave it out when the schema does not say. Put indexes, check constraints, and triggers in `rules`.

```mdx
<SystemMap title="Orders" zones={["Client", "API", "State"]}
  nodes={[
    { id: "web", zone: "Client", label: "Storefront", what: "Sends the cart." },
    { id: "api", zone: "API", label: "Orders API", change: "modified", before: "Charged in the request.", after: "Queues a job.", files: ["src/orders.ts"], refs: "lt:change#/files/0" },
    { id: "jobs", zone: "State", label: "Jobs", change: "added", what: "One row per charge owed." },
  ]}
  edges={[
    { from: "web", to: "api", label: "POST /orders" },
    { from: "api", to: "jobs", label: "enqueue", change: "added", refs: "lt:change#/files/0" },
  ]} />
```

Documents may also import local `./component.tsx` modules (with plain CSS beside them, no Sass/Less).

## Images

```mdx
![Checkout screen with coupon discount applied](shots/checkout.png "Checkout screen after coupon discount")

![Gateway routing paths between edge and origin](diagrams/routing.svg "Gateway routing paths")

[![Latency chart showing p99 drop after cache change](charts/latency.png)](lt:latency)
```

- Write alt text that states what the image shows, using standard Markdown (`![alt](shots/checkout.png "Optional caption")`) anywhere Markdown works, including inside `<Callout>` and `<ConceptCallout>`.
- Keep local paths relative to the document file and inside the document folder (no `../` or symlinks escaping the folder); write spaces as `![alt](<a file.png>)` or `%20`.
- Use PNG, JPEG, WebP, GIF, or SVG (the type is read from file bytes, not the filename, and SVGs require `xmlns="http://www.w3.org/2000/svg"`); in the dark theme, images sit on a light surface so transparent diagrams drawn in dark ink stay readable.
- Put an image on a line of its own to render a figure with its title as the caption, or inside a sentence or table cell to keep it inline with its title shown on hover and in the lightbox.
- Leave an image unlinked for the lightbox (clicking opens it, a second click opens screenshots bigger than the window at full size, and Escape, the close button, or a click beside it closes it), or wrap it in a link such as `[![alt](chart.png)](lt:latency)` to keep the click for the link.
- Prefer local files so the build copies them into `dist/media/` with width and height set; `https://` (stays on the web, needs a network connection, unknown size) and `data:image/...` are accepted, while missing, unreadable, invalid, or out-of-folder files and `http:`, `file:`, `javascript:`, or other schemes fail the build with `file:line:column`.
- Do not put images inside `<Html>` blocks (they are sandboxed and cannot load document files or web images), and use `<img src="./shot.png" />` only when you want no figure or lightbox, with `src` written out literally rather than computed. Only `src` is checked and copied, so do not name local files in `srcSet` or a `<video poster>`.

## Freeform `<Html>` and ```` ```html live ````

Write raw HTML, SVG, CSS, and JavaScript between `<Html>` and `</Html>` on lines of their own, or inside a ```` ```html live ```` / ```` ```svg live ```` fence. Nothing inside needs JSX escaping.

Each block runs in a sandboxed null-origin iframe (`sandbox="allow-scripts"`, auto-sized, labeled `Author HTML` so it cannot forge `lt:` evidence) and inherits live theme tokens and fonts from the page:
`--background`, `--foreground`, `--card`, `--popover`, `--primary`, `--secondary`, `--muted`, `--muted-foreground`, `--accent`, `--destructive`, `--success`, `--border`, `--input`, `--ring`, `--radius`, `--font-sans`, `--font-mono`, and `--chart-1` through `--chart-5`.

````mdx
<Html title="Retry budget" caption="Interactive backoff schedule">
  <style>.bar { fill: var(--chart-1) }</style>
  <svg viewBox="0 0 200 24"><rect class="bar" width="120" height="12" rx="3" /></svg>
</Html>

```html live caption="No closing tag needed"
<button onclick="this.textContent = 'Clicked {ok}'">Run</button>
```
````

An `<Html>` block runs your own HTML, SVG, CSS, and JS in a sandboxed frame; follow these rules:

- **Drive state from controls below:** Let the reader change state from a control, not a timer or a self-playing animation, and put buttons, sliders, and other inputs below the visual they change so a hand on a phone does not cover it.
- **Set a fixed size:** Give the visual a fixed `aspect-ratio` or height so nothing moves when it loads or changes.
- **Keep touch scrolling working:** Set `touch-action: manipulation` on buttons, restrict `touch-action: none` to a small drag handle (never the whole visual, or a finger on it cannot scroll the page), and call `element.setPointerCapture(event.pointerId)` in `pointerdown`.
- **Handle animations and timers:** Prefer CSS transitions and `element.animate()` over `requestAnimationFrame` (endless CSS and `element.animate()` animations pause by themselves while the block is off screen), and stop your own timers with an `IntersectionObserver`.
- **Show meaning beyond color:** Never rely on color alone; add a label, a sign, or a dash pattern.
- **Scale and redraw `<canvas>`:** Use a `<canvas>` only when really needed; scale it by `devicePixelRatio` and redraw right after resizing it.

## Truth-only build gate

`lighttable build` never polices prose. It fails (naming `file:line:column`) only on:

1. An unresolved `lt:` reference or a `<Diff file>` missing from the diff.
2. A tampered `captures/<id>.json`, `.raw`, or `replay.json` SHA-256 digest.
3. Invalid MDX or a component render/prop error (rendered once in Node before emitting files; `index.md` accepts plain Markdown).
4. An image that is missing, unreadable, not a PNG, JPEG, WebP, GIF, or SVG, or at an address other than a local path, `https://`, or `data:image/`.
5. Any image, import, CSS asset, or capture symlink resolving outside `<docDir>`.
6. Leaked credentials, URL passwords, or private emails in prose, captures, replay output, images, or imported assets (`*.example`, `*.test`, `users.noreply.github.com`, systemd units, versions, and decorators pass).

`lighttable dev` adds the [Agentation](https://www.agentation.com/) critique toolbar for local editing; `lighttable build` and `serve` strip it completely (`0` bytes).

## Craft habits

- **Zero reader context:** lead with what changed, name the system plainly, and explain mechanics directly instead of leaning on metaphors.
- **Never leave a visual unexplained:** pair every diagram, table, and card grid with 2 to 4 sentences of plain prose explaining what it shows, why it matters, and how it connects to the previous section. Visuals carry structure; surrounding prose carries the argument.
- **Draw it once:** whenever a flow, timing split, or state rule takes two reads in prose, draw it with `<SystemMap>`, `<SequenceDiagram>`, `<StateMachine>`, `<Waterfall>`, `<Chart>`, or `<Html>`.
- **Teach the why in place:** answer "why does this exist?" in a calm, concise `<ConceptCallout>` right where the question arises, without textbook tone.
- **Measure numbers instead of typing them:** bind counts with `<Cite ref="lt:...#/path" />` so values cannot drift and `replay` renders deltas as `5 (from 3)`.
- **Show failures and blind spots:** keep failing runs intact, state what was not verified, and place `<UndiscussedFiles capture="..." />` near the end of diff walkthroughs.
- **Verify visually before sharing:** serve the built page and check desktop (`1440x900`) and mobile (`390x844`) in both light and dark themes with muted headless Chromium (`--mute-audio`), confirming zero console errors and zero horizontal overflow.
