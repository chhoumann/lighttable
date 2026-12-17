import { parseDiffFromFile, preloadHighlighter, registerCustomCSSVariableTheme } from "@pierre/diffs"
import { File, FileDiff, type FileDiffOptions, type FileOptions } from "@pierre/diffs/react"
import { Tabs, TabsList, TabsPanel, TabsTab } from "@ui-sdk/react/tabs"
import { Check, Copy, FileCode2 } from "lucide-react"
import { useEffect, useInsertionEffect, useMemo, useRef, useState, type CSSProperties, type RefObject } from "react"
import { useCopy } from "./behaviors/useCopy"
import type { DataSpecimenItem, HttpMessage, Json, SpecimenTakeaway, SpecimenView, TableRow } from "../types/review"
import { useTheme, type Theme } from "./behaviors/useTheme"
import { useOptionalNav } from "./ReviewContext"
import "./DataSpecimen.css"

/*
  JSON renders through @pierre/diffs: Shiki highlighting, a split diff for a
  before-and-after pair (stacked when the specimen is too narrow for two
  columns), and long values that scroll rather than break mid-word. The
  frame, labels and HTTP lines around it are the kit's own.

  Its colors are the kit's code tokens, which hold 4.5:1 on the code
  background in both themes and follow the theme toggle by themselves; the
  stock Pierre themes fall under that on this background. The theme keys
  are Shiki's CSS-variables scopes: JSON keys are token-keyword, string
  values token-string-expression, numbers and literals token-constant.
*/
const THEME = "lighttable"
let registered = false
function prepareHighlighter() {
  if (typeof document === "undefined" || registered) return
  registered = true
  registerCustomCSSVariableTheme(THEME, {
    foreground: "var(--ink)",
    background: "var(--code-bg)",
    "token-keyword": "var(--code-attr)",
    "token-string": "var(--code-string)",
    "token-string-expression": "var(--code-string)",
    "token-constant": "var(--code-number)",
    "token-punctuation": "var(--code-meta)",
    "token-comment": "var(--code-comment)",
    "token-function": "var(--code-title)",
    "token-parameter": "var(--code-type)",
    "token-link": "var(--accent)",
    "token-inserted": "var(--added)",
    "token-deleted": "var(--removed)",
  })
  void preloadHighlighter({ themes: [THEME], langs: ["json"] })
}

const rows = (count: number) => ({ "--ds-rows": count }) as CSSProperties

function childPath(path: string, key: string | number): string {
  return typeof key === "number" ? `${path}[${key}]` : path ? `${path}.${key}` : key
}

/** The path each line of `JSON.stringify(value, null, 2)` prints; a container's opening and closing lines carry its own path. */
function linePaths(value: Json, path = ""): string[] {
  if (value === null || typeof value !== "object") return [path]
  const entries: [string | number, Json][] = Array.isArray(value) ? value.map((item, index) => [index, item]) : Object.entries(value)
  if (entries.length === 0) return [path]
  return [path, ...entries.flatMap(([key, child]) => linePaths(child, childPath(path, key))), path]
}

function matchesPath(linePath: string, wanted: string): boolean {
  return linePath === wanted || linePath.startsWith(`${wanted}.`) || linePath.startsWith(`${wanted}[`)
}

const SIDES = ["before", "after"]
const MESSAGES = ["request", "response"]
const MESSAGE_PARTS = ["headers", "body"]

/**
 * A takeaway path within one part of a view. Each part takes its own name as
 * an optional prefix, as in `after.status` or `response.body.id`; a path with
 * no prefix applies to every part, and one that names another part matches
 * nothing here.
 */
function within(path: string | null, part: string, parts: readonly string[]): string | null {
  if (path === null) return null
  const named = parts.find((name) => matchesPath(path, name))
  if (!named) return path
  return named === part ? path.slice(part.length + 1) : null
}

/** The first and last line, 1-based, of `JSON.stringify(value, null, 2)` at or under `path`. */
function lineRange(value: Json, path: string | null): { start: number; end: number } | null {
  if (path == null) return null
  const hits = linePaths(value).flatMap((line, index) => (matchesPath(line, path) ? [index + 1] : []))
  return hits.length ? { start: hits[0]!, end: hits[hits.length - 1]! } : null
}

const pretty = (value: Json) => JSON.stringify(value, null, 2)

/** Two columns need about 300px each before JSON keys and values stop fitting; below that the diff stacks. */
const SPLIT_MIN_WIDTH = 600

