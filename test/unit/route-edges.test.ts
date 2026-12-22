import assert from "node:assert/strict"
import { test } from "node:test"
import { routeEdges, type Box } from "../../src/kit/canvas/geometry.ts"

/*
  The PR #57 demo map in its After view, as laid out at full width: three
  columns of 284 x 136 boxes in four layers, with every reference drawn,
  the implied ones included.
*/

const at = (x: number, y: number): Box => ({ x, y, w: 284, h: 136 })
const boxes = new Map<string, Box>([
  ["clients", at(40, 60)],
  ["server", at(40, 308)],
  ["app", at(488, 308)],
  ["transport", at(936, 308)],
  ["core", at(40, 556)],
  ["events", at(488, 556)],
  ["audit", at(936, 556)],
  ["repos", at(40, 804)],
  ["uow", at(936, 804)],
])
const edges = [
  "clients server", "server app", "app transport", "app events", "transport audit", "audit uow", "events uow", "uow repos", "repos core",
  "app audit", "app uow", "transport core", "transport uow",
].map((pair) => {
  const [source, target] = pair.split(" ") as [string, string]
  return { id: `${source}-${target}`, source, target }
})

/** Points every 3 canvas units along a cubic path "Mx,y Cx,y x,y x,y", as lighttable qa walks a drawn edge. */
function along(path: string) {
  const [a, b, c, d] = [...path.matchAll(/(-?[\d.]+),(-?[\d.]+)/g)].map((m) => ({ x: Number(m[1]), y: Number(m[2]) }))
  const at = (t: number) => {
    const u = 1 - t
    return {
      x: u * u * u * a!.x + 3 * u * u * t * b!.x + 3 * u * t * t * c!.x + t * t * t * d!.x,
      y: u * u * u * a!.y + 3 * u * u * t * b!.y + 3 * u * t * t * c!.y + t * t * t * d!.y,
    }
  }
  const steps = 600
  return Array.from({ length: steps + 1 }, (_, i) => at(i / steps))
}

test("no edge runs through a box that is not one of its ends, even where its curve bows past the straight line between them", () => {
  const routes = routeEdges(boxes, edges, (text) => text.length * 7)
  assert.equal(routes.length, edges.length)
  const through: string[] = []
  for (const route of routes) {
    const edge = edges.find((item) => item.id === route.id)!
    for (const [id, box] of boxes) {
      if (id === edge.source || id === edge.target) continue
      const hit = along(route.path).some((p) => p.x > box.x + 1 && p.x < box.x + box.w - 1 && p.y > box.y + 1 && p.y < box.y + box.h - 1)
      if (hit) through.push(`${route.id} through ${id}`)
    }
  }
  assert.deepEqual(through, [])
})

const box = (x: number, y: number, w: number, h: number): Box => ({ x, y, w, h })
const ends = (path: string) => {
  const points = [...path.matchAll(/(-?[\d.]+),(-?[\d.]+)/g)].map((m) => ({ x: Number(m[1]), y: Number(m[2]) }))
  return { start: points[0]!, end: points[3]! }
}

test("a curve that would run through a band's label enters its target another way when that way runs clear, and keeps its way when none does", () => {
  const pair = new Map([["a", box(300, 0, 200, 100)], ["b", box(0, 300, 200, 100)]])
  const edge = [{ id: "a-b", source: "a", target: "b" }]
  const measure = (text: string) => text.length * 7
  // With nothing in the way the edge drops into b's top.
  assert.equal(ends(routeEdges(pair, edge, measure)[0]!.path).end.y, 300)
  // A label just above b covers that top, so the edge comes in on b's right side instead.
  const label = box(-10, 260, 220, 20)
  const around = ends(routeEdges(pair, edge, measure, Infinity, [label])[0]!.path)
  assert.deepEqual([around.end.x, along(routeEdges(pair, edge, measure, Infinity, [label])[0]!.path).some((p) => p.x > label.x + 1 && p.x < label.x + label.w - 1 && p.y > label.y + 1 && p.y < label.y + label.h - 1)], [200, false])
  // A label every way would cross leaves the edge as it was.
  const wall = box(-400, 150, 1300, 20)
  assert.equal(routeEdges(pair, edge, measure, Infinity, [wall])[0]!.path, routeEdges(pair, edge, measure)[0]!.path)
})

test("an edge label never covers an obstacle, and an obstacle far from every curve changes no route", () => {
  const pair = new Map([["a", box(0, 0, 200, 100)], ["b", box(0, 400, 200, 100)]])
  const edge = [{ id: "a-b", source: "a", target: "b", label: "calls" }]
  const measure = (text: string) => text.length * 7
  const free = routeEdges(pair, edge, measure)[0]!
  const over = box(free.label!.x - 40, free.label!.y - 15, 80, 30)
  const placed = routeEdges(pair, edge, measure, Infinity, [over])[0]!.label!
  const covers = placed.x - placed.w / 2 < over.x + over.w && over.x < placed.x + placed.w / 2 && placed.y - placed.h / 2 < over.y + over.h && over.y < placed.y + placed.h / 2
  assert.equal(covers, false)
  assert.deepEqual(routeEdges(pair, edge, measure, Infinity, [box(2000, 2000, 50, 20)]), [free])
})

test("an edge that skips a layer keeps to its lane past the row in its way, then turns, when neither a straight pull nor a swing around the outside runs clear", () => {
  // Rows of two, one and two boxes on one axis: the right column's box reaches the left one two rows down with a box square between them.
  const hourglass = new Map<string, Box>([
    ["left", box(40, 280, 248, 74)],
    ["right", box(400, 280, 248, 74)],
    ["middle", box(220, 420, 248, 74)],
    ["far-left", box(40, 560, 248, 74)],
    ["far-right", box(400, 560, 248, 74)],
  ])
  const crossed = ["right far-left", "left far-right"].map((pair) => {
    const [source, target] = pair.split(" ") as [string, string]
    const [route] = routeEdges(hourglass, [{ id: pair, source, target }], (text) => text.length * 7)
    return [...hourglass].filter(([id, item]) => id !== source && id !== target && along(route!.path).some((p) => p.x > item.x + 1 && p.x < item.x + item.w - 1 && p.y > item.y + 1 && p.y < item.y + item.h - 1)).map(([id]) => `${pair} through ${id}`)
  })
  assert.deepEqual(crossed.flat(), [])
})
