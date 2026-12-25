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
}

export interface Layout {
  nodes: Map<string, Placed>
  /** One per edge, in order. An edge from a node to itself has no hops. */
  routes: Route[]
  length: number
  breadth: number
}

const NODE_GAP = 26
const LANE_GAP = 14
const LANE = 14
/** Room between two edges on one side of a node, so each keeps its own target for a pointer. */
export const PORT = 14

interface Item {
  id?: string
  layer: number
  breadth: number
  center: number
  before: Link[]
  after: Link[]
}
interface Link {
  from: Item
  to: Item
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
function backEdges(ids: string[], edges: GraphEdge[]): Set<number> {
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

export function layoutGraph(nodes: { id: string; breadth: number }[], edges: GraphEdge[], length: number, gap = 84): Layout {
  const ids = nodes.map((node) => node.id)
  const loop = (edge: GraphEdge) => edge.from === edge.to
  const real = edges.filter((edge) => !loop(edge))
  const back = backEdges(ids, real)
  const pairs = real.map((edge, i): [string, string] => (back.has(i) ? [edge.to, edge.from] : [edge.from, edge.to]))
  const depth = layerOf(ids, pairs)
  const first = Math.min(...depth.values())
  const layers: Item[][] = Array.from({ length: Math.max(...depth.values()) - first + 1 }, () => [])
  const items = new Map<string, Item>()
  for (const { id, breadth } of nodes) {
    const item: Item = { id, layer: depth.get(id)! - first, breadth, center: 0, before: [], after: [] }
    items.set(id, item)
    layers[item.layer]!.push(item)
  }

  // Each edge as a chain of links, one per channel, through a lane in every layer it only passes.
  const chains = pairs.map(([from, to], edge) => {
    const [start, end] = [items.get(from)!, items.get(to)!]
    const chain: Link[] = []
    let at = start
    for (let layer = start.layer + 1; layer <= end.layer; layer++) {
      const next: Item = layer === end.layer ? end : { layer, breadth: Math.max(LANE, real[edge]!.label?.cross ?? 0), center: 0, before: [], after: [] }
      if (next !== end) layers[layer]!.push(next)
      const link: Link = { from: at, to: next, edge, start: 0, end: 0 }
      at.after.push(link)
      next.before.push(link)
      chain.push(link)
      at = next
    }
    return chain
  })
  for (const item of items.values()) item.breadth = Math.max(item.breadth, Math.max(item.before.length, item.after.length) * PORT + 12)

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
  const apart = best.map((layer) => layer.slice(1).map((item, i) => (item.breadth + layer[i]!.breadth) / 2 + (item.id && layer[i]!.id ? NODE_GAP : LANE_GAP)))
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
        const near = [...item.before.map((link) => link.from.center), ...item.after.map((link) => link.to.center)]
        return near.length ? mean(near) : item.center
      })
      spread(wanted, apart[i]!).forEach((center, k) => (layer[k]!.center = center))
    }
  }

  // Edges leave a side in the order of where they go, so two from one node never cross at its edge.
  const ports = (links: Link[], item: Item, side: "start" | "end", far: (link: Link) => Item) => {
    links.sort((a, b) => far(a).center - far(b).center || a.edge - b.edge)
    links.forEach((link, i) => (link[side] = item.center + (i - (links.length - 1) / 2) * PORT))
  }
  for (const item of best.flat()) {
    ports(item.after, item, "start", (link) => link.to)
    ports(item.before, item, "end", (link) => link.from)
  }

  const channel = best.map((_, i) => Math.max(gap, ...chains.flatMap((chain, edge) => (chain.length === 1 && chain[0]!.from.layer === i && real[edge]!.label ? [real[edge]!.label!.main + 44] : []))))
  const starts: number[] = []
  best.forEach((_, i) => starts.push(i === 0 ? 0 : starts[i - 1]! + length + channel[i - 1]!))
  const top = Math.min(...best.flat().map((item) => item.center - item.breadth / 2))
  const bottom = Math.max(...best.flat().map((item) => item.center + item.breadth / 2))

  const routed = chains.map((chain, i): Route => ({
    hops: chain.map((link) => ({ from: [starts[link.from.layer]! + length, link.start - top], to: [starts[link.to.layer]!, link.end - top] })),
    reversed: back.has(i),
  }))
  // A long edge carries its label in a lane, where nothing else is. The rest share a channel, spaced apart along their curves.
  const sharing = new Map<number, number[]>()
  chains.forEach((chain, i) => {
    const label = real[i]!.label
    if (!label) return
    if (chain.length > 1) {
      const lane = chain[Math.floor((chain.length - 1) / 2)]!.to
      routed[i]!.label = { main: starts[lane.layer]! + length / 2, cross: lane.center - top }
    } else sharing.set(chain[0]!.from.layer, [...(sharing.get(chain[0]!.from.layer) ?? []), i])
  })
  for (const group of sharing.values()) {
    const middle = (i: number) => (routed[i]!.hops[0]!.from[1] + routed[i]!.hops[0]!.to[1]) / 2
    group.sort((a, b) => middle(a) - middle(b))
    const at = spread(group.map(middle), group.slice(1).map((i, k) => (real[i]!.label!.cross + real[group[k]!]!.label!.cross) / 2 + 2))
    group.forEach((i, k) => {
      const hop = routed[i]!.hops[0]!
      const half = real[i]!.label!.main / 2 + 6
      const main = pointAtCross(hop, at[k]!)
      routed[i]!.label = { main: Math.min(hop.to[0] - half - 8, Math.max(hop.from[0] + half, main)), cross: at[k]! }
    })
  }
  let next = 0
  return {
    nodes: new Map([...items].map(([id, item]) => [id, { main: starts[item.layer]!, cross: item.center - item.breadth / 2 - top, length, breadth: item.breadth }])),
    routes: edges.map((edge) => (loop(edge) ? { hops: [], reversed: false } : routed[next++]!)),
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

function pointAtCross(hop: Hop, cross: number): number {
  const [low, high] = [Math.min(hop.from[1], hop.to[1]), Math.max(hop.from[1], hop.to[1])]
  if (high - low < 1 || cross <= low || cross >= high) return (hop.from[0] + hop.to[0]) / 2
  let [a, b] = [0, 1]
  for (let i = 0; i < 20; i++) {
    const t = (a + b) / 2
    if (onHop(hop, t)[1] < cross === hop.from[1] < hop.to[1]) a = t
    else b = t
  }
  return onHop(hop, a)[0]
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