function useWidth(ref: RefObject<HTMLElement | null>): number {
  const [width, setWidth] = useState(Infinity)
  useEffect(() => {
    const element = ref.current
    if (!element) return
    const observer = new ResizeObserver(([entry]) => setWidth(entry!.contentRect.width))
    observer.observe(element)
    return () => observer.disconnect()
  }, [ref])
  return width
}

/** Options every specimen shares: the kit's palette in the page's theme, no file header or line numbers, and horizontal scrolling for long values. */
function baseOptions(theme: Theme) {
  return { theme: THEME, themeType: theme, disableFileHeader: true, disableLineNumbers: true, overflow: "scroll" } as const
}

const rangeAttr = (range: { start: number; end: number } | null) => (range ? `${range.start}-${range.end}` : undefined)

/** Pierre pads a file's lines by 1ch; the kit's inset (--ds-inset in DataSpecimen.css) lines the code up with the frame's labels and HTTP headers. */
const FILE_CSS = "[data-line] { padding-inline: var(--ds-inset); }"

/** One JSON value, highlighted. `highlight` is a path into it; the lines at and under it are selected. */
function JsonCode({ value, label, highlight }: { value: Json; label?: string; highlight?: string | null }) {
  const [theme] = useTheme()
  const range = useMemo(() => lineRange(value, highlight ?? null), [value, highlight])
  const file = useMemo(() => ({ name: "specimen.json", contents: pretty(value), lang: "json" as const }), [value])
  const options = useMemo<FileOptions<undefined, undefined>>(() => ({ ...baseOptions(theme), unsafeCSS: FILE_CSS }), [theme])
  return (
    <div className="ds-code" data-highlight-lines={rangeAttr(range)}>
      {label && <div className="ds-code-label">{label}</div>}
      <File file={file} options={options} selectedLines={range} className="ds-pierre" style={rows(file.contents.split("\n").length)} />
    </div>
  )
}

/** Before and after as one diff: side by side when there is room, stacked when not. */
function JsonDiff({ before, after, beforeLabel, afterLabel, highlight }: { before: Json; after: Json; beforeLabel: string; afterLabel: string; highlight: string | null }) {
  const [theme] = useTheme()
  const frame = useRef<HTMLDivElement>(null)
  const split = useWidth(frame) >= SPLIT_MIN_WIDTH
  const diff = useMemo(
    () => parseDiffFromFile({ name: "before.json", contents: pretty(before), lang: "json" }, { name: "after.json", contents: pretty(after), lang: "json" }),
    [before, after],
  )
  const options = useMemo<FileDiffOptions<undefined, undefined>>(
    () => ({ ...baseOptions(theme), diffStyle: split ? "split" : "unified", diffIndicators: "bars", lineDiffType: "word", expandUnchanged: true }),
    [theme, split],
  )
  const beforePath = within(highlight, "before", SIDES)
  const afterPath = within(highlight, "after", SIDES)
  const beforeRange = useMemo(() => lineRange(before, beforePath), [before, beforePath])
  const afterRange = useMemo(() => lineRange(after, afterPath), [after, afterPath])
  const selected = afterRange ? { ...afterRange, side: "additions" as const } : beforeRange ? { ...beforeRange, side: "deletions" as const } : null
  return (
    <div className="ds-code" ref={frame} data-layout={split ? "split" : "stacked"} data-highlight-lines={rangeAttr(afterRange ?? beforeRange)}>
      <div className="ds-code-label ds-diff-labels">
        <span data-side="before">{beforeLabel}</span>
        <span data-side="after">{afterLabel}</span>
      </div>
      <FileDiff fileDiff={diff} options={options} selectedLines={selected} className="ds-pierre" style={rows(split ? diff.splitLineCount : diff.unifiedLineCount)} />
    </div>
  )
}

const STATUS_TONE: Record<string, "good" | "warn" | "bad" | undefined> = { "2": "good", "4": "warn", "5": "bad" }

/** A start line in its parts: a request's method and target, or a response's status code and reason. A line in neither shape shows as written. */
function StartLine({ line, role }: { line: string; role: "Request" | "Response" }) {
  const request = role === "Request" ? /^([A-Z]+)\s+(\S+)(?:\s+(HTTP\/\S+))?$/.exec(line) : null
  const response = role === "Response" ? /^(?:(HTTP\/\S+)\s+)?([1-5]\d\d)(?:\s+(.+))?$/.exec(line) : null
  if (request) {
    const [, method, target, protocol] = request
    return (
      <p className="ds-http-line">
        <span className="ds-http-badge">{method}</span>
        <span className="ds-http-target">{target}</span>
        {protocol && <span className="ds-http-protocol">{protocol}</span>}
      </p>
    )
  }
  if (response) {
    const [, protocol, code, reason] = response
    return (
      <p className="ds-http-line">
        {protocol && <span className="ds-http-protocol">{protocol}</span>}
        <span className="ds-http-badge" data-tone={STATUS_TONE[code![0]!]}>
          {reason ? `${code} ${reason}` : code}
        </span>
      </p>
    )
  }
  return (
    <p className="ds-http-line">
      <span className="ds-http-target">{line}</span>
    </p>
  )
}

