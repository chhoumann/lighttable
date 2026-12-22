import type { Box, EdgeInput, Point, RoutedEdge } from "../canvas/geometry"

/*
  The map as a list, for a column too narrow for two modules side by side:
  one card per row, and a gutter beside them that holds every line. A module's
  references of one kind share a lane, so a line is told apart by where it
  starts and never changes color on the way, and lanes keep a finger's width of
  nothing between them and any text.
*/

const LANE = 12
/** The first lane's distance from the cards: an arrowhead and a turn. */
const GUTTER = 18
const CARD_GAP = 14
/** Over a layer's name, on top of the gap every card keeps. */
const LAYER_GAP = 14
const LAYER_LABEL = 32
const CORNER = 6
/** Past this the lanes draw closer together, so a card always keeps a readable width. */
const GUTTER_MAX = 0.3

type Spots = ReadonlyMap<string, { y: number; h: number }>

/** What shares a lane: one module's lines of one kind. */
const bundleOf = (edge: EdgeInput) => `${edge.source} ${edge.kind ?? ""}`

/** The lane of each bundle, inner lanes to the shortest reaches; two bundles share one only when their reaches never pass each other. */
function lanesOf(spots: Spots, edges: readonly EdgeInput[]): { laneOf: Map<string, number>; count: number } {
  const middle = (id: string) => spots.get(id)!.y + spots.get(id)!.h / 2
  const bundles = new Map<string, EdgeInput[]>()
  for (const edge of edges) bundles.set(bundleOf(edge), [...(bundles.get(bundleOf(edge)) ?? []), edge])
  const reaches = [...bundles]
    .map(([bundle, list]) => {
      const stops = [middle(list[0]!.source), ...list.map((edge) => middle(edge.target))]
      return { bundle, low: Math.min(...stops), high: Math.max(...stops) }
    })
    .sort((a, b) => a.high - a.low - (b.high - b.low) || a.low - b.low)
  const lanes: { low: number; high: number }[][] = []
  const laneOf = new Map<string, number>()
  for (const reach of reaches) {
    let lane = lanes.findIndex((taken) => taken.every((other) => other.high + CARD_GAP < reach.low || reach.high + CARD_GAP < other.low))
    if (lane < 0) lane = lanes.push([]) - 1
    lanes[lane]!.push(reach)
    laneOf.set(reach.bundle, lane)
  }
  return { laneOf, count: lanes.length }
}

const between = (spots: Spots, edges: readonly EdgeInput[]) => edges.filter((edge) => spots.has(edge.source) && spots.has(edge.target) && edge.source !== edge.target)

/** One card per row under its layer's name, and as wide a gutter as `edges` need. */
export function layoutList(layers: readonly { id: string; label: string; nodes: readonly { id: string; height: number }[] }[], edges: readonly EdgeInput[], width: number, named: boolean) {
  const spots = new Map<string, { y: number; h: number }>()
  const bands: { id: string; label: string; y: number; h: number }[] = []
  let y = 1
  for (const layer of layers) {
    if (!layer.nodes.length) continue
    const top = y
    if (named) y += LAYER_LABEL
    for (const node of layer.nodes) {
      spots.set(node.id, { y, h: node.height })
      y += node.height + CARD_GAP
    }
    bands.push({ id: layer.id, label: layer.label, y: top, h: y - CARD_GAP - top })
    if (named) y += LAYER_GAP
  }
  const { count } = lanesOf(spots, between(spots, edges))
  const gutter = count ? Math.min(GUTTER + (count - 1) * LANE + 2, width * GUTTER_MAX) : 0
  return { boxes: new Map([...spots].map(([id, spot]) => [id, { x: 1, y: spot.y, w: width - gutter - 2, h: spot.h }])), bands }
}

/** Every line in the gutter between the cards and `width`: out of its source, along the source's lane, into its target. */
export function routeList(boxes: ReadonlyMap<string, Box>, edges: readonly EdgeInput[], width: number): RoutedEdge[] {
  const drawn = between(boxes, edges)
  if (!drawn.length) return []
  const { laneOf, count } = lanesOf(boxes, drawn)
  const middle = (id: string) => boxes.get(id)!.y + boxes.get(id)!.h / 2
  const right = [...boxes.values()].reduce((most, box) => Math.max(most, box.x + box.w), 0)
  const pitch = count > 1 ? Math.min(LANE, (width - 2 - right - GUTTER) / (count - 1)) : LANE

  // Every line's end on a card has its own height: what the card reaches for leaves by its middle, what reaches it comes in around that.
  const ports = new Map<string, number>()
  for (const [id, box] of boxes) {
    const fromAbove = (edge: EdgeInput) => middle(edge.source) < box.y
    const into = drawn.filter((edge) => edge.target === id)
    const above = into.filter(fromAbove).sort((a, b) => laneOf.get(bundleOf(b))! - laneOf.get(bundleOf(a))!)
    const below = into.filter((edge) => !fromAbove(edge)).sort((a, b) => laneOf.get(bundleOf(a))! - laneOf.get(bundleOf(b))!)
    const ends = [...above.map((edge) => edge.id), ...new Set(drawn.filter((edge) => edge.source === id).map((edge) => `from ${bundleOf(edge)}`)), ...below.map((edge) => edge.id)]
    const step = Math.min(LANE, (box.h - 24) / Math.max(1, ends.length - 1))
    ends.forEach((end, i) => ports.set(end, middle(id) + (i - (ends.length - 1) / 2) * step))
  }

  return drawn.map((edge) => {
    const x = right + GUTTER + laneOf.get(bundleOf(edge))! * pitch
    const start = ports.get(`from ${bundleOf(edge)}`)!
    const end = ports.get(edge.id)!
    const down = end > start ? 1 : -1
    const r = Math.min(CORNER, Math.abs(end - start) / 2)
    return {
      id: edge.id,
      path: `M${right},${start} L${x - r},${start} Q${x},${start} ${x},${start + down * r} L${x},${end - down * r} Q${x},${end} ${x - r},${end} L${right},${end}`,
      points: Array.from({ length: Math.ceil(Math.abs(end - start) / 3) }, (_, i): Point => ({ x, y: start + down * 3 * i })),
      extent: { x: right, y: Math.min(start, end), w: x - right + 1, h: Math.abs(end - start) },
    }
  })
}
