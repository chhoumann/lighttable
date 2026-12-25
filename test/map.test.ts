import assert from "node:assert/strict"
import { test } from "node:test"
import { layoutGraph, onHop, PORT, spread, type GraphEdge, type Layout } from "../src/ui/graph.ts"

const LENGTH = 170

/** Points all along an edge: its curves through the channels and its straight runs through the layers between. */
function pointsOf({ hops }: Layout["routes"][number]): [number, number][] {
  return hops.flatMap((hop, i) => {
    const next = hops[i + 1]
    return [...Array.from({ length: 21 }, (_, k) => onHop(hop, k / 20)), ...(next ? Array.from({ length: 11 }, (_, k): [number, number] => [hop.to[0] + ((next.from[0] - hop.to[0]) * k) / 10, hop.to[1]]) : [])]
  })
}

test("over 300 random graphs, cycles included, no edge or label touches a box it does not belong to", () => {
  let seed = 7
  const random = (below: number) => Math.floor(((seed = (seed * 16807) % 2147483647) / 2147483647) * below)
  for (let round = 0; round < 300; round++) {
    const ids = Array.from({ length: 2 + random(14) }, (_, i) => `n${i}`)
    const edges: GraphEdge[] = Array.from({ length: random(ids.length * 2) }, () => ({ from: ids[random(ids.length)]!, to: ids[random(ids.length)]!, ...(random(2) && { label: { main: 60 + random(80), cross: 18 } }) }))
    const layout = layoutGraph(ids.map((id) => ({ id, breadth: 56 })), edges, LENGTH)
    const boxes = [...layout.nodes]
    const away = `graph ${round}`
    for (const [i, [, a]] of boxes.entries()) for (const [, b] of boxes.slice(i + 1)) assert.ok(a.main !== b.main || a.cross + a.breadth < b.cross || b.cross + b.breadth < a.cross, `${away}: boxes overlap`)
    layout.routes.forEach((route, i) => {
      for (const [id, box] of boxes) {
        const inside = (main: number, cross: number, [w, h] = [0, 0]) => main + w / 2 > box.main && main - w / 2 < box.main + box.length && cross + h / 2 > box.cross - 4 && cross - h / 2 < box.cross + box.breadth + 4
        if (id !== edges[i]!.from && id !== edges[i]!.to) assert.ok(!pointsOf(route).some(([main, cross]) => inside(main, cross)), `${away}: an edge runs behind ${id}`)
        if (route.label) assert.ok(!inside(route.label.main, route.label.cross, [edges[i]!.label!.main - 2, edges[i]!.label!.cross - 8]), `${away}: a label covers ${id}`)
      }
    })
  }
})

test("edges from one box leave it far enough apart to click each one", () => {
  const edges = Array.from({ length: 7 }, (_, i) => ({ from: "hub", to: `n${i}` }))
  const { routes, nodes } = layoutGraph(["hub", ...edges.map((edge) => edge.to)].map((id) => ({ id, breadth: 56 })), edges, LENGTH)
  const starts = routes.map((route) => route.hops[0]!.from[1]).sort((a, b) => a - b)
  starts.slice(1).forEach((at, i) => assert.ok(at - starts[i]! >= PORT - 0.01))
  assert.ok(nodes.get("hub")!.breadth >= 7 * PORT, "a busy box grows to hold them")
})

test("an edge against the flow keeps its direction, and one to itself still lays out", () => {
  const { routes } = layoutGraph(["a", "b"].map((id) => ({ id, breadth: 40 })), [{ from: "a", to: "b" }, { from: "b", to: "a" }, { from: "a", to: "a" }], LENGTH)
  assert.deepEqual(routes.map((route) => [route.reversed, route.hops.length]), [[false, 1], [true, 1], [false, 0]])
})

test("spread keeps order and gaps, and moves nothing that already fits", () => {
  assert.deepEqual(spread([0, 100, 300], [20, 20]), [0, 100, 300])
  assert.deepEqual(spread([50, 50, 50], [10, 10]), [40, 50, 60])
})
