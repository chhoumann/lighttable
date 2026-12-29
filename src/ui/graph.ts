/*
  Lays out a directed graph in layers. An edge that spans several layers
  takes a lane of its own through each one between, sized and placed like a
  node, so it passes beside the boxes there and never behind one. Edges turn
  only in the channels between layers, where there are no boxes: each runs
  along the flow, across on a track of its own, and along again, so any two
  cross at a right angle. A label stands where no other edge passes. Works
  in (main, cross): main runs along the flow, across a page or down it.
*/

export interface GraphEdge {
  from: string
  to: string
  /** The label's size along and across the flow, when it has one. */
  label?: { main: number; cross: number }
}

interface Placed {
  main: number
  cross: number
  /** Size along and across the flow. */
  length: number
  breadth: number
}

export interface Hop {
  from: [main: number, cross: number]
  to: [main: number, cross: number]
  /** How far along it turns to run across. None when it runs straight. */
  turn?: number
}

interface Route {
  /** Each stretch through a channel. Between two of them the edge runs straight through a layer. */
  hops: Hop[]
  /** The edge runs against the flow: it was laid out from its target, where its arrow then sits at the start. */
  reversed: boolean
  label?: { main: number; cross: number }
  /** It joins two neighbors in one block, straight across the room between them. */
  beside?: boolean
}

export interface Layout {
  nodes: Map<string, Placed>
  /** One per edge, in order. An edge from a node to itself, or to its neighbor in a block, has no hops. */
  routes: Route[]
  length: number
  breadth: number
  /** Some label found no place where only its own edge passes. */
  crowded: boolean
}

const NODE_GAP = 26
/** The most room between two edges on one side of a node, which has it when the node is wide. */
const WIDE_PORT = 44
const LANE_GAP = 14
const LANE = 14
/** Room for the turn out of a box, and for an arrowhead before the next one. */
const LEAVE = 14
const ARRIVE = 20
/** Between two tracks, and around the label of one. */
const TRACK = 12
const LABEL_AIR = 8
/** What shows of a track on each side of a label on it, so the turns at its ends are seen. */
const TURN = 16
/** How near to a corner of its box an edge may leave it. */
const CORNER = 20
/** Closer than this, two edges read as one. */
const TOUCH = 9
/** Room between two edges on one side of a node, so each keeps its own target for a pointer. */
export const PORT = 14

/** Nodes that stand side by side in one layer, in order, with the room between each two. */
export interface Block {
  ids: string[]
  gaps: number[]
}

interface Item {
  /** None for a lane an edge passes through. */
  block?: Block
  layer: number
  breadth: number
  center: number
  before: Link[]
  after: Link[]
}
interface Link {
  from: Item
  to: Item
  /** How far from the middle of each item the edge's own node is, and how wide that node is. */
  fromAt: number
  toAt: number
  fromWide: number
  toWide: number
  edge: number
  start: number
  end: number
}

/** The positions closest to `wanted` that keep the order and leave `apart[i]` between i and i + 1. */
export function spread(wanted: number[], apart: number[]): number[] {
  const offset = [0]
  for (let i = 0; i < apart.length; i++) offset.push(offset[i]! + apart[i]!)
  // Blocks that would overlap merge and settle on their mean: least squares, in one pass.
  const blocks: { sum: number; count: number }[] = []
  wanted.forEach((value, i) => {
    blocks.push({ sum: value - offset[i]!, count: 1 })
    while (blocks.length > 1 && blocks.at(-2)!.sum / blocks.at(-2)!.count > blocks.at(-1)!.sum / blocks.at(-1)!.count) {
      const last = blocks.pop()!
      blocks.at(-1)!.sum += last.sum
      blocks.at(-1)!.count += last.count
    }
  })
  const out: number[] = []
  for (const { sum, count } of blocks) for (let i = 0; i < count; i++) out.push(sum / count + offset[out.length]!)
  return out
}

