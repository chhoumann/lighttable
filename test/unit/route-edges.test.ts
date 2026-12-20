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
