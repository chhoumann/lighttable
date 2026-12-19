import { SegmentedControl, SegmentedControlIndicator, SegmentedControlItem } from "@ui-sdk/react/segmented-control"
import { ArrowRight, Database, FileCode2, PanelRight, X } from "lucide-react"
import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from "react"
import type { ArchitectureEdge, ArchitectureGraph, ArchitectureNode, ChangeStatus } from "../types/review"
import { boundsOf, measureLabel, routeEdges, type Box } from "./canvas/geometry"
import { PanZoomCanvas, type PanZoomCanvasHandle } from "./canvas/PanZoomCanvas"
import { useFontsReady } from "./canvas/useFontsReady"
import { ltAnchor } from "./anchors"
import { NodeDiff } from "./NodeDiff"
import { ProjectionSource } from "./ProjectionEvidence"
import { useOptionalPacket, useOptionalNav } from "./ReviewContext"
import { countOf, formatCount, StatusMark, STATUS_LABEL } from "./Typography"
import "./ArchitectureMap.css"

export type ArchitectureMode = "diff" | "after" | "before"

const MODES: { value: ArchitectureMode; label: string }[] = [
  { value: "diff", label: "Before → After" },
  { value: "after", label: "After PR" },
  { value: "before", label: "Before PR" },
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

const BAND_TOP = 44
/** The Details button a mapped node carries in its footer, in canvas units. */
const DETAILS_WIDTH = 76
const DETAILS_HEIGHT = 24
const BAND_BOTTOM = 28

export interface ArchitectureMapProps {
  graph: ArchitectureGraph
  /** A node or edge id. Pass it with onSelect to control the selection, e.g. from the route. */
  selectedId?: string
  onSelect?: (id: string | undefined) => void
  defaultMode?: ArchitectureMode
  /** Sized for the reading column, with no scope switch, e.g. in a walkthrough block. */
  inline?: boolean
  /** Node ids to keep lit while nothing is selected. */
  focus?: string[]
  /** Cap the canvas height in px (default 900, or 560 inline). */
  height?: number
}

interface Layout {
  boxes: Map<string, Box>
  bands: { id: string; label: string; y: number; h: number }[]
  width: number
}

const MIN_COL_GAP = 164
const MIN_ROW_GAP = 112

/**
 * Places each layer's nodes in a row of columns, at the author's x when
 * given. When the columns are wider than `maxWidth` canvas units, a layer
 * wraps its columns into rows inside its band, so a narrow frame shows the
 * map whole instead of cutting it off at the edge.
 */
function layoutGraph(graph: ArchitectureGraph, maxWidth = Infinity): Layout {
  const nodeWidth = Math.min(graph.layout?.nodeWidth ?? 284, 300)
  const nodeHeight = Math.min(graph.layout?.nodeHeight ?? 136, 146)

  // Spread explicit x columns cleanly if adjacent nodes would leave too little room for edge labels.
  const rawXs = [...new Set(graph.nodes.map((n) => n.position?.x).filter((x): x is number => x !== undefined))].sort(
    (a, b) => a - b,
  )
  const mappedX = new Map<number, number>()
  let cursorX = rawXs[0] ?? 40
  for (let i = 0; i < rawXs.length; i++) {
    const x = rawXs[i]!
    if (i === 0) {
      mappedX.set(x, x)
      cursorX = x
    } else {
      const prevRaw = rawXs[i - 1]!
      const desired = Math.max(cursorX + nodeWidth + MIN_COL_GAP, cursorX + (x - prevRaw))
      mappedX.set(x, desired)
      cursorX = desired
    }
  }
  const columnX = (node: ArchitectureNode, index: number) => (node.position ? (mappedX.get(node.position.x) ?? node.position.x) : 40 + index * (nodeWidth + MIN_COL_GAP))

  const xs = graph.layers.flatMap((layer) => graph.nodes.filter((node) => node.layer === layer.id).map(columnX))
  const wide = Math.max(...xs) + nodeWidth + 48 > maxWidth
  const columns = wide ? [...new Set(xs)].sort((a, b) => a - b) : []
  const fits = columns.filter((x) => x + nodeWidth + 48 <= maxWidth).length || 1
  const stacked = wide && fits === 1
  const boxW = stacked ? Math.min(nodeWidth, 256) : nodeWidth
  const boxH = stacked ? Math.min(nodeHeight, 118) : nodeHeight
  const rowGap = stacked ? 68 : MIN_ROW_GAP
  const layerGap = stacked ? 96 : MIN_ROW_GAP
  const bandTop = stacked ? 36 : BAND_TOP
  const bandBottom = stacked ? 16 : BAND_BOTTOM
  const padRight = stacked ? 18 : 48

  const boxes = new Map<string, Box>()
  const bands: Layout["bands"] = []
  let nextY = bandTop + (stacked ? 12 : 16)
  for (const layer of graph.layers) {
    const nodes = graph.nodes.filter((node) => node.layer === layer.id)
    const y = stacked ? nextY : Math.max(layer.y ?? nextY, nextY)
    let rows = 1
    nodes.forEach((node, index) => {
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
  const right = Math.max(...[...boxes.values()].map((box) => box.x + box.w)) + padRight
  return { boxes, bands, width: right }
}

function NodeCard({
  node,
  box,
  mode,
  selected,
  dimmed,
  mapped,
  onSelect,
  onFocus,
}: {
  node: ArchitectureNode
  box: Box
  mode: ArchitectureMode
  selected: boolean
  dimmed: boolean
  /** The node opens its own changes; its details move to a button beside it. */
  mapped: boolean
  onSelect: (node: HTMLElement) => void
  onFocus: () => void
}) {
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
      data-mapped={mapped ? "" : undefined}
      style={{ left: box.x, top: box.y, width: box.w, height: box.h }}
      onClick={(event) => onSelect(event.currentTarget)}
      onFocus={onFocus}
      aria-pressed={mapped ? undefined : selected}
      aria-label={mapped ? `${node.label}: open what changed` : undefined}
    >
      <span className="am-node-label">{node.label}</span>
      {node.subtitle && <span className="am-node-subtitle">{node.subtitle}</span>}
      <span className="am-node-foot">
        {mode === "diff" ? <StatusMark status={node.status} /> : <span />}
        {(node.fileCount ?? 0) > 0 && (
          <span className="am-node-stats">
            {countOf(node.fileCount ?? 0, "file")} <span className="lt-num-add">+{formatCount(node.additions ?? 0)}</span>{" "}
            <span className="lt-num-del">−{formatCount(node.deletions ?? 0)}</span>
          </span>
        )}
      </span>
    </button>
  )
}

function Inspector({
  graph,
  mode,
  selectedId,
}: {
  graph: ArchitectureGraph
  mode: ArchitectureMode
  selectedId: string | undefined
}) {
  const review = useOptionalNav()
  const packet = useOptionalPacket()
  const node = graph.nodes.find((item) => item.id === selectedId)
  const edge = graph.edges.find((item) => item.id === selectedId)
  const nodeLabel = (id: string) => graph.nodes.find((item) => item.id === id)?.label ?? id

  if (node) {
    const layer = graph.layers.find((item) => item.id === node.layer)
    return (
      <div className="am-inspector-body" data-inspector-kind="node">
        <p className="lt-eyebrow">{layer?.label}</p>
        <h3 className="am-inspector-title">{node.label}</h3>
        <div className="lt-meta">
          <StatusMark status={node.status} />
          {(node.fileCount ?? 0) > 0 && (
            <span>
              {countOf(node.fileCount ?? 0, "file")} <span className="lt-num-add">+{formatCount(node.additions ?? 0)}</span>{" "}
              <span className="lt-num-del">−{formatCount(node.deletions ?? 0)}</span>
            </span>
          )}
        </div>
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
    return (
      <div className="am-inspector-body" data-inspector-kind="edge">
        <p className="lt-eyebrow">Connection</p>
        <h3 className="am-inspector-title">{edge.label}</h3>
        <p className="am-inspector-route">
          {nodeLabel(edge.source)} <ArrowRight aria-hidden="true" /> {nodeLabel(edge.target)}
        </p>
        <div className="lt-meta">
          <StatusMark status={edge.status} />
        </div>
        {mode !== "after" && edge.beforeNote && (
          <section className="am-inspector-section">
            <h4>Before</h4>
            <p>{edge.beforeNote}</p>
          </section>
        )}
        {mode !== "before" && edge.afterNote && (
          <section className="am-inspector-section">
            <h4>After</h4>
            <p>{edge.afterNote}</p>
          </section>
        )}
        <div className="am-inspector-actions">
          {edge.specimenId && review && packet?.index.specimens.has(edge.specimenId) && (
            <button type="button" className="lt-button" onClick={(event) => review.openEvidence({ kind: "specimen", id: edge.specimenId ?? "" }, event.currentTarget)}>
              <Database aria-hidden="true" />
              Data example
            </button>
          )}
        </div>
      </div>
    )
  }

  return null
}

export function ArchitectureMap({ graph, selectedId, onSelect, defaultMode = "diff", inline = false, focus, height }: ArchitectureMapProps) {
  const [mode, setMode] = useState<ArchitectureMode>(defaultMode)
  // Unchanged nodes are the system around the change; the reader can drop them to see the change alone.
  const hasContext = graph.nodes.some((node) => node.status === "unchanged") && graph.nodes.some((node) => node.status !== "unchanged")
  const [scope, setScope] = useState<ArchitectureScope>("context")
  const shown = (status: ChangeStatus) => VISIBLE[mode].has(status) && (scope === "context" || !hasContext || status !== "unchanged")
  const [ownSelection, setOwnSelection] = useState<string | undefined>()
  const selected = onSelect ? selectedId : ownSelection
  const select = (id: string | undefined) => (onSelect ? onSelect(id) : setOwnSelection(id))
  const fontsReady = useFontsReady()
  const canvas = useRef<PanZoomCanvasHandle>(null)
  const markerId = useId().replace(/:/g, "")

  const [fitWidth, setFitWidth] = useState(Infinity)
  const layout = useMemo(() => layoutGraph(graph, fitWidth), [graph, fitWidth])
  const visibleNodes = graph.nodes.filter((node) => shown(node.status))
  const visibleIds = new Set(visibleNodes.map((node) => node.id))
  const visibleEdges = graph.edges.filter((edge) => VISIBLE[mode].has(edge.status) && visibleIds.has(edge.source) && visibleIds.has(edge.target))
  const routes = useMemo(() => {
    const boxes = new Map([...layout.boxes].filter(([id]) => visibleIds.has(id)))
    return new Map(routeEdges(boxes, visibleEdges, measureLabel, 148).map((route) => [route.id, route]))
    // visibleIds and visibleEdges derive from graph, mode and scope.
  }, [layout, graph, mode, scope, fontsReady])

  // Nodes keep their place in every view; a layer with no node in this view is not in this picture, and the camera frames the ones that are.
  const bands = layout.bands.filter((band) => visibleNodes.some((node) => node.layer === band.id))
  const bounds = boundsOf(
    [
      ...visibleNodes.flatMap((node) => layout.boxes.get(node.id) ?? []),
      ...bands.map((band) => ({ x: 0, y: band.y, w: layout.width, h: band.h })),
      ...[...routes.values()].map((route) => route.extent),
    ],
    8,
  )
  const connected = (edge: ArchitectureEdge) => selected === edge.id || selected === edge.source || selected === edge.target
  const hasSelection = selected !== undefined && (graph.nodes.some((node) => node.id === selected) || graph.edges.some((edge) => edge.id === selected))
  // With nothing selected, a focus keeps its nodes, and the connections between them, lit.
  const lit = !hasSelection && focus?.length ? new Set(focus) : null
  const edgeDimmed = (edge: ArchitectureEdge) => (hasSelection ? !connected(edge) : lit !== null && !(lit.has(edge.source) && lit.has(edge.target)))
  const edgeTone = (edge: ArchitectureEdge) => (mode === "diff" ? edge.status : "neutral")
  const changeScope = (next: ArchitectureScope) => {
    setScope(next)
    const item = graph.nodes.find((node) => node.id === selected) ?? graph.edges.find((edge) => edge.id === selected)
    if (next === "changed" && item?.status === "unchanged") select(undefined)
  }

  useEffect(() => {
    const box = selected ? layout.boxes.get(selected) : undefined
    if (box) canvas.current?.reveal({ left: box.x, top: box.y, right: box.x + box.w, bottom: box.y + box.h })
  }, [selected, layout])

  // A node that maps hunks opens them over the map, which stays mounted with its mode, scope, selection and view.
  const packet = useOptionalPacket()
  const mappedNode = (node: ArchitectureNode) => Boolean(packet && node.hunkIds?.some((id) => packet.index.hunks.has(id)))
  const [zoom, setZoom] = useState<{ node: ArchitectureNode; origin: HTMLElement; restore: () => void; scrollY: number } | null>(null)
  const returning = useRef<typeof zoom>(null)
  const zoomInto = (node: ArchitectureNode, origin: HTMLElement) => {
    const box = layout.boxes.get(node.id)
    const restore = canvas.current?.captureView?.(box && { left: box.x, top: box.y, right: box.x + box.w, bottom: box.y + box.h }) ?? (() => {})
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

  return (
    <div className="am nd-host" data-architecture-map="" data-mode={mode} data-scope={hasContext ? scope : undefined} data-inline={inline ? "" : undefined} data-zoomed={zoom ? "" : undefined}>
      <div className="am-bar" inert={Boolean(zoom)}>
        <div className="am-controls">
          <SegmentedControl value={mode} onValueChange={(value) => value && setMode(value as ArchitectureMode)} aria-label="Architecture view">
            <SegmentedControlIndicator />
            {MODES.map((item) => (
              <SegmentedControlItem key={item.value} value={item.value} data-mode-option={item.value}>
                {item.label}
              </SegmentedControlItem>
            ))}
          </SegmentedControl>
          {hasContext && !inline && (
            <SegmentedControl value={scope} onValueChange={(value) => value && changeScope(value as ArchitectureScope)} aria-label="Map scope">
              <SegmentedControlIndicator />
              {SCOPES.map((item) => (
                <SegmentedControlItem key={item.value} value={item.value} data-scope-option={item.value}>
                  {item.label}
                </SegmentedControlItem>
              ))}
            </SegmentedControl>
          )}
        </div>
        {mode === "diff" && (
          <ul className="am-key" aria-label="Legend">
            {(["added", "modified", "unchanged"] as const).filter((status) => shown(status)).map((status) => (
              <li key={status}>
                <StatusMark status={status} />
              </li>
            ))}
            {graph.edges.some((edge) => edge.status === "removed") && (
              <li>
                <span className="am-key-dash" aria-hidden="true" />
                {STATUS_LABEL.removed}
              </li>
            )}
          </ul>
        )}
        <ProjectionSource id={graph.sourceProjection} />
      </div>

      <div className="lt-canvas-stage" inert={Boolean(zoom)}>
        <PanZoomCanvas ref={canvas} label="Architecture map" bounds={bounds} fitKey={`${mode} ${scope}`} className="am-canvas" autoHeight={{ min: inline ? 280 : 420, max: height ?? (inline ? 560 : 900) }} onFitWidth={setFitWidth}>
          {bands.map((band) => (
            <div key={band.id} className="am-band" data-canvas-pan="" style={{ top: band.y, width: layout.width, height: band.h }} />
          ))}
          <svg className="lt-edges" width={layout.width} height={bounds.bottom} aria-hidden="true">
            <defs>
              {(["unchanged", "modified", "added", "removed", "neutral"] as const).map((tone) => (
                <marker
                  key={tone}
                  id={`${markerId}-${tone}`}
                  viewBox="0 0 10 10"
                  refX="9"
                  refY="5"
                  markerWidth="8"
                  markerHeight="8"
                  orient="auto-start-reverse"
                  className="am-marker"
                  data-tone={tone}
                >
                  <path d="M0,0 L10,5 L0,10 z" className="lt-edge-marker" />
                </marker>
              ))}
            </defs>
            {visibleEdges.map((edge) => {
              const route = routes.get(edge.id)
              if (!route) return null
              return (
                <path
                  key={edge.id}
                  d={route.path}
                  className="lt-edge am-edge"
                  data-route-ends={`${edge.source} ${edge.target}`}
                  data-tone={edgeTone(edge)}
                  data-dashed={edge.status === "removed" ? "" : undefined}
                  data-dimmed={edgeDimmed(edge) ? "" : undefined}
                  markerEnd={`url(#${markerId}-${edgeTone(edge)})`}
                />
              )
            })}
          </svg>
          {bands.map((band) => (
            <span key={band.id} className="am-band-label" style={{ top: band.y + 10, left: 12 }}>
              {band.label}
            </span>
          ))}
          {visibleNodes.map((node) => {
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
                selected={selected === node.id}
                mapped={mapped}
                dimmed={
                  hasSelection ? selected !== node.id && !graph.edges.some((edge) => connected(edge) && (edge.source === node.id || edge.target === node.id)) : lit !== null && !lit.has(node.id)
                }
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
          {visibleEdges.map((edge) => {
            const label = routes.get(edge.id)?.label
            if (!label) return null
            return (
              <button
                key={edge.id}
                type="button"
                className="lt-edge-label am-edge-label"
                data-edge-label=""
                data-tone={edgeTone(edge)}
                data-selected={selected === edge.id ? "" : undefined}
                data-dimmed={edgeDimmed(edge) ? "" : undefined}
                style={{ left: label.x, top: label.y, width: label.w, height: label.h }}
                onClick={() => select(selected === edge.id ? undefined : edge.id)}
                aria-pressed={selected === edge.id}
              >
                {label.lines.map((line) => (
                  <span key={line}>{line}</span>
                ))}
              </button>
            )
          })}
        </PanZoomCanvas>

        {hasSelection && (
          <aside className="lt-canvas-inspector" aria-label="Inspector" data-inspector="">
            <button type="button" className="lt-button lt-canvas-inspector-close" data-variant="ghost" data-icon-only="" onClick={() => select(undefined)} aria-label="Close inspector">
              <X aria-hidden="true" />
            </button>
            <Inspector graph={graph} mode={mode} selectedId={selected} />
          </aside>
        )}
      </div>
      {zoom && <NodeDiff parent="Architecture" label={zoom.node.label} hunkIds={zoom.node.hunkIds ?? []} host="system" nodeId={zoom.node.id} origin={zoom.origin} onBack={leave} />}
    </div>
  )
}
