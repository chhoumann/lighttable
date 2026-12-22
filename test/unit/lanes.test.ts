import assert from "node:assert/strict"
import { test } from "node:test"
import { layoutList, routeList } from "../../src/kit/architecture/list.ts"
import type { Box, EdgeInput, RoutedEdge } from "../../src/kit/canvas/geometry.ts"
import { routeEdges } from "../../src/kit/canvas/geometry.ts"
import { laneGaps, lineCrossings, routeLanes } from "../../src/kit/canvas/lanes.ts"

/*
  A dense map as the Folders view lays one out: seven rows of up to three
  248 x 78 modules, with references that skip rows, point back up and run
  along one, and one hub that eight others reach.
*/

const ROWS = ["a", "b c d", "e f g", "h", "i j k", "l m", "n"].map((row) => row.split(" "))
const edges: EdgeInput[] = ["a b", "a c", "a h", "a n", "b e", "b h", "c h", "c n", "d g", "d n", "e h", "f h", "f n", "g k", "g h", "h i", "h j", "h l", "h n", "j h", "i l", "k m", "k n", "l n", "m n", "m h", "j k", "e n"].map((pair) => {
  const [source, target] = pair.split(" ") as [string, string]
  return { id: pair, source, target }
})
const measure = (text: string) => text.length * 7

function place(gaps: readonly number[] = []): Map<string, Box> {
  const boxes = new Map<string, Box>()
  let y = 40
  ROWS.forEach((row, i) => {
    y += gaps[i] ?? 0
    row.forEach((id, column) => boxes.set(id, { x: 40 + column * 360, y, w: 248, h: 78 }))
    y += 78 + (gaps[i + 1] ? 0 : 64)
  })
  return boxes
}

/** A point inside a box, a unit in from its edges, as lighttable qa judges a drawn edge. */
const inside = (point: { x: number; y: number }, box: Box) => point.x > box.x + 1 && point.x < box.x + box.w - 1 && point.y > box.y + 1 && point.y < box.y + box.h - 1
const behind = (boxes: ReadonlyMap<string, Box>, routes: readonly RoutedEdge[]) =>
  routes.flatMap((route) => {
    const ends = route.id.split(" ")
    return [...boxes].filter(([id, box]) => !ends.includes(id) && route.points.some((point) => inside(point, box))).map(([id]) => `${route.id} behind ${id}`)
  })

test("on a dense map lanes keep every line clear of every box it does not name, where curves cannot, and cross less", () => {
  const curves = routeEdges(place(), edges, measure)
  assert.ok(behind(place(), curves).length > 0, "the fixture no longer defeats the curves, so it proves nothing about the lanes")
  const boxes = place(laneGaps(place(), edges))
  const lanes = routeLanes(boxes, edges, measure)
  assert.equal(lanes.length, edges.length)
  assert.deepEqual(behind(boxes, lanes), [])
  assert.ok(lineCrossings(lanes) < lineCrossings(curves), `${lineCrossings(lanes)} crossings in lanes, ${lineCrossings(curves)} in curves`)
})

test("each line in a lane starts on its source, ends on its target, and never lies along another", () => {
  const boxes = place(laneGaps(place(), edges))
  const lanes = routeLanes(boxes, edges, measure)
  const touches = (point: { x: number; y: number }, box: Box) => point.x >= box.x && point.x <= box.x + box.w && point.y >= box.y && point.y <= box.y + box.h
  for (const route of lanes) {
    const [source, target] = route.id.split(" ").map((id) => boxes.get(id)!) as [Box, Box]
    const ends = [...route.path.matchAll(/(-?[\d.]+),(-?[\d.]+)/g)].map((match) => ({ x: Number(match[1]), y: Number(match[2]) }))
    assert.ok(touches(ends[0]!, source) && touches(ends.at(-1)!, target), `${route.id} runs from its source to its target`)
  }
  // Two lines on one another for more than a crossing's width would read as one.
  const cell = (point: { x: number; y: number }) => `${Math.round(point.x / 3)} ${Math.round(point.y / 3)}`
  const shared: string[] = []
  lanes.forEach((a, i) => {
    const cells = new Set(a.points.map(cell))
    for (const b of lanes.slice(i + 1)) if (b.points.filter((point) => cells.has(cell(point))).length > 5) shared.push(`${a.id} along ${b.id}`)
  })
  assert.deepEqual(shared, [])
})

