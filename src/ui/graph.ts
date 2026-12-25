/*
  Lays out a directed graph in layers. An edge that spans several layers
  takes a lane of its own through each one between, sized and placed like a
  node, so it passes beside the boxes there and never behind one. Edges
  bend only in the channels between layers, where there are no boxes. Works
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
}

const NODE_GAP = 26
/** The most room between two edges on one side of a node, which has it when the node is wide. */
const WIDE_PORT = 44
const LANE_GAP = 14
const LANE = 14
/** With the gap beside it, as far from the next lane as two edges are where they leave a box. */
const SLIM_LANE = 0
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
  /** How far from the middle of each item the edge's own node is. */
  fromAt: number
  toAt: number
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
  /** The room at the start and the end of the channel after a layer that its labels stay out of. */
  clear?: (layer: number) => readonly [number, number]
  /** The least room between two nodes of one layer. */
  apart?: number
  /** The least room between two edges on one side of a node. */
  port?: number
  /** Keeps the lane of a long edge thin, and its label in the emptiest channel it runs through. */
  slim?: boolean
  /** Fixes the layers. Without it each node goes one past its furthest parent. */
  rank?: ReadonlyMap<string, number>
  /** Nodes that stay side by side. Every node is in one. */
  blocks?: Block[]
}

/** `length` is every node's size along the flow. `before` and `after` keep room free on either side of a node, such as for an edge to itself. */
export function layoutGraph(nodes: { id: string; breadth: number; before?: number; after?: number }[], edges: GraphEdge[], length: number, { gap = 84, clear = () => [0, 0], apart: least = NODE_GAP, port = PORT, slim = false, rank, blocks = nodes.map((node) => ({ ids: [node.id], gaps: [] })) }: LayoutOptions = {}): Layout {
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
      const next: Item = layer === end.layer ? end : { layer, breadth: slim ? SLIM_LANE : Math.max(LANE, real[edge]!.label?.cross ?? 0), center: 0, before: [], after: [] }
      if (next !== end) layers[layer]!.push(next)
      const link: Link = { from: at, to: next, fromAt: at === start ? offset.get(from)! : 0, toAt: next === end ? offset.get(to)! : 0, edge, start: 0, end: 0 }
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

  const top = Math.min(...best.flat().map((item) => item.center - item.breadth / 2))
  const bottom = Math.max(...best.flat().map((item) => item.center + item.breadth / 2))
  // The channel that carries each label. A long edge has room for its own in a lane, unless lanes are thin.
  const carried = new Map<number, number[]>()
  const crowd = (layer: number) => (carried.get(layer) ?? []).reduce((sum, i) => sum + real[i]!.label!.cross, 0)
  for (const [i, chain] of [...chains.entries()].filter(([i]) => real[i]!.label).sort(([, a], [, b]) => a.length - b.length)) {
    if (chain.length > 1 && !slim) continue
    const layer = chain.map((link) => link.from.layer).reduce((a, b) => (crowd(b) < crowd(a) ? b : a))
    carried.set(layer, [...(carried.get(layer) ?? []), i])
  }
  // Labels too many for the breadth of the drawing stand in several rows, each still on its own edge.
  const rowsIn = (layer: number) => Math.max(1, Math.min(carried.get(layer)?.length ?? 1, Math.ceil((crowd(layer) + 2 * (carried.get(layer)?.length ?? 0)) / (bottom - top))))
  const tallest = (layer: number) => Math.max(0, ...(carried.get(layer) ?? []).map((edge) => real[edge]!.label!.main))
  const channel = best.map((_, i) => {
    const [after, before] = clear(i)
    return Math.max(typeof gap === "number" ? gap : gap(i), ...(carried.has(i) ? [rowsIn(i) * tallest(i) + Math.max(44, after + before + 12)] : []))
  })
  const starts: number[] = []
  best.forEach((_, i) => starts.push(i === 0 ? 0 : starts[i - 1]! + length + channel[i - 1]!))

  const routed = chains.map((chain, i): Route => ({
    hops: chain.map((link) => ({ from: [starts[link.from.layer]! + length, link.start - top], to: [starts[link.to.layer]!, link.end - top] })),
    reversed: back.has(i),
  }))
  chains.forEach((chain, i) => {
    if (!real[i]!.label || chain.length === 1 || slim) return
    const lane = chain[Math.floor((chain.length - 1) / 2)]!.to
    routed[i]!.label = { main: starts[lane.layer]! + length / 2, cross: lane.center - top }
  })
  // Labels that share a row are spaced apart along their curves, and stay within the drawing.
  for (const [layer, all] of carried) {
    const [after, before] = clear(layer)
    const hopOf = (i: number) => routed[i]!.hops[chains[i]!.findIndex((link) => link.from.layer === layer)]!
    const middle = (i: number) => (hopOf(i).from[1] + hopOf(i).to[1]) / 2
    const across = (i: number) => real[i]!.label!.cross
    all.sort((a, b) => middle(a) - middle(b))
    const rows = rowsIn(layer)
    for (let row = 0; row < rows; row++) {
      const group = all.filter((_, k) => k % rows === row)
      const [from, to] = [starts[layer]! + length + after, starts[layer + 1]! - before]
      const line = (from + to) / 2 + (row - (rows - 1) / 2) * tallest(layer)
      const between = group.slice(1).map((i, k) => (across(i) + across(group[k]!)) / 2 + 2)
      const at = spread(group.map((i) => (rows > 1 ? pointAt(hopOf(i), 0, line)[1] : middle(i))), between)
      group.forEach((i, k) => (at[k] = Math.max(at[k]!, k ? at[k - 1]! + between[k - 1]! : across(i) / 2)))
      for (let k = group.length - 1; k >= 0; k--) at[k] = Math.min(at[k]!, k < group.length - 1 ? at[k + 1]! - between[k]! : bottom - top - across(group[k]!) / 2)
      group.forEach((i, k) => {
        const hop = hopOf(i)
        const half = real[i]!.label!.main / 2 + 6
        const main = rows > 1 ? line : Math.min(hop.to[0] - half - Math.max(8, before), Math.max(hop.from[0] + half + after, pointAtCross(hop, at[k]!)))
        routed[i]!.label = { main, cross: at[k]! }
      })
    }
  }
  let next = 0
  return {
    nodes: new Map([...items].map(([id, item]) => [id, { main: starts[item.layer]!, cross: item.center + offset.get(id)! - breadth.get(id)! / 2 - top, length, breadth: breadth.get(id)! }])),
    routes: edges.map((edge) => (inside(edge) ? { hops: [], reversed: false, ...(!loop(edge) && { beside: true }) } : routed[next++]!)),
    length: starts.at(-1)! + length,
    breadth: bottom - top,
  }
}