/** Which edges to turn around so that no cycle is left: those that lead back to a node still being visited. */
function backEdges(ids: string[], edges: Pick<GraphEdge, "from" | "to">[]): Set<number> {
  const out = new Map(ids.map((id) => [id, [] as number[]]))
  edges.forEach((edge, i) => out.get(edge.from)!.push(i))
  const state = new Map<string, "open" | "done">()
  const back = new Set<number>()
  for (const root of ids) {
    if (state.has(root)) continue
    const stack = [{ id: root, next: 0 }]
    state.set(root, "open")
    while (stack.length) {
      const top = stack.at(-1)!
      const edge = out.get(top.id)![top.next++]
      if (edge === undefined) {
        state.set(top.id, "done")
        stack.pop()
      } else if (state.get(edges[edge]!.to) === "open") back.add(edge)
      else if (!state.has(edges[edge]!.to)) {
        state.set(edges[edge]!.to, "open")
        stack.push({ id: edges[edge]!.to, next: 0 })
      }
    }
  }
  return back
}

/** Each node one layer past its furthest parent, and a node nothing leads to right before its nearest child. */
function layerOf(ids: string[], pairs: [string, string][]): Map<string, number> {
  const waiting = new Map(ids.map((id) => [id, 0]))
  const children = new Map(ids.map((id) => [id, [] as string[]]))
  for (const [from, to] of pairs) {
    waiting.set(to, waiting.get(to)! + 1)
    children.get(from)!.push(to)
  }
  const roots = ids.filter((id) => waiting.get(id) === 0)
  const depth = new Map(ids.map((id) => [id, 0]))
  const queue = [...roots]
  for (const id of queue) {
    for (const child of children.get(id)!) {
      depth.set(child, Math.max(depth.get(child)!, depth.get(id)! + 1))
      waiting.set(child, waiting.get(child)! - 1)
      if (waiting.get(child) === 0) queue.push(child)
    }
  }
  for (const id of roots) if (children.get(id)!.length) depth.set(id, Math.min(...children.get(id)!.map((child) => depth.get(child)!)) - 1)
  return depth
}

function crossings(layers: Item[][]): number {
  let total = 0
  for (const layer of layers) {
    const links = layer.flatMap((item, i) => item.after.map((link) => [i, link.to.center] as const))
    for (let a = 0; a < links.length; a++) for (let b = a + 1; b < links.length; b++) if ((links[a]![0] - links[b]![0]) * (links[a]![1] - links[b]![1]) < 0) total++
  }
  return total
}

const mean = (values: number[]) => values.reduce((sum, value) => sum + value, 0) / values.length

/**
 * Rows for nodes that belong to zones: each zone takes rows of its own, in the order given. Two nodes of a zone that an
 * edge joins stand side by side when `roomFor` says how far apart, and otherwise never share a row, so an edge runs
 * either between neighbors or from row to row. A row holds `most` nodes at most, or one block.
 */
export function rankByZone(nodes: { id: string; zone: string }[], edges: Pick<GraphEdge, "from" | "to">[], zones: string[], most: number, roomFor: (block: string[], next: string[]) => number | undefined): { rank: Map<string, number>; blocks: Block[]; bands: { zone: string; first: number; last: number }[] } {
  const rank = new Map<string, number>()
  const blocks: Block[] = []
  let row = 0
  const bands = zones.map((zone) => {
    const ids = nodes.filter((node) => node.zone === zone).map((node) => node.id)
    const own = edges.filter((edge) => edge.from !== edge.to && ids.includes(edge.from) && ids.includes(edge.to))
    const blockOf = new Map(ids.map((id) => [id, { ids: [id], gaps: [] } as Block]))
    for (const { from, to } of own) {
      const [start, end] = [blockOf.get(from)!, blockOf.get(to)!]
      if (start === end || start.ids.length + end.ids.length > most) continue
      // To the right of where it starts, as one reads, or to the left when that side is taken.
      const isRight = start.ids.at(-1) === from && end.ids[0] === to
      if (!isRight && (start.ids[0] !== from || end.ids.at(-1) !== to)) continue
      const [left, right] = isRight ? [start, end] : [end, start]
      // Every other edge between the two would have to cross a box.
      if (own.some((edge) => (edge.from !== from || edge.to !== to) && (edge.from !== to || edge.to !== from) && ((left.ids.includes(edge.from) && right.ids.includes(edge.to)) || (right.ids.includes(edge.from) && left.ids.includes(edge.to))))) continue
      const gap = roomFor(left.ids, right.ids)
      if (gap === undefined) continue
      const joined = { ids: [...left.ids, ...right.ids], gaps: [...left.gaps, gap, ...right.gaps] }
      for (const id of joined.ids) blockOf.set(id, joined)
    }
    const members = [...new Set(blockOf.values())]
    const name = (id: string) => blockOf.get(id)!.ids[0]!
    const between = own.filter((edge) => name(edge.from) !== name(edge.to))
    const heads = members.map((block) => block.ids[0]!)
    const back = backEdges(heads, between.map((edge) => ({ from: name(edge.from), to: name(edge.to) })))
    const depth = layerOf(heads, between.map((edge, i) => (back.has(i) ? [name(edge.to), name(edge.from)] : [name(edge.from), name(edge.to)])))
    const first = row
    for (const level of [...new Set(depth.values())].sort((a, b) => a - b)) {
      let held = 0
      for (const block of members.filter((item) => depth.get(item.ids[0]!) === level)) {
        if (held && held + block.ids.length > most) [row, held] = [row + 1, 0]
        for (const id of block.ids) rank.set(id, row)
        held += block.ids.length
      }
      row++
    }
    blocks.push(...members)
    return { zone, first, last: row - 1 }
  })
  return { rank, blocks, bands }
}

