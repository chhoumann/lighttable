import { Tabs, TabsList, TabsPanel, TabsTab } from "@ui-sdk/react/tabs"
import { ArrowLeft, ArrowRight, FileCode2, X } from "lucide-react"
import { useEffect, useId, useMemo, useRef, useState } from "react"
import type { KindStyle, UiComponentFlow, UiFlowEdge, UiFlowNode } from "../types/review"
import { TONES } from "../types/vocab"
import { boundsOf, intersects, measureLabel, wrapLabel, type Box, type Point } from "./canvas/geometry"
import { PanZoomCanvas, type PanZoomCanvasHandle } from "./canvas/PanZoomCanvas"
import { useFontsReady } from "./canvas/useFontsReady"
import { useOptionalReview } from "./ReviewContext"
import { countOf, kindStyle } from "./Typography"
import "./ComponentStateFlow.css"

const NODE_W = 268
const NODE_H = 104
const COL_GAP = 108
const ROW_GAP = 108
const MAX_PER_ROW = 3
const PAD_X = 88
const PAD_Y = 44
/** Room the layout keeps beside its columns: PAD_X on each side and 64 more on the right. */
const SIDE_ROOM = PAD_X * 2 + 64
/** How far a detouring edge swings out past the nodes it passes, and how far apart detours that run beside each other keep. */
const DETOUR = 56
const LANE = 24
const LABEL_H = 22
const LABEL_LINE = 15
const LABEL_PAD_X = 16
const LABEL_GAP = 8
/**
 * An edge label wraps to the room its arrow has. Between two nodes of a row that is the column gap, clear of both.
 * Across a row gap it is half a column pitch, about how far apart the arrows that fan out from one node into
 * neighbouring columns cross it. A label keeps to the lines that fit between two rows; a longer one ends in an
 * ellipsis, and the inspector shows it whole.
 */
const LABEL_MAX_W_BESIDE = COL_GAP - 2 * LABEL_GAP
const LABEL_MAX_W_ACROSS = (NODE_W + COL_GAP) / 2 - LABEL_GAP
const LABEL_MAX_LINES = Math.floor((ROW_GAP - 2 * LABEL_GAP - LABEL_H) / LABEL_LINE) + 1

/** Node kinds and their accent colors. A packet's own `kinds` name and color any other kind. */
const NODE_KINDS: Record<string, KindStyle> = {
  component: { label: "Component", tone: "info" },
  "example-component": { label: "Example UI", tone: "info" },
  hook: { label: "Hook", tone: "good" },
  "server-action": { label: "Server action", tone: "warn" },
  store: { label: "Store" },
  route: { label: "Route" },
}

/** Edge kinds and their colors: writes in amber, state changes in green, navigation in blue. */
const EDGE_KINDS: Record<string, KindStyle> = {
  props: { label: "props" },
  query: { label: "query" },
  mutation: { label: "mutation", tone: "warn" },
  "state-transition": { label: "state update", tone: "good" },
  redirect: { label: "redirect", tone: "info" },
  http: { label: "HTTP", tone: "warn" },
  "user-trigger": { label: "user action", tone: "info" },
}

interface FlowLayout {
  boxes: Map<string, Box>
  width: number
  height: number
}

/**
 * Rows by BFS depth from the entry node, each depth split into rows of at
 * most MAX_PER_ROW nodes, and fewer when that many columns are wider than
 * `maxWidth` canvas units, so a narrow frame shows the flow whole.
 */
