import { SegmentedControl, SegmentedControlIndicator, SegmentedControlItem } from "@ui-sdk/react/segmented-control"
import { ArrowRight, Database, FileCode2, PanelRight, X } from "lucide-react"
import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type FocusEvent, type MouseEvent, type PointerEvent, type ReactNode } from "react"
import type { ArchitectureEdge, ArchitectureGraph, ArchitectureNode, ChangeStatus } from "../types/review"
import { EdgeTip, type Rect } from "./architecture/EdgeTip"
import { foundationIds, impliedEdges, massOf, neighborhood, structureOf, type Mass, type Witness } from "./architecture/graph"
import { boundsOf, crossedBoxes, inside, intersects, measureLabel, pointsOn, routeEdges, type Box } from "./canvas/geometry"
import { PanZoomCanvas, type PanZoomCanvasHandle } from "./canvas/PanZoomCanvas"
import { useFontsReady } from "./canvas/useFontsReady"
import { ltAnchor } from "./anchors"
import { NodeDiff } from "./NodeDiff"
import { ProjectionSource } from "./ProjectionEvidence"
import { useOptionalPacket, useOptionalNav } from "./ReviewContext"
import { countOf, formatCount, StatusMark, STATUS_LABEL } from "./Typography"
import "./ArchitectureMap.css"

export type ArchitectureMode = "diff" | "after" | "before"

const MODES: { value: ArchitectureMode; label: string; revision: string }[] = [
  { value: "diff", label: "Before → After", revision: "Diff" },
  { value: "after", label: "After PR", revision: "Head" },
  { value: "before", label: "Before PR", revision: "Base" },
]

export type ArchitectureScope = "context" | "changed"

const SCOPES: { value: ArchitectureScope; label: string }[] = [
  { value: "context", label: "In context" },
  { value: "changed", label: "Changed only" },
]

/** Which statuses exist in each picture of the system. */
const VISIBLE: Record<ArchitectureMode, ReadonlySet<ChangeStatus>> = {
  diff: new Set(["unchanged", "modified", "added", "removed"]),
  after: new Set(["unchanged", "modified", "added"]),
  before: new Set(["unchanged", "modified", "removed"]),
}

/** Foundation hubs past the validated key colors share one neutral key; their pills name them. */
const HUB_KEYS = 3
/** Step badges a node or hub shows: the latest two, the active one among them, which with a count of the rest fit beside a phone's hub name. */
const BADGES_SHOWN = 2

const BAND_TOP = 44
/** The Details button a mapped node carries in its footer, in canvas units. */
const DETAILS_WIDTH = 76
const DETAILS_HEIGHT = 24
const BAND_BOTTOM = 28
/** A press that moves less than a native drag's threshold is a tap, not a pan. */
const TAP_PX = 4
/** A band label's box in canvas units: one line of its 12px type and 2px padding above and below. */
const BAND_LABEL_HEIGHT = 20

let bandContext: CanvasRenderingContext2D | null | undefined

/** A band label's width in canvas units, measured in its own type: 12px sans, 4px padding a side. */
function measureBandLabel(text: string): number {
  if (bandContext === undefined) bandContext = document.createElement("canvas").getContext("2d")
  if (!bandContext) return text.length * 6.6 + 8
  bandContext.font = `450 12px ${getComputedStyle(document.documentElement).getPropertyValue("--font-sans")}`
  return Math.ceil(bandContext.measureText(text).width + 8)
}

export interface ArchitectureMapProps {
  graph: ArchitectureGraph
  /**
   * `"snapshot"` draws one picture of a system rather than a change: no
   * Before/After switch, no status marks or diff counts, no edge labels on
   * the canvas (a tip and the inspector still show them), and each module's
   * files and lines in its footer. "comparison" keeps the repository layout
   * and adds revision controls and status marks.
   */
  variant?: "diff" | "snapshot" | "comparison"
  /** Whether implied references draw. Pass it with onShowImpliedChange to control the switch, e.g. to share it with another view. */
  showImplied?: boolean
  onShowImpliedChange?: (show: boolean) => void
  /** Edge ids whose every import is type-only: drawn in a finer dash, keyed in the legend, and left out of the cycle and chain checks. */
  typeOnly?: ReadonlySet<string>
  /** A node or edge id. Pass it with onSelect to control the selection, e.g. from the route. */
  selectedId?: string
  onSelect?: (id: string | undefined) => void
  defaultMode?: ArchitectureMode
  /** Sized for the reading column, with no scope switch or structure checks, e.g. in a walkthrough block. */
  inline?: boolean
  /** Node ids to keep lit while nothing is selected. */
  focus?: string[]
  /** Cap the canvas height in px (default 900, or 760 inline, where four layers still show their 12px paths at 8px or more). */
  height?: number
  /** The least canvas height in px, so a map in a full-window view fills it (default 420, or 280 inline). */
  minHeight?: number
  /** More the inspector shows about a node, and the inspector and tip about an edge, such as what an author wrote about it. */
  explain?: { node?: (id: string) => ReactNode; edge?: (id: string) => ReactNode }
  /** A walk through the map, drawn over the layout without moving it. */
  trace?: TraceOverlay
}

/** The steps of a walk so far, the last one active: the node each reaches, and the edge it arrives along when it has one. */
export interface TraceOverlay {
  steps: { nodeId: string; edge?: string }[]
}

interface Layout {
  boxes: Map<string, Box>
  bands: { id: string; label: string; y: number; h: number }[]
  width: number
}

const MIN_COL_GAP = 164
/** Without edge labels a gap between columns needs only room for a detour from each side: two of geometry's 56-unit swings. */
const SNAPSHOT_COL_GAP = 112
/** A snapshot's card holds a name, its mass and its counts, and its rows need only room for a curve to turn in. */
const SNAPSHOT_NODE_HEIGHT = 78
const SNAPSHOT_ROW_GAP = 40
const SNAPSHOT_LAYER_GAP = 64
const MIN_ROW_GAP = 112
/** A snapshot never shrinks its 15px module names below 12px, the kit's smallest text; past that the frame grows and the map wraps. */
const SNAPSHOT_MIN_ZOOM = 0.8

/**
 * Places each layer's nodes in a row of columns, at the author's x when
 * given. When the columns are wider than `maxWidth` canvas units, a layer
 * wraps its columns into rows inside its band, so a narrow frame shows the
 * map whole instead of cutting it off at the edge. A snapshot draws no bands.
 * `centered` puts every row on one axis instead of in columns from the left.
 */
