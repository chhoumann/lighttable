---
name: lighttable
description: Write or replay a @chhoumann/lighttable architecture atlas, one page that explains a large change or a system (map before and after, trust boundaries, flows, states, schema) where every claim opens a SHA-256 sealed command, diff, or code capture. Use for big pull requests, system explainers, and incident or telemetry deep dives. Not for chat reviews, GitHub comments, typo fixes, or one-line diffs.
---

# Lighttable

A Lighttable document is a folder with an `index.mdx` (or `index.md`) and immutable SHA-256 evidence in `captures/`.
Any Markdown builds: there are no word-count budgets, no required sections, and no multi-agent rituals.
Run commands via `npx lighttable` after `npm i -D @chhoumann/lighttable`, or standalone with `npx @chhoumann/lighttable` (never bare `npx lighttable` without a local install).

## When to use it

- **Atlases of a change:** help somebody understand a pull request too big to read as a diff, before it ships.
- **System explainers:** trace how a subsystem behaves using captured outputs, code slices, and interactive visuals.
- **Incident and telemetry deep dives:** lay out traces, latency splits, and failing commands where every number opens the raw capture.
- **`base..head` change walkthroughs:** explain a meaningful diff, show verified runs, and expose undiscussed changed files mechanically with `<UndiscussedFiles>`.

## Building an atlas

1. **Read the change first,** at its commit. Note what each part did before, what it does now, and what the author decided. Treat the pull request text as a claim to check.
2. **Capture as you read.** Take the ten to thirty pieces of code, diff and output that carry the explanation, each as small as it can be. `git-diff --path <file>` keeps one file of a large change. Everything captured is published with the page, so mind a private repo.
3. **Measure what moved.** Capture a command that prints JSON at the base commit with `--repo` and `--ref`, then `replay` it at the head. `<Cite>` then reads `5 (from 3)` and the drawer shows both runs.
4. **Write it in the order a reader needs it:** what the system is in two sentences, `<OnePageModel>`, `<SystemMap>`, `<TrustMatrix>`, a `<SequenceDiagram>` for each flow that matters, `<StateMachine>`, `<SchemaView>`. Leave out what the change does not touch.
5. **Teach the why** in a `<ConceptCallout>` at the point where a newcomer would stop.
6. **End with what was checked and what was not,** citing the runs. Say what is merged but not live.