test("lines that wait for the reader are routed with the drawn ones, as clear of every box", () => {
  const [drawn, waiting] = [edges.slice(0, 18), edges.slice(18)]
  const boxes = place(laneGaps(place(), drawn, waiting))
  const routes = routeLanes(boxes, drawn, measure, { waiting })
  assert.deepEqual(routes.map((route) => route.id).sort(), edges.map((edge) => edge.id).sort())
  assert.deepEqual(behind(boxes, routes), [])
})

test("more lines past a row than its gaps have lanes for still find their way, around the outside", () => {
  const boxes = new Map<string, Box>([["wall", { x: 40, y: 200, w: 600, h: 78 }]])
  const pairs = Array.from({ length: 30 }, (_, i) => ({ id: `s${i} t${i}`, source: `s${i}`, target: `t${i}` }))
  pairs.forEach(({ source, target }, i) => {
    boxes.set(source, { x: 40 + (i % 2) * 340, y: 40, w: 248, h: 78 })
    boxes.set(target, { x: 40 + (i % 2) * 340, y: 360, w: 248, h: 78 })
  })
  const lanes = routeLanes(boxes, pairs, measure)
  assert.equal(lanes.length, 30)
  assert.deepEqual(lanes.filter((route) => route.points.some((point) => inside(point, boxes.get("wall")!))).map((route) => route.id), [])
})

test("as a list, every line keeps to the gutter beside the cards, and lines from different modules keep a lane each", () => {
  const layers = ROWS.map((row, i) => ({ id: String(i), label: `Layer ${i}`, nodes: row.map((id) => ({ id, height: 80 })) }))
  const { boxes } = layoutList(layers, edges, 358, true)
  const routes = routeList(boxes, edges, 358)
  const right = Math.max(...[...boxes.values()].map((box) => box.x + box.w))
  assert.ok(right >= 358 * 0.7 - 2, "the gutter leaves the cards most of the width")
  assert.ok(routes.every((route) => route.points.every((point) => point.x > right && point.x < 358)), "a line leaves the gutter")
  const lanes = new Map<number, RoutedEdge[]>()
  for (const route of routes) if (route.points.length) lanes.set(route.points[0]!.x, [...(lanes.get(route.points[0]!.x) ?? []), route])
  for (const shared of lanes.values()) {
    for (const a of shared) {
      for (const b of shared) {
        if (a.id.split(" ")[0] === b.id.split(" ")[0]) continue
        assert.ok(a.extent.y + a.extent.h < b.extent.y || b.extent.y + b.extent.h < a.extent.y, `${a.id} and ${b.id} share a lane and pass each other`)
      }
    }
  }
})

test("in a list one module's lines of two kinds run in two lanes, so no line changes color on the way", () => {
  const layers = [{ id: "all", label: "All", nodes: ["a", "b", "c", "d"].map((id) => ({ id, height: 80 })) }]
  const mixed = [{ id: "a b", source: "a", target: "b", kind: "added" }, { id: "a c", source: "a", target: "c", kind: "modified" }, { id: "a d", source: "a", target: "d", kind: "added" }]
  const { boxes } = layoutList(layers, mixed, 358, true)
  const lane = new Map(routeList(boxes, mixed, 358).map((route) => [route.id, route.points[0]!.x]))
  assert.equal(lane.get("a b"), lane.get("a d"))
  assert.notEqual(lane.get("a b"), lane.get("a c"))
})