function layoutGraph(graph: ArchitectureGraph, nodes: readonly ArchitectureNode[], maxWidth = Infinity, snapshot = false, centered = false): Layout {
  const colGap = snapshot ? SNAPSHOT_COL_GAP : MIN_COL_GAP
  const nodeWidth = Math.min(graph.layout?.nodeWidth ?? 284, 300)
  const nodeHeight = Math.min(graph.layout?.nodeHeight ?? 136, 146)

  // Spread explicit x columns cleanly if adjacent nodes would leave too little room for edge labels.
  const rawXs = [...new Set(nodes.map((n) => n.position?.x).filter((x): x is number => x !== undefined))].sort((a, b) => a - b)
  const mappedX = new Map<number, number>()
  let cursorX = rawXs[0] ?? 40
  for (let i = 0; i < rawXs.length; i++) {
    const x = rawXs[i]!
    if (i === 0) {
      mappedX.set(x, x)
      cursorX = x
    } else {
      const prevRaw = rawXs[i - 1]!
      const desired = Math.max(cursorX + nodeWidth + colGap, cursorX + (x - prevRaw))
      mappedX.set(x, desired)
      cursorX = desired
    }
  }
  const columnX = (node: ArchitectureNode, index: number) => (node.position ? (mappedX.get(node.position.x) ?? node.position.x) : 40 + index * (nodeWidth + colGap))

  const xs = graph.layers.flatMap((layer) => nodes.filter((node) => node.layer === layer.id).map(columnX))
  const wide = Math.max(...xs) + nodeWidth + 48 > maxWidth
  const columns = wide ? [...new Set(xs)].sort((a, b) => a - b) : []
  const fits = columns.filter((x) => x + nodeWidth + 48 <= maxWidth).length || 1
  const stacked = wide && fits === 1
  const boxW = stacked ? Math.min(nodeWidth, 256) : nodeWidth
  const boxH = snapshot ? SNAPSHOT_NODE_HEIGHT : stacked ? Math.min(nodeHeight, 118) : nodeHeight
  const rowGap = snapshot ? SNAPSHOT_ROW_GAP : stacked ? 68 : MIN_ROW_GAP
  const layerGap = snapshot ? SNAPSHOT_LAYER_GAP : stacked ? 96 : MIN_ROW_GAP
  const bandTop = snapshot ? 0 : stacked ? 36 : BAND_TOP
  const bandBottom = snapshot ? 0 : stacked ? 16 : BAND_BOTTOM
  const padRight = snapshot && !stacked ? 40 : stacked ? 18 : 48

  const boxes = new Map<string, Box>()
  const bands: Layout["bands"] = []
  let nextY = bandTop + (stacked ? 12 : 16)
  for (const layer of graph.layers) {
    const inLayer = nodes.filter((node) => node.layer === layer.id)
    if (!inLayer.length) continue
    const y = stacked ? nextY : Math.max(layer.y ?? nextY, nextY)
    let rows = 1
    inLayer.forEach((node, index) => {
      let x = columnX(node, index)
      let row = 0
      if (stacked) {
        row = index
        x = 14
      } else if (wide) {
        const column = columns.indexOf(x)
        row = Math.floor(column / fits)
        x = columns[column % fits]!
      }
      rows = Math.max(rows, row + 1)
      boxes.set(node.id, { x, y: y + row * (boxH + rowGap), w: boxW, h: boxH })
    })
    const bottom = y + rows * boxH + (rows - 1) * rowGap
    bands.push({ id: layer.id, label: layer.label, y: y - bandTop, h: bottom - y + bandTop + bandBottom })
    nextY = bottom + layerGap
  }
  // With every node folded into the Foundation Bar nothing stands on the map, and it is no width at all.
  const right = boxes.size ? Math.max(...[...boxes.values()].map((box) => box.x + box.w)) + padRight : 0
  if (centered && !stacked) {
    const rows = new Map<number, Box[]>()
    for (const box of boxes.values()) rows.set(box.y, [...(rows.get(box.y) ?? []), box])
    for (const row of rows.values()) {
      const shift = Math.round((right - padRight - Math.max(...row.map((box) => box.x + box.w))) / 2)
      for (const box of row) box.x += shift
    }
  }
  return { boxes, bands, width: right }
}

/** What a hover, keyboard focus or tap isolates: one node with its neighbors, or one edge with its ends or the path that implies it. */
type Target = { kind: "node" | "edge"; id: string }
const same = (a: Target | undefined, b: Target) => a?.kind === b.kind && a.id === b.id

/** A foundation hub a node depends on: its order among the map's hubs, which picks its key, and whether the dependency is gone at head. */
interface HubKey {
  id: string
  label: string
  order: number
  removed: boolean
}

/** A hub's key, by its order among the map's hubs; past the validated colors they share the neutral key. */
const keyOf = (index: number) => (index < HUB_KEYS ? String(index + 1) : "other")

/** One isolation: what it isolates, the element it points from, where on a line the pointer met it, and the boxes its tip keeps clear of. */
interface Isolating {
  target: Target
  el: Element
  offset?: { x: number; y: number }
  anchor: Rect
  avoid: Rect[]
}

/** A pointer hover, a first tap and keyboard focus each hold their own isolation, so one ending leaves the others standing. */
interface Isolations {
  hover?: Isolating
  tap?: Isolating
  focus?: Isolating
}

interface Isolators {
  /** Pointer and focus handlers that isolate the target while it is hovered or keyboard-focused. */
  handlers: (target: Target) => {
    onPointerEnter: (event: PointerEvent<Element>) => void
    onPointerLeave: (event: PointerEvent<Element>) => void
    onFocus: (event: FocusEvent<Element>) => void
    onBlur: () => void
  }
  /** A first tap on a touchscreen isolates the target instead of acting; true when it did. */
  tapped: (target: Target, event: MouseEvent<Element>) => boolean
}

function NodeCard({
  node,
  box,
  mode,
  repository,
  selected,
  dimmed,
  faded,
  mapped,
  mass,
  massMetric,
  hubs,
  isolating,
  traced,
  traceActive,
  onSelect,
  onFocus,
}: {
  node: ArchitectureNode
  box: Box
  mode: ArchitectureMode
  repository: boolean
  selected: boolean
  dimmed: boolean
  /** Outside the neighborhood a hover or focus isolates. */
  faded: boolean
  /** The node opens its own changes; its details move to a button beside it. */
  mapped: boolean
  mass: { value: number; share: number } | undefined
  massMetric: Mass["metric"] | undefined
  hubs: (HubKey & { faded: boolean })[]
  isolating: Isolators
  /** A walk reached it; `traceActive`, at its current step. */
  traced: boolean
  traceActive: boolean
  onSelect: (node: HTMLElement) => void
  onFocus: () => void
}) {
  const target: Target = { kind: "node", id: node.id }
  const isolate = isolating.handlers(target)
  return (
    <button
      type="button"
      className="am-node"
      data-canvas-node=""
      data-node-id={node.id}
      data-lt-anchor={ltAnchor.systemNode(node.id)}
      data-status={mode === "diff" ? node.status : "neutral"}
      data-selected={selected ? "" : undefined}
      data-dimmed={dimmed ? "" : undefined}
      data-faded={faded ? "" : undefined}
      data-mapped={mapped ? "" : undefined}
      data-hubs={hubs.length || undefined}
      data-traced={traced ? "" : undefined}
      data-trace-active={traceActive ? "" : undefined}
      style={{ left: box.x, top: box.y, width: box.w, height: box.h }}
      onClick={(event) => {
        if (!isolating.tapped(target, event)) onSelect(event.currentTarget)
      }}
      {...isolate}
      onFocus={(event) => {
        isolate.onFocus(event)
        onFocus()
      }}
      aria-pressed={mapped ? undefined : selected}
      aria-label={mapped ? `${node.label}: open what changed` : undefined}
    >
      <span className="am-node-label" title={repository ? node.label : undefined}>
        {node.label}
      </span>
      {node.subtitle && <span className="am-node-subtitle">{node.subtitle}</span>}
      {hubs.length > 0 && (
        <span className="am-node-hubs" aria-hidden="true">
          {hubs.map((hub) => (
            <span key={hub.id} className="am-hub-key" data-hub-dot={hub.id} data-key={keyOf(hub.order)} data-removed={hub.removed ? "" : undefined} data-faded={hub.faded ? "" : undefined} />
          ))}
        </span>
      )}
      {hubs.length > 0 && <span className="lt-visually-hidden">Uses {hubs.map((hub) => hub.label).join(", ")}</span>}
      <span className="am-node-foot">
        {mass && (
          <>
            <span className="am-node-mass" data-node-mass={mass.value} style={{ width: `${(mass.share * 100).toFixed(2)}%` }} aria-hidden="true" />
            <span className="lt-visually-hidden">{massMetric === "loc" ? countOf(mass.value, "line") : countOf(mass.value, "changed line")}</span>
          </>
        )}
        {mode === "diff" && <StatusMark status={node.status} />}
        {repository ? (
          <span className="am-node-stats lt-parts">
            {node.fileCount !== undefined && <span>{countOf(node.fileCount, "file")}</span>}
            {mode !== "diff" && node.loc !== undefined && <span>{formatCount(node.loc)} lines</span>}
          </span>
        ) : (
          (node.fileCount ?? 0) > 0 && (
            <span className="am-node-stats">
              {countOf(node.fileCount ?? 0, "file")} <span className="lt-num-add">+{formatCount(node.additions ?? 0)}</span>{" "}
              <span className="lt-num-del">−{formatCount(node.deletions ?? 0)}</span>
            </span>
          )
        )}
      </span>
    </button>
  )
}

