import hljs from "highlight.js/lib/common"
import { ChevronRight } from "lucide-react"
import { useMemo, useState, type ReactNode } from "react"
import { hunkLines, splitRows, type DiffLine } from "../diff.ts"
import { captureText, type DiffFile } from "../model.ts"
import { Figure, FilePath, fail, useLt, useSource } from "./context"

const LANGUAGES: Record<string, string> = {
  ts: "typescript", tsx: "typescript", mts: "typescript", cts: "typescript", js: "javascript", jsx: "javascript", mjs: "javascript", cjs: "javascript", json: "json", jsonc: "json", py: "python", go: "go", rs: "rust", swift: "swift", rb: "ruby", java: "java", kt: "kotlin",
  c: "c", h: "c", cpp: "cpp", cc: "cpp", hpp: "cpp", cs: "csharp", php: "php", css: "css", scss: "scss", less: "less", html: "xml", xml: "xml", svg: "xml", vue: "xml", sh: "bash", bash: "bash", sql: "sql", graphql: "graphql", gql: "graphql", yml: "yaml", yaml: "yaml", toml: "ini", ini: "ini", md: "markdown", mdx: "markdown", lua: "lua", diff: "diff",
}
const languageOf = (path: string) => LANGUAGES[path.slice(path.lastIndexOf(".") + 1).toLowerCase()]

/** Highlights whole text, then cuts it into lines, reopening on each line the spans a comment or string left open. */
function highlight(text: string, language: string | undefined): string[] {
  const known = language && hljs.getLanguage(language) ? language : "plaintext"
  const open: string[] = []
  return hljs.highlight(text, { language: known, ignoreIllegals: true }).value.split("\n").map((line) => {
    const before = open.join("")
    for (const [tag, close] of line.matchAll(/<(\/?)span[^>]*>/g)) close ? open.pop() : open.push(tag)
    return before + line + "</span>".repeat(open.length)
  })
}

/** Wraps ranges of characters in highlighted HTML in <mark>, closing and reopening it around the highlighter's own tags. */
function mark(html: string, ranges: readonly (readonly [number, number])[]): string {
  let out = ""
  let at = 0
  let next = 0
  let inside = false
  for (let i = 0; i < html.length && next < ranges.length;) {
    if (html[i] === "<") {
      const close = html.indexOf(">", i) + 1
      const tag = html.slice(i, close)
      out += inside ? `</mark>${tag}<mark>` : tag
      i = close
      continue
    }
    const [start, end] = ranges[next]!
    if (at === start) [out, inside] = [`${out}<mark>`, true]
    const step = html[i] === "&" ? html.indexOf(";", i) + 1 : i + 1
    out += html.slice(i, step)
    i = step
    if (++at === end) {
      [out, inside] = [`${out}</mark>`, false]
      next++
    }
    if (next === ranges.length) return (out + html.slice(i)).replaceAll("<mark></mark>", "")
  }
  return out.replaceAll("<mark></mark>", "")
}

export const Highlighted = ({ text, language }: { text: string; language?: string }) => <code dangerouslySetInnerHTML={{ __html: highlight(text.replace(/\n$/, ""), language).join("\n") }} />

export interface Row {
  html?: string
  text: string
  number?: number
  hit?: boolean
}

const PAGE = 400
const plain = (text: string) => text.replace(/&/g, "&amp;").replace(/</g, "&lt;")
const cell = (html: string) => <span className="lt-code" dangerouslySetInnerHTML={{ __html: html || " " }} />

/** The scroller every listing shares, and a way past its first page. */
function Listing({ kind, count, from, shown, all, children }: { kind: string; count: number; from: number; shown: number; all: () => void; children: ReactNode }) {
  return (
    <>
      <div className="lt-lines" data-view={kind}><div className="lt-lines-scroll" tabIndex={0} role="group" aria-label="Source lines"><div className="lt-rows">{children}</div></div></div>
      {shown < count && <button type="button" className="lt-link" onClick={all}>Lines {from + 1}-{from + shown} of {count}. Show all</button>}
    </>
  )
}

/** Numbered lines. A long text opens at its first highlighted line and shows the rest on demand. */
export function Lines({ rows, wrap = false }: { rows: Row[]; wrap?: boolean }) {
  const [all, setAll] = useState(false)
  const from = all || rows.length <= PAGE ? 0 : Math.max(0, Math.min(rows.findIndex((row) => row.hit) - 20, rows.length - PAGE))
  const shown = all ? rows : rows.slice(from, from + PAGE)
  return (
    <Listing kind={wrap ? "wrap" : "text"} count={rows.length} from={from} shown={shown.length} all={() => setAll(true)}>
      {shown.map((row, i) => <div key={from + i} className="lt-row" data-hit={row.hit || undefined}><span className="lt-gutter"><i data-n={row.number} /></span>{cell(row.html ?? plain(row.text))}</div>)}
    </Listing>
  )
}