export interface LayoutOptions {
  /** The least room after each layer. */
  gap?: number | ((layer: number) => number)
  /** The room at the start and the end of the channel after a layer that its edges only pass straight through. */
  clear?: (layer: number) => readonly [number, number]
  /** Labels stand across the flow on the track where an edge turns, or along it where an edge leaves its box. */
  labels?: "across" | "along"
  /** The least room between two nodes of one layer. */
  apart?: number
  /** The least room between two edges on one side of a node. */
  port?: number
  /** Fixes the layers. Without it each node goes one past its furthest parent. */
  rank?: ReadonlyMap<string, number>
  /** Nodes that stay side by side. Every node is in one. */
  blocks?: Block[]
}

/** One edge in one channel: it enters at `a`, leaves at `b`, and may carry its label here. */
interface Run {
  a: number
  b: number
  label?: { main: number; cross: number }
}
const bends = (run: Run) => Math.abs(run.a - run.b) >= 1
const extent = (run: Run, at: number | undefined): [number, number] => {
  const half = (run.label?.cross ?? 0) / 2
  return [Math.min(run.a, run.b, (at ?? run.a) - half), Math.max(run.a, run.b, (at ?? run.b) + half)]
}

/** Where a label stands: on the track itself, or on the straight stretch before or after it. */
interface Spot { cross: number; on: "track" | "before" | "after" }

/**
 * Where a run's label stands clear of every other run. On its track, with both turns in view beside it, or when the track
 * is too short for that, on the way to it or from it. `order` says which run turns first.
 */
function clearSpot(run: Run, order: Run[]): Spot | undefined {
  if (!run.label) return undefined
  const half = run.label.cross / 2
  const mine = order.indexOf(run)
  // Runs that turn later still go along where they entered, and those that turned before go where they leave.
  const passing = order.flatMap((other, i) => (i === mine ? [] : [i > mine ? other.a : other.b]))
  /** The clear place nearest to `middle`, no further from it than `reach`. */
  const near = (middle: number, reach: number) => {
    for (let off = 0; off <= reach; off += 4) for (const at of off ? [middle - off, middle + off] : [middle]) if (passing.every((cross) => Math.abs(cross - at) > half + 4)) return at
    return undefined
  }
  const [middle, track] = [(run.a + run.b) / 2, Math.abs(run.a - run.b) / 2]
  // Its own edge still runs into it, if not through its middle.
  const aside = Math.max(0, half - 10)
  const places: [Spot["on"], number, number][] = bends(run) ? [["track", middle, track - half - TURN], ["after", run.b, aside], ["before", run.a, aside], ["track", middle, track + aside]] : [["track", middle, aside]]
  for (const [on, at, reach] of places) {
    const cross = near(at, reach)
    if (cross !== undefined) return { cross, on }
  }
  return undefined
}

