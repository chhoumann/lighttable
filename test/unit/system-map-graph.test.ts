import assert from "node:assert/strict"
import { test } from "node:test"
import { foundationIds, impliedEdges, massOf, neighborhood, structureOf, transitiveReduction } from "../../src/kit/architecture/graph.ts"
import pr57 from "../../examples/demo/acme-ledger-pr57/data/architecture-diff.json" with { type: "json" }
import type { ArchitectureGraph } from "../../src/types/review.ts"

/*
  The system map's structure is computed from its own nodes and edges. An
  edge "a b" reads "a depends on b", with the id "ab".
*/

const edges = (...pairs: string[]) => pairs.map((pair) => {
  const [source, target] = pair.split(" ") as [string, string]
  return { id: `${source}${target}`, source, target }
})
const ids = (text: string) => text.split(" ")
const implied = (nodes: string, ...pairs: string[]) => Object.fromEntries(transitiveReduction(ids(nodes), edges(...pairs)))

test("a chain hides the shortcut it already implies, with the path that implies it", () => {
  assert.deepEqual(implied("a b c", "a b", "b c", "a c"), { ac: ["a", "b", "c"] })
})

test("a diamond hides only the edge across it", () => {
  assert.deepEqual(implied("a b c d", "a b", "a c", "b d", "c d", "a d"), { ad: ["a", "b", "d"] })
})

test("a long chain hides every shortcut, each with a shortest detour, found from its first edge", () => {
  assert.deepEqual(implied("a b c d e", "a b", "b c", "c d", "d e", "a d", "a e", "b e"), {
    ad: ["a", "b", "c", "d"],
    ae: ["a", "b", "e"],
    be: ["b", "c", "d", "e"],
  })
})

test("separate parts of a map reduce on their own, and an edge to a node off the map is ignored", () => {
  assert.deepEqual(implied("a b c x y z", "a b", "b c", "a c", "x y", "y z", "x z", "z q"), { ac: ["a", "b", "c"], xz: ["x", "y", "z"] })
})

test("a self-loop and two parallel edges are never implied", () => {
  const twice = [...edges("a b"), { id: "ab-again", source: "a", target: "b" }, ...edges("a a")]
  assert.deepEqual(Object.fromEntries(transitiveReduction(ids("a b"), twice)), {})
})

test("edges inside a cycle stay, and so does every edge into or out of it that no third component implies", () => {
  // a and b depend on each other; both depend on c, and x depends on both.
  assert.deepEqual(implied("a b c x", "a b", "b a", "a c", "b c", "x a", "x b"), {})
  // A path through a third component still implies an edge that leaves the cycle.
  assert.deepEqual(implied("x a b y", "x a", "a b", "b a", "b y", "x y"), { xy: ["x", "a", "b", "y"] })
})

const status = (graph: Record<string, string>) => Object.entries(graph).map(([pair, edgeStatus]) => ({ ...edges(pair)[0]!, status: edgeStatus as "unchanged" }))
const nodes = (graph: Record<string, string>) => Object.entries(graph).map(([id, nodeStatus]) => ({ id, status: nodeStatus as "unchanged" }))

test("After and Before each reduce their own picture of the system", () => {
  const map = { a: "unchanged", b: "unchanged", c: "unchanged" }
  // At base a reached c through b; the PR removes b -> c, so a -> c is the only way at head.
  const refs = status({ "a b": "unchanged", "b c": "removed", "a c": "unchanged" })
  assert.deepEqual([...impliedEdges("before", nodes(map), refs).keys()], ["ac"])
  assert.deepEqual([...impliedEdges("after", nodes(map), refs).keys()], [])
  assert.deepEqual([...impliedEdges("diff", nodes(map), refs).keys()], [], "an edge the head still needs stays drawn")
})

test("Before -> After keeps every changed edge, and hides an unchanged one only where each picture holding it implies it", () => {
  const map = { a: "unchanged", b: "unchanged", c: "unchanged", n: "added" }
  const refs = status({ "a b": "unchanged", "b c": "unchanged", "a c": "unchanged", "b n": "added", "a n": "added", "c n": "unchanged" })
  // a -> c is implied at base and head; a -> n is implied but added; c -> n exists only at head, where nothing implies it.
  assert.deepEqual([...impliedEdges("diff", nodes(map), refs).keys()], ["ac"])
  // An unchanged edge into an added node lives only in the head picture, so the head alone decides it.
  const late = status({ "a b": "unchanged", "b n": "unchanged", "a n": "unchanged" })
  assert.deepEqual([...impliedEdges("diff", nodes({ a: "unchanged", b: "unchanged", n: "added" }), late).keys()], ["an"])
})

test("cycles count each loop of mutually dependent modules once, a self-loop included", () => {
  const { cycles } = structureOf(ids("a b c d e f g"), edges("a b", "b a", "b c", "c b", "d e", "e d", "f f", "a d"))
  assert.deepEqual(cycles, [["a", "b", "c"], ["d", "e"], ["f"]])
  assert.deepEqual(structureOf(ids("a b c"), edges("a b", "b c", "a c")).cycles, [])
})