function Inspector({
  graph,
  mode,
  snapshot,
  selectedId,
  implied,
  folded,
  explain,
}: {
  graph: ArchitectureGraph
  mode: ArchitectureMode
  snapshot: boolean
  selectedId: string | undefined
  implied: ReadonlyMap<string, Witness>
  /** Every reference into and out of the node in this view: for a hub in the Foundation Bar, which draws no lines, and for any node of a snapshot, whose lines carry no names. */
  folded?: { into: ArchitectureEdge[]; out: ArchitectureEdge[] }
  explain: ArchitectureMapProps["explain"]
}) {
  const review = useOptionalNav()
  const packet = useOptionalPacket()
  const node = graph.nodes.find((item) => item.id === selectedId)
  const edge = graph.edges.find((item) => item.id === selectedId)
  const nodeLabel = (id: string) => graph.nodes.find((item) => item.id === id)?.label ?? id
  const specimen = (item: ArchitectureEdge) =>
    item.specimenId &&
    review &&
    packet?.index.specimens.has(item.specimenId) && (
      <button type="button" className="lt-button" data-edge-specimen={item.id} onClick={(event) => review.openEvidence({ kind: "specimen", id: item.specimenId ?? "" }, event.currentTarget)}>
        <Database aria-hidden="true" />
        Data example
      </button>
    )
  // What changed about a connection, in the pictures this view shows: the base's note where it shows the base, the head's where it shows the head.
  const notes = (item: ArchitectureEdge) =>
    [
      { label: "Before", text: mode !== "after" ? item.beforeNote : null },
      { label: "After", text: mode !== "before" ? item.afterNote : null },
    ].filter((note): note is { label: string; text: string } => Boolean(note.text))
  // A folded hub's references, each with its facts and its data example, since no line on the map carries them.
  const references = (title: string, list: ArchitectureEdge[], other: (item: ArchitectureEdge) => string) =>
    list.length > 0 && (
      <section className="am-inspector-section">
        <h4>{title}</h4>
        <ul className="am-refs">
          {list.map((item) => (
            <li key={item.id} data-hub-edge={item.id}>
              <p className="am-refs-head">
                <span className="am-refs-node">{nodeLabel(other(item))}</span>
                <span className="am-refs-label">{item.label}</span>
              </p>
              {item.why && <p>{item.why}</p>}
              {notes(item).map((note) => (
                <p key={note.label} className="am-refs-note" data-edge-note={note.label.toLowerCase()}>
                  <span className="am-refs-note-label">{note.label}</span> {note.text}
                </p>
              ))}
              {(item.symbols?.length ?? 0) > 0 && (
                <ul className="am-tip-symbols">
                  {item.symbols!.map((symbol) => (
                    <li key={symbol}>{symbol}</li>
                  ))}
                </ul>
              )}
              <div className="lt-meta">
                {mode === "diff" && <StatusMark status={item.status} />}
                {(item.symbols?.length ?? 0) > 0 && <span>{countOf(item.symbols!.length, "symbol")}</span>}
                {item.fileCount !== undefined && <span>{countOf(item.fileCount, "file")}</span>}
              </div>
              {specimen(item)}
            </li>
          ))}
        </ul>
      </section>
    )

  if (node) {
    const layer = graph.layers.find((item) => item.id === node.layer)
    return (
      <div className="am-inspector-body" data-inspector-kind="node">
        <p className="lt-eyebrow">{layer?.label}</p>
        <h3 className="am-inspector-title">{node.label}</h3>
        <div className="lt-meta">
          {!snapshot && <StatusMark status={node.status} />}
          {snapshot || (node.additions === undefined && node.deletions === undefined)
            ? node.fileCount !== undefined && <span>{countOf(node.fileCount, "file")}</span>
            : (node.fileCount ?? 0) > 0 && (
                <span>
                  {countOf(node.fileCount ?? 0, "file")} <span className="lt-num-add">+{formatCount(node.additions ?? 0)}</span>{" "}
                  <span className="lt-num-del">−{formatCount(node.deletions ?? 0)}</span>
                </span>
              )}
          {node.loc !== undefined && <span>{countOf(node.loc, "line")}</span>}
        </div>
        {explain?.node?.(node.id)}
        {mode !== "after" && node.beforeSummary && (
          <section className="am-inspector-section">
            <h4>Before</h4>
            <p>{node.beforeSummary}</p>
          </section>
        )}
        {mode !== "before" && node.afterSummary && (
          <section className="am-inspector-section">
            <h4>After</h4>
            <p>{node.afterSummary}</p>
          </section>
        )}
        {node.dataCrossing && (
          <section className="am-inspector-section">
            <h4>Data crossing this boundary</h4>
            <p>{node.dataCrossing}</p>
          </section>
        )}
        {folded && references("Used by", folded.into, (item) => item.source)}
        {folded && references("Uses", folded.out, (item) => item.target)}
        <div className="am-inspector-actions">
          {(node.anchors?.length ?? 0) > 0 && review && (
            <button
              type="button"
              className="lt-button"
              onClick={(event) => review.openEvidence({ kind: "anchors", title: node.label, anchors: node.anchors ?? [] }, event.currentTarget)}
            >
              <FileCode2 aria-hidden="true" />
              Code ({node.anchors?.length})
            </button>
          )}
        </div>
      </div>
    )
  }

  if (edge) {
    const via = implied.get(edge.id)
    return (
      <div className="am-inspector-body" data-inspector-kind="edge">
        <p className="lt-eyebrow">{via ? "Implied connection" : "Connection"}</p>
        <h3 className="am-inspector-title">{edge.label}</h3>
        <p className="am-inspector-route">
          {nodeLabel(edge.source)} <ArrowRight aria-hidden="true" /> {nodeLabel(edge.target)}
        </p>
        <div className="lt-meta">
          {!snapshot && <StatusMark status={edge.status} />}
          {(edge.symbols?.length ?? 0) > 0 && <span>{countOf(edge.symbols!.length, "symbol")}</span>}
          {edge.fileCount !== undefined && <span>{countOf(edge.fileCount, "file")}</span>}
        </div>
        {via && (
          <section className="am-inspector-section">
            <h4>Implied via</h4>
            <p>{via.nodes.slice(1, -1).map(nodeLabel).join(" → ")}</p>
          </section>
        )}
        {explain?.edge?.(edge.id)}
        {edge.why && (
          <section className="am-inspector-section">
            <h4>Why</h4>
            <p>{edge.why}</p>
          </section>
        )}
        {(edge.symbols?.length ?? 0) > 0 && (
          <section className="am-inspector-section">
            <h4>Symbols</h4>
            <ul className="am-tip-symbols">
              {edge.symbols!.map((symbol) => (
                <li key={symbol}>{symbol}</li>
              ))}
            </ul>
          </section>
        )}
        {notes(edge).map((note) => (
          <section key={note.label} className="am-inspector-section">
            <h4>{note.label}</h4>
            <p>{note.text}</p>
          </section>
        ))}
        <div className="am-inspector-actions">{specimen(edge)}</div>
      </div>
    )
  }

  return null
}