/** Gives every run in a channel its place in the order of turning, with the fewest crossings, none on top of another, and labels clear. */
function orderRuns(runs: Run[]): Run[] {
  const cost = (order: Run[]) => {
    let total = 0
    order.forEach((first, i) => {
      if (first.label && clearSpot(first, order) === undefined) total += 8
      for (const second of order.slice(i + 1)) {
        const [low, high] = extent({ a: first.a, b: first.b }, undefined)
        const [low2, high2] = extent({ a: second.a, b: second.b }, undefined)
        if (second.a > low && second.a < high) total++
        if (first.b > low2 && first.b < high2) total++
        // The first has come over to where the second still runs.
        if (Math.abs(first.b - second.a) < TOUCH && (bends(first) || bends(second))) total += 20
      }
    })
    return total
  }
  let best = [...runs].sort((x, y) => x.a - y.a)
  let least = cost(best)
  for (let round = 0; round < 6 && least > 0; round++) {
    const before = least
    for (const run of runs) {
      const rest = best.filter((item) => item !== run)
      for (let i = 0; i <= rest.length; i++) {
        const order = [...rest.slice(0, i), run, ...rest.slice(i)]
        const now = cost(order)
        if (now < least) [best, least] = [order, now]
      }
    }
    if (least === before) break
  }
  return best
}

/** Runs that do not meet share a track. Returns each one's track, where its label stands, and how deep every track is. */
function tracksOf(runs: Run[]): { track: Map<Run, number>; at: Map<Run, Spot>; depth: number[]; crowded: boolean } {
  const order = orderRuns(runs)
  const spots = order.flatMap((run) => (run.label ? [{ run, spot: clearSpot(run, order) }] : []))
  const at = new Map(spots.map(({ run, spot }) => [run, spot ?? { cross: (run.a + run.b) / 2, on: "track" as const }]))
  const track = new Map<Run, number>()
  const depth: number[] = []
  // One that runs straight through needs no track, only that labels keep off it.
  order.filter((run) => bends(run) || run.label).forEach((run, i, turning) => {
    const [low, high] = extent(run, at.get(run)?.cross)
    const mine = Math.max(0, ...turning.slice(0, i).flatMap((other) => { const [from, to] = extent(other, at.get(other)?.cross); return from < high + TOUCH && low < to + TOUCH ? [track.get(other)! + 1] : [] }))
    track.set(run, mine)
    depth[mine] = Math.max(depth[mine] ?? TRACK, run.label ? run.label.main + LABEL_AIR + (at.get(run)!.on === "track" ? 0 : TRACK) : TRACK)
  })
  return { track, at, depth, crowded: spots.some(({ spot }) => spot === undefined) }
}