/** `highlight` is a takeaway path: an optional `request.` or `response.`, then a header by name or a path into the body, each with an optional `headers.` or `body.`. */
function HttpBlock({ message, role, highlight }: { message: HttpMessage; role: "Request" | "Response"; highlight: string | null }) {
  const path = within(highlight, role.toLowerCase(), MESSAGES)
  const header = within(path, "headers", MESSAGE_PARTS)?.toLowerCase()
  return (
    <section className="ds-http-message" aria-label={role}>
      <div className="ds-http-head">
        <span className="ds-http-role">{role}</span>
        <StartLine line={message.line} role={role} />
      </div>
      {message.headers && (
        <dl className="ds-http-headers">
          {Object.entries(message.headers).map(([name, value]) => (
            <div key={name} data-highlight={header === name.toLowerCase() ? "" : undefined}>
              <dt>{name}</dt>
              <dd>{value}</dd>
            </div>
          ))}
        </dl>
      )}
      {message.body !== undefined && <JsonCode value={message.body} highlight={within(path, "body", MESSAGE_PARTS)} />}
    </section>
  )
}

const ROW_LABEL: Record<TableRow["change"], string> = {
  inserted: "Inserted",
  updated: "Updated",
  removed: "Removed",
  unchanged: "Unchanged",
}

const ROW_TONE: Record<TableRow["change"], string> = {
  inserted: "added",
  updated: "modified",
  removed: "removed",
  unchanged: "unchanged",
}

/** Whether a scroller has more to show past its right edge, kept current as it scrolls or resizes. */
function useMoreToRight(scroller: RefObject<HTMLElement | null>): boolean {
  const [more, setMore] = useState(false)
  useEffect(() => {
    const el = scroller.current
    if (!el) return
    const update = () => setMore(el.scrollLeft + el.clientWidth < el.scrollWidth - 1)
    update()
    el.addEventListener("scroll", update, { passive: true })
    const observer = new ResizeObserver(update)
    observer.observe(el)
    return () => {
      el.removeEventListener("scroll", update)
      observer.disconnect()
    }
  }, [scroller])
  return more
}