/** A point on a hop's curve, for t from 0 to 1. Its handles run along the flow, so it never leaves its channel. */
export function onHop({ from, to }: Hop, t: number): [number, number] {
  const middle = (from[0] + to[0]) / 2
  const [a, b, c, d] = [(1 - t) ** 3, 3 * (1 - t) ** 2 * t, 3 * (1 - t) * t ** 2, t ** 3]
  return [a * from[0] + (b + c) * middle + d * to[0], (a + b) * from[1] + (c + d) * to[1]]
}

/** Where a hop's curve reaches `value` along the flow (axis 0) or across it (axis 1). It runs one way along both. */
function pointAt(hop: Hop, axis: 0 | 1, value: number): [number, number] {
  let [a, b] = [0, 1]
  for (let i = 0; i < 20; i++) {
    const t = (a + b) / 2
    if (onHop(hop, t)[axis] < value === hop.from[axis] < hop.to[axis]) a = t
    else b = t
  }
  return onHop(hop, a)
}

function pointAtCross(hop: Hop, cross: number): number {
  const [low, high] = [Math.min(hop.from[1], hop.to[1]), Math.max(hop.from[1], hop.to[1])]
  return high - low < 1 || cross <= low || cross >= high ? (hop.from[0] + hop.to[0]) / 2 : pointAt(hop, 1, cross)[0]
}

/** An SVG path. `down` lays the flow down the page. */
export function pathOf(hops: Hop[], down: boolean): string {
  const at = (main: number, cross: number) => (down ? `${round(cross)},${round(main)}` : `${round(main)},${round(cross)}`)
  return hops.map(({ from, to }, i) => {
    const middle = (from[0] + to[0]) / 2
    return `${i ? "L" : "M"}${at(...from)} C${at(middle, from[1])} ${at(middle, to[1])} ${at(...to)}`
  }).join(" ")
}
const round = (value: number) => Math.round(value * 10) / 10