test("the longest chain counts modules, a cycle as one step, whatever order the edges come in", () => {
  const forward = edges("a b", "b c", "c d", "a x", "x d", "d e")
  assert.deepEqual(structureOf(ids("a b c d e x"), forward).chain, [["a"], ["b"], ["c"], ["d"], ["e"]])
  assert.deepEqual(structureOf(ids("a b c d e x"), [...forward].reverse()).chain, [["a"], ["b"], ["c"], ["d"], ["e"]])
  assert.deepEqual(structureOf(ids("s a b t"), edges("s a", "a b", "b a", "b t")).chain, [["s"], ["a", "b"], ["t"]])
  assert.deepEqual(structureOf(ids("a b"), []).chain, [["a"]])
  assert.deepEqual(structureOf([], []), { cycles: [], chain: [] })
})

test("a shared module folds when at least three modules, and a third of the map, depend on it and it depends on no module left on the map", () => {
  const map = ids("a b c d h").map((id) => ({ id }))
  assert.deepEqual([...foundationIds(map, edges("a h", "b h", "c h", "a b"))], ["h"])
  assert.deepEqual([...foundationIds(map, edges("a h", "b h", "a b"))], [], "two callers are a dependency, not a shared foundation")
  assert.deepEqual([...foundationIds(map, edges("a h", "b h", "c h", "h d"))], [], "folding h would hide h -> d")
  // A module that depends only on a folded one folds with it.
  assert.deepEqual([...foundationIds(ids("a b c g h").map((id) => ({ id })), edges("a h", "b h", "c h", "a g", "b g", "c g", "g h"))].sort(), ["g", "h"])
  // Twelve modules: three callers are under a third of the other eleven, four are not.
  const twelve = ids("a b c d e f g i j k l h").map((id) => ({ id }))
  assert.deepEqual([...foundationIds(twelve, edges("a h", "b h", "c h"))], [])
  assert.deepEqual([...foundationIds(twelve, edges("a h", "b h", "c h", "d h"))], ["h"])
})

test("an author can fold a module the rule keeps, and keep one it would fold", () => {
  const refs = edges("a h", "b h", "c h", "a b")
  assert.deepEqual([...foundationIds([{ id: "a" }, { id: "b" }, { id: "c" }, { id: "h", foundation: false }], refs)], [])
  assert.deepEqual([...foundationIds([{ id: "a" }, { id: "b", foundation: true }, { id: "c" }, { id: "h" }], refs)].sort(), ["b", "h"])
})

test("a hover keeps a node's direct callers and callees lit, with the edges between them", () => {
  const lit = neighborhood("b", edges("a b", "b c", "c d", "e b"))
  assert.deepEqual([...lit.nodes].sort(), ["a", "b", "c", "e"])
  assert.deepEqual([...lit.edges].sort(), ["ab", "bc", "eb"])
})

test("sparkbars scale lines of code to the largest module, or lines changed when no node gives its size", () => {
  const loc = massOf([{ id: "a", loc: 200 }, { id: "b", loc: 50, additions: 900 }, { id: "c" }])!
  assert.equal(loc.metric, "loc")
  assert.deepEqual(Object.fromEntries(loc.of), { a: { value: 200, share: 1 }, b: { value: 50, share: 0.25 } })
  const churn = massOf([{ id: "a", additions: 30, deletions: 10 }, { id: "b", additions: 10 }, { id: "c" }])!
  assert.equal(churn.metric, "churn")
  assert.deepEqual(Object.fromEntries(churn.of), { a: { value: 40, share: 1 }, b: { value: 10, share: 0.25 } })
  assert.equal(massOf([{ id: "a" }, { id: "b", loc: 0 }]), undefined)
})

test("the PR #57 demo folds its shared errors module, hides implied references and measures a deeper chain at head", () => {
  const graph = pr57 as unknown as ArchitectureGraph
  const after = graph.edges.filter((edge) => edge.status !== "removed")
  const folded = foundationIds(graph.nodes, after)
  assert.deepEqual([...folded], ["n-errors"])
  const main = graph.nodes.filter((node) => !folded.has(node.id))
  const mainEdges = graph.edges.filter((edge) => !folded.has(edge.source) && !folded.has(edge.target))
  assert.deepEqual([...impliedEdges("after", main.filter((node) => node.status !== "removed"), mainEdges).keys()].sort(), ["e57-app-audit", "e57-app-uow", "e57-transport-core", "e57-transport-uow"])
  assert.deepEqual([...impliedEdges("diff", main, mainEdges).keys()].sort(), ["e57-app-audit", "e57-transport-uow"])
  const head = structureOf(graph.nodes.filter((node) => node.status !== "removed").map((node) => node.id), after)
  const base = structureOf(graph.nodes.filter((node) => node.status !== "added").map((node) => node.id), graph.edges.filter((edge) => edge.status !== "added"))
  assert.deepEqual([head.cycles.length, head.chain.length, base.chain.length], [0, 9, 5])
})
