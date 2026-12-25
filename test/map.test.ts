import assert from "node:assert/strict"
import { test } from "node:test"
import { layoutGraph, onHop, PORT, rankByZone, spread, type GraphEdge, type Layout } from "../src/ui/graph.ts"
import { textWidth, wrapText } from "../src/ui/measure.ts"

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
    const layout = layoutGraph(ids.map((id) => ({ id, breadth: 56 })), edges, LENGTH, { slim: round % 2 === 1 })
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

test("over 300 random maps, zones stack in order and an arrow within a row joins only neighbors", () => {
  let seed = 11
  const random = (below: number) => Math.floor(((seed = (seed * 16807) % 2147483647) / 2147483647) * below)
  const zones = ["client", "edge", "state", "outside"]
  let beside = 0
  for (let round = 0; round < 300; round++) {
    const nodes = Array.from({ length: 4 + random(12) }, (_, i) => ({ id: `n${i}`, zone: zones[i < 4 ? i : random(4)]! }))
    const edges: GraphEdge[] = Array.from({ length: random(nodes.length * 2) }, () => ({ from: nodes[random(nodes.length)]!.id, to: nodes[random(nodes.length)]!.id, ...(random(2) && { label: { main: 18, cross: 40 + random(90) } }) }))
    const most = 1 + random(4)
    const { rank, blocks, bands } = rankByZone(nodes, edges, zones, most, (left, right) => (left.length + right.length < 4 ? 80 : undefined))
    const layout = layoutGraph(nodes.map(({ id }) => ({ id, breadth: 160 })), edges, 56, { gap: 98, clear: () => [18, 32], slim: round % 2 === 1, rank, blocks })
    const away = `map ${round}`
    bands.slice(1).forEach((band, i) => assert.equal(band.first, bands[i]!.last + 1, `${away}: zones share a row`))
    for (const { id, zone } of nodes) assert.ok(rank.get(id)! >= bands[zones.indexOf(zone)]!.first && rank.get(id)! <= bands[zones.indexOf(zone)]!.last, `${away}: ${id} left its zone`)
    const boxes = [...layout.nodes]
    for (const [i, [, a]] of boxes.entries()) for (const [, b] of boxes.slice(i + 1)) assert.ok(a.main !== b.main || a.cross + a.breadth < b.cross || b.cross + b.breadth < a.cross, `${away}: boxes overlap`)
    layout.routes.forEach((route, i) => {
      const { from, to } = edges[i]!
      if (from === to) return
      const [a, b] = [layout.nodes.get(from)!, layout.nodes.get(to)!]
      assert.equal(route.beside === true, a.main === b.main, `${away}: only an arrow within a row runs beside`)
      if (route.beside) {
        beside++
        const between = boxes.filter(([, box]) => box.main === a.main && box.cross > Math.min(a.cross, b.cross) && box.cross < Math.max(a.cross, b.cross))
        assert.deepEqual(between, [], `${away}: ${from} and ${to} are not neighbors`)
      }
      // A label between two rows stays between their bands, however its arrow bends.
      const start = Math.min(a.main, b.main) + 56
      if (route.label && route.hops.length === 1) assert.ok(route.label.main - 9 >= start + 18 && route.label.main + 9 <= Math.max(a.main, b.main) - 32, `${away}: a label left the room between two rows`)
      for (const [id, box] of boxes) if (id !== from && id !== to) assert.ok(!pointsOf(route).some(([main, cross]) => main > box.main && main < box.main + box.length && cross > box.cross && cross < box.cross + box.breadth), `${away}: an arrow runs behind ${id}`)
    })
  }
  assert.ok(beside > 100, `the maps hold ${beside} arrows between neighbors`)
})

test("wrapped text keeps every letter and fits, whatever it is made of", () => {
  for (const text of ["Checkout API", "BackgroundDeliveryServiceWorker", "src/payments/really-long-file-name.test.ts", "a".repeat(80), "POST /v1/charges with the idempotency key"]) {
    for (const width of [60, 110, 200]) {
      const lines = wrapText(text, width, 13)
      assert.equal(lines.join("").replace(/\s/g, ""), text.replace(/\s/g, ""))
      assert.ok(lines.every((line) => textWidth(line, 13) <= width), `${text} in ${width}: ${lines.join(" | ")}`)
    }
  }
  assert.deepEqual(wrapText("SettlementWorker", 80, 13), ["Settlement", "Worker"], "a long word breaks at its seams")
})

test("labels too many for one row stand in several, each on its own edge and none on another", () => {
  const edges = ["a", "b", "c", "d"].flatMap((name) => [{ from: "top", to: name }, { from: name, to: "top" }]).map((edge) => ({ ...edge, label: { main: 34, cross: 96 } }))
  const { routes, breadth } = layoutGraph(["top", "a", "b", "c", "d"].map((id) => ({ id, breadth: 60 })), edges, 48, { slim: true })
  const labels = routes.map((route) => route.label!)
  assert.ok(new Set(labels.map((label) => Math.round(label.main))).size > 1, "one row cannot hold eight")
  for (const [i, a] of labels.entries()) {
    assert.ok(a.cross - 48 >= -0.01 && a.cross + 48 <= breadth + 0.01, "a label leaves the drawing")
    for (const b of labels.slice(i + 1)) assert.ok(Math.abs(a.main - b.main) >= 33.9 || Math.abs(a.cross - b.cross) >= 95.9, "two labels overlap")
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
