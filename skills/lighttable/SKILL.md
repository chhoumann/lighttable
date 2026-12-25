---
name: lighttable
description: Write or replay a @chhoumann/lighttable document, a freeform MDX page backed by immutable SHA-256 command, diff, and code captures. Use for system explainers, incident or telemetry deep dives, and base..head change walkthroughs where claims should open their proof. Not for chat reviews, GitHub comments, typo fixes, or one-line diffs.
---

# Lighttable

A Lighttable document is a folder with an `index.mdx` (or `index.md`) and immutable SHA-256 evidence in `captures/`.
Any Markdown builds: there are no word-count budgets, no required sections, and no multi-agent rituals.
Run commands via `npx lighttable` after `npm i -D @chhoumann/lighttable`, or standalone with `npx @chhoumann/lighttable` (never bare `npx lighttable` without a local install).

## When to use it

- **System explainers:** trace how a subsystem behaves using captured outputs, code slices, and interactive visuals.
- **Incident and telemetry deep dives:** lay out traces, latency splits, and failing commands where every number opens the raw capture.
- **`base..head` change walkthroughs:** explain a meaningful diff, show verified runs, and expose undiscussed changed files mechanically with `<UndiscussedFiles>`.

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
- `changed`: same exit code with different output, or a failing run that moved exit codes. Primitive claims show an inline `now <value>` chip.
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
| `<Cite ref label? />` | Inline clickable value or claim; displays `now <value>` or `stale` after replay. |
| `<Waterfall capture title? toggles? pointer? />` | Time-axis trace over `[{ id?, name, service?, startMs, durationMs, status?, matchKind?, detail? }]` (root array or under `spans`). Spans with `matchKind: "heuristic"` get striped bars and a live toggle by default; custom `toggles` take `[{ label, field, value, on? }]`. |
| `<Chart capture xKey yKey type? title? pointer? />` | Bar (`type="bar"`, default) or stacked (`type="stacked"`) chart over a JSON array (root or under `rows`). `yKey` accepts a string or string array. |
| `<Diff capture file? view? title? />` | Syntax-highlighted diff for a `git-diff` capture or one `file`; `view` is `"unified"` (default) or `"split"`, with a live toggle. |
| `<Code capture highlight={[start, end]} title? />` | Syntax-highlighted `git-blob`, `file`, or `cmd` output with optional line highlight. |
| `<SystemMap capture title? />` | Interactive graph over `{ nodes: [{ id, label?, group?, ref? }], edges: [{ from, to, label?, ref? }] }`. Edges render solid only when `ref` names a `cmd`, `git-diff`, or `git-blob` capture; otherwise dashed (author-drawn). |
| `<UndiscussedFiles capture title? />` | Mechanical guard listing changed files in a `git-diff` that the document neither mentions nor displays. |
| `<Callout tone? title?>` | Opt-in note block (`tone`: `"info"`, `"warn"`, or `"danger"`). |
| `<Decision title options={[{ label, detail? }]} />` | Opt-in choice block; selecting an option adds a draft to the reader's Notes popover. |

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
- **Draw it once:** if a reader would have to read a flow, timing, or formula twice, draw it in `<SystemMap>`, `<Waterfall>`, `<Chart>`, or `<Html>`.
- **Never hand-type evidence:** bind numbers with `<Cite ref="lt:...#/path" />` so values cannot drift and `replay` flags changes inline.
- **Keep failing runs and uncovered files visible:** record failing commands as-is, and place `<UndiscussedFiles capture="..." />` near the end of change walkthroughs.
- **Inspect before sharing:** serve the built page and check desktop (`1440x900`) and mobile (`390x844`) in light and dark themes with muted headless Chromium (`--mute-audio`), confirming zero console errors and zero horizontal overflow.
