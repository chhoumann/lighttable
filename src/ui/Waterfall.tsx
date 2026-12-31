import { useState } from "react"
import type { Json } from "../model.ts"
import { Figure, fail, rowsOf, useLt, useSource } from "./context"
import { colorsFor, ticks } from "./scale"

export interface Toggle {
  label: string
  /** The span field an assumption turns on, and the value it stands for. */
  field: string
  value: Json
  /** Whether matching spans start included (default yes). */
  on?: boolean
}

interface Span {
  id: string
  name: string
  service: string
  startMs: number
  durationMs: number
  status?: string
  matchKind?: string
  detail?: string
}

const HEURISTIC: Toggle = { label: "Include heuristic time-matched logs", field: "matchKind", value: "heuristic" }
const time = (ms: number) => (Math.abs(ms) >= 1000 ? `${(ms / 1000).toLocaleString("en-US", { maximumFractionDigits: 2 })} s` : `${ms.toLocaleString("en-US", { maximumFractionDigits: 1 })} ms`)
const isError = (span: Span) => /^(?:error|fail|failed|5\d\d)$/i.test(span.status ?? "")

/** Spans on one time axis. A toggle removes the spans that rest on one assumption, and every total follows. */
export function Waterfall({ capture: name, title, toggles, pointer }: { capture: string; title?: string; toggles?: Toggle[]; pointer?: string }) {
  const { open } = useLt()
  const { capture, status } = useSource("Waterfall", name)
  const { rows, at } = rowsOf("Waterfall", capture, "spans", pointer)
  const spans = rows.map((row, index) => {
    if (typeof row.name !== "string" || ![row.startMs, row.durationMs].every(Number.isFinite) || Number(row.durationMs) < 0) fail("Waterfall", `span ${index} of "${capture.id}" needs a name, startMs and a durationMs of 0 or more`)
    return { row, index, span: { service: "", ...row, id: String(row.id ?? index) } as unknown as Span }
  }).sort((a, b) => a.span.startMs - b.span.startMs)
  const assumptions = toggles ?? (spans.some(({ span }) => span.matchKind === "heuristic") ? [HEURISTIC] : [])
  if (!Array.isArray(assumptions) || assumptions.some((item) => typeof item?.label !== "string" || typeof item.field !== "string")) fail("Waterfall", "toggles must be a list of { label, field, value, on? }")
  const [off, setOff] = useState(() => new Set(assumptions.flatMap((item, i) => (item.on === false ? [i] : []))))
  const rests = (row: Record<string, Json>, item: Toggle) => row[item.field] === item.value
  const hidden = new Set(spans.flatMap(({ row, index }) => (assumptions.some((item, i) => off.has(i) && rests(row, item)) ? [index] : [])))
  const visible = spans.filter(({ index }) => !hidden.has(index))

  // The axis keeps every span's extent, so a toggle moves no bar the reader is comparing.
  const start = Math.min(0, ...spans.map(({ span }) => span.startMs))
  const end = Math.max(start + 1, ...spans.map(({ span }) => span.startMs + span.durationMs))
  const x = (ms: number) => ((ms - start) / (end - start)) * 100
  const marks = ticks(start, end, 4).filter((mark) => mark <= end)
  const color = colorsFor(spans.map(({ span }) => span.service))
  const wall = visible.length ? Math.max(...visible.map(({ span }) => span.startMs + span.durationMs)) - Math.min(...visible.map(({ span }) => span.startMs)) : 0
  const services = new Set(visible.map(({ span }) => span.service).filter(Boolean)).size
  const errors = visible.filter(({ span }) => isError(span)).length
  const guessed = visible.filter(({ span }) => span.matchKind === "heuristic").length

  return (
    <Figure
      kind="waterfall" title={title ?? capture.label ?? "Trace"} source={`lt:${capture.id}`} status={status} wide="table"
      tools={assumptions.length > 0 && <div className="lt-toggles">{assumptions.map((item, i) => (
        <label key={item.label}>
          <input type="checkbox" role="switch" checked={!off.has(i)} onChange={() => setOff((now) => new Set(now.has(i) ? [...now].filter((other) => other !== i) : [...now, i]))} />
          {item.label} <span className="lt-muted">({spans.filter(({ row }) => rests(row, item)).length})</span>
        </label>
      ))}</div>}
    >
      <div className="lt-panel">
      <dl className="lt-stats" aria-live="polite">
        <div><dt>Spans</dt><dd data-stat="spans">{visible.length}{visible.length < spans.length && <small> of {spans.length}</small>}</dd></div>
        <div><dt>First to last</dt><dd data-stat="wall">{time(wall)}</dd></div>
        {services > 0 && <div><dt>Services</dt><dd>{services}</dd></div>}
        <div><dt>Errors</dt><dd data-stat="errors">{errors}</dd></div>
        {guessed > 0 && <div><dt>Matched by time only</dt><dd>{guessed}</dd></div>}
      </dl>
      <div className="lt-waterfall">
        <div className="lt-axis" aria-hidden="true">{marks.map((mark) => <span key={mark} style={{ left: `${x(mark)}%` }}>{time(mark)}</span>)}</div>
        <ol>
          {/* A span an assumption removes folds away in place, so the reader sees which ones rested on it. */}
          {spans.map(({ span, index }) => (
            <li key={index} data-off={hidden.has(index) || undefined} inert={hidden.has(index)}>
              <button type="button" className="lt-span" data-span={span.id} data-match={span.matchKind} data-error={isError(span) || undefined} title={span.detail} onClick={(event) => open(`lt:${capture.id}#${at}/${index}`, event.currentTarget)}>
                <span className="lt-span-name">{span.name}{span.service && <small><i style={{ background: color(span.service) }} />{span.service}</small>}</span>
                <span className="lt-track">
                  {marks.map((mark) => <i key={mark} className="lt-grid" style={{ left: `${x(mark)}%` }} />)}
                  <span className="lt-bar" style={{ left: `${x(span.startMs)}%`, width: `${x(span.startMs + span.durationMs) - x(span.startMs)}%`, "--bar": color(span.service) } as React.CSSProperties} />
                </span>
                <span className="lt-span-time">{isError(span) && <b>{span.status} </b>}{time(span.durationMs)}</span>
              </button>
            </li>
          ))}
        </ol>
      </div>
      </div>
      {spans.some(({ span }) => span.matchKind === "heuristic") && <p className="lt-quiet"><i className="lt-hatch" /> A striped bar was matched to this trace by time, not by an id.</p>}
    </Figure>
  )
}
