/*
  Edge routing shared by the architecture map and the journey canvas.
  Boxes are in canvas units. Edges leave and enter through the facing sides;
  when that straight path, or the curve drawn from its own port, would
  cross another box, the edge leaves and enters on one side and swings
  around it instead: past the column's side for boxes stacked above each
  other, over or under the row for boxes side by side. Ports spread along a side
  in the order of the far endpoints so lines don't cross at a node, and each
  label slides along its own curve until it clears every node and label.
*/

export interface Box {
  x: number
  y: number
  w: number
  h: number
}

export interface Point {
  x: number
  y: number
}

export interface EdgeInput {
  id: string
  source: string
  target: string
  label?: string
  /** What kind of line it is. In a list, one module's lines share a lane only within a kind. */
  kind?: string
}

/** A cubic Bezier: start, two control points, end. */
type Curve = [Point, Point, Point, Point]

export interface RoutedEdge {
  id: string
  path: string
  /** Points along the line, a few canvas units apart. */
  points: Point[]
  /** Everything the curve and its label cover, for fitting the view. */
  extent: Box
  /** Label box, centered on `label.x`/`label.y`, with its text already broken into lines. */
  label?: { x: number; y: number; w: number; h: number; lines: string[] }
}

type Side = "top" | "bottom" | "left" | "right"

const LABEL_HEIGHT = 22
const LABEL_LINE = 15
const LABEL_PADDING_X = 18
const LABEL_GAP = 6
const LABEL_STOPS = [0.5, 0.4, 0.6, 0.3, 0.7, 0.22, 0.78, 0.15, 0.85]
const DETOUR = 56
/**
 * How far each end pulls a curve that keeps to a lane, in spans between its
 * ends. Their difference is one span, which puts a cubic's midpoint seven
 * eighths of the way there, in the gap beyond a row it skips, and any longer
 * pull would show as a dip before the turn.
 */
const LANE_LONG = 1.45
const LANE_SHORT = 0.45
/** Canvas units between the points tested along a curve: the step lighttable qa walks a drawn edge with. */
const CURVE_STEP = 3

function sides(source: Box, target: Box): [Side, Side] {
  if (target.y >= source.y + source.h) return ["bottom", "top"]
  if (target.y + target.h <= source.y) return ["top", "bottom"]
  return target.x >= source.x ? ["right", "left"] : ["left", "right"]
}

function center(box: Box): Point {
  return { x: box.x + box.w / 2, y: box.y + box.h / 2 }
}

function port(box: Box, side: Side, slot: number, slots: number): Point {
  const t = (slot + 1) / (slots + 1)
  switch (side) {
    case "top":
      return { x: box.x + box.w * t, y: box.y }
    case "bottom":
      return { x: box.x + box.w * t, y: box.y + box.h }
    case "left":
      return { x: box.x, y: box.y + box.h * t }
    case "right":
      return { x: box.x + box.w, y: box.y + box.h * t }
  }
}

const DIRECTION: Record<Side, Point> = {
  top: { x: 0, y: -1 },
  bottom: { x: 0, y: 1 },
  left: { x: -1, y: 0 },
  right: { x: 1, y: 0 },
}

function bezierAt(p: Curve, t: number): Point {
  const u = 1 - t
  const [a, b, c, d] = p
  return {
    x: u * u * u * a.x + 3 * u * u * t * b.x + 3 * u * t * t * c.x + t * t * t * d.x,
    y: u * u * u * a.y + 3 * u * u * t * b.y + 3 * u * t * t * c.y + t * t * t * d.y,
  }
}

/** Points along a curve, CURVE_STEP canvas units apart or closer, ends left out. */
function pointsOn(curve: Curve): Point[] {
  // The control polygon is never shorter than the curve, so its length gives enough steps.
  const length = curve.slice(1).reduce((sum, point, i) => sum + Math.hypot(point.x - curve[i]!.x, point.y - curve[i]!.y), 0)
  const steps = Math.max(2, Math.ceil(length / CURVE_STEP))
  return Array.from({ length: steps - 1 }, (_, i) => bezierAt(curve, (i + 1) / steps))
}