/** `length` is every node's size along the flow. `before` and `after` keep room free on either side of a node, such as for an edge to itself. */
export function layoutGraph(nodes: { id: string; breadth: number; before?: number; after?: number }[], edges: GraphEdge[], length: number, { gap = 50, clear = () => [LEAVE, ARRIVE], labels = "across", apart: least = NODE_GAP, port = PORT, rank, blocks = nodes.map((node) => ({ ids: [node.id], gaps: [] })) }: LayoutOptions = {}): Layout {
  const ids = nodes.map((node) => node.id)
  const blockOf = new Map(blocks.flatMap((block) => block.ids.map((id) => [id, block] as const)))
  const loop = (edge: GraphEdge) => edge.from === edge.to
  const inside = (edge: GraphEdge) => blockOf.get(edge.from) === blockOf.get(edge.to)
  const real = edges.filter((edge) => !inside(edge))
  const back = rank ? new Set(real.flatMap((edge, i) => (rank.get(edge.from)! > rank.get(edge.to)! ? [i] : []))) : backEdges(ids, real)
  const pairs = real.map((edge, i): [string, string] => (back.has(i) ? [edge.to, edge.from] : [edge.from, edge.to]))
  const depth = rank ?? layerOf(ids, pairs)
  const first = Math.min(...depth.values())
  const layers: Item[][] = Array.from({ length: Math.max(...depth.values()) - first + 1 }, () => [])

  // A busy node grows until each of its edges has a place on its side.
  const breadth = new Map(nodes.map(({ id, breadth }) => [id, Math.max(breadth, Math.max(pairs.filter(([from]) => from === id).length, pairs.filter(([, to]) => to === id).length) * port + 12)]))
  const free = new Map(nodes.map(({ id, before = 0, after = 0 }) => [id, { before, after }]))
  const items = new Map<string, Item>()
  /** Each node's middle, from the middle of its item. */
  const offset = new Map<string, number>()
  for (const block of blocks) {
    let end = 0
    block.ids.forEach((id, i) => {
      const middle = end + (i ? block.gaps[i - 1]! : 0) + free.get(id)!.before + breadth.get(id)! / 2
      offset.set(id, middle)
      end = middle + breadth.get(id)! / 2 + free.get(id)!.after
    })
    const item: Item = { block, layer: depth.get(block.ids[0]!)! - first, breadth: end, center: 0, before: [], after: [] }
    for (const id of block.ids) {
      offset.set(id, offset.get(id)! - end / 2)
      items.set(id, item)
    }
    layers[item.layer]!.push(item)
  }

  // Each edge as a chain of links, one per channel, through a lane in every layer it only passes.
  const chains = pairs.map(([from, to], edge) => {
    const [start, end] = [items.get(from)!, items.get(to)!]
    const chain: Link[] = []
    let at = start
    for (let layer = start.layer + 1; layer <= end.layer; layer++) {
      const next: Item = layer === end.layer ? end : { layer, breadth: labels === "along" ? LANE : Math.max(LANE, real[edge]!.label?.cross ?? 0), center: 0, before: [], after: [] }
      if (next !== end) layers[layer]!.push(next)
      const link: Link = { from: at, to: next, fromAt: at === start ? offset.get(from)! : 0, toAt: next === end ? offset.get(to)! : 0, fromWide: at === start ? breadth.get(from)! : 0, toWide: next === end ? breadth.get(to)! : 0, edge, start: 0, end: 0 }
      at.after.push(link)
      next.before.push(link)
      chain.push(link)
      at = next
    }
    return chain
  })

  // Order each layer by where its neighbors sit, back and forth, and keep the order with the fewest crossings.
  const number = () => layers.forEach((layer) => layer.forEach((item, i) => (item.center = i)))
  number()
  let best = layers.map((layer) => [...layer])
  let fewest = crossings(layers)
  for (let round = 0; round < 12 && fewest > 0; round++) {
    const forward = round % 2 === 0
    for (const layer of forward ? layers : [...layers].reverse()) {
      const wish = new Map(layer.map((item) => {
        const near = forward ? item.before.map((link) => link.from.center) : item.after.map((link) => link.to.center)
        return [item, near.length ? mean(near) : item.center]
      }))
      layer.sort((a, b) => wish.get(a)! - wish.get(b)!)
      layer.forEach((item, i) => (item.center = i))
    }
    const now = crossings(layers)
    if (now < fewest) {
      fewest = now
      best = layers.map((layer) => [...layer])
    }
  }

  // Pull every item toward its neighbors, as far as the order and the gaps allow.
  const apart = best.map((layer) => layer.slice(1).map((item, i) => (item.breadth + layer[i]!.breadth) / 2 + (item.block && layer[i]!.block ? least : LANE_GAP)))
  best.forEach((layer, i) => {
    let at = 0
    layer.forEach((item, k) => (item.center = k === 0 ? 0 : (at += apart[i]![k - 1]!)))
    layer.forEach((item) => (item.center -= at / 2))
  })
  for (let round = 0; round < 16; round++) {
    const order = best.map((_, i) => (round % 2 ? best.length - 1 - i : i))
    for (const i of order) {
      const layer = best[i]!
      const wanted = layer.map((item) => {
        const near = [...item.before.map((link) => link.from.center + link.fromAt - link.toAt), ...item.after.map((link) => link.to.center + link.toAt - link.fromAt)]
        return near.length ? mean(near) : item.center
      })
      spread(wanted, apart[i]!).forEach((center, k) => (layer[k]!.center = center))
    }
  }

  // Edges leave a side in the order of where they go, so two from one node never cross at its edge.
  const ports = (links: Link[], side: "start" | "end", middle: number, breadth: number, far: (link: Link) => number) => {
    links.sort((a, b) => far(a) - far(b) || a.edge - b.edge)
    const step = Math.min(WIDE_PORT, Math.max(port, (breadth - 28) / Math.max(1, links.length - 1)))
    links.forEach((link, i) => (link[side] = middle + (i - (links.length - 1) / 2) * step))
  }
  for (const item of best.flat()) {
    for (const at of item.block?.ids.map((id) => ({ offset: offset.get(id)!, breadth: breadth.get(id)! })) ?? [{ offset: 0, breadth: 0 }]) {
      ports(item.after.filter((link) => link.fromAt === at.offset), "start", item.center + at.offset, at.breadth, (link) => link.to.center + link.toAt)
      ports(item.before.filter((link) => link.toAt === at.offset), "end", item.center + at.offset, at.breadth, (link) => link.from.center + link.fromAt)
    }
  }

  // Between two boxes that stand one above the other the straight way is best, where an edge has a side of a box to itself and can leave it anywhere.
  for (const link of best.flat().flatMap((item) => item.after)) {
    if (!link.from.block || !link.to.block) continue
    const alone = { start: link.from.after.filter((other) => other.fromAt === link.fromAt).length === 1, end: link.to.before.filter((other) => other.toAt === link.toAt).length === 1 }
    const fits = (at: number) => Math.abs(at - link.from.center - link.fromAt) <= link.fromWide / 2 - CORNER && Math.abs(at - link.to.center - link.toAt) <= link.toWide / 2 - CORNER
    const at = alone.start && alone.end ? (link.start + link.end) / 2 : alone.end ? link.start : alone.start ? link.end : undefined
    if (at !== undefined && fits(at)) link.start = link.end = at
  }

  // A jog of a few pixels reads as a mistake, so an edge that nearly runs straight does: its lanes move to where it ends, and its end to where it comes from.
  for (const [i, layer] of [...best.entries()].reverse()) layer.forEach((item, k) => {
    const [before, after] = [item.before[0], item.after[0]]
    if (item.block || !before || !after) return
    for (const at of [after.end, before.start]) {
      if (item.center === at || Math.abs(item.center - at) >= 12) continue
      if ((k && at - layer[k - 1]!.center < apart[i]![k - 1]! - LANE_GAP / 2) || (k < layer.length - 1 && layer[k + 1]!.center - at < apart[i]![k]! - LANE_GAP / 2)) continue
      item.center = before.end = after.start = at
      break
    }
  })
  for (const item of best.flat()) for (const link of item.block ? item.before : []) {
    if (Math.abs(link.start - link.end) < 12 && !item.before.some((other) => other !== link && Math.abs(other.end - link.start) < PORT)) link.end = link.start
  }

  const channels = best.slice(0, -1).map((_, layer) => {
    const [after, before] = clear(layer)
    const runs = new Map<Link, Run>()
    let words = 0
    for (const chain of chains) for (const link of chain) {
      if (link.from.layer !== layer) continue
      const label = real[link.edge]!.label
      if (labels === "along" && label && link === chain[0]) words = Math.max(words, label.main + LABEL_AIR)
      runs.set(link, { a: link.start, b: link.end, ...(labels === "across" && label && chain.length === 1 && { label }) })
    }
    const { track, at, depth, crowded } = tracksOf([...runs.values()])
    const used = depth.reduce((sum, size) => sum + size, 0)
    const size = Math.max(typeof gap === "number" ? gap : gap(layer), after + words + used + before)
    // What the tracks leave over goes to both sides of them, or to the words along the flow.
    const spare = size - after - words - used - before
    const first = after + words + (labels === "along" ? spare : spare / 2)
    /** How far into the channel a run turns, and where its label is. */
    const where = (run: Run): { turn: number; words: number } => {
      const row = track.get(run)!
      const start = first + depth.slice(0, row).reduce((sum, value) => sum + value, 0)
      const [middle, words, on] = [start + depth[row]! / 2, (run.label?.main ?? 0) + LABEL_AIR, at.get(run)?.on ?? "track"]
      if (on === "after") return { turn: start + TRACK / 2, words: start + TRACK + words / 2 }
      if (on === "before") return { turn: start + words + TRACK / 2, words: start + words / 2 }
      return { turn: middle, words: middle }
    }
    return { runs, track, at, where, size, crowded, words: after + (words + (labels === "along" ? spare : 0)) / 2 }
  })
  // A label beside the outermost edge makes the drawing wider.
  const spans = [...best.flat().map((item) => [item.center, item.breadth / 2] as const), ...channels.flatMap(({ at }) => [...at].map(([run, { cross }]) => [cross, run.label!.cross / 2] as const))]
  const top = Math.min(...spans.map(([center, half]) => center - half))
  const bottom = Math.max(...spans.map(([center, half]) => center + half))
  const starts: number[] = []
  best.forEach((_, i) => starts.push(i === 0 ? 0 : starts[i - 1]! + length + channels[i - 1]!.size))

  const routed = chains.map((chain, i): Route => {
    const label = real[i]!.label
    let place: Route["label"]
    const hops = chain.map((link, k): Hop => {
      const channel = channels[link.from.layer]!
      const base = starts[link.from.layer]! + length
      const run = channel.runs.get(link)!
      const at = channel.track.has(run) ? channel.where(run) : undefined
      if (run.label) place = { main: base + at!.words, cross: channel.at.get(run)!.cross - top }
      else if (label && labels === "along" && k === 0) place = { main: base + channel.words, cross: link.start - top }
      return { from: [base, link.start - top], to: [starts[link.to.layer]!, link.end - top], ...(bends(run) && { turn: base + at!.turn }) }
    })
    // Across the flow a long edge has room for its label in a lane, where nothing else is.
    if (label && !place) {
      const lane = chain[Math.floor((chain.length - 1) / 2)]!.to
      place = { main: starts[lane.layer]! + length / 2, cross: lane.center - top }
    }
    return { hops, reversed: back.has(i), ...(place && { label: place }) }
  })
  let next = 0
  return {
    nodes: new Map([...items].map(([id, item]) => [id, { main: starts[item.layer]!, cross: item.center + offset.get(id)! - breadth.get(id)! / 2 - top, length, breadth: breadth.get(id)! }])),
    routes: edges.map((edge) => (inside(edge) ? { hops: [], reversed: false, ...(!loop(edge) && { beside: true }) } : routed[next++]!)),
    length: starts.at(-1)! + length,
    breadth: bottom - top,
    crowded: channels.some((channel) => channel.crowded),
  }
}