function layoutFlow(flow: UiComponentFlow, maxWidth = Infinity): FlowLayout {
  const adj = new Map<string, string[]>()
  for (const edge of flow.edges) {
    if (edge.source === edge.target) continue
    adj.set(edge.source, [...(adj.get(edge.source) ?? []), edge.target])
  }

  // BFS depth from entryNodeId so execution reads naturally top-to-bottom.
  const depth = new Map<string, number>()
  const queue: string[] = []
  if (flow.nodes.some((n) => n.id === flow.entryNodeId)) {
    depth.set(flow.entryNodeId, 0)
    queue.push(flow.entryNodeId)
  }
  while (queue.length > 0) {
    const cur = queue.shift()!
    const d = depth.get(cur) ?? 0
    for (const next of adj.get(cur) ?? []) {
      if (!depth.has(next)) {
        depth.set(next, d + 1)
        queue.push(next)
      }
    }
  }
  let maxDepth = Math.max(0, ...depth.values())
  for (const node of flow.nodes) {
    if (!depth.has(node.id)) {
      maxDepth += 1
      depth.set(node.id, maxDepth)
    }
  }

  const perRow = Math.max(1, Math.min(MAX_PER_ROW, Math.floor((maxWidth - SIDE_ROOM + COL_GAP) / (NODE_W + COL_GAP))))
  const byDepth = new Map<number, UiFlowNode[]>()
  for (const node of flow.nodes) {
    const d = depth.get(node.id) ?? 0
    byDepth.set(d, [...(byDepth.get(d) ?? []), node])
  }
  const rows: UiFlowNode[][] = []
  for (const d of [...byDepth.keys()].sort((a, b) => a - b)) {
    const group = byDepth.get(d) ?? []
    for (let i = 0; i < group.length; i += perRow) {
      rows.push(group.slice(i, i + perRow))
    }
  }

  const maxRowCols = Math.max(1, ...rows.map((r) => r.length))
  const totalContentWidth = maxRowCols * NODE_W + (maxRowCols - 1) * COL_GAP
  const boxes = new Map<string, Box>()

  rows.forEach((row, rowIndex) => {
    const rowWidth = row.length * NODE_W + (row.length - 1) * COL_GAP
    const startX = PAD_X + (totalContentWidth - rowWidth) / 2
    const y = PAD_Y + rowIndex * (NODE_H + ROW_GAP)
    row.forEach((node, colIndex) => {
      boxes.set(node.id, {
        x: Math.round(startX + colIndex * (NODE_W + COL_GAP)),
        y: Math.round(y),
        w: NODE_W,
        h: NODE_H,
      })
    })
  })

  const width = totalContentWidth + SIDE_ROOM
  const height = PAD_Y * 2 + rows.length * NODE_H + Math.max(0, rows.length - 1) * ROW_GAP
  return { boxes, width, height }
}

interface RoutedFlowEdge {
  edge: UiFlowEdge
  path: string
  extent: Box
  label: { x: number; y: number; w: number; h: number; lines: string[] }
}

function labelLines(text: string, maxWidth: number): string[] {
  const lines = wrapLabel(text, maxWidth - LABEL_PAD_X, measureLabel)
  if (lines.length <= LABEL_MAX_LINES) return lines
  return [...lines.slice(0, LABEL_MAX_LINES - 1), `${lines[LABEL_MAX_LINES - 1]}…`]
}

function bezierPoint(p0: Point, p1: Point, p2: Point, p3: Point, t: number): Point {
  const u = 1 - t
  return {
    x: u * u * u * p0.x + 3 * u * u * t * p1.x + 3 * u * t * t * p2.x + t * t * t * p3.x,
    y: u * u * u * p0.y + 3 * u * u * t * p1.y + 3 * u * t * t * p2.y + t * t * t * p3.y,
  }
}

/** Points along a cubic, close enough together to test it against a node's edge. */
function samples(curve: [Point, Point, Point, Point]): Point[] {
  return Array.from({ length: 51 }, (_, i) => bezierPoint(...curve, i / 50))
}

