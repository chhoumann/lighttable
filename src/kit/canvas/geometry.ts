/*
  Edge routing shared by the architecture map and the journey canvas.
  Boxes are in canvas units. Edges leave and enter through the facing sides;
  when that straight path would cross another box, the edge leaves and
  enters on one side and swings around it instead: past the column's side
  for boxes stacked above each other, over or under the row for boxes side
  by side. Ports spread along a side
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
}

export interface RoutedEdge {
  id: string
  path: string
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

function bezierAt(p: [Point, Point, Point, Point], t: number): Point {
  const u = 1 - t
  const [a, b, c, d] = p
  return {
    x: u * u * u * a.x + 3 * u * u * t * b.x + 3 * u * t * t * c.x + t * t * t * d.x,
    y: u * u * u * a.y + 3 * u * u * t * b.y + 3 * u * t * t * c.y + t * t * t * d.y,
  }
}

export function intersects(a: Box, b: Box, margin = 0): boolean {
  return a.x < b.x + b.w + margin && b.x < a.x + a.w + margin && a.y < b.y + b.h + margin && b.y < a.y + a.h + margin
}

/** Greedy word wrap with the label font, so the browser breaks the lines where the layout expects. */
export function wrapLabel(text: string, maxWidth: number, measure: (text: string) => number): string[] {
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

export function routeEdges(
  boxes: ReadonlyMap<string, Box>,
  edges: readonly EdgeInput[],
  measure: (text: string) => number,
  maxLabelWidth = Infinity,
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
  }
  const ends = edges.flatMap((edge): End[] => {
    const source = boxes.get(edge.source)
    const target = boxes.get(edge.target)
    if (!source || !target) return []
    const [sourceSide, targetSide] = sides(source, target)
    if (!blocked(port(source, sourceSide, 0, 1), port(target, targetSide, 0, 1), [source, target])) {
      return [{ edge, source, target, sourceSide, targetSide }]
    }
    const top = Math.min(source.y, target.y)
    const bottom = Math.max(source.y + source.h, target.y + target.h)
    const left = Math.min(source.x, target.x)
    const right = Math.max(source.x + source.w, target.x + target.w)
    if (sourceSide === "left" || sourceSide === "right") {
      const row = nodeBoxes.filter((box) => box.y < bottom && box.y + box.h > top && box.x < right && box.x + box.w > left)
      const below = Math.max(...row.map((box) => box.y + box.h)) + DETOUR
      const above = Math.min(...row.map((box) => box.y)) - DETOUR
      const middle = (center(source).y + center(target).y) / 2
      const side: Side = below - middle <= middle - above ? "bottom" : "top"
      return [{ edge, source, target, sourceSide: side, targetSide: side, detour: side === "bottom" ? below : above }]
    }
    const column = nodeBoxes.filter((box) => box.y < bottom && box.y + box.h > top)
    const outRight = Math.max(...column.map((box) => box.x + box.w)) + DETOUR
    const outLeft = Math.min(...column.map((box) => box.x)) - DETOUR
    const middle = (center(source).x + center(target).x) / 2
    const side: Side = outRight - middle <= middle - outLeft ? "right" : "left"
    return [{ edge, source, target, sourceSide: side, targetSide: side, detour: side === "right" ? outRight : outLeft }]
  })

  const attachments = new Map<string, { key: string; along: number }[]>()
  const attach = (nodeId: string, side: Side, key: string, other: Point) => {
    const list = attachments.get(`${nodeId}:${side}`) ?? []
    list.push({ key, along: side === "top" || side === "bottom" ? other.x : other.y })
    attachments.set(`${nodeId}:${side}`, list)
  }
  for (const { edge, source, target, sourceSide, targetSide } of ends) {
    attach(edge.source, sourceSide, `${edge.id}:s`, center(target))
    attach(edge.target, targetSide, `${edge.id}:t`, center(source))
  }
  const slotOf = new Map<string, [number, number]>()
  for (const list of attachments.values()) {
    list.sort((a, b) => a.along - b.along)
    list.forEach((item, index) => slotOf.set(item.key, [index, list.length]))
  }

  const placed: Box[] = []

  return ends.map(({ edge, source, target, sourceSide, targetSide, detour }) => {
    const [sourceSlot, sourceSlots] = slotOf.get(`${edge.id}:s`) ?? [0, 1]
    const [targetSlot, targetSlots] = slotOf.get(`${edge.id}:t`) ?? [0, 1]
    const start = port(source, sourceSide, sourceSlot, sourceSlots)
    const end = port(target, targetSide, targetSlot, targetSlots)
    const vertical = sourceSide === "top" || sourceSide === "bottom"
    const span = vertical ? Math.abs(end.y - start.y) : Math.abs(end.x - start.x)
    const pull = Math.max(36, span * 0.45)
    // A cubic whose control points share one coordinate peaks three quarters of the way there.
    const reach = (from: number) => (detour === undefined ? 0 : (detour - 0.25 * from) / 0.75)
    const c1 =
      detour === undefined
        ? { x: start.x + DIRECTION[sourceSide].x * pull, y: start.y + DIRECTION[sourceSide].y * pull }
        : vertical
          ? { x: start.x, y: reach(start.y) }
          : { x: reach(start.x), y: start.y }
    const c2 =
      detour === undefined
        ? { x: end.x + DIRECTION[targetSide].x * pull, y: end.y + DIRECTION[targetSide].y * pull }
        : vertical
          ? { x: end.x, y: reach(end.y) }
          : { x: reach(end.x), y: end.y }
    const curve: [Point, Point, Point, Point] = [start, c1, c2, end]
    const path = `M${start.x},${start.y} C${c1.x},${c1.y} ${c2.x},${c2.y} ${end.x},${end.y}`
    const hull = curve.map((point) => ({ x: point.x, y: point.y, w: 0, h: 0 }))
    if (!edge.label) return { id: edge.id, path, extent: boxOf(hull) }

    const lines = wrapLabel(edge.label, maxLabelWidth - LABEL_PADDING_X, measure)
    const w = Math.ceil(Math.max(...lines.map(measure))) + LABEL_PADDING_X
    const h = LABEL_HEIGHT + (lines.length - 1) * LABEL_LINE
    const boxAt = (t: number): Box => {
      const point = bezierAt(curve, t)
      return { x: point.x - w / 2, y: point.y - h / 2, w, h }
    }
    const clear = (box: Box) =>
      !placed.some((other) => intersects(box, other, LABEL_GAP)) &&
      !nodeBoxes.some((node) => intersects(box, node, LABEL_GAP))
    let box = LABEL_STOPS.map(boxAt).find(clear)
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
      extent: boxOf([...hull, finalBox]),
      label: { x: finalBox.x + w / 2, y: finalBox.y + h / 2, w, h, lines },
    }
  })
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

/** Text width in px for edge labels, measured with the label font. */
export function measureLabel(text: string): number {
  if (measureContext === undefined) measureContext = document.createElement("canvas").getContext("2d")
  if (!measureContext) return text.length * 6.6
  measureContext.font = `500 12px ${getComputedStyle(document.documentElement).getPropertyValue("--font-sans")}`
  return measureContext.measureText(text).width
}
