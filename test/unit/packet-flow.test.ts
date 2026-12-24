import assert from "node:assert/strict"
import { test } from "node:test"
import pr57 from "../../examples/demo/acme-ledger-pr57/data/architecture-diff.json" with { type: "json" }
import { flowPictures, walkOf } from "../../src/kit/architecture/flow.ts"
import { countsIn } from "../../src/kit/architecture/graph.ts"
import type { ArchitectureGraph, ChangeStatus, PacketTraceFlow } from "../../src/types/review.ts"

/*
  Which picture of a change a packet's flow opens in, and which edge each
  step lights. `node:status` names a node, and `a>b:status` an edge with the
  id `a>b:status`.
*/

function graph(nodes: string, edges: string): Pick<ArchitectureGraph, "nodes" | "edges"> {
  const split = (text: string) => text.split(" ").filter(Boolean).map((item) => item.split(":") as [string, ChangeStatus])
  return {
    nodes: split(nodes).map(([id, status]) => ({ id, label: id, layer: "app", status })),
    edges: split(edges).map(([ends, status]) => ({ id: `${ends}:${status}`, source: ends.split(">")[0]!, target: ends.split(">")[1]!, label: "", status })),
  }
}
/** `a a>b c` starts at a, arrives at b from a, then names c alone. */
const flow = (steps: string): PacketTraceFlow => ({
  id: "f",
  title: "f",
  steps: steps.split(" ").map((step) => {
    const [from, to] = step.split(">") as [string, string | undefined]
    return to === undefined ? { nodeId: from, label: step } : { nodeId: to, fromNodeId: from, label: step }
  }),
})

test("a flow opens on After when head holds all of it, and on Before only when base alone does", () => {
  const map = graph("a:unchanged b:modified new:added old:removed", "a>b:unchanged a>new:added a>old:removed")
  assert.deepEqual(flowPictures(map, flow("a a>b")), ["after", "before"], "what both versions have opens After")
  assert.deepEqual(flowPictures(map, flow("a a>new")), ["after"])
  assert.deepEqual(flowPictures(map, flow("a a>old")), ["before"])
  assert.deepEqual(flowPictures(map, flow("a>new a>old")), [], "no picture holds an added and a removed node")
})

test("a removed edge between surviving nodes makes a flow Before-only, and a step that names no source needs no edge", () => {
  const map = graph("a:unchanged b:unchanged c:unchanged", "a>b:removed b>c:unchanged")
  assert.deepEqual(flowPictures(map, flow("a a>b b>c")), ["before"])
  assert.deepEqual(flowPictures(map, flow("a b b>c")), ["after", "before"])
  assert.deepEqual(flowPictures(map, flow("c>a a")), [], "an edge that does not exist is in no picture")
})

test("each step lights the edge its own picture draws, and a step with none lights none", () => {
  const map = graph("a:modified b:modified c:added", "a>b:removed a>b:added b>c:added")
  assert.deepEqual(walkOf(map, flow("a a>b b>c a")).steps.map((step) => step.edges), [[], ["a>b:added"], ["b>c:added"], []])
  // An omitted source lights the edge from the step before when there is one.
  assert.deepEqual(walkOf(map, flow("a b c")).steps.map((step) => step.edges), [[], ["a>b:added"], ["b>c:added"]])
})

test("a step along an edge the change replaced lights the new one on After and the old one on Before", () => {
  const map = graph("a:modified b:modified c:unchanged", "a>b:removed a>b:added b>c:unchanged")
  const walk = walkOf(map, flow("a a>b b>c"))
  assert.deepEqual(walk.pictures, ["after", "before"])
  assert.deepEqual(walk.steps.map((step) => step.edges), [[], ["a>b:added", "a>b:removed"], ["b>c:unchanged"]])
})

test("Before states no file or line counts for a modified module, whose counts are head's", () => {
  const counts = { fileCount: 3, loc: 52 }
  assert.deepEqual(countsIn("before", { status: "modified", ...counts }), {})
  for (const status of ["unchanged", "removed"] as const) assert.deepEqual(countsIn("before", { status, ...counts }), counts, status)
  for (const view of ["after", "diff"] as const) assert.deepEqual(countsIn(view, { status: "modified", ...counts }), counts, view)
})

test("the demo steps through the old path on Before and the new one on After", () => {
  const map = pr57 as ArchitectureGraph
  assert.deepEqual(map.flows!.map((item) => [item.id, walkOf(map, item).pictures]), [["reject-after", ["after"]], ["reject-before", ["before"]]])
  assert.deepEqual(walkOf(map, map.flows![1]!).steps[5]!.edges, ["e57-uow-core"])
})