export function textRows(text: string, { first = 1, path, hit }: { first?: number; path?: string; hit?: readonly [number, number] } = {}): Row[] {
  const lines = text.replace(/\n$/, "").split("\n")
  const html = path && languageOf(path) ? highlight(lines.join("\n"), languageOf(path)) : undefined
  return lines.map((line, i) => ({ text: line, html: html?.[i], number: first + i, hit: hit && first + i >= hit[0] && first + i <= hit[1] }))
}

/** The lines' HTML. Each side is highlighted as the whole text it was, so a comment or string that spans lines keeps its color. */
function highlightDiff(lines: DiffLine[], language: string | undefined): Map<DiffLine, string> {
  const html = new Map<DiffLine, string>()
  for (const skip of ["add", "del"]) {
    const side = lines.filter((line) => line.kind !== skip)
    const texts = highlight(side.map((line) => line.text).join("\n"), language)
    // A side can hold no lines, as in a new or deleted file, but its empty text still highlights as one.
    side.forEach((line, i) => html.set(line, line.changed?.length ? mark(texts[i]!, line.changed) : texts[i]!))
  }
  return html
}

export type View = "unified" | "split"
const SIGN = { add: "+", del: "-", context: "" }
type Fold = { skipped: number }

/** Long runs of unchanged lines as one row each, for two outputs that mostly agree. */
function foldSame(lines: DiffLine[]): (DiffLine | Fold)[] {
  const out: (DiffLine | Fold)[] = []
  for (let i = 0; i < lines.length;) {
    let end = i
    while (lines[end]?.kind === "context") end++
    if (end - i > 8) {
      const [keep, resume] = [i === 0 ? 0 : 3, end === lines.length ? 0 : 3]
      out.push(...lines.slice(i, i + keep), { skipped: end - i - keep - resume }, ...lines.slice(end - resume, end))
    } else out.push(...lines.slice(i, end))
    if (end < lines.length) out.push(lines[end]!)
    i = end + 1
  }
  return out
}

export function DiffLines({ lines, view, language, fold = false }: { lines: DiffLine[]; view: View; language?: string; fold?: boolean }) {
  const [all, setAll] = useState(false)
  const html = useMemo(() => highlightDiff(lines, language), [lines, language])
  const rows = useMemo(() => {
    const kept = fold ? foldSame(lines) : lines
    if (view === "unified") return kept
    // Folds split the list, and each part pairs up its own lines.
    const out: (Fold | ReturnType<typeof splitRows>[number])[] = []
    let part: DiffLine[] = []
    for (const line of [...kept, undefined]) {
      if (line && !("skipped" in line)) part.push(line)
      else {
        out.push(...splitRows(part), ...(line ? [line] : []))
        part = []
      }
    }
    return out
  }, [lines, view, fold])
  const shown = all ? rows : rows.slice(0, PAGE)
  const side = (line: DiffLine | undefined, number: number | undefined) => <span className="lt-side" data-kind={line ? line.kind : "none"}><span className="lt-gutter"><i data-n={number} /></span>{line ? cell(html.get(line)!) : <span className="lt-code" />}</span>
  return (
    <Listing kind={view} count={rows.length} from={0} shown={shown.length} all={() => setAll(true)}>
      {shown.map((row, i) => {
        if ("skipped" in row) return <div key={i} className="lt-row lt-skipped">{row.skipped} unchanged lines</div>
        if (Array.isArray(row)) return <div key={i} className="lt-row">{side(row[0], row[0]?.old)}{side(row[1], row[1]?.new)}</div>
        return <div key={i} className="lt-row" data-kind={row.kind}><span className="lt-gutter"><i data-n={row.old} /><i data-n={row.new} /><b>{SIGN[row.kind]}</b></span>{cell(html.get(row)!)}</div>
      })}
    </Listing>
  )
}

const fileStat = (file: DiffFile) => <span className="lt-stat">{file.binary ? "binary" : <><ins>+{file.additions}</ins><del>-{file.deletions}</del></>}</span>

/** One file's hunks. Each hunk header opens that hunk's record. */
export function FileHunks({ file, at, view = "unified" }: { file: DiffFile; at?: string; view?: View }) {
  if (!file.hunks.length) return <p className="lt-quiet">{file.binary ? "A binary file; git shows no lines." : `No changed lines: git reports ${file.oldPath ? `a rename from ${file.oldPath}` : `status ${file.status}`}.`}</p>
  return file.hunks.map((hunk, i) => <Hunk key={i} hunk={hunk} path={file.path} view={view} at={at && `${at}/hunks/${i}`} />)
}

export function Hunk({ hunk, path, at, view = "unified" }: { hunk: string; path: string; at?: string; view?: View }) {
  const { open } = useLt()
  const { header, lines } = useMemo(() => hunkLines(hunk), [hunk])
  return (
    <div className="lt-hunk">
      {at ? <button type="button" className="lt-hunk-header" aria-label={`Source of ${path} ${header}`} onClick={(event) => open(at, event.currentTarget)}>{header}</button> : <div className="lt-hunk-header">{header}</div>}
      <DiffLines lines={lines} view={view} language={languageOf(path)} />
    </div>
  )
}

