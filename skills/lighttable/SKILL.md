---
name: lighttable
description: Write a @chhoumann/lighttable document, an MDX page whose claims open the captured command, diff or code behind them. Use to explain a change, an investigation or a system with evidence a reader can check, or to replay an existing document at a newer commit. Not for chat code reviews, GitHub comments, typo fixes or one-line diffs.
---

# lighttable

A document is a folder with an `index.mdx` (or `index.md`) and the evidence it points at in `captures/`. Any Markdown is valid: nothing counts words or asks for sections. Run the command as `npx lighttable` after `npm i -D @chhoumann/lighttable`, or as `npx @chhoumann/lighttable`.

```sh
lighttable init doc                 # an index.mdx to start from
lighttable dev --dir doc            # live reload; mistakes show with their line

# Record evidence once. A failing command is recorded with its exit code.
lighttable capture --dir doc --id stats --repo ../shop --ref v1.2 -- node stats.mjs
lighttable capture --dir doc --id tests --repo ../shop --ref v1.2 --setup 'pnpm i' --expect-exit 0 -- pnpm test
lighttable capture --dir doc --id change --kind git-diff --repo ../shop --base v1.1 --head v1.2
lighttable capture --dir doc --id picker --kind git-blob --repo ../shop --ref v1.2 --path src/picker.ts --lines 10-40
lighttable capture --dir doc --id trace --kind file --path trace.json

lighttable replay --dir doc --ref main     # run the commands again at a newer commit
lighttable build --dir doc                 # doc/dist/index.html, which also opens straight from disk
lighttable serve --dir doc                 # the build, on localhost
```

## References

`lt:<id>` names a capture, `lt:<id>#/json/pointer` one value in it, and `lt:<id>#L10-L20` lines of its text. A pointer reads the command's JSON output, or `/exitCode` and `/durationMs` when it printed none. A git diff has `/fileCount`, `/additions`, `/deletions` and `/files`, and no `#L` lines: point at `#/files/0` or `#/files/0/hunks/0` instead.

Write `<Cite ref="lt:stats#/failed" />` to show the captured value itself, or `[three failures](lt:stats#/failed)` to keep your own words. Prefer the first for numbers: a value you never typed cannot be wrong.

## Components, with no import

| Component | Draws |
| --- | --- |
| `<Cite ref label? />` | a value or claim that opens its source |
| `<Waterfall capture title? toggles? pointer? />` | `[{ id, name, service, startMs, durationMs, status?, matchKind?, detail? }]`, or that list under `spans`. `toggles` is `[{ label, field, value, on? }]`; spans with `matchKind: "heuristic"` get one by default |
| `<Chart capture xKey yKey type="bar" title? pointer? />` | rows of an array, or of `rows`. `type="stacked"` with `yKey={["a", "b"]}` stacks |
| `<Diff capture file? view="unified" title? />` | a `git-diff`, or one file of it. `view="split"` starts side by side |
| `<Code capture highlight={[4, 9]} title? />` | a `git-blob`, a file, or a command's output |
| `<UndiscussedFiles capture />` | the changed files the document neither names nor shows |
| `<SystemMap capture title? />` | `{ nodes: [{ id, label?, group?, ref? }], edges: [{ from, to, label?, ref? }] }`. An edge is solid only when its `ref` names a command, diff or code capture |
| `<Callout tone? title?>`, `<Decision title options?>` | opt-in blocks |

A document can also import its own `./component.tsx`, with plain CSS beside it, and show images from its folder.

## Your own HTML, SVG, CSS and JavaScript

Put it between `<Html>` and `</Html>` on lines of their own, or in a `html live` fence. Nothing inside needs escaping. It runs in a sandbox with the page's theme variables: `--background`, `--foreground`, `--card`, `--muted`, `--muted-foreground`, `--border`, `--accent`, `--primary`, `--destructive`, `--success`, `--chart-1` to `--chart-5`, `--radius`, `--font-sans` and `--font-mono`.

````mdx
<Html title="Names the frame" caption="Shown under it">
  <style>.dot { fill: var(--chart-1) }</style>
  <svg viewBox="0 0 10 10"><circle class="dot" cx="5" cy="5" r="4" /></svg>
</Html>

```html live caption="The same, as a fence"
<button onclick="this.textContent = 'Hi {you}'">Press</button>
```
````

## What fails a build

Each problem names its file, line and column.

1. An `lt:` reference with no evidence behind it. One in a code sample or a comment is only text.
2. A capture that was changed after it was taken.
3. MDX that does not parse or render. A literal `{` or `<` is written `\{` or `\<`; `index.md` takes plain Markdown as it is.
4. A credential or a private email address in what the page would publish. `example` domains and systemd unit names pass.
5. An image or import that leads outside the document folder, also through a link.

## Replay

`fresh`: the same result, or the `--expect-exit` still holds. `changed`: the same pass or fail with other output, or a failure that now passes. `stale`: it held when captured and fails now, or it now runs no tests at all. A claim that names one value stays fresh when that value did not move, even inside changed output.

Only commands captured with `--repo` replay. They run in an export of the commit, so they see no `.git`, no installed dependencies (use `--setup`) and no environment beyond the basics (use `--env`). Each command gets an export of its own, so none can lean on what another left behind.