/** The corners an edge goes through, ends included. */
export function cornersOf(hops: Hop[]): [main: number, cross: number][] {
  return hops.flatMap(({ from, to, turn }) => (turn === undefined ? [from, to] : [from, [turn, from[1]], [turn, to[1]], to]))
}

const ROUND = 9

/** An SVG path with its corners rounded off. `down` lays the flow down the page. */
export const pathOf = (hops: Hop[], down: boolean) => roundPath(cornersOf(hops).map(([main, cross]) => (down ? [cross, main] : [main, cross])))

export function roundPath(points: [x: number, y: number][]): string {
  const at = ([x, y]: readonly [number, number]) => `${round(x)},${round(y)}`
  const corners = points.filter((corner, i, all) => !i || Math.hypot(corner[0] - all[i - 1]![0], corner[1] - all[i - 1]![1]) > 0.5)
  return corners.map((corner, i) => {
    const [before, after] = [corners[i - 1], corners[i + 1]]
    if (!before || !after) return `${i ? "L" : "M"}${at(corner)}`
    /** On the way from the corner to a neighbor, a radius away. */
    const toward = (other: readonly [number, number]): [number, number] => {
      const far = Math.hypot(other[0] - corner[0], other[1] - corner[1])
      const step = Math.min(ROUND, far / 2) / far
      return [corner[0] + (other[0] - corner[0]) * step, corner[1] + (other[1] - corner[1]) * step]
    }
    return `L${at(toward(before))} Q${at(corner)} ${at(toward(after))}`
  }).join(" ")
}
const round = (value: number) => Math.round(value * 10) / 10