/** Files as disclosures. A closed one renders no lines, so a large diff costs only what is open. */
export function Files({ files, base, initial, view }: { files: { file: DiffFile; index: number }[]; base: string; initial: number[]; view?: View }) {
  const [open, setOpen] = useState(() => new Set(initial))
  return (
    <div className="lt-files">{files.map(({ file, index }) => (
      <details key={index} open={open.has(index)} onToggle={(event) => {
        const next = new Set(open)
        if (event.currentTarget.open) next.add(index)
        else next.delete(index)
        if (next.size !== open.size) setOpen(next)
      }}>
        <summary><ChevronRight aria-hidden="true" /><FilePath path={file.path} />{fileStat(file)}</summary>
        {open.has(index) && <FileHunks file={file} at={`${base}#/files/${index}`} view={view} />}
      </details>
    ))}</div>
  )
}

export function Diff({ capture: name, file: only, title, view: initial = "unified" }: { capture: string; file?: string; title?: string; view?: View }) {
  const { capture, status } = useSource("Diff", name)
  const [view, setView] = useState(initial)
  if (capture.kind !== "git-diff") fail("Diff", `capture "${capture.id}" is a ${capture.kind}; Diff draws a git-diff`)
  if (initial !== "unified" && initial !== "split") fail("Diff", `view must be unified or split, not "${initial}"`)
  const files = capture.files.map((file, index) => ({ file, index })).filter(({ file }) => only === undefined || file.path === only)
  if (!files.length) fail("Diff", only === undefined ? `the diff "${capture.id}" is empty` : `"${only}" is not a file in the diff "${capture.id}"`)
  const size = files.reduce((sum, { file }) => sum + file.additions + file.deletions, 0)
  const single = only === undefined ? undefined : files[0]!
  return (
    <Figure
      kind="diff" title={title ?? single?.file.path ?? `${files.length} changed files`} path={!title && single !== undefined} source={`lt:${capture.id}`} status={status} wide="table" aside={single && fileStat(single.file)}
      tools={<span className="lt-segments" role="group" aria-label="Diff view">{(["unified", "split"] as const).map((item) => <button key={item} type="button" aria-pressed={view === item} onClick={() => setView(item)}>{item === "split" ? "Split" : "Unified"}</button>)}</span>}
    >
      {single ? <FileHunks file={single.file} at={`lt:${capture.id}#/files/${single.index}`} view={view} /> : <Files files={files} base={`lt:${capture.id}`} initial={size <= 200 ? files.map(({ index }) => index) : []} view={view} />}
    </Figure>
  )
}

export function Code({ capture: name, highlight: hit, title }: { capture: string; highlight?: [number, number]; title?: string }) {
  const { capture, status } = useSource("Code", name)
  if (capture.kind === "git-diff") fail("Code", `capture "${capture.id}" is a git-diff; use <Diff>`)
  if (hit !== undefined && !(Array.isArray(hit) && hit.length === 2 && hit.every(Number.isInteger))) fail("Code", "highlight takes [firstLine, lastLine]")
  const path = capture.kind === "git-blob" ? capture.path : capture.kind === "file" ? capture.sourcePath : undefined
  const rows = textRows(captureText(capture), { first: capture.kind === "git-blob" ? capture.startLine : 1, path, hit })
  if (hit && !rows.some((row) => row.hit)) fail("Code", `highlight lines ${hit.join("-")} are outside capture "${capture.id}"`)
  return <Figure kind="code" title={title ?? capture.label ?? path ?? capture.id} path={!title && !capture.label && path !== undefined} source={`lt:${capture.id}`} status={status} wide="table"><Lines rows={rows} /></Figure>
}

/** What the document leaves out. The build computes the list, so the author cannot forget to mention it. */
export function UndiscussedFiles({ capture: name, title = "Changed files this page does not discuss" }: { capture: string; title?: string }) {
  const { bundle } = useLt()
  const { capture, status } = useSource("UndiscussedFiles", name)
  if (capture.kind !== "git-diff") fail("UndiscussedFiles", `capture "${capture.id}" is a ${capture.kind}, not a git-diff`)
  const missing = new Set(bundle.undiscussedFiles[capture.id])
  const files = capture.files.map((file, index) => ({ file, index })).filter(({ file }) => missing.has(file.path))
  return (
    <Figure kind="undiscussed" title={title} source={`lt:${capture.id}`} status={status} wide="table">
      <p className="lt-quiet">{files.length ? `${files.length} of ${capture.files.length} changed files. Open one to read its diff.` : `None: all ${capture.files.length} changed files are mentioned or shown.`}</p>
      <Files files={files} base={`lt:${capture.id}`} initial={[]} />
    </Figure>
  )
}