/**
 * The structure checks, computed from the map's own picture of the system: cycles, the longest chain, and how many
 * of its references draw as lines. With `typeOnly`, both count runtime references only, and say so.
 */
function CheckStrip({ graph, mode, snapshot, typeOnly, drawn, total }: { graph: ArchitectureGraph; mode: ArchitectureMode; snapshot: boolean; typeOnly?: ReadonlySet<string>; drawn: number; total: number }) {
  const label = (id: string) => graph.nodes.find((node) => node.id === id)?.label ?? id
  const measure = (picture: "after" | "before") => {
    const ids = graph.nodes.filter((node) => VISIBLE[picture].has(node.status)).map((node) => node.id)
    return structureOf(ids, graph.edges.filter((edge) => VISIBLE[picture].has(edge.status) && !typeOnly?.has(edge.id)))
  }
  const now = measure(mode === "before" ? "before" : "after")
  // Before -> After says where the PR moved a check.
  const base = mode === "diff" ? measure("before") : undefined
  const was = (count: number, before: number | undefined) => (before !== undefined && before !== count ? `, was ${formatCount(before)}` : "")
  const cycles = now.cycles.length
  const refs = drawn < total && (
    <span data-check="refs">
      {formatCount(drawn)} of {countOf(total, "ref")} drawn
    </span>
  )
  if (snapshot) return refs ? <p className="am-checks" data-check-strip="">{refs}</p> : null
  return (
    <p className="am-checks lt-parts" data-check-strip="">
      <span
        data-check="cycles"
        data-tone={cycles ? "warn" : undefined}
        title={cycles ? now.cycles.map((cycle) => cycle.map(label).join(" ⇄ ")).join("\n") : undefined}
      >
        {countOf(cycles, typeOnly ? "runtime cycle" : "cycle")}
        {was(cycles, base?.cycles.length)}
      </span>
      <span data-check="chain" title={now.chain.map((step) => step.map(label).join(" ⇄ ")).join(" → ")}>
        Longest chain {formatCount(now.chain.length)}
        {was(now.chain.length, base?.chain.length)}
      </span>
      {refs}
    </p>
  )
}

