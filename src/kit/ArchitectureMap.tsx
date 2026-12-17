import { SegmentedControl, SegmentedControlIndicator, SegmentedControlItem } from "@ui-sdk/react/segmented-control"
import { ArrowRight, Database, FileCode2, X } from "lucide-react"
import { useEffect, useId, useMemo, useRef, useState } from "react"
import type { ArchitectureEdge, ArchitectureGraph, ArchitectureNode, ChangeStatus } from "../types/review"
import { boundsOf, measureLabel, routeEdges, type Box } from "./canvas/geometry"
import { PanZoomCanvas, type PanZoomCanvasHandle } from "./canvas/PanZoomCanvas"
import { useFontsReady } from "./canvas/useFontsReady"
import { FeedbackNotePin } from "./FeedbackNotePin"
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
const BAND_BOTTOM = 28

export interface ArchitectureMapProps {
  graph: ArchitectureGraph
  /** A node or edge id. Pass it with onSelect to control the selection, e.g. from the route. */
  selectedId?: string
  onSelect?: (id: string | undefined) => void
  defaultMode?: ArchitectureMode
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

  const boxes = new Map<string, Box>()
  const bands: Layout["bands"] = []
  let nextY = BAND_TOP + 16
  for (const layer of graph.layers) {
    const nodes = graph.nodes.filter((node) => node.layer === layer.id)
    const y = Math.max(layer.y ?? nextY, nextY)
    let rows = 1
    nodes.forEach((node, index) => {
      let x = columnX(node, index)
      let row = 0
      if (wide) {
        const column = columns.indexOf(x)
        row = Math.floor(column / fits)
        x = columns[column % fits]!
      }
      rows = Math.max(rows, row + 1)
      boxes.set(node.id, { x, y: y + row * (nodeHeight + MIN_ROW_GAP), w: nodeWidth, h: nodeHeight })
    })
    const bottom = y + rows * nodeHeight + (rows - 1) * MIN_ROW_GAP
    bands.push({ id: layer.id, label: layer.label, y: y - BAND_TOP, h: bottom - y + BAND_TOP + BAND_BOTTOM })
    nextY = bottom + MIN_ROW_GAP
  }
  const right = Math.max(...[...boxes.values()].map((box) => box.x + box.w)) + 48
  return { boxes, bands, width: right }
}

function NodeCard({
  node,
  box,
  mode,
  selected,
  dimmed,
  onSelect,
  onFocus,
}: {
  node: ArchitectureNode
  box: Box
  mode: ArchitectureMode
  selected: boolean
  dimmed: boolean
  onSelect: () => void
  onFocus: () => void
}) {
  return (
    <button
      type="button"
      className="am-node"
      data-canvas-node=""
      data-node-id={node.id}
      data-status={mode === "diff" ? node.status : "neutral"}
      data-selected={selected ? "" : undefined}
      data-dimmed={dimmed ? "" : undefined}
      style={{ left: box.x, top: box.y, width: box.w, height: box.h }}
      onClick={onSelect}
      onFocus={onFocus}
      aria-pressed={selected}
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
          <FeedbackNotePin
            target={{
              targetKey: `architecture-node:${node.id}`,
              kind: "architecture-node",
              label: `Node: ${node.label}`,
              itemId: node.id,
              anchor: node.anchors?.[0],
              routePath: `architecture/system/${node.id}`,
            }}
          />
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
          <FeedbackNotePin
            target={{
              targetKey: `architecture-edge:${edge.id}`,
              kind: "architecture-edge",
              label: `Connection: ${edge.label} (${nodeLabel(edge.source)} -> ${nodeLabel(edge.target)})`,
              itemId: edge.id,
              routePath: `architecture/system/${edge.id}`,
            }}
          />
        </div>
      </div>
    )
  }

  return null
}

export function ArchitectureMap({ graph, selectedId, onSelect, defaultMode = "diff" }: ArchitectureMapProps) {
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

  return (
    <div className="am" data-architecture-map="" data-mode={mode} data-scope={hasContext ? scope : undefined}>
      <div className="am-bar">
        <div className="am-controls">
          <SegmentedControl value={mode} onValueChange={(value) => value && setMode(value as ArchitectureMode)} aria-label="Architecture view">
            <SegmentedControlIndicator />
            {MODES.map((item) => (
              <SegmentedControlItem key={item.value} value={item.value} data-mode-option={item.value}>
                {item.label}
              </SegmentedControlItem>
            ))}
          </SegmentedControl>
          {hasContext && (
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

      <div className="lt-canvas-stage">
        <PanZoomCanvas ref={canvas} label="Architecture map" bounds={bounds} fitKey={`${mode} ${scope}`} className="am-canvas" autoHeight={{ min: 420, max: 900 }} onFitWidth={setFitWidth}>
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
                  markerWidth="7"
                  markerHeight="7"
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
                  data-dimmed={hasSelection && !connected(edge) ? "" : undefined}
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
            return (
              <NodeCard
                key={node.id}
                node={node}
                box={box}
                mode={mode}
                selected={selected === node.id}
                dimmed={hasSelection && selected !== node.id && !graph.edges.some((edge) => connected(edge) && (edge.source === node.id || edge.target === node.id))}
                onSelect={() => select(selected === node.id ? undefined : node.id)}
                onFocus={() => canvas.current?.reveal({ left: box.x, top: box.y, right: box.x + box.w, bottom: box.y + box.h })}
              />
            )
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
                data-dimmed={hasSelection && !connected(edge) ? "" : undefined}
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
    </div>
  )
}