function routeFlowEdges(flow: UiComponentFlow, layout: FlowLayout): RoutedFlowEdge[] {
  const nodeBoxes = [...layout.boxes.values()]
  const pairSet = new Set(flow.edges.map((e) => `${e.source}->${e.target}`))
  const placedLabels: Box[] = []

  // Count how many edges attach to each side of a node so ports spread cleanly.
  type Side = "top" | "bottom" | "left" | "right"
  const sideChoices = flow.edges.map((edge) => {
    const s = layout.boxes.get(edge.source)
    const t = layout.boxes.get(edge.target)
    if (!s || !t) return null
    if (edge.source === edge.target) {
      return { edge, s, t, selfLoop: true as const, sSide: "right" as Side, tSide: "right" as Side, bidirectional: false }
    }
    const bidirectional = pairSet.has(`${edge.target}->${edge.source}`)
    let sSide: Side
    let tSide: Side
    if (t.y >= s.y + s.h) {
      sSide = "bottom"
      tSide = "top"
    } else if (s.y >= t.y + t.h) {
      sSide = "top"
      tSide = "bottom"
    } else if (t.x >= s.x) {
      sSide = "right"
      tSide = "left"
    } else {
      sSide = "left"
      tSide = "right"
    }
    return { edge, s, t, selfLoop: false as const, sSide, tSide, bidirectional }
  }).filter((item): item is NonNullable<typeof item> => item !== null)

  const attachments = new Map<string, { key: string; sortKey: number }[]>()
  const addAttach = (nodeId: string, side: Side, key: string, sortKey: number) => {
    const list = attachments.get(`${nodeId}:${side}`) ?? []
    list.push({ key, sortKey })
    attachments.set(`${nodeId}:${side}`, list)
  }

  for (const item of sideChoices) {
    if (item.selfLoop) continue
    const sCenter = { x: item.s.x + item.s.w / 2, y: item.s.y + item.s.h / 2 }
    const tCenter = { x: item.t.x + item.t.w / 2, y: item.t.y + item.t.h / 2 }
    const bias = item.bidirectional ? (item.edge.source < item.edge.target ? -20 : 20) : 0
    addAttach(item.edge.source, item.sSide, `${item.edge.id}:s`, (item.sSide === "top" || item.sSide === "bottom" ? tCenter.x : tCenter.y) + bias)
    addAttach(item.edge.target, item.tSide, `${item.edge.id}:t`, (item.tSide === "top" || item.tSide === "bottom" ? sCenter.x : sCenter.y) + bias)
  }

  const slotOf = new Map<string, [number, number]>()
  for (const list of attachments.values()) {
    list.sort((a, b) => a.sortKey - b.sortKey)
    list.forEach((entry, idx) => slotOf.set(entry.key, [idx, list.length]))
  }

  const portPoint = (box: Box, side: Side, slot: number, total: number): Point => {
    const frac = (slot + 1) / (total + 1)
    switch (side) {
      case "top":
        return { x: box.x + box.w * frac, y: box.y }
      case "bottom":
        return { x: box.x + box.w * frac, y: box.y + box.h }
      case "left":
        return { x: box.x, y: box.y + box.h * frac }
      case "right":
        return { x: box.x + box.w, y: box.y + box.h * frac }
    }
  }

  const DIR: Record<Side, Point> = {
    top: { x: 0, y: -1 },
    bottom: { x: 0, y: 1 },
    left: { x: -1, y: 0 },
    right: { x: 1, y: 0 },
  }

  const isClear = (box: Box) =>
    !nodeBoxes.some((node) => intersects(box, node, LABEL_GAP)) &&
    !placedLabels.some((other) => intersects(box, other, LABEL_GAP))

  const placeLabel = (lines: string[], candidates: Point[]): RoutedFlowEdge["label"] => {
    const w = Math.ceil(Math.max(...lines.map(measureLabel))) + LABEL_PAD_X
    const h = LABEL_H + (lines.length - 1) * LABEL_LINE
    const toBox = (pt: Point): Box => ({ x: pt.x - w / 2, y: pt.y - h / 2, w, h })

    for (const pt of candidates) {
      const b = toBox(pt)
      if (isClear(b)) {
        placedLabels.push(b)
        return { x: pt.x, y: pt.y, w, h, lines }
      }
    }
    // Systematic ring search around primary midpoint so labels never collide.
    const anchor = candidates[0] ?? { x: 100, y: 100 }
    for (let radius = 24; radius <= 220; radius += 18) {
      for (let angleDeg = 0; angleDeg < 360; angleDeg += 30) {
        const rad = (angleDeg * Math.PI) / 180
        const pt = { x: anchor.x + Math.cos(rad) * radius, y: anchor.y + Math.sin(rad) * radius }
        const b = toBox(pt)
        if (isClear(b)) {
          placedLabels.push(b)
          return { x: pt.x, y: pt.y, w, h, lines }
        }
      }
    }
    const fallback = toBox(anchor)
    placedLabels.push(fallback)
    return { x: anchor.x, y: anchor.y, w, h, lines }
  }

  const portsOf = (item: (typeof sideChoices)[number]) => {
    const [sSlot, sTotal] = slotOf.get(`${item.edge.id}:s`) ?? [0, 1]
    const [tSlot, tTotal] = slotOf.get(`${item.edge.id}:t`) ?? [0, 1]
    return { sSlot, sTotal, tSlot, tTotal, start: portPoint(item.s, item.sSide, sSlot, sTotal), end: portPoint(item.t, item.tSide, tSlot, tTotal) }
  }
  // Whether the straight path between an edge's ports crosses a node, so the edge must go around.
  const crossesNode = (item: (typeof sideChoices)[number]) => {
    const { start, end } = portsOf(item)
    return nodeBoxes.some((box) => {
      if (box === item.s || box === item.t) return false
      return [0.2, 0.35, 0.5, 0.65, 0.8].some((t) => {
        const pt = { x: start.x + (end.x - start.x) * t, y: start.y + (end.y - start.y) * t }
        return pt.x > box.x - 6 && pt.x < box.x + box.w + 6 && pt.y > box.y - 6 && pt.y < box.y + box.h + 6
      })
    })
  }

  // A detour swings out to a corridor past every node in the rows it spans. A cubic only gets three quarters of the
  // way to its control points, so they sit beyond the corridor, where the curve's peak reaches it. Shorter detours
  // go first and take the inner lanes, so detours nested on one side keep a lane apart instead of running on top of
  // each other. Near its ends a curve can still clip a neighbour's corner, so its corridor steps further out, on the
  // nearer side first, until the curve clears every node.
  const lanes: { side: "left" | "right"; top: number; bottom: number; out: number }[] = []
  const detours = new Map<string, [Point, Point, Point, Point]>()
  const spanOf = (item: (typeof sideChoices)[number]) => ({ top: Math.min(item.s.y, item.t.y), bottom: Math.max(item.s.y + item.s.h, item.t.y + item.t.h) })
  const crossing = sideChoices.filter((item) => !item.selfLoop && crossesNode(item))
  crossing.sort((a, b) => spanOf(a).bottom - spanOf(a).top - (spanOf(b).bottom - spanOf(b).top))
  for (const item of crossing) {
    const { sSlot, sTotal, tSlot, tTotal, start, end } = portsOf(item)
    const { top, bottom } = spanOf(item)
    const spanned = nodeBoxes.filter((box) => box.y < bottom && box.y + box.h > top)
    const firstOut = (side: "left" | "right") =>
      Math.max(DETOUR, ...lanes.filter((lane) => lane.side === side && lane.top < bottom && top < lane.bottom).map((lane) => lane.out + LANE))
    const around = (side: "left" | "right", out: number): [Point, Point, Point, Point] => {
      const a = portPoint(item.s, side, sSlot, sTotal)
      const b = portPoint(item.t, side, tSlot, tTotal)
      const corridor = side === "right" ? Math.max(...spanned.map((box) => box.x + box.w)) + out : Math.min(...spanned.map((box) => box.x)) - out
      const reach = (from: number) => (corridor - 0.25 * from) / 0.75
      return [a, { x: reach(a.x), y: a.y }, { x: reach(b.x), y: b.y }, b]
    }
    const clear = (curve: [Point, Point, Point, Point]) =>
      samples(curve).every((pt) => !nodeBoxes.some((box) => box !== item.s && box !== item.t && pt.x > box.x - 4 && pt.x < box.x + box.w + 4 && pt.y > box.y - 4 && pt.y < box.y + box.h + 4))
    const sides: ("left" | "right")[] = (start.x + end.x) / 2 >= layout.width / 2 ? ["right", "left"] : ["left", "right"]
    const options = [0, 1, 2].flatMap((step) => sides.map((side) => ({ side, out: firstOut(side) + step * DETOUR })))
    const chosen = options.find((option) => clear(around(option.side, option.out))) ?? options[0]!
    lanes.push({ side: chosen.side, top, bottom, out: chosen.out })
    detours.set(item.edge.id, around(chosen.side, chosen.out))
  }

  /** The curve straight from port to port, bowed apart from its reverse when an edge runs both ways. */
  const direct = (item: (typeof sideChoices)[number]): [Point, Point, Point, Point] => {
    const { start: p0, end: p3 } = portsOf(item)
    const vertical = item.sSide === "top" || item.sSide === "bottom"
    const span = vertical ? Math.abs(p3.y - p0.y) : Math.abs(p3.x - p0.x)
    const pull = Math.max(40, span * 0.44)
    const bow = item.bidirectional ? (item.edge.source < item.edge.target ? -28 : 28) : 0
    const p1 = { x: p0.x + DIR[item.sSide].x * pull + (vertical ? bow : 0), y: p0.y + DIR[item.sSide].y * pull + (vertical ? 0 : bow) }
    const p2 = { x: p3.x + DIR[item.tSide].x * pull + (vertical ? bow : 0), y: p3.y + DIR[item.tSide].y * pull + (vertical ? 0 : bow) }
    return [p0, p1, p2, p3]
  }

  return sideChoices.map((item) => {
    const lines = labelLines(item.edge.label, item.sSide === "left" || item.sSide === "right" ? LABEL_MAX_W_BESIDE : LABEL_MAX_W_ACROSS)
    if (item.selfLoop) {
      const start = { x: item.s.x + item.s.w, y: item.s.y + 28 }
      const end = { x: item.s.x + item.s.w, y: item.s.y + item.s.h - 28 }
      const reach = 74
      const c1 = { x: start.x + reach, y: start.y - 24 }
      const c2 = { x: end.x + reach, y: end.y + 24 }
      const path = `M${start.x},${start.y} C${c1.x},${c1.y} ${c2.x},${c2.y} ${end.x},${end.y}`
      const mid = bezierPoint(start, c1, c2, end, 0.5)
      const label = placeLabel(lines, [{ x: mid.x + 18, y: mid.y }, mid])
      const extent = boundsOf([
        { x: start.x, y: c1.y, w: reach, h: c2.y - c1.y },
        { x: label.x - label.w / 2, y: label.y - label.h / 2, w: label.w, h: label.h },
      ])
      return {
        edge: item.edge,
        path,
        extent: { x: extent.left, y: extent.top, w: extent.right - extent.left, h: extent.bottom - extent.top },
        label,
      }
    }

    const [p0, p1, p2, p3] = detours.get(item.edge.id) ?? direct(item)
    const path = `M${p0.x},${p0.y} C${p1.x},${p1.y} ${p2.x},${p2.y} ${p3.x},${p3.y}`
    const stops = [0.5, 0.38, 0.62, 0.28, 0.72, 0.2, 0.8].map((t) => bezierPoint(p0, p1, p2, p3, t))
    const label = placeLabel(lines, stops)
    // The curve itself, not its control points, which a detour sets far past where the curve reaches.
    const extent = boundsOf([
      ...samples([p0, p1, p2, p3]).map((pt) => ({ x: pt.x, y: pt.y, w: 0, h: 0 })),
      { x: label.x - label.w / 2, y: label.y - label.h / 2, w: label.w, h: label.h },
    ])
    return {
      edge: item.edge,
      path,
      extent: { x: extent.left, y: extent.top, w: extent.right - extent.left, h: extent.bottom - extent.top },
      label,
    }
  })
}