/** A point strictly inside a box, a unit in from its edges. */
export function inside(point: Point, box: Box): boolean {
  return point.x > box.x + 1 && point.x < box.x + box.w - 1 && point.y > box.y + 1 && point.y < box.y + box.h - 1
}

export function intersects(a: Box, b: Box, margin = 0): boolean {
  return a.x < b.x + b.w + margin && b.x < a.x + a.w + margin && a.y < b.y + b.h + margin && b.y < a.y + a.h + margin
}

/** Greedy word wrap with the label font, so the browser breaks the lines where the layout expects. */
function wrapLabel(text: string, maxWidth: number, measure: (text: string) => number): string[] {
  const lines: string[] = []
  let line = ""
  for (const word of text.split(/\s+/)) {
    const next = line ? `${line} ${word}` : word
    if (line && measure(next) > maxWidth) {
      lines.push(line)
      line = word
    } else {
      line = next
    }
  }
  if (line) lines.push(line)
  return lines
}

/**
 * `obstacles` are boxes that are not nodes, such as a band's label: no curve
 * runs through one where another way to draw it runs clear, and no edge
 * label covers one.
 */
export function routeEdges(
  boxes: ReadonlyMap<string, Box>,
  edges: readonly EdgeInput[],
  measure: (text: string) => number,
  maxLabelWidth = Infinity,
  obstacles: readonly Box[] = [],
): RoutedEdge[] {
  const nodeBoxes = [...boxes.values()]
  const blocked = (from: Point, to: Point, skip: Box[]) =>
    nodeBoxes.some(
      (box) =>
        !skip.includes(box) &&
        [0.15, 0.3, 0.45, 0.6, 0.75, 0.9].some((t) => {
          const point = { x: from.x + (to.x - from.x) * t, y: from.y + (to.y - from.y) * t }
          return point.x > box.x - 4 && point.x < box.x + box.w + 4 && point.y > box.y - 4 && point.y < box.y + box.h + 4
        }),
    )
  interface End {
    edge: EdgeInput
    source: Box
    target: Box
    sourceSide: Side
    targetSide: Side
    /** The x (left or right side) or y (top or bottom side) a detouring edge swings out to. */
    detour?: number
    /** An end-to-end curve that holds the source's column, or the target's, past the row between them and turns beyond it. */
    lane?: "source" | "target"
  }
  /** The edge leaving and entering on one side, swung out past every box between its ends: on the nearer side, or with `far`, the other. */
  const detoured = ({ edge, source, target, sourceSide }: End, far = false): End => {
    const top = Math.min(source.y, target.y)
    const bottom = Math.max(source.y + source.h, target.y + target.h)
    const left = Math.min(source.x, target.x)
    const right = Math.max(source.x + source.w, target.x + target.w)
    if (sourceSide === "left" || sourceSide === "right") {
      const row = nodeBoxes.filter((box) => box.y < bottom && box.y + box.h > top && box.x < right && box.x + box.w > left)
      const below = Math.max(...row.map((box) => box.y + box.h)) + DETOUR
      const above = Math.min(...row.map((box) => box.y)) - DETOUR
      const middle = (center(source).y + center(target).y) / 2
      const side: Side = below - middle <= middle - above !== far ? "bottom" : "top"
      return { edge, source, target, sourceSide: side, targetSide: side, detour: side === "bottom" ? below : above }
    }
    const column = nodeBoxes.filter((box) => box.y < bottom && box.y + box.h > top)
    const outRight = Math.max(...column.map((box) => box.x + box.w)) + DETOUR
    const outLeft = Math.min(...column.map((box) => box.x)) - DETOUR
    const middle = (center(source).x + center(target).x) / 2
    const side: Side = outRight - middle <= middle - outLeft !== far ? "right" : "left"
    return { edge, source, target, sourceSide: side, targetSide: side, detour: side === "right" ? outRight : outLeft }
  }
  /**
   * The ways to draw an edge, in the order tried: the facing sides, or the
   * near detour when the straight line between them is blocked; then, for a
   * curve that still runs through a box, side to side and end to end where
   * the boxes do not overlap that way, end to end keeping to either column,
   * and each detour.
   */
  const choices = (edge: EdgeInput, source: Box, target: Box): End[] => {
    const [sourceSide, targetSide] = sides(source, target)
    const facing: End = { edge, source, target, sourceSide, targetSide }
    const first = blocked(port(source, sourceSide, 0, 1), port(target, targetSide, 0, 1), [source, target]) ? detoured(facing) : facing
    const across = target.x >= source.x + source.w || target.x + target.w <= source.x
    const down = target.y >= source.y + source.h || target.y + target.h <= source.y
    const sideways: End = { edge, source, target, ...(center(target).x >= center(source).x ? { sourceSide: "right", targetSide: "left" } : { sourceSide: "left", targetSide: "right" }) }
    const endways: End = { edge, source, target, ...(center(target).y >= center(source).y ? { sourceSide: "bottom", targetSide: "top" } : { sourceSide: "top", targetSide: "bottom" }) }
    const all = [first, facing, ...(across ? [sideways] : []), ...(down ? [endways, { ...endways, lane: "source" as const }, { ...endways, lane: "target" as const }] : []), detoured(facing), detoured(facing, true)]
    return all.filter((end, i) => all.findIndex((other) => other.sourceSide === end.sourceSide && other.targetSide === end.targetSide && other.detour === end.detour && other.lane === end.lane) === i)
  }
  const options = edges.flatMap((edge) => {
    const source = boxes.get(edge.source)
    const target = boxes.get(edge.target)
    return source && target ? [choices(edge, source, target)] : []
  })
  const picked = options.map(() => 0)
  let ends = options.map((list, i) => list[picked[i]!]!)

  const slotsFor = (all: readonly End[]) => {
    const attachments = new Map<string, { key: string; along: number }[]>()
    const attach = (nodeId: string, side: Side, key: string, other: Point) => {
      const list = attachments.get(`${nodeId}:${side}`) ?? []
      list.push({ key, along: side === "top" || side === "bottom" ? other.x : other.y })
      attachments.set(`${nodeId}:${side}`, list)
    }
    // An edge that keeps to a lane takes the port farthest from its other end, so the lane runs clear of what it passes.
    const away = (from: Box, to: Box): Point => ({ x: center(to).x < center(from).x ? Infinity : -Infinity, y: 0 })
    for (const { edge, source, target, sourceSide, targetSide, lane } of all) {
      attach(edge.source, sourceSide, `${edge.id}:s`, lane === "source" ? away(source, target) : center(target))
      attach(edge.target, targetSide, `${edge.id}:t`, lane === "target" ? away(target, source) : center(source))
    }
    const slots = new Map<string, [number, number]>()
    for (const list of attachments.values()) {
      list.sort((a, b) => a.along - b.along)
      list.forEach((item, index) => slots.set(item.key, [index, list.length]))
    }
    return slots
  }
  const curveOf = ({ edge, source, target, sourceSide, targetSide, detour, lane }: End, slots: Map<string, [number, number]>): Curve => {
    const [sourceSlot, sourceSlots] = slots.get(`${edge.id}:s`) ?? [0, 1]
    const [targetSlot, targetSlots] = slots.get(`${edge.id}:t`) ?? [0, 1]
    const start = port(source, sourceSide, sourceSlot, sourceSlots)
    const end = port(target, targetSide, targetSlot, targetSlots)
    const vertical = sourceSide === "top" || sourceSide === "bottom"
    const span = vertical ? Math.abs(end.y - start.y) : Math.abs(end.x - start.x)
    // The two pulls set where a curve turns: even, it turns halfway; long at one end, it runs along that end's column most of the way.
    const [sourcePull, targetPull] = lane === "source" ? [span * LANE_LONG, span * LANE_SHORT] : lane === "target" ? [span * LANE_SHORT, span * LANE_LONG] : [Math.max(36, span * 0.45), Math.max(36, span * 0.45)]
    // A cubic whose control points share one coordinate peaks three quarters of the way there.
    const reach = (from: number) => (detour === undefined ? 0 : (detour - 0.25 * from) / 0.75)
    const c1 =
      detour === undefined
        ? { x: start.x + DIRECTION[sourceSide].x * sourcePull, y: start.y + DIRECTION[sourceSide].y * sourcePull }
        : vertical
          ? { x: start.x, y: reach(start.y) }
          : { x: reach(start.x), y: start.y }
    const c2 =
      detour === undefined
        ? { x: end.x + DIRECTION[targetSide].x * targetPull, y: end.y + DIRECTION[targetSide].y * targetPull }
        : vertical
          ? { x: end.x, y: reach(end.y) }
          : { x: reach(end.x), y: end.y }
    return [start, c1, c2, end]
  }
  // The test above draws a straight line between centered ports; the curve leaves from its own port and bows. One that still runs through a box swings around instead, until none does.
  /** How badly a curve runs through what it must not: each node box it enters outweighs every obstacle it does. */
  const crossings = (curve: Curve, skip: Box[]) => {
    // A cubic stays inside its control points' hull, so only boxes that meet the hull's bounds need a test.
    const hull = boxOf(curve.map((point) => ({ ...point, w: 0, h: 0 })))
    const near = (box: Box) => intersects(box, hull) && !skip.includes(box)
    const nodes = nodeBoxes.filter(near)
    const others = obstacles.filter(near)
    if (!nodes.length && !others.length) return 0
    const points = pointsOn(curve)
    const hit = (box: Box) => points.some((point) => inside(point, box))
    return nodes.filter(hit).length * (obstacles.length + 1) + others.filter(hit).length
  }
  let slotOf = slotsFor(ends)
  // An edge whose curve runs through a box or an obstacle takes its next way to be drawn; one with none left keeps the way that crossed least, the first on a tie.
  // Only a box is worth a detour: a curve that crosses nothing but an obstacle tries the other ways into its ends and keeps its line if none runs clear.
  const best = options.map(() => ({ index: 0, score: Infinity }))
  const settled = new Set<number>()
  for (;;) {
    const through = ends.flatMap((end, i) => {
      if (settled.has(i)) return []
      const score = crossings(curveOf(end, slotOf), [end.source, end.target])
      if (score < best[i]!.score) best[i] = { index: picked[i]!, score }
      return score ? [{ i, boxes: score > obstacles.length }] : []
    })
    if (!through.length) break
    for (const { i, boxes } of through) {
      let next = picked[i]! + 1
      while (!boxes && next < options[i]!.length && options[i]![next]!.detour !== undefined) next++
      if (next < options[i]!.length) picked[i] = next
      else {
        picked[i] = best[i]!.index
        settled.add(i)
      }
    }
    ends = options.map((list, i) => list[picked[i]!]!)
    slotOf = slotsFor(ends)
  }

  const placed: Box[] = []
  const curves = ends.map((end) => curveOf(end, slotOf))
  const lines = curves.map(pointsOn)

  return ends.map((end, at) => {
    const { edge } = end
    const curve = curves[at]!
    const [start, c1, c2, finish] = curve
    const path = `M${start.x},${start.y} C${c1.x},${c1.y} ${c2.x},${c2.y} ${finish.x},${finish.y}`
    // What the curve covers as drawn: its ends and its sampled points. Its control points can swing far past it, and a frame fit to them would leave a margin no line reaches.
    const hull = [start, ...lines[at]!, finish].map((point) => ({ x: point.x, y: point.y, w: 0, h: 0 }))
    if (!edge.label) return { id: edge.id, path, points: lines[at]!, extent: boxOf(hull) }

    const text = wrapLabel(edge.label, maxLabelWidth - LABEL_PADDING_X, measure)
    const w = Math.ceil(Math.max(...text.map(measure))) + LABEL_PADDING_X
    const h = LABEL_HEIGHT + (text.length - 1) * LABEL_LINE
    const boxAt = (t: number): Box => {
      const point = bezierAt(curve, t)
      return { x: point.x - w / 2, y: point.y - h / 2, w, h }
    }
    const clear = (box: Box) =>
      !placed.some((other) => intersects(box, other, LABEL_GAP)) &&
      !nodeBoxes.some((node) => intersects(box, node, LABEL_GAP)) &&
      !obstacles.some((obstacle) => intersects(box, obstacle, LABEL_GAP))
    // A label over another line reads as that line's name, so a stop where none passes comes first.
    const stops = LABEL_STOPS.map(boxAt).filter(clear)
    let box = stops.find((stop) => !lines.some((points, other) => other !== at && points.some((point) => inside(point, stop)))) ?? stops[0]
    if (!box) {
      const mid = bezierAt(curve, 0.5)
      outer: for (let radius = 24; radius <= 240; radius += 18) {
        for (let angle = 0; angle < 360; angle += 30) {
          const rad = (angle * Math.PI) / 180
          const candidate: Box = {
            x: mid.x + Math.cos(rad) * radius - w / 2,
            y: mid.y + Math.sin(rad) * radius - h / 2,
            w,
            h,
          }
          if (clear(candidate)) {
            box = candidate
            break outer
          }
        }
      }
    }
    const finalBox = box ?? boxAt(0.5)
    placed.push(finalBox)
    return {
      id: edge.id,
      path,
      points: lines[at]!,
      extent: boxOf([...hull, finalBox]),
      label: { x: finalBox.x + w / 2, y: finalBox.y + h / 2, w, h, lines: text },
    }
  })
}

