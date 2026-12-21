import { Map as MapIcon, X } from "lucide-react"
import { useEffect, useId, useRef, useState, type ReactNode } from "react"
import type { MapProjection } from "../../types/map"
import type { ArchitectureEdge } from "../../types/review"
import { EdgeFacts, EdgeTip, type Rect } from "../architecture/EdgeTip"
import { countOf, formatCount } from "../Typography"
import { afterLayout, reveal } from "./reveal"
import type { Jump } from "./RepoMap"

/** Cell fills step with a reference's files, as a share of the most any one reference has; four steps stay apart in both themes. */
const STEPS = 4

/**
 * Every dependency between modules as a cell: rows depend on columns, in the
 * map's order, entry points first and foundations last. Above the diagonal a
 * reference points down the layers, shaded by how many files make it; below,
 * it points back up: a cycle's break edge in red, or a type-only import.
 * Hover crosses the cell's row and column and shows its facts; a click opens
 * them beside the matrix with a way to see the edge on the map.
 */
export function DependencyMatrix({
  data,
  typeOnly,
  implied,
  showImplied,
  onShowImpliedChange,
  focus,
  explainEdge,
  onJump,
}: {
  data: MapProjection
  typeOnly: ReadonlySet<string>
  implied: ReadonlySet<string>
  showImplied: boolean
  onShowImpliedChange: (show: boolean) => void
  focus: string[] | undefined
  /** What the tip and inspector add about an edge, such as an annotation. */
  explainEdge?: (id: string) => ReactNode
  onJump: (jump: Jump) => void
}) {
  const uid = useId().replace(/:/g, "")
  const { order } = data.matrix
  const label = (id: string) => data.graph.nodes.find((node) => node.id === id)?.label ?? id
  // Keyed by source, then target, so no module id can make two cells read the same key.
  const edges = new Map<string, Map<string, ArchitectureEdge>>()
  for (const edge of data.graph.edges) edges.set(edge.source, (edges.get(edge.source) ?? new Map()).set(edge.target, edge))
  const most = Math.max(1, ...data.graph.edges.map((edge) => edge.fileCount ?? 1))
  const cycleEdges = new Set(data.checks.cycles.runtime.flatMap((cycle) => cycle.edges))
  const lit = focus?.length ? new Set(focus) : null
  const [hover, setHover] = useState<{ edge: ArchitectureEdge; row: number; col: number; anchor: Rect; avoid: Rect[] }>()
  const [cross, setCross] = useState<{ row: number; col: number }>()
  const [open, setOpen] = useState<string>()
  const opened = data.graph.edges.find((edge) => edge.id === open)
  const inspector = useRef<HTMLElement>(null)
  // An inspector opens beside the matrix, or on a phone under it, screens down: it comes into view with the keyboard on it.
  useEffect(() => {
    if (open) return afterLayout(() => inspector.current && reveal(inspector.current, inspector.current))
  }, [open])
  const tipId = `${uid}-tip`

  const hoverCell = (edge: ArchitectureEdge | undefined, row: number, col: number, el: HTMLElement) => {
    setCross({ row, col })
    if (!edge) return setHover(undefined)
    const table = el.closest("table")!
    const heads = [table.querySelector(`[data-matrix-row="${row}"] th`), table.querySelector(`thead [data-matrix-col="${col}"]`)].flatMap((head) => (head ? [head.getBoundingClientRect()] : []))
    setHover({ edge, row, col, anchor: el.getBoundingClientRect(), avoid: heads })
  }
  const leave = () => {
    setCross(undefined)
    setHover(undefined)
  }
  // Below the diagonal a runtime reference can only close a cycle: the order puts every other one above it.
  const tone = (edge: ArchitectureEdge, row: number, col: number) => (row > col ? (typeOnly.has(edge.id) ? "type-back" : "cycle") : typeOnly.has(edge.id) ? "type" : "forward")
  // A tip points at where its cell was; any scroll moves the cell, so the tip goes until the next hover.
  const hovering = Boolean(hover)
  useEffect(() => {
    if (!hovering) return
    // Escape puts a tip away, as it does on the map.
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") leave()
    }
    window.addEventListener("scroll", leave, { capture: true, passive: true })
    window.addEventListener("keydown", onKey)
    return () => {
      window.removeEventListener("scroll", leave, { capture: true })
      window.removeEventListener("keydown", onKey)
    }
  }, [hovering])

  return (
    <div className="dsm" data-matrix="" data-open={opened ? "" : undefined}>
      <div className="dsm-bar">
        {implied.size > 0 && (
          <button type="button" className="am-toggle" aria-pressed={showImplied} onClick={() => onShowImpliedChange(!showImplied)} data-implied-toggle="">
            <span className="am-key-implied" aria-hidden="true" />
            Implied refs
            <span className="am-toggle-count">{formatCount(implied.size)}</span>
          </button>
        )}
        <ul className="am-key dsm-key" aria-label="Legend">
          <li>
            <span className="dsm-swatch" data-tone="forward" aria-hidden="true" />
            Depends on, by files
          </li>
          {cycleEdges.size > 0 && (
            <li>
              <span className="dsm-swatch" data-tone="cycle" aria-hidden="true" />
              Back up a runtime cycle
            </li>
          )}
          {typeOnly.size > 0 && (
            <li>
              <span className="dsm-swatch" data-tone="type" aria-hidden="true" />
              Type-only
            </li>
          )}
        </ul>
      </div>
      <div className="dsm-body">
        <div className="dsm-scroll" onPointerLeave={leave} tabIndex={0} role="region" aria-label="Dependency matrix">
          <table className="dsm-table" aria-label="Dependency matrix: each row depends on the columns it has a count in">
            <thead>
              <tr>
                <th className="dsm-corner" scope="col">
                  <span className="lt-visually-hidden">Module</span>
                </th>
                {order.map((id, col) => (
                  <th key={id} scope="col" data-matrix-col={col} data-cross={cross?.col === col ? "" : undefined} data-dimmed={lit && !lit.has(id) ? "" : undefined} title={label(id)}>
                    <span aria-hidden="true">{col + 1}</span>
                    <span className="lt-visually-hidden">{label(id)}</span>
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {order.map((rowId, row) => (
                <tr key={rowId} data-matrix-row={row}>
                  <th scope="row" data-cross={cross?.row === row ? "" : undefined} data-dimmed={lit && !lit.has(rowId) ? "" : undefined} data-foundation={data.graph.nodes.find((node) => node.id === rowId)?.foundation ? "" : undefined}>
                    <span className="dsm-index">{row + 1}</span>
                    <span className="dsm-name" title={label(rowId)}>
                      {label(rowId)}
                    </span>
                  </th>
                  {order.map((colId, col) => {
                    const edge = edges.get(rowId)?.get(colId)
                    const crossed = cross !== undefined && (cross.row === row || cross.col === col)
                    const dimmed = lit && !lit.has(rowId) && !lit.has(colId)
                    if (!edge)
                      return (
                        <td
                          key={colId}
                          className="dsm-cell"
                          data-diagonal={row === col ? "" : undefined}
                          data-cross={crossed ? "" : undefined}
                          data-dimmed={dimmed ? "" : undefined}
                          onPointerEnter={(event) => hoverCell(undefined, row, col, event.currentTarget)}
                        />
                      )
                    const step = Math.min(STEPS, Math.ceil(((edge.fileCount ?? 1) / most) * STEPS))
                    return (
                      <td key={colId} className="dsm-cell" data-cross={crossed ? "" : undefined} data-dimmed={dimmed ? "" : undefined}>
                        <button
                          type="button"
                          className="dsm-ref"
                          data-matrix-edge={edge.id}
                          data-tone={tone(edge, row, col)}
                          data-step={step}
                          data-implied={implied.has(edge.id) ? "" : undefined}
                          data-quiet={implied.has(edge.id) && !showImplied ? "" : undefined}
                          aria-pressed={open === edge.id}
                          aria-label={`${label(rowId)} depends on ${label(colId)}, ${countOf(edge.fileCount ?? 0, "file")}`}
                          aria-describedby={hover?.edge.id === edge.id ? tipId : undefined}
                          onPointerEnter={(event) => event.pointerType !== "touch" && hoverCell(edge, row, col, event.currentTarget)}
                          onFocus={(event) => event.currentTarget.matches(":focus-visible") && hoverCell(edge, row, col, event.currentTarget)}
                          onBlur={leave}
                          onClick={() => setOpen(open === edge.id ? undefined : edge.id)}
                        >
                          {formatCount(edge.fileCount ?? 0)}
                        </button>
                      </td>
                    )
                  })}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        {opened && (
          <aside ref={inspector} className="dsm-inspector" aria-label="Inspector" data-inspector="" tabIndex={-1}>
            <button type="button" className="lt-button dsm-inspector-close" data-variant="ghost" data-icon-only="" onClick={() => setOpen(undefined)} aria-label="Close inspector">
              <X aria-hidden="true" />
            </button>
            <div className="am-inspector-body dsm-facts">
              <EdgeFacts edge={opened} from={label(opened.source)} to={label(opened.target)} via={via(data, opened.id, label)} note={explainEdge?.(opened.id)} every />
            </div>
            <div className="dsm-inspector-actions">
              <button type="button" className="lt-button" data-show-on-map="" onClick={() => onJump({ tab: "map", select: opened.id })}>
                <MapIcon aria-hidden="true" />
                Show on Map
              </button>
            </div>
          </aside>
        )}
      </div>
      {hover && (
        <EdgeTip
          id={tipId}
          edge={hover.edge}
          from={label(hover.edge.source)}
          to={label(hover.edge.target)}
          via={via(data, hover.edge.id, label)}
          note={explainEdge?.(hover.edge.id)}
          anchor={hover.anchor}
          avoid={hover.avoid}
        />
      )}
    </div>
  )
}

/** The modules an implied reference's path runs through, by label. */
function via(data: MapProjection, edge: string, label: (id: string) => string): string[] | undefined {
  return data.checks.redundant.find((item) => item.edge === edge)?.via.map(label)
}