[The demo](https://lighttable.bagerbach.com/demo/) is an atlas of a 120-file pull request built this way. Its source is `examples/demo/index.mdx` in the repo.

## Commands

```sh
lighttable init doc                         # create doc/index.mdx
lighttable dev --dir doc [--port 5173]      # live reload + dev-only Agentation toolbar
lighttable build --dir doc [--out doc/dist] # verify truth gates -> standalone static page
lighttable serve --dir doc [--port 4180]    # build and serve on 127.0.0.1
```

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

For explaining how a system is built and what a change does to it. Each takes its data as props, spans the wide canvas, and works in light, dark, desktop and phone.

Shared by all of them:

- `refs`: evidence for one item. Takes `"lt:policy#/retries"`, `{ ref: "lt:policy", label: "The policy" }`, or a list of either. Every one is checked at build time, also in a panel nobody opens.
- `change`: `"added"`, `"modified"` or `"removed"`, compared with before. Leave it out for what did not change.
- Text props take a string, where backticks mark `code`, or JSX.
- Long data reads best in an `export const nodes = [...]` above the component.

| Component | Props |
| --- | --- |
| `<OnePageModel>` | `summary` (or children), `ideas: [{ title, body, refs? }]` (3 to 5), `decisions?: [{ choice, why, tradeoff?, refs? }]` for what was settled, `updates?: { since?, items: [text or { text, refs? }] }`, `title?`, `ideasTitle?` |
| `<SystemMap>` | `zones?: ["Client", "Edge"]` (bands, top to bottom), `nodes: [{ id, label?, group?, zone?, what?, before?, after?, update?, files?, refs?, change?, since? }]`, `edges: [{ from, to, label?, detail?, refs?, change?, since? }]`, `view?`, `title?`. Or `capture="<id>"` holding `{ nodes, edges }`. |
| `<TrustMatrix>` | `hops: [{ from, to, boundary?, credential, enforces: text or [text], rejects, refs?, change? }]`, `title?` |
| `<SequenceDiagram>` | `actors: [{ id, label?, sub? }]`, `steps` (see below), `title?` |
| `<StateMachine>` | `states: [{ id, label?, initial?, terminal?, detail?, refs?, change? }]`, `transitions: [{ from, to, on, guard?, detail?, refs?, change? }]`, `matrix?: { title?, fold?, axes: [name], outcome?, groups: [{ label?, rules: [{ when: [one per axis], then, why?, refs?, change? }] }] }`, `title?`. Give states, a matrix or both. |
| `<SchemaView>` | `tables: [{ name, note?, columns: [{ name, type, constraints?, nullable?, default?, note?, change? }], rules?: [{ name, rule, refs?, change? }], refs?, change? }]`, `enums?: [{ name, values: [text or { value, change? }], refs?, change? }]`, `payloads?: [{ name, shape: object or text, note?, refs?, change? }]`, `title?` |
| `<ConceptCallout title refs? collapsible? open?>` | Children explain one idea in two to four sentences. Title it with the reader's question, such as "Why bind a verdict to a revision?" |

- **SystemMap** offers Before, After and Changed once something has a `change`, and Since last update once something has a `since` (the same three values, compared with the last version of the document). Clicking a node shows its role, before and after, connections, files and evidence. An arrow with `refs` is underlined and opens its evidence; the legend counts those a `cmd`, `git-diff` or `git-blob` capture backs. Give every node a `zone` or none.
- **SequenceDiagram** steps are, in order: a message `{ from, to, label, reply?, refused?, detail?, refs? }`, a frame `{ frame: "alt" | "opt" | "loop", branches: [{ when, steps }] }`, or a note `{ note, over?: [actorId] }`. `reply` draws dashed, `refused` in red. A message with `detail` or `refs` opens.
- **StateMachine** tables of many rows read best with `fold: true`, which starts them closed under their title.
- **SchemaView** opens changed tables and folds the rest. Put indexes, checks and triggers in `rules`, since those often exist only in the migration.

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

Documents may also import local `./component.tsx` modules (with plain CSS beside them, no Sass/Less) and display local images inside `<docDir>`.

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

## Truth-only build gate

`lighttable build` never polices prose. It fails (naming `file:line:column`) only on:

1. An unresolved `lt:` reference or a `<Diff file>` missing from the diff.
2. A tampered `captures/<id>.json`, `.raw`, or `replay.json` SHA-256 digest.
3. Invalid MDX or a component render/prop error (rendered once in Node before emitting files; `index.md` accepts plain Markdown).
4. Any image, import, CSS asset, or capture symlink resolving outside `<docDir>`.
5. Leaked credentials, URL passwords, or private emails in prose, captures, replay output, images, or imported assets (`*.example`, `*.test`, `users.noreply.github.com`, systemd units, versions, and decorators pass).

`lighttable dev` adds the [Agentation](https://www.agentation.com/) critique toolbar for local editing; `lighttable build` and `serve` strip it completely (`0` bytes).

## Craft habits

- **Zero reader context:** open with the conclusion, name the system, and explain mechanics directly instead of metaphors.
- **Draw it once:** if a reader would have to read a flow, timing, or formula twice, draw it in `<SystemMap>`, `<SequenceDiagram>`, `<StateMachine>`, `<Waterfall>`, `<Chart>`, or `<Html>`.
- **Teach where it comes up:** when a mechanism needs a "why", answer it in a `<ConceptCallout>` right there.
- **Never hand-type evidence:** bind numbers with `<Cite ref="lt:...#/path" />` so values cannot drift and `replay` flags changes inline.
- **Keep failing runs and uncovered files visible:** record failing commands as-is, and place `<UndiscussedFiles capture="..." />` near the end of change walkthroughs.
- **Inspect before sharing:** serve the built page and check desktop (`1440x900`) and mobile (`390x844`) in light and dark themes with muted headless Chromium (`--mute-audio`), confirming zero console errors and zero horizontal overflow.