export function ArchitectureMap({ graph, variant = "diff", showImplied: impliedShown, onShowImpliedChange, typeOnly, selectedId, onSelect, defaultMode = "diff", inline = false, focus, height, minHeight, explain, trace }: ArchitectureMapProps) {
  const snapshot = variant === "snapshot"
  const repository = variant !== "diff"
  const [chosenMode, setMode] = useState<ArchitectureMode>(defaultMode)
  // A snapshot is one picture of the system, its head.
  const mode: ArchitectureMode = snapshot ? "after" : chosenMode
  // Unchanged nodes are the system around the change; the reader can drop them to see the change alone.
  const hasContext = graph.nodes.some((node) => node.status === "unchanged") && graph.nodes.some((node) => node.status !== "unchanged")
  const [scope, setScope] = useState<ArchitectureScope>("context")
  const shownIn = (inMode: ArchitectureMode, inScope: ArchitectureScope) => (status: ChangeStatus) =>
    VISIBLE[inMode].has(status) && (inScope === "context" || !hasContext || status !== "unchanged")
  const shown = shownIn(mode, scope)
  const [ownSelection, setOwnSelection] = useState<string | undefined>()
  const selected = onSelect ? selectedId : ownSelection
  const select = (id: string | undefined) => (onSelect ? onSelect(id) : setOwnSelection(id))
  const [ownImplied, setOwnImplied] = useState(false)
  const showImplied = onShowImpliedChange ? Boolean(impliedShown) : ownImplied
  const setShowImplied = (show: boolean) => (onShowImpliedChange ? onShowImpliedChange(show) : setOwnImplied(show))
  const [isolation, setIsolation] = useState<Isolations>({})
  const root = useRef<HTMLDivElement>(null)
  const fontsReady = useFontsReady()
  const canvas = useRef<PanZoomCanvasHandle>(null)
  const uid = useId().replace(/:/g, "")

  // Folding is a property of the head system, so a hub keeps its place in the bar in every view.
  const folded = useMemo(() => foundationIds(graph.nodes, graph.edges), [graph])
  const mainNodes = useMemo(() => graph.nodes.filter((node) => !folded.has(node.id)), [graph, folded])
  const [fitWidth, setFitWidth] = useState(Infinity)
  // A small graph reads best on one axis; a dense one needs the clear lanes that columns leave between them. A repository map takes the axis unless columns keep more lines clear of the boxes.
  const layout = useMemo(() => {
    if (!repository) return layoutGraph(graph, mainNodes, fitWidth)
    // A line that swings around the outermost column needs its gap beside the map as much as between columns.
    const room = fitWidth - SNAPSHOT_COL_GAP
    const columns = layoutGraph(graph, mainNodes, room, true)
    const axis = layoutGraph(graph, mainNodes, room, true, true)
    const ids = new Set(mainNodes.map((node) => node.id))
    const implied = impliedEdges(snapshot ? "after" : "diff", mainNodes, graph.edges)
    const drawn = graph.edges.filter((edge) => ids.has(edge.source) && ids.has(edge.target) && !implied.has(edge.id)).map(({ id, source, target }) => ({ id, source, target }))
    const crossed = ({ boxes }: Layout) => crossedBoxes(boxes, drawn, routeEdges(boxes, drawn, () => 0))
    return crossed(axis) <= crossed(columns) ? axis : columns
  }, [graph, mainNodes, fitWidth, snapshot, repository])

  const view = useMemo(() => {
    const nodes = mainNodes.filter((node) => shown(node.status))
    const hubs = graph.nodes.filter((node) => folded.has(node.id) && shown(node.status))
    const ids = new Set(nodes.map((node) => node.id))
    const all = new Set([...ids, ...hubs.map((hub) => hub.id)])
    // Every reference in this picture between nodes it shows: drawn, implied, or into the Foundation Bar.
    const edges = graph.edges.filter((edge) => VISIBLE[mode].has(edge.status) && all.has(edge.source) && all.has(edge.target))
    const main = edges.filter((edge) => ids.has(edge.source) && ids.has(edge.target))
    const implied = impliedEdges(mode, nodes, main, typeOnly)
    return { nodes, hubs, ids, edges, direct: main.filter((edge) => !implied.has(edge.id)), indirect: main.filter((edge) => implied.has(edge.id)), implied }
    // shown derives from mode, scope and hasContext.
  }, [graph, mainNodes, folded, mode, scope, hasContext, typeOnly])
  // Mass scales to the largest module in this view, so one the view leaves out never shrinks the rest.
  const mass = useMemo(() => massOf([...view.nodes, ...view.hubs]), [view])

  // Each layer's name starts on its first card's left edge, 4px of padding out.
  // Bands keep their labels clear of every line and edge label, so a stroke is never cut where it meets one.
  const bands = repository ? [] : layout.bands.filter((band) => view.nodes.some((node) => node.layer === band.id))
  const bandLabels = useMemo(() => bands.map((band) => ({ x: Math.min(...[...layout.boxes.values()].map((box) => box.x)) - 4, y: band.y + 12, w: measureBandLabel(band.label), h: BAND_LABEL_HEIGHT })), [layout, view, fontsReady])
  const routes = useMemo(() => {
    const boxes = new Map([...layout.boxes].filter(([id]) => view.ids.has(id)))
    // A snapshot's edges carry what they are, not a story, so the canvas draws lines alone and a tip names them.
    const direct = repository ? view.direct.map(({ id, source, target }) => ({ id, source, target })) : view.direct
    return new Map(routeEdges(boxes, direct, measureLabel, 148, bandLabels).map((route) => [route.id, route]))
  }, [layout, view, bandLabels, repository])
  // Implied edges take ports beside the drawn ones, never instead of them, so showing them moves no drawn line or label.
  const impliedRoutes = useMemo(() => {
    if (!view.indirect.length) return new Map<string, ReturnType<typeof routeEdges>[number]>()
    const boxes = new Map([...layout.boxes].filter(([id]) => view.ids.has(id)))
    const plain = [...view.direct, ...view.indirect].map(({ id, source, target }) => ({ id, source, target }))
    return new Map(routeEdges(boxes, plain, measureLabel, Infinity, bandLabels).filter((route) => view.implied.has(route.id)).map((route) => [route.id, route]))
  }, [layout, view, bandLabels])

  // A band label the router could not keep clear slides along its band's top to where the fewest lines cross it, never onto an edge label. It stays under the lines, so none is hidden.
  const placedLabels = useMemo(() => {
    const points = [...routes.values()].flatMap((route) => pointsOn(route.curve))
    const pills = [...routes.values()].flatMap((route) => (route.label ? [{ x: route.label.x - route.label.w / 2, y: route.label.y - route.label.h / 2, w: route.label.w, h: route.label.h }] : []))
    return bandLabels.map((label) => {
      const cost = (x: number) => {
        const box = { ...label, x }
        return pills.some((pill) => intersects(pill, box, 4)) ? Infinity : points.filter((point) => inside(point, box)).length
      }
      let best = { x: label.x, cost: cost(label.x) }
      for (let x = label.x + 8; best.cost > 0 && x + label.w + 12 <= layout.width; x += 8) {
        const here = cost(x)
        if (here < best.cost) best = { x, cost: here }
      }
      return { ...label, x: best.x }
    })
  }, [routes, bandLabels, layout])

  // Nodes keep their place in every view; a layer with no node in this view is not in this picture, and the camera frames the ones that are.
  const bounds = boundsOf(
    [
      ...view.nodes.flatMap((node) => layout.boxes.get(node.id) ?? []),
      ...bands.map((band) => ({ x: 0, y: band.y, w: layout.width, h: band.h })),
      ...[...routes.values(), ...impliedRoutes.values()].map((route) => route.extent),
    ],
    8,
  )

  const labelOf = (id: string) => graph.nodes.find((node) => node.id === id)?.label ?? id
  const hubIndex = new Map(graph.nodes.filter((node) => folded.has(node.id)).map((node, index) => [node.id, index]))
  const hubsOf = (id: string): HubKey[] =>
    view.edges
      .filter((edge) => edge.source === id && edge.target !== id && hubIndex.has(edge.target) && view.hubs.some((hub) => hub.id === edge.target))
      .map((edge) => ({ id: edge.target, label: labelOf(edge.target), order: hubIndex.get(edge.target)!, removed: mode === "diff" && edge.status === "removed" }))
      .filter((hub, index, all) => all.findIndex((other) => other.id === hub.id) === index)
      .sort((a, b) => a.order - b.order)

  // A hover outranks a tap, and either outranks keyboard focus, which comes back when they end.
  const active = isolation.hover ?? isolation.tap ?? isolation.focus
  // A walk numbers each node it reaches, in order; a node it reaches twice holds both numbers.
  const traced = useMemo(() => {
    if (!trace?.steps.length) return undefined
    const numbers = new Map<string, number[]>()
    trace.steps.forEach((step, i) => numbers.set(step.nodeId, [...(numbers.get(step.nodeId) ?? []), i + 1]))
    return { numbers, at: trace.steps.at(-1)!.nodeId, nodes: new Set(numbers.keys()), edges: new Set(trace.steps.flatMap((step) => (step.edge ? [step.edge] : []))) }
  }, [trace])
  // A walk lights the nodes and edges it took, over any isolation. A node lights its callers and callees; a drawn edge, itself and its ends; an implied edge, the exact path that implies it.
  const lit = traced
    ? { nodes: traced.nodes, edges: traced.edges }
    : active
    ? active.target.kind === "edge"
      ? (() => {
          const witness = view.implied.get(active.target.id)
          if (witness) return { nodes: new Set(witness.nodes), edges: new Set([active.target.id, ...witness.edges]) }
          const edge = view.edges.find((item) => item.id === active.target.id)
          return { nodes: new Set(edge ? [edge.source, edge.target] : []), edges: new Set([active.target.id]) }
        })()
      : neighborhood(active.target.id, view.edges)
    : null
  // What the keyboard is on never steps back, whatever a walk or a hover lights, so the reader always sees where they are.
  const focused = isolation.focus?.target
  const faded = (id: string) => lit !== null && !lit.nodes.has(id) && !(focused?.kind === "node" && focused.id === id)
  const edgeFaded = (edge: ArchitectureEdge) => lit !== null && !lit.edges.has(edge.id) && !(focused?.kind === "edge" && focused.id === edge.id)
  const drawnImplied = view.indirect.filter((edge) => showImplied || lit?.edges.has(edge.id))
  const typeOnlyDrawn = Boolean(typeOnly) && [...view.direct, ...drawnImplied].some((edge) => typeOnly!.has(edge.id))

  const connected = (edge: ArchitectureEdge) => selected === edge.id || selected === edge.source || selected === edge.target
  const hasSelection = selected !== undefined && (graph.nodes.some((node) => node.id === selected) || graph.edges.some((edge) => edge.id === selected))
  // With nothing selected, a focus keeps its nodes, and the connections between them, lit. An isolated neighborhood replaces both while it lasts.
  const focusLit = !hasSelection && focus?.length ? new Set(focus) : null
  const edgeDimmed = (edge: ArchitectureEdge) =>
    lit === null && (hasSelection ? !connected(edge) : focusLit !== null && !(focusLit.has(edge.source) && focusLit.has(edge.target)))
  const nodeDimmed = (id: string) =>
    lit === null && (hasSelection ? selected !== id && !view.edges.some((edge) => connected(edge) && (edge.source === id || edge.target === id)) : focusLit !== null && !focusLit.has(id))
  const edgeTone = (edge: ArchitectureEdge) => (mode === "diff" ? edge.status : "neutral")
  // A selection the next view does not show closes with the switch, so the inspector never describes what the map left out.
  const switchView = (nextMode: ArchitectureMode, nextScope: ArchitectureScope) => {
    setMode(nextMode)
    setScope(nextScope)
    setIsolation({})
    const visible = shownIn(nextMode, nextScope)
    const node = graph.nodes.find((item) => item.id === selected)
    const edge = graph.edges.find((item) => item.id === selected)
    const statusOf = (id: string) => graph.nodes.find((item) => item.id === id)?.status
    const stays = node ? visible(node.status) : edge ? VISIBLE[nextMode].has(edge.status) && [edge.source, edge.target].every((id) => visible(statusOf(id) ?? "unchanged")) : true
    if (!stays) select(undefined)
  }

  // A tap is told from a mouse click and from a pan by the press that started it.
  const press = useRef<{ type: string; x: number; y: number }>(undefined)
  // What an isolation points at and keeps clear of, measured again whenever the page or the drawing moves under it.
  const measured = (isolating: Isolating): Isolating => {
    const { target, el, offset } = isolating
    if (!el.isConnected) return isolating
    const box = el.getBoundingClientRect()
    const anchor = offset ? { left: box.left + offset.x - 6, top: box.top + offset.y - 6, right: box.left + offset.x + 6, bottom: box.top + offset.y + 6 } : box
    const edge = target.kind === "edge" ? graph.edges.find((item) => item.id === target.id) : undefined
    const ids = edge ? (view.implied.get(edge.id)?.nodes ?? [edge.source, edge.target]) : []
    const ends = ids.flatMap((id) => [...(root.current?.querySelectorAll(`[data-node-id="${CSS.escape(id)}"]`) ?? [])])
    return { ...isolating, anchor, avoid: ends.map((end) => end.getBoundingClientRect()) }
  }
  // A line is pointed at where the pointer meets it; a label, node or pill by its whole box.
  const aim = (target: Target, el: Element, event?: { clientX: number; clientY: number }): Isolating => {
    const box = el.getBoundingClientRect()
    const offset = event && el instanceof SVGElement ? { x: event.clientX - box.left, y: event.clientY - box.top } : undefined
    return measured({ target, el, offset, anchor: box, avoid: [] })
  }
  const remeasure = () =>
    setIsolation((current) => Object.fromEntries(Object.entries(current).map(([source, isolating]) => [source, isolating && measured(isolating)])) as Isolations)
  // Each handler measures while its event is live; React clears the event's element before a state update runs.
  const isolating: Isolators = {
    handlers: (target) => ({
      onPointerEnter: (event) => {
        if (event.pointerType === "touch") return
        const hover = aim(target, event.currentTarget, event)
        setIsolation((current) => ({ ...current, hover }))
      },
      onPointerLeave: (event) => {
        if (event.pointerType !== "touch") setIsolation((current) => (same(current.hover?.target, target) ? { ...current, hover: undefined } : current))
      },
      // Keyboard focus isolates; the focus a click or tap leaves behind does not.
      onFocus: (event) => {
        if (!event.currentTarget.matches(":focus-visible")) return
        const focus = aim(target, event.currentTarget)
        setIsolation((current) => ({ ...current, focus }))
      },
      onBlur: () => setIsolation((current) => (same(current.focus?.target, target) ? { ...current, focus: undefined } : current)),
    }),
    tapped: (target, event) => {
      if (press.current?.type !== "touch" || same(active?.target, target)) return false
      const tap = aim(target, event.currentTarget, event)
      setIsolation((current) => ({ ...current, tap }))
      return true
    },
  }
  const onStageClick = (event: MouseEvent<HTMLElement>) => {
    const start = press.current
    if (!active || !start || Math.hypot(event.clientX - start.x, event.clientY - start.y) > TAP_PX) return
    if ((event.target as Element).closest("[data-canvas-node], [data-edge-label], [data-edge-hit], [data-node-details], [data-inspector], .lt-canvas-tools")) return
    setIsolation({})
  }
  const tipEdge = active?.target.kind === "edge" ? graph.edges.find((edge) => edge.id === active.target.id) : undefined
  const isolatingNow = Boolean(active)
  const activeKey = active ? `${active.target.kind}:${active.target.id}` : ""
  // Escape ends an isolation wherever focus is, even on the page itself after a mouse hover.
  useEffect(() => {
    if (!isolatingNow) return
    const onKey = (event: globalThis.KeyboardEvent) => {
      if (event.key === "Escape") setIsolation({})
    }
    window.addEventListener("keydown", onKey)
    return () => window.removeEventListener("keydown", onKey)
  }, [isolatingNow])
  // A scroll, a resize, a zoom or a keyboard focus that pans the drawing moves what an isolation points at: measure it again, once a frame at most.
  useEffect(() => {
    if (!isolatingNow) return
    let frame = 0
    const later = () => {
      cancelAnimationFrame(frame)
      frame = requestAnimationFrame(() => (frame = requestAnimationFrame(remeasure)))
    }
    later()
    window.addEventListener("scroll", later, { capture: true, passive: true })
    window.addEventListener("resize", later)
    window.addEventListener("wheel", later, { passive: true })
    return () => {
      cancelAnimationFrame(frame)
      window.removeEventListener("scroll", later, { capture: true })
      window.removeEventListener("resize", later)
      window.removeEventListener("wheel", later)
    }
  }, [isolatingNow, activeKey])

  useEffect(() => {
    const box = selected ? layout.boxes.get(selected) : undefined
    if (box) canvas.current?.reveal({ left: box.x, top: box.y, right: box.x + box.w, bottom: box.y + box.h })
  }, [selected, layout])
  // The canvas pans to each step of a walk as it comes.
  const stepAt = traced?.at
  const stepCount = trace?.steps.length
  useEffect(() => {
    const box = stepAt ? layout.boxes.get(stepAt) : undefined
    if (box) canvas.current?.reveal({ left: box.x, top: box.y, right: box.x + box.w, bottom: box.y + box.h })
  }, [stepAt, stepCount, layout])

  // A node that maps hunks opens them over the map, which stays mounted with its mode, scope, selection and view. A hub in the Foundation Bar does the same from its pill.
  const packet = useOptionalPacket()
  const mappedNode = (node: ArchitectureNode) => Boolean(packet && node.hunkIds?.some((id) => packet.index.hunks.has(id)))
  const [zoom, setZoom] = useState<{ node: ArchitectureNode; origin: HTMLElement; restore: () => void; scrollY: number } | null>(null)
  const returning = useRef<typeof zoom>(null)
  const zoomInto = (node: ArchitectureNode, origin: HTMLElement) => {
    const box = layout.boxes.get(node.id)
    const restore = canvas.current?.captureView?.(box && { left: box.x, top: box.y, right: box.x + box.w, bottom: box.y + box.h }) ?? (() => {})
    setIsolation({})
    setZoom({ node, origin, restore, scrollY: window.scrollY })
  }
  const leave = () => {
    returning.current = zoom
    setZoom(null)
  }
  // Back: focus the node first, since focusing reveals it, then the exact view and the page where the reader left them.
  useLayoutEffect(() => {
    const left = returning.current
    returning.current = null
    if (zoom || !left) return
    left.origin.focus({ preventScroll: true })
    left.restore()
    window.scrollTo(0, left.scrollY)
  }, [zoom])

  const callers = (hub: string) => new Set(view.edges.filter((edge) => edge.target === hub && edge.source !== hub).map((edge) => edge.source)).size
  const drawnCount = view.direct.length + drawnImplied.length
  const listed = view.hubs.find((hub) => hub.id === selected) ?? (repository ? view.nodes.find((node) => node.id === selected) : undefined)
  /** A step's numbers on what it reached, the active step's standing out. Past two visits the earlier ones fold into a count, so the badges never crowd out a hub's name. */
  const badges = (id: string) => {
    const numbers = traced?.numbers.get(id)
    if (!numbers) return null
    const last = trace!.steps.length
    const earlier = numbers.length - BADGES_SHOWN
    return [
      earlier > 0 && (
        <span key="earlier" className="am-trace-badge" data-trace-earlier={earlier}>
          +{earlier}
        </span>
      ),
      ...numbers.slice(-BADGES_SHOWN).map((n) => (
        <span key={n} className="am-trace-badge" data-trace-step={n} data-active={n === last ? "" : undefined}>
          {n}
        </span>
      )),
    ]
  }
  const tipId = `${uid}-tip`
  // A tip whose edge has scrolled out of the viewport waits for it to come back rather than pin itself to the edge of the screen.
  const tipShown = Boolean(tipEdge && active && active.anchor.bottom > 0 && active.anchor.top < window.innerHeight && active.anchor.right > 0 && active.anchor.left < window.innerWidth)
  // Only an edge whose tip is on the page points at it.
  const describedBy = (edge: ArchitectureEdge) => (tipShown && tipEdge?.id === edge.id ? tipId : undefined)
  const edgeAriaLabel = (edge: ArchitectureEdge) => {
    const via = view.implied.get(edge.id)
    return `${labelOf(edge.source)} depends on ${labelOf(edge.target)}${via ? `, implied via ${via.nodes.slice(1, -1).map(labelOf).join(", ")}` : ""}`
  }
  const selectEdge = (edge: ArchitectureEdge) => select(selected === edge.id ? undefined : edge.id)

  return (
    <div
      ref={root}
      className="am nd-host"
      data-architecture-map=""
      data-variant={variant}
      data-mode={mode}
      data-scope={hasContext ? scope : undefined}
      data-inline={inline ? "" : undefined}
      data-zoomed={zoom ? "" : undefined}
      data-isolating={active ? "" : undefined}
      onPointerDownCapture={(event) => (press.current = { type: event.pointerType, x: event.clientX, y: event.clientY })}
    >
      <div className="am-bar" inert={Boolean(zoom)}>
        <div className="am-controls">
          {!snapshot && (
            <SegmentedControl value={mode} onValueChange={(value) => value && switchView(value as ArchitectureMode, scope)} aria-label="Architecture view">
              <SegmentedControlIndicator />
              {MODES.map((item) => (
                <SegmentedControlItem key={item.value} value={item.value} data-mode-option={item.value}>
                  {repository ? item.revision : item.label}
                </SegmentedControlItem>
              ))}
            </SegmentedControl>
          )}
          {hasContext && !inline && !snapshot && (
            <SegmentedControl value={scope} onValueChange={(value) => value && switchView(mode, value as ArchitectureScope)} aria-label="Map scope">
              <SegmentedControlIndicator />
              {SCOPES.map((item) => (
                <SegmentedControlItem key={item.value} value={item.value} data-scope-option={item.value}>
                  {item.label}
                </SegmentedControlItem>
              ))}
            </SegmentedControl>
          )}
          {view.indirect.length > 0 && (
            <button type="button" className="am-toggle" aria-pressed={showImplied} onClick={() => setShowImplied(!showImplied)} data-implied-toggle="">
              <span className="am-key-implied" aria-hidden="true" />
              Implied refs
              <span className="am-toggle-count">{formatCount(view.indirect.length)}</span>
            </button>
          )}
        </div>
        {(mode === "diff" || (showImplied && view.indirect.length > 0) || typeOnlyDrawn) && (
          <ul className="am-key" aria-label="Legend">
            {mode === "diff" &&
              (["added", "modified", "unchanged"] as const)
                .filter((status) => shown(status))
                .map((status) => (
                  <li key={status}>
                    <StatusMark status={status} />
                  </li>
                ))}
            {mode === "diff" && graph.edges.some((edge) => edge.status === "removed") && (
              <li>
                <span className="am-key-dash" aria-hidden="true" />
                {STATUS_LABEL.removed}
              </li>
            )}
            {showImplied && view.indirect.length > 0 && (
              <li>
                <span className="am-key-implied" aria-hidden="true" />
                Implied
              </li>
            )}
            {typeOnlyDrawn && (
              <li>
                <span className="am-key-type" aria-hidden="true" />
                Type-only
              </li>
            )}
          </ul>
        )}
        <ProjectionSource id={graph.sourceProjection} />
      </div>

      <div className="lt-canvas-stage" inert={Boolean(zoom)} onClick={onStageClick} data-empty={view.nodes.length ? undefined : ""}>
        {/* A map whose every node folds into the Foundation Bar draws no canvas: the bar under it holds them all. */}
        {view.nodes.length > 0 && (
          <PanZoomCanvas ref={canvas} label="Architecture map" bounds={bounds} fitKey={`${mode} ${scope}`} fitMinZoom={repository ? SNAPSHOT_MIN_ZOOM : undefined} className="am-canvas" autoHeight={{ min: minHeight ?? (inline ? 280 : 420), max: height ?? (inline ? 760 : 900) }} onFitWidth={setFitWidth}>
            {bands.map((band) => (
              <div key={band.id} className="am-band" data-canvas-pan="" style={{ top: band.y, width: layout.width, height: band.h }} />
            ))}
            {/* Under the lines, so a line the router could not keep clear of a label still shows whole. */}
            {bands.map((band, index) => (
              <span key={band.id} className="am-band-label" style={{ top: band.y + 12, left: placedLabels[index]!.x }}>
                {band.label}
              </span>
            ))}
            <svg className="lt-edges" width={layout.width} height={bounds.bottom} aria-hidden="true">
              <defs>
                {(["unchanged", "modified", "added", "removed", "neutral", "traced"] as const).map((tone) => (
                  <marker
                    key={tone}
                    id={`${uid}-${tone}`}
                    viewBox="0 0 10 10"
                    refX="9"
                    refY="5"
                    markerWidth="6.5"
                    markerHeight="6.5"
                    orient="auto-start-reverse"
                    className="am-marker"
                    data-tone={tone}
                  >
                    <path d="M0,1 L10,5 L0,9 z" className="lt-edge-marker" />
                  </marker>
                ))}
              </defs>
              {view.direct.map((edge) => {
                const route = routes.get(edge.id)
                if (!route) return null
                return (
                  <path
                    key={edge.id}
                    d={route.path}
                    className="lt-edge am-edge"
                    data-edge-path={edge.id}
                    data-route-ends={`${edge.source} ${edge.target}`}
                    data-tone={edgeTone(edge)}
                    data-dashed={mode === "diff" && edge.status === "removed" ? "" : undefined}
                    data-type-only={typeOnly?.has(edge.id) ? "" : undefined}
                    data-dimmed={edgeDimmed(edge) ? "" : undefined}
                    data-faded={edgeFaded(edge) ? "" : undefined}
                    data-traced={traced?.edges.has(edge.id) ? "" : undefined}
                    markerEnd={`url(#${uid}-${traced?.edges.has(edge.id) ? "traced" : edgeTone(edge)})`}
                  />
                )
              })}
              {drawnImplied.map((edge) => {
                const route = impliedRoutes.get(edge.id)
                if (!route) return null
                return (
                  <path
                    key={edge.id}
                    d={route.path}
                    className="lt-edge am-edge"
                    data-edge-path={edge.id}
                    data-route-ends={`${edge.source} ${edge.target}`}
                    data-tone={edgeTone(edge)}
                    data-implied=""
                    data-type-only={typeOnly?.has(edge.id) ? "" : undefined}
                    data-dimmed={edgeDimmed(edge) ? "" : undefined}
                    data-faded={edgeFaded(edge) ? "" : undefined}
                    data-traced={traced?.edges.has(edge.id) ? "" : undefined}
                    markerEnd={`url(#${uid}-traced)`}
                  />
                )
              })}
            </svg>
            {/* Wide transparent strokes over each drawn edge, so a line is easy to hover, tap and, when it has no label to focus, reach by keyboard. */}
            <svg className="am-hits" width={layout.width} height={bounds.bottom}>
              {[...view.direct.map((edge) => [edge, routes.get(edge.id)] as const), ...drawnImplied.map((edge) => [edge, impliedRoutes.get(edge.id)] as const)].map(([edge, route]) => {
                if (!route) return null
                const target: Target = { kind: "edge", id: edge.id }
                const focusable = !route.label
                return (
                  <path
                    key={edge.id}
                    d={route.path}
                    className="am-edge-hit"
                    data-edge-hit={edge.id}
                    tabIndex={focusable ? 0 : -1}
                    role={focusable ? "button" : undefined}
                    aria-label={focusable ? edgeAriaLabel(edge) : undefined}
                    aria-hidden={focusable ? undefined : true}
                    aria-pressed={focusable ? selected === edge.id : undefined}
                    aria-describedby={focusable ? describedBy(edge) : undefined}
                    {...isolating.handlers(target)}
                    onClick={(event) => {
                      if (!isolating.tapped(target, event)) selectEdge(edge)
                    }}
                    onKeyDown={(event) => {
                      if (event.key === "Enter" || event.key === " ") {
                        event.preventDefault()
                        selectEdge(edge)
                      }
                    }}
                  />
                )
              })}
            </svg>
            {view.nodes.map((node) => {
              const box = layout.boxes.get(node.id)
              if (!box) return null
              const mapped = mappedNode(node)
              const toggle = () => select(selected === node.id ? undefined : node.id)
              return [
                <NodeCard
                  key={node.id}
                  node={node}
                  box={box}
                  mode={mode}
                  repository={repository}
                  selected={selected === node.id}
                  mapped={mapped}
                  dimmed={nodeDimmed(node.id)}
                  faded={faded(node.id)}
                  mass={mass?.of.get(node.id)}
                  massMetric={mass?.metric}
                  hubs={hubsOf(node.id).map((hub) => ({ ...hub, faded: faded(hub.id) }))}
                  isolating={isolating}
                  traced={Boolean(traced?.nodes.has(node.id))}
                  traceActive={traced?.at === node.id}
                  onSelect={(el) => (mapped ? zoomInto(node, el) : toggle())}
                  onFocus={() => canvas.current?.reveal({ left: box.x, top: box.y, right: box.x + box.w, bottom: box.y + box.h })}
                />,
                mapped && (
                  <button
                    key={`${node.id}-details`}
                    type="button"
                    className="lt-button am-node-details"
                    data-variant="ghost"
                    data-node-details={node.id}
                    data-faded={faded(node.id) ? "" : undefined}
                    style={{ left: box.x + box.w - 12 - DETAILS_WIDTH, top: box.y + box.h - 10 - DETAILS_HEIGHT, width: DETAILS_WIDTH, height: DETAILS_HEIGHT }}
                    onClick={toggle}
                    aria-pressed={selected === node.id}
                    aria-label={`${node.label}: details`}
                  >
                    <PanelRight aria-hidden="true" />
                    Details
                  </button>
                ),
              ]
            })}
            {traced &&
              view.nodes.map((node) => {
                const box = layout.boxes.get(node.id)
                return (
                  box &&
                  traced.numbers.has(node.id) && (
                    <span key={node.id} className="am-trace-badges" data-trace-node={node.id} aria-hidden="true" style={{ left: box.x - 10, top: box.y - 10 }}>
                      {badges(node.id)}
                    </span>
                  )
                )
              })}
            {view.direct.map((edge) => {
              const label = routes.get(edge.id)?.label
              if (!label) return null
              const target: Target = { kind: "edge", id: edge.id }
              return (
                <button
                  key={edge.id}
                  type="button"
                  className="lt-edge-label am-edge-label"
                  data-edge-label=""
                  data-edge-id={edge.id}
                  data-tone={edgeTone(edge)}
                  data-selected={selected === edge.id ? "" : undefined}
                  data-dimmed={edgeDimmed(edge) ? "" : undefined}
                  data-faded={edgeFaded(edge) ? "" : undefined}
                  style={{ left: label.x, top: label.y, width: label.w, height: label.h }}
                  {...isolating.handlers(target)}
                  onClick={(event) => {
                    if (!isolating.tapped(target, event)) selectEdge(edge)
                  }}
                  aria-pressed={selected === edge.id}
                  aria-describedby={describedBy(edge)}
                >
                  {label.lines.map((line) => (
                    <span key={line}>{line}</span>
                  ))}
                </button>
              )
            })}
          </PanZoomCanvas>
        )}

        {hasSelection && (
          <aside className="lt-canvas-inspector" aria-label="Inspector" data-inspector="">
            <button type="button" className="lt-button lt-canvas-inspector-close" data-variant="ghost" data-icon-only="" onClick={() => select(undefined)} aria-label="Close inspector">
              <X aria-hidden="true" />
            </button>
            <Inspector
              graph={graph}
              mode={mode}
              snapshot={snapshot}
              selectedId={selected}
              implied={view.implied}
              folded={listed && { into: view.edges.filter((edge) => edge.target === listed.id), out: view.edges.filter((edge) => edge.source === listed.id) }}
              explain={explain}
            />
          </aside>
        )}
      </div>

      {(view.hubs.length > 0 || !inline) && (
        <div className="am-foot" inert={Boolean(zoom)}>
          {view.hubs.length > 0 && (
            <div className="am-foundation" role="group" aria-labelledby={`${uid}-foundation`} data-foundation-bar="">
              <span className="am-foundation-label" id={`${uid}-foundation`}>
                Foundation
              </span>
              {view.hubs.map((hub) => {
                const target: Target = { kind: "node", id: hub.id }
                const users = callers(hub.id)
                const mapped = mappedNode(hub)
                const toggle = () => select(selected === hub.id ? undefined : hub.id)
                return (
                  <span key={hub.id} className="am-hub-item">
                    <button
                      type="button"
                      className="am-hub"
                      data-foundation-hub={hub.id}
                      data-node-id={hub.id}
                      data-lt-anchor={ltAnchor.systemNode(hub.id)}
                      data-status={mode === "diff" ? hub.status : "neutral"}
                      data-selected={selected === hub.id ? "" : undefined}
                      data-dimmed={nodeDimmed(hub.id) ? "" : undefined}
                      data-faded={faded(hub.id) ? "" : undefined}
                      data-traced={traced?.nodes.has(hub.id) ? "" : undefined}
                      data-trace-active={traced?.at === hub.id ? "" : undefined}
                      aria-pressed={mapped ? undefined : selected === hub.id}
                      aria-label={`${hub.label}, used by ${countOf(users, "module")}${mapped ? ": open what changed" : ""}`}
                      title={`Used by ${countOf(users, "module")}`}
                      {...isolating.handlers(target)}
                      onClick={(event) => {
                        if (!isolating.tapped(target, event)) (mapped ? zoomInto(hub, event.currentTarget) : toggle())
                      }}
                    >
                      {traced?.numbers.has(hub.id) ? (
                        <span className="am-trace-badges" data-trace-node={hub.id} aria-hidden="true">
                          {badges(hub.id)}
                        </span>
                      ) : (
                        <span className="am-hub-key" data-key={keyOf(hubIndex.get(hub.id)!)} aria-hidden="true" />
                      )}
                      <span className="am-hub-label">{hub.label}</span>
                      <span className="am-hub-count">{formatCount(users)}</span>
                    </button>
                    {mapped && (
                      <button
                        type="button"
                        className="lt-button am-hub-details"
                        data-variant="ghost"
                        data-node-details={hub.id}
                        data-faded={faded(hub.id) ? "" : undefined}
                        onClick={toggle}
                        aria-pressed={selected === hub.id}
                        aria-label={`${hub.label}: details`}
                      >
                        <PanelRight aria-hidden="true" />
                        Details
                      </button>
                    )}
                  </span>
                )
              })}
            </div>
          )}
          {!inline && <CheckStrip graph={graph} mode={mode} snapshot={snapshot} typeOnly={typeOnly} drawn={drawnCount} total={view.edges.length} />}
        </div>
      )}

      {tipShown && tipEdge && active && (
        <EdgeTip
          id={tipId}
          edge={tipEdge}
          from={labelOf(tipEdge.source)}
          to={labelOf(tipEdge.target)}
          via={view.implied.get(tipEdge.id)?.nodes.slice(1, -1).map(labelOf)}
          note={explain?.edge?.(tipEdge.id)}
          anchor={active.anchor}
          avoid={active.avoid}
        />
      )}
      {zoom && <NodeDiff parent="Architecture" label={zoom.node.label} hunkIds={zoom.node.hunkIds ?? []} host="system" nodeId={zoom.node.id} origin={zoom.origin} onBack={leave} />}
    </div>
  )
}
