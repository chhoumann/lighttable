import { Tabs, TabsList, TabsPanel, TabsTab } from "@ui-sdk/react/tabs"
import { Check, Copy, FileCode2 } from "lucide-react"
import { useEffect, useMemo, useState } from "react"
import type { DataSpecimenItem, HttpMessage, Json, SpecimenTakeaway, SpecimenView, TableRow } from "../types/review"
import { FeedbackNotePin } from "./FeedbackNotePin"
import { useOptionalReview } from "./ReviewContext"
import "./DataSpecimen.css"

type Change = "added" | "removed" | "changed"

interface JsonLine {
  path: string
  depth: number
  key?: string
  /** A scalar value, or the bracket that opens or closes a container. */
  value: { kind: "scalar"; json: string; type: "string" | "number" | "boolean" | "null" } | { kind: "open" | "close"; bracket: string }
  comma: boolean
}

function childPath(path: string, key: string | number): string {
  return typeof key === "number" ? `${path}[${key}]` : path ? `${path}.${key}` : key
}

function jsonLines(value: Json, path = "", depth = 0, key?: string, comma = false): JsonLine[] {
  if (value !== null && typeof value === "object") {
    const entries: [string | number, Json][] = Array.isArray(value) ? value.map((item, index) => [index, item]) : Object.entries(value)
    const [open, close] = Array.isArray(value) ? ["[", "]"] : ["{", "}"]
    if (entries.length === 0) return [{ path, depth, key, value: { kind: "scalar", json: open + close, type: "null" }, comma }]
    return [
      { path, depth, key, value: { kind: "open", bracket: open }, comma: false },
      ...entries.flatMap(([childKey, child], index) =>
        jsonLines(child, childPath(path, childKey), depth + 1, typeof childKey === "string" ? childKey : undefined, index < entries.length - 1),
      ),
      { path, depth, value: { kind: "close", bracket: close }, comma },
    ]
  }
  const type = value === null ? "null" : typeof value === "string" ? "string" : typeof value === "number" ? "number" : "boolean"
  return [{ path, depth, key, value: { kind: "scalar", json: JSON.stringify(value), type }, comma }]
}

function leaves(value: Json, path = "", into = new Map<string, string>()): Map<string, string> {
  if (value !== null && typeof value === "object") {
    into.set(path, Array.isArray(value) ? "[]" : "{}")
    if (Array.isArray(value)) value.forEach((item, index) => leaves(item, childPath(path, index), into))
    else for (const [key, child] of Object.entries(value)) leaves(child, childPath(path, key), into)
  } else {
    into.set(path, JSON.stringify(value))
  }
  return into
}