function TableBlock({ table, columns, rows }: { table: string; columns: string[]; rows: TableRow[] }) {
  const scroller = useRef<HTMLDivElement>(null)
  const more = useMoreToRight(scroller)
  return (
    // A fade on the right edge says more columns wait off screen, so a column cut by the frame reads as scrollable, not sliced.
    <div className="ds-table-frame" data-more-right={more ? "" : undefined}>
      <div ref={scroller} className="ds-table-wrap" tabIndex={0} role="region" aria-label={`${table} rows`}>
        <table className="ds-table">
          <caption>{table}</caption>
          <thead>
            <tr>
              <th scope="col">Row</th>
              {columns.map((column) => (
                <th key={column} scope="col">
                  {column}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.map((row, index) => (
              <tr key={index} data-change={row.change}>
                <td>
                  <span className="lt-status" data-tone={ROW_TONE[row.change]}>
                    {ROW_LABEL[row.change]}
                  </span>
                </td>
                {columns.map((column) => (
                  <td key={column} data-changed={row.changedColumns?.includes(column) ? "" : undefined}>
                    {JSON.stringify(row.cells[column] ?? null)}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  )
}

function ViewBody({ view, highlight }: { view: SpecimenView; highlight: string | null }) {
  switch (view.kind) {
    case "compare":
      return <JsonDiff before={view.before} after={view.after} beforeLabel={view.beforeLabel ?? "Before"} afterLabel={view.afterLabel ?? "After"} highlight={highlight} />
    case "http":
      return (
        <div className="ds-http">
          <HttpBlock message={view.request} role="Request" highlight={highlight} />
          <HttpBlock message={view.response} role="Response" highlight={highlight} />
        </div>
      )
    case "table":
      return <TableBlock table={view.table} columns={view.columns} rows={view.rows} />
    case "json":
      return <JsonCode value={view.value} label={view.label} highlight={highlight} />
    default:
      view satisfies never
      return null
  }
}

function Takeaways({ items, onHover }: { items: SpecimenTakeaway[]; onHover: (path: string | null) => void }) {
  return (
    <ul className="ds-takeaways" aria-label="What the fields mean">
      {items.map((item) => (
        <li key={item.path} onMouseEnter={() => onHover(item.path)} onMouseLeave={() => onHover(null)}>
          <code className="ds-takeaway-path">{item.path}</code>
          <span>{item.text}</span>
        </li>
      ))}
    </ul>
  )
}

const same = (a: string | undefined, b: string | undefined) => (a ?? "").trim().toLowerCase() === (b ?? "").trim().toLowerCase()

/** A before-and-after diff needs two readable columns, so the brief draws a specimen holding one wider than its reading column ([data-wide] in brief.css). */
export const isWideSpecimen = (specimen: DataSpecimenItem) => specimen.scenarios.some((scenario) => scenario.view.kind === "compare")

export interface DataSpecimenProps {
  specimen: DataSpecimenItem
  showHeader?: boolean
}

export function DataSpecimen({ specimen, showHeader = true }: DataSpecimenProps) {
  useInsertionEffect(prepareHighlighter, [])
  const review = useOptionalNav()
  const [scenarioId, setScenarioId] = useState(specimen.scenarios[0]?.id ?? "")
  const [highlight, setHighlight] = useState<string | null>(null)
  const { copied, copy } = useCopy()
  const scenario = specimen.scenarios.find((item) => item.id === scenarioId) ?? specimen.scenarios[0]

  if (!scenario) return null
  const anchors = specimen.anchors ?? []

  const copyData = () => copy(JSON.stringify(scenario.view, null, 2))

  const toolbar = (
    <div className="ds-tools">
      {anchors.length > 0 && review && (
        <button
          type="button"
          className="lt-link-button"
          onClick={(event) => review.openEvidence({ kind: "anchors", title: specimen.title, anchors }, event.currentTarget)}
        >
          <FileCode2 aria-hidden="true" />
          View in code
        </button>
      )}
      <button type="button" className="lt-button" data-variant="ghost" data-icon-only="" onClick={copyData} aria-label={copied ? "Copied" : "Copy data"}>
        {copied ? <Check aria-hidden="true" /> : <Copy aria-hidden="true" />}
      </button>
    </div>
  )

  const single = specimen.scenarios.length === 1
  // A payload block names its one scenario after the specimen; saying it twice says nothing.
  const scenarioLabel = showHeader && same(scenario.label, specimen.title) ? null : scenario.label

  return (
    <figure className="ds" data-specimen={specimen.id}>
      {showHeader && (
        <header className="ds-head">
          <div className="ds-head-text">
            <figcaption className="ds-title">{specimen.title}</figcaption>
            {specimen.summary && !same(specimen.summary, specimen.title) && <p className="ds-summary">{specimen.summary}</p>}
          </div>
          {single && toolbar}
        </header>
      )}
      {specimen.scenarios.length > 1 ? (
        <Tabs value={scenario.id} onValueChange={(value) => value && setScenarioId(value)} className="ds-tabs">
          <div className="ds-bar">
            <TabsList aria-label="Scenarios">
              {specimen.scenarios.map((item) => (
                <TabsTab key={item.id} value={item.id}>
                  {item.label}
                </TabsTab>
              ))}
            </TabsList>
            {toolbar}
          </div>
          {specimen.scenarios.map((item) => (
            <TabsPanel key={item.id} value={item.id} className="ds-panel">
              {item.note && <p className="ds-note">{item.note}</p>}
              <ViewBody view={item.view} highlight={highlight} />
            </TabsPanel>
          ))}
        </Tabs>
      ) : (
        <div className="ds-panel">
          {showHeader ? (
            scenarioLabel && <p className="ds-scenario">{scenarioLabel}</p>
          ) : (
            <div className="ds-bar ds-bar--single">
              <span className="ds-scenario">{scenarioLabel}</span>
              {toolbar}
            </div>
          )}
          {scenario.note && <p className="ds-note">{scenario.note}</p>}
          <ViewBody view={scenario.view} highlight={highlight} />
        </div>
      )}
      {specimen.takeaways && specimen.takeaways.length > 0 && <Takeaways items={specimen.takeaways} onHover={setHighlight} />}
      {specimen.provenance && <p className="ds-provenance">{specimen.provenance}</p>}
    </figure>
  )
}