/** How many times the drawn edges run through a box that is not one of their ends. */
export function crossedBoxes(boxes: ReadonlyMap<string, Box>, edges: readonly EdgeInput[], routes: readonly RoutedEdge[]): number {
  const ends = new Map(edges.map((edge) => [edge.id, edge]))
  return routes.reduce((sum, route) => {
    const { source, target } = ends.get(route.id)!
    return sum + [...boxes].filter(([id, box]) => id !== source && id !== target && route.points.some((point) => inside(point, box))).length
  }, 0)
}

function boxOf(boxes: Box[]): Box {
  const { left, top, right, bottom } = boundsOf(boxes)
  return { x: left, y: top, w: right - left, h: bottom - top }
}

export function boundsOf(boxes: Iterable<Box>, padding = 0): { left: number; top: number; right: number; bottom: number } {
  let left = Infinity
  let top = Infinity
  let right = -Infinity
  let bottom = -Infinity
  for (const box of boxes) {
    left = Math.min(left, box.x)
    top = Math.min(top, box.y)
    right = Math.max(right, box.x + box.w)
    bottom = Math.max(bottom, box.y + box.h)
  }
  if (left === Infinity) return { left: 0, top: 0, right: 0, bottom: 0 }
  return { left: left - padding, top: top - padding, right: right + padding, bottom: bottom + padding }
}

let measureContext: CanvasRenderingContext2D | null | undefined

/** Text width in px in the page's sans, at a weight and size such as "600 14.5px". */
export function measureText(text: string, face: string): number {
  if (measureContext === undefined) measureContext = document.createElement("canvas").getContext("2d")
  if (!measureContext) return text.length * 6.6
  measureContext.font = `${face} ${getComputedStyle(document.documentElement).getPropertyValue("--font-sans")}`
  return measureContext.measureText(text).width
}

/** Text width in px for edge labels, measured with the label font. */
export const measureLabel = (text: string): number => measureText(text, "500 12px")