function changesBetween(before: Json, after: Json): { before: Map<string, Change>; after: Map<string, Change> } {
  const a = leaves(before)
  const b = leaves(after)
  const beforeChanges = new Map<string, Change>()
  const afterChanges = new Map<string, Change>()
  for (const [path, value] of a) {
    if (!b.has(path)) beforeChanges.set(path, "removed")
    else if (b.get(path) !== value) {
      beforeChanges.set(path, "changed")
      afterChanges.set(path, "changed")
    }
  }
  for (const path of b.keys()) if (!a.has(path)) afterChanges.set(path, "added")
  return { before: beforeChanges, after: afterChanges }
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

function JsonBlock({
  value,
  label,
  side,
  changes,
  highlight,
}: {
  value: Json
  label?: string
  side?: "before" | "after"
  changes?: Map<string, Change>
  /** A path into `value`; the lines at and under it are highlighted. */
  highlight?: string | null
}) {
  const lines = useMemo(() => jsonLines(value), [value])
  return (
    <div className="ds-json" data-side={side}>
      {label && <div className="ds-json-label">{label}</div>}
      <div className="ds-json-scroll" tabIndex={0} role="region" aria-label={label ?? "JSON"}>
        <div className="ds-json-lines">
          {lines.map((line, index) => {
            const change = changes && [...changes].find(([path]) => matchesPath(line.path, path))?.[1]
            return (
              <div
                key={index}
                className="ds-json-line"
                data-change={change}
                data-highlight={highlight != null && matchesPath(line.path, highlight) ? "" : undefined}
                style={{ paddingLeft: 28 + line.depth * 16 }}
              >
                {line.key !== undefined && (
                  <>
                    <span className="ds-key">"{line.key}"</span>
                    <span className="ds-punct">: </span>
                  </>
                )}
                {line.value.kind === "scalar" ? (
                  <span className="ds-scalar" data-type={line.value.type}>
                    {line.value.json}
                  </span>
                ) : (
                  <span className="ds-punct">{line.value.bracket}</span>
                )}
                {line.comma && <span className="ds-punct">,</span>}
              </div>
            )
          })}
        </div>
      </div>
    </div>
  )
}

function statusTone(line: string): "good" | "bad" | undefined {
  const status = /\b([1-5]\d\d)\b/.exec(line)?.[1]
  if (!status) return undefined
  return status.startsWith("2") || status.startsWith("3") ? "good" : status.startsWith("4") || status.startsWith("5") ? "bad" : undefined
}

/** `highlight` is a takeaway path: an optional `request.` or `response.`, then a header by name or a path into the body, each with an optional `headers.` or `body.`. */
function HttpBlock({ message, role, highlight }: { message: HttpMessage; role: "Request" | "Response"; highlight: string | null }) {
  const path = within(highlight, role.toLowerCase(), MESSAGES)
  const header = within(path, "headers", MESSAGE_PARTS)?.toLowerCase()
  return (
    <div className="ds-http">
      <div className="ds-http-role">{role}</div>
      <div className="ds-http-line" data-tone={role === "Response" ? statusTone(message.line) : undefined}>
        {message.line}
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
      {message.body !== undefined && <JsonBlock value={message.body} highlight={within(path, "body", MESSAGE_PARTS)} />}
    </div>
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

function TableBlock({ table, columns, rows }: { table: string; columns: string[]; rows: TableRow[] }) {
  return (
    <div className="ds-table-wrap" tabIndex={0} role="region" aria-label={`${table} rows`}>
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
  )
}

function ViewBody({ view, highlight }: { view: SpecimenView; highlight: string | null }) {
  const changes = useMemo(() => (view.kind === "compare" ? changesBetween(view.before, view.after) : null), [view])
  switch (view.kind) {
    case "compare":
      return (
        <div className="ds-compare">
          <JsonBlock value={view.before} label={view.beforeLabel ?? "Before"} side="before" changes={changes?.before} highlight={within(highlight, "before", SIDES)} />
          <JsonBlock value={view.after} label={view.afterLabel ?? "After"} side="after" changes={changes?.after} highlight={within(highlight, "after", SIDES)} />
        </div>
      )
    case "http":
      return (
        <div className="ds-compare">
          <HttpBlock message={view.request} role="Request" highlight={highlight} />
          <HttpBlock message={view.response} role="Response" highlight={highlight} />
        </div>
      )
    case "table":
      return <TableBlock table={view.table} columns={view.columns} rows={view.rows} />
    case "json":
      return <JsonBlock value={view.value} label={view.label} highlight={highlight} />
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

export interface DataSpecimenProps {
  specimen: DataSpecimenItem
  showHeader?: boolean
}

export function DataSpecimen({ specimen, showHeader = true }: DataSpecimenProps) {
  const review = useOptionalReview()
  const [scenarioId, setScenarioId] = useState(specimen.scenarios[0]?.id ?? "")
  const [highlight, setHighlight] = useState<string | null>(null)
  const [copied, setCopied] = useState(false)
  const scenario = specimen.scenarios.find((item) => item.id === scenarioId) ?? specimen.scenarios[0]

  useEffect(() => {
    if (!copied) return
    const timer = setTimeout(() => setCopied(false), 1400)
    return () => clearTimeout(timer)
  }, [copied])

  if (!scenario) return null
  const anchors = specimen.anchors ?? []

  const copy = async () => {
    await navigator.clipboard.writeText(JSON.stringify(scenario.view, null, 2))
    setCopied(true)
  }

  const toolbar = (
    <div className="ds-tools">
      {anchors.length > 0 && review && (
        <button
          type="button"
          className="lt-link-button"
          onClick={() => review.openEvidence({ kind: "anchors", title: specimen.title, anchors })}
        >
          <FileCode2 aria-hidden="true" />
          View in code
        </button>
      )}
      <FeedbackNotePin
        iconOnly
        target={{
          targetKey: `specimen:${specimen.id}`,
          kind: "specimen",
          label: `Specimen: ${specimen.title}`,
          subsystemId: specimen.subsystemId,
          itemId: specimen.id,
          anchor: anchors[0],
          routePath: specimen.subsystemId ? `subsystem/${specimen.subsystemId}` : undefined,
        }}
      />
      <button type="button" className="lt-button" data-variant="ghost" data-icon-only="" onClick={copy} aria-label={copied ? "Copied" : "Copy data"}>
        {copied ? <Check aria-hidden="true" /> : <Copy aria-hidden="true" />}
      </button>
    </div>
  )

  return (
    <figure className="ds" data-specimen={specimen.id}>
      {showHeader && (
        <header className="ds-head">
          <figcaption className="ds-title">{specimen.title}</figcaption>
          {specimen.summary && <p className="ds-summary">{specimen.summary}</p>}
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
          <div className="ds-bar ds-bar--single">
            <span className="ds-scenario">{scenario.label}</span>
            {toolbar}
          </div>
          {scenario.note && <p className="ds-note">{scenario.note}</p>}
          <ViewBody view={scenario.view} highlight={highlight} />
        </div>
      )}
      {specimen.takeaways && specimen.takeaways.length > 0 && <Takeaways items={specimen.takeaways} onHover={setHighlight} />}
      {specimen.provenance && <p className="ds-provenance">{specimen.provenance}</p>}
    </figure>
  )
}