function FlowCanvas({ flow }: { flow: UiComponentFlow }) {
  const review = useOptionalReview()
  const [selectedId, setSelectedId] = useState<string | undefined>(undefined)
  const fontsReady = useFontsReady()
  const canvasRef = useRef<PanZoomCanvasHandle>(null)
  const markerId = useId().replace(/:/g, "")

  useEffect(() => {
    setSelectedId(undefined)
  }, [flow.id])

  const kinds = useOptionalReview()?.review.kinds
  const edgeKind = (kind: string) => kindStyle(kind, EDGE_KINDS, kinds)
  const nodeKind = (kind: string) => kindStyle(kind, NODE_KINDS, kinds)
  const [fitWidth, setFitWidth] = useState(Infinity)
  const layout = useMemo(() => layoutFlow(flow, fitWidth), [flow, fitWidth])
  const routed = useMemo(() => routeFlowEdges(flow, layout), [flow, layout, fontsReady])

  const bounds = useMemo(
    () =>
      boundsOf(
        [
          ...layout.boxes.values(),
          ...routed.map((item) => item.extent),
        ],
        24,
      ),
    [layout, routed],
  )

  const selectedNode = flow.nodes.find((n) => n.id === selectedId)
  const selectedEdge = flow.edges.find((e) => e.id === selectedId)
  const hasSelection = Boolean(selectedNode || selectedEdge)
  const nodeById = useMemo(() => new Map(flow.nodes.map((n) => [n.id, n])), [flow.nodes])

  const isConnectedEdge = (edge: UiFlowEdge) =>
    selectedId === edge.id || selectedId === edge.source || selectedId === edge.target

  const isConnectedNode = (nodeId: string) =>
    selectedId === nodeId ||
    flow.edges.some((edge) => isConnectedEdge(edge) && (edge.source === nodeId || edge.target === nodeId))

  const incomingEdges = selectedNode ? flow.edges.filter((e) => e.target === selectedNode.id) : []
  const outgoingEdges = selectedNode ? flow.edges.filter((e) => e.source === selectedNode.id) : []

  return (
    <div className="csf-panel" data-component-flow={flow.id}>
      <div className="csf-bar">
        <p className="lt-meta">
          <span>{countOf(flow.nodes.length, "node")}</span>
          <span>{countOf(flow.edges.length, "transition")}</span>
          <span>Click any node or edge to inspect code</span>
        </p>
        <ul className="csf-legend" aria-label="Node and transition types">
          {[...new Set(flow.nodes.map((node) => node.kind))].map((kind) => (
            <li key={`node:${kind}`}>
              <span className="lt-status" data-tone={nodeKind(kind).tone}>
                {nodeKind(kind).label}
              </span>
            </li>
          ))}
          {[...new Set(flow.edges.map((edge) => edge.kind))].map((kind) => (
            <li key={`edge:${kind}`}>
              <span className="csf-edge-key" data-tone={edgeKind(kind).tone}>
                {edgeKind(kind).label}
              </span>
            </li>
          ))}
        </ul>
      </div>

      <div className="lt-canvas-stage">
        <PanZoomCanvas
          ref={canvasRef}
          label={flow.title}
          bounds={bounds}
          fitKey={flow.id}
          className="csf-canvas"
          autoHeight={{ min: 440, max: 760 }}
          onFitWidth={setFitWidth}
        >
          <svg
            className="lt-edges"
            width={Math.max(layout.width, bounds.right + 40)}
            height={Math.max(layout.height, bounds.bottom + 40)}
            aria-hidden="true"
          >
            <defs>
              {TONES.map((tone) => (
                <marker
                  key={tone}
                  id={`${markerId}-${tone}`}
                  viewBox="0 0 10 10"
                  refX="9"
                  refY="5"
                  markerWidth="7"
                  markerHeight="7"
                  orient="auto-start-reverse"
                  className="csf-marker"
                  data-tone={tone}
                >
                  <path d="M0,0 L10,5 L0,10 z" className="lt-edge-marker" />
                </marker>
              ))}
            </defs>
            {routed.map(({ edge, path }) => {
              const tone = edgeKind(edge.kind).tone
              return (
                <path
                  key={edge.id}
                  d={path}
                  className="lt-edge csf-edge"
                  data-route-ends={`${edge.source} ${edge.target}`}
                  data-tone={tone}
                  data-dimmed={hasSelection && !isConnectedEdge(edge) ? "" : undefined}
                  markerEnd={`url(#${markerId}-${tone})`}
                />
              )
            })}
          </svg>

          {flow.nodes.map((node) => {
            const box = layout.boxes.get(node.id)
            if (!box) return null
            const selected = selectedId === node.id
            const dimmed = hasSelection && !isConnectedNode(node.id)
            return (
              <button
                key={node.id}
                type="button"
                className="csf-node"
                data-canvas-node=""
                data-node-id={node.id}
                data-tone={nodeKind(node.kind).tone}
                data-entry={node.id === flow.entryNodeId ? "" : undefined}
                data-selected={selected ? "" : undefined}
                data-dimmed={dimmed ? "" : undefined}
                style={{ left: box.x, top: box.y, width: box.w, height: box.h }}
                onClick={() => setSelectedId(selected ? undefined : node.id)}
                aria-pressed={selected}
              >
                <span className="csf-node-head">
                  <span className="csf-node-kind">{nodeKind(node.kind).label}</span>
                  {node.id === flow.entryNodeId && <span className="csf-entry-tag">Entry</span>}
                </span>
                <span className="csf-node-symbol lt-mono" title={node.symbol}>
                  {node.symbol}
                </span>
                <span className="csf-node-summary">{node.summary}</span>
              </button>
            )
          })}

          {routed.map(({ edge, label }) => {
            const tone = edgeKind(edge.kind).tone
            const selected = selectedId === edge.id
            return (
              <button
                key={edge.id}
                type="button"
                className="lt-edge-label csf-edge-label"
                data-edge-label=""
                data-tone={tone}
                data-selected={selected ? "" : undefined}
                data-dimmed={hasSelection && !isConnectedEdge(edge) ? "" : undefined}
                style={{ left: label.x, top: label.y, width: label.w, height: label.h }}
                onClick={() => setSelectedId(selected ? undefined : edge.id)}
                aria-pressed={selected}
                title={`${edge.label} (${edgeKind(edge.kind).label})`}
              >
                {label.lines.map((line, index) => (
                  <span key={index}>{line}</span>
                ))}
              </button>
            )
          })}
        </PanZoomCanvas>

        {hasSelection && (
          <aside className="lt-canvas-inspector" aria-label="Flow inspector" data-inspector="">
            <button
              type="button"
              className="lt-button lt-canvas-inspector-close"
              data-variant="ghost"
              data-icon-only=""
              onClick={() => setSelectedId(undefined)}
              aria-label="Close inspector"
            >
              <X aria-hidden="true" />
            </button>

            {selectedNode && (
              <div className="csf-inspector" data-inspector-kind="ui-node">
                <p className="lt-eyebrow">{nodeKind(selectedNode.kind).label}</p>
                <h3 className="csf-inspector-symbol lt-mono">{selectedNode.symbol}</h3>
                <p className="csf-inspector-summary">{selectedNode.summary}</p>

                {selectedNode.anchors && selectedNode.anchors.length > 0 && review && (
                  <button
                    type="button"
                    className="lt-button"
                    onClick={() =>
                      review.openEvidence({ kind: "anchors", title: selectedNode.symbol, anchors: selectedNode.anchors ?? [] })
                    }
                  >
                    <FileCode2 aria-hidden="true" />
                    Code ({selectedNode.anchors.length})
                  </button>
                )}

                {incomingEdges.length > 0 && (
                  <section className="csf-inspector-section">
                    <h4>Incoming ({incomingEdges.length})</h4>
                    <ul className="csf-rel-list">
                      {incomingEdges.map((edge) => (
                        <li key={edge.id}>
                          <button type="button" className="csf-rel-link" onClick={() => setSelectedId(edge.source)}>
                            <ArrowLeft aria-hidden="true" />
                            <span className="lt-mono">{nodeById.get(edge.source)?.symbol ?? edge.source}</span>
                          </button>
                          <p>{edge.label}</p>
                        </li>
                      ))}
                    </ul>
                  </section>
                )}

                {outgoingEdges.length > 0 && (
                  <section className="csf-inspector-section">
                    <h4>Outgoing ({outgoingEdges.length})</h4>
                    <ul className="csf-rel-list">
                      {outgoingEdges.map((edge) => (
                        <li key={edge.id}>
                          <button type="button" className="csf-rel-link" onClick={() => setSelectedId(edge.target)}>
                            <ArrowRight aria-hidden="true" />
                            <span className="lt-mono">{nodeById.get(edge.target)?.symbol ?? edge.target}</span>
                          </button>
                          <p>{edge.label}</p>
                        </li>
                      ))}
                    </ul>
                  </section>
                )}
              </div>
            )}

            {selectedEdge && (
              <div className="csf-inspector" data-inspector-kind="ui-edge">
                <p className="lt-eyebrow">{edgeKind(selectedEdge.kind).label}</p>
                <h3 className="csf-inspector-title">Transition</h3>
                <p className="csf-inspector-route lt-mono">
                  {nodeById.get(selectedEdge.source)?.symbol ?? selectedEdge.source} →{" "}
                  {nodeById.get(selectedEdge.target)?.symbol ?? selectedEdge.target}
                </p>
                <p className="csf-inspector-summary">{selectedEdge.label}</p>
                {selectedEdge.anchors && selectedEdge.anchors.length > 0 && review && (
                  <button
                    type="button"
                    className="lt-button"
                    onClick={() =>
                      review.openEvidence({
                        kind: "anchors",
                        title: `${nodeById.get(selectedEdge.source)?.symbol ?? selectedEdge.source} to ${nodeById.get(selectedEdge.target)?.symbol ?? selectedEdge.target}`,
                        anchors: selectedEdge.anchors ?? [],
                      })
                    }
                  >
                    <FileCode2 aria-hidden="true" />
                    Code ({selectedEdge.anchors.length})
                  </button>
                )}
              </div>
            )}
          </aside>
        )}
      </div>
    </div>
  )
}

export interface ComponentStateFlowProps {
  flows: UiComponentFlow[]
}

/** Interactive UI component boundary and state transition map with masked edge labels. */
export function ComponentStateFlow({ flows }: ComponentStateFlowProps) {
  const [flowId, setFlowId] = useState(flows[0]?.id ?? "")
  const active = flows.find((f) => f.id === flowId) ?? flows[0]
  if (!active) return null

  if (flows.length === 1) {
    return <FlowCanvas flow={active} />
  }

  return (
    <div className="csf" data-component-state-flow="">
      <Tabs value={active.id} onValueChange={(value) => value && setFlowId(value)}>
        <TabsList aria-label="UI component flows">
          {flows.map((flow) => (
            <TabsTab key={flow.id} value={flow.id} data-flow-tab={flow.id}>
              {flow.title}
            </TabsTab>
          ))}
        </TabsList>
        {flows.map((flow) => (
          <TabsPanel key={flow.id} value={flow.id} className="csf-tab-panel">
            <FlowCanvas flow={flow} />
          </TabsPanel>
        ))}
      </Tabs>
    </div>
  )
}
