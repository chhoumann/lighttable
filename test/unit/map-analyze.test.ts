import assert from "node:assert/strict"
import { test } from "node:test"
import { structureOf, transitiveReduction } from "../../src/kit/architecture/graph.ts"
import { cellTone } from "../../src/kit/map/tone.ts"
import { analyzeProjection, type Partition, type ProjectionInput } from "../../src/map/analyze.ts"
import type { FileEdge, ImportKind } from "../../src/types/map.ts"

/*
  Layer 2 of lighttable map is pure: files, file-level imports and a
  partition of files into modules in, a drawing, a matrix and the structure
  checks out. Each test builds a tiny repo by hand. A file "x/1.ts" sits in
  folder module "x" unless the test partitions it otherwise, and an import
  "a/1.ts b/1.ts" reads "a/1.ts imports b/1.ts" at runtime.
*/

/** A module edge's id: its two ends as a JSON pair, which no module id can make ambiguous. */
const id = (source: string, target: string) => JSON.stringify([source, target])

const imports = (...lines: string[]): FileEdge[] =>
  lines.map((line) => {
    const [sourceFile, targetFile, kind = "static", symbols = "x"] = line.split(" ") as [string, string, ImportKind?, string?]
    return { sourceFile, targetFile, kind, symbols: symbols.split(",") }
  })

/** Every file the imports name plus `extra`, each `loc` lines, in folder modules; files under an `entry/` folder are entry files. */
function project(edges: FileEdge[], options: { extra?: string[]; loc?: Record<string, number>; partition?: Partition } = {}) {
  const paths = [...new Set([...edges.flatMap((edge) => [edge.sourceFile, edge.targetFile]), ...(options.extra ?? [])])].sort()
  const input: ProjectionInput = {
    files: paths.map((path) => ({ path, loc: options.loc?.[path] ?? 10, exports: [] })),
    fileEdges: edges,
    entry: { files: paths.filter((path) => path.startsWith("entry/")), rules: ["Files under entry/"] },
  }
  const folders = [...new Set(paths.map((path) => path.split("/")[0]!))]
  const partition = options.partition ?? {
    groups: folders.map((id) => ({ id, label: id })),
    modules: folders.map((id) => ({ id, label: id, group: id })),
    moduleOf: new Map(paths.map((path) => [path, path.split("/")[0]!])),
  }
  return analyzeProjection(input, partition)
}

const layers = (projection: ReturnType<typeof project>) =>
  projection.graph.layers.map((layer) => projection.graph.nodes.filter((node) => node.layer === layer.id).map((node) => node.id).join(" "))

test("module edges count the distinct files that make them and every symbol they take", () => {
  const map = project(imports("a/1.ts b/1.ts static f,g", "a/2.ts b/1.ts static g", "a/2.ts b/2.ts type T", "a/1.ts a/2.ts static inside"))
  assert.deepEqual(map.graph.edges, [{ id: id("a", "b"), source: "a", target: "b", label: "imports, type imports", status: "unchanged", symbols: ["T", "f", "g"], fileCount: 2 }])
  assert.deepEqual(map.edgeDetails, [{ id: id("a", "b"), kinds: ["static", "type"], typeOnly: false }])
  assert.deepEqual(
    map.graph.nodes.map((node) => [node.id, node.fileCount, node.loc]),
    [
      ["a", 2, 20],
      ["b", 2, 20],
    ],
  )
})

test("modules layer by runtime depth, with the modules nothing drawn depends on at the bottom", () => {
  const map = project(imports("app/1.ts api/1.ts", "api/1.ts db/1.ts", "app/1.ts db/1.ts", "cli/1.ts api/1.ts"), { extra: ["lone/1.ts"] })
  assert.deepEqual(layers(map), ["app cli", "api", "db lone"])
  assert.deepEqual(map.checks.chain, [["app"], ["api"], ["db"]])
})

test("type-only imports are drawn and counted, but never make a runtime cycle or a layer", () => {
  const map = project(imports("a/1.ts b/1.ts", "b/1.ts a/1.ts type T"))
  assert.deepEqual(map.edgeDetails.find((edge) => edge.id === id("b", "a")), { id: id("b", "a"), kinds: ["type"], typeOnly: true })
  assert.deepEqual(map.checks.cycles.runtime, [])
  assert.deepEqual(map.checks.cycles.typeOnly, [{ modules: ["a", "b"], edges: [id("a", "b"), id("b", "a")], breakEdges: [id("b", "a")] }])
  assert.deepEqual(layers(map), ["a", "b"])
})

test("a runtime cycle names its modules and edges, and breaks at the reference with the fewest files", () => {
  const map = project(imports("a/1.ts b/1.ts", "a/2.ts b/1.ts", "b/1.ts a/1.ts"))
  assert.deepEqual(map.checks.cycles.runtime, [{ modules: ["a", "b"], edges: [id("a", "b"), id("b", "a")], breakEdges: [id("b", "a")] }])
  // The break edge is the one that points back up the layers.
  assert.deepEqual(layers(map), ["a", "b"])
})

test("a loop of three that no single reference breaks lists each break, and removing them leaves no loop", () => {
  const map = project(imports("a/1.ts b/1.ts", "b/1.ts c/1.ts", "c/1.ts a/1.ts", "b/1.ts a/1.ts", "b/2.ts a/1.ts", "c/1.ts b/1.ts", "c/2.ts b/1.ts"))
  const [cycle] = map.checks.cycles.runtime
  assert.deepEqual(cycle?.modules, ["a", "b", "c"])
  assert.deepEqual(cycle?.breakEdges, [id("a", "b"), id("b", "c")])
  const left = map.graph.edges.filter((edge) => !cycle!.breakEdges.includes(edge.id))
  assert.deepEqual(structureOf(["a", "b", "c"], left).cycles, [])
})

test("a type-only cycle breaks only type-only imports and keeps the runtime cycle inside it", () => {
  const map = project(imports("a/1.ts b/1.ts", "b/1.ts a/1.ts", "b/1.ts c/1.ts", "c/1.ts a/1.ts type T"))
  assert.deepEqual(
    map.checks.cycles.runtime.map((cycle) => cycle.modules),
    [["a", "b"]],
  )
  assert.deepEqual(map.checks.cycles.typeOnly, [{ modules: ["a", "b", "c"], edges: [id("a", "b"), id("b", "a"), id("b", "c"), id("c", "a")], breakEdges: [id("c", "a")] }])
})

test("a module most others use folds into the foundation bar; one used as widely that depends as widely is a god-module candidate", () => {
  const callers = ["p", "q", "r", "s"]
  const map = project(
    imports(
      ...callers.map((id) => `${id}/1.ts shared/1.ts`),
      ...callers.map((id) => `${id}/1.ts hub/1.ts`),
      ...["t", "u", "v", "w"].map((id) => `hub/1.ts ${id}/1.ts`),
    ),
  )
  assert.deepEqual(
    map.graph.nodes.filter((node) => node.foundation).map((node) => node.id),
    ["shared"],
  )
  assert.equal(map.graph.nodes.find((node) => node.id === "shared")?.layer, "foundation")
  assert.deepEqual(
    map.checks.hotspots.map((item) => [item.module, item.role, item.fanIn, item.fanOut, item.instability]),
    [
      ["hub", "god-module", 4, 4, 0.5],
      ["shared", "foundation", 4, 0, 0],
    ],
  )
  // Foundations come last in the matrix.
  assert.equal(map.matrix.order.at(-1), "shared")
})

test("a coupled module far past the median size is a god-module candidate even below a third of the map", () => {
  const ids = Array.from({ length: 12 }, (_, i) => `m${i}`)
  const map = project(imports(...["m0", "m1", "m2"].map((id) => `${id}/1.ts big/1.ts`), ...["m3", "m4", "m5"].map((id) => `big/1.ts ${id}/1.ts`)), {
    extra: ids.slice(6).map((id) => `${id}/1.ts`),
    loc: { "big/1.ts": 500 },
  })
  assert.deepEqual(
    map.checks.hotspots.filter((item) => item.role === "god-module").map((item) => item.module),
    ["big"],
  )
})

test("orphans are modules nothing imports that hold no entry file, with the rules checked", () => {
  const map = project(imports("entry/main.ts lib/1.ts"), { extra: ["dead/1.ts"] })
  assert.deepEqual(map.checks.orphans, { rules: ["Files under entry/"], modules: ["dead"] })
  assert.deepEqual(
    map.modules.map((module) => [module.id, module.entrypoint, module.fanIn, module.fanOut]),
    [
      ["dead", false, 0, 0],
      ["entry", true, 0, 1],
      ["lib", false, 1, 0],
    ],
  )
})

test("a direct import another path implies is redundant, exactly as the map's Implied refs switch hides it", () => {
  const map = project(imports("a/1.ts b/1.ts", "b/1.ts c/1.ts", "a/1.ts c/1.ts"))
  assert.deepEqual(map.checks.redundant, [{ edge: id("a", "c"), via: ["b"] }])
  assert.deepEqual([...transitiveReduction(["a", "b", "c"], map.graph.edges).keys()], [id("a", "c")])
})

test("a module with one caller that uses at most one module is a single-caller indirection", () => {
  const map = project(imports("entry/main.ts pass/1.ts", "pass/1.ts core/1.ts", "entry/main.ts leaf/1.ts", "core/1.ts x/1.ts", "core/1.ts y/1.ts"))
  assert.deepEqual(map.checks.indirections, [
    { module: "leaf", caller: "entry" },
    { module: "pass", caller: "entry", callee: "core" },
    { module: "x", caller: "core" },
    { module: "y", caller: "core" },
  ])
})

test("the matrix keeps each cycle together and puts only its break edges and type-only imports below the diagonal", () => {
  const map = project(imports("top/1.ts a/1.ts", "a/1.ts b/1.ts", "a/2.ts b/1.ts", "b/1.ts c/1.ts", "c/1.ts a/1.ts", "c/1.ts low/1.ts", "low/1.ts top/1.ts type T"))
  const { order } = map.matrix
  // b->c is the cycle's cheapest break, so inside the cycle c comes first and b->c points back up.
  assert.deepEqual(map.checks.cycles.runtime[0]?.breakEdges, [id("b", "c")])
  assert.deepEqual(order, ["top", "c", "a", "b", "low"])
  const below = map.graph.edges.filter((edge) => order.indexOf(edge.source) > order.indexOf(edge.target)).map((edge) => edge.id)
  const typeOnly = map.edgeDetails.filter((edge) => edge.typeOnly).map((edge) => edge.id)
  assert.deepEqual(below.sort(), [...map.checks.cycles.runtime.flatMap((cycle) => cycle.breakEdges), ...typeOnly].sort())
})

test("any partition of files projects the same way: concepts across folders, a folder split in two, and unmapped files", () => {
  const edges = imports("ui/form.ts api/client.ts", "ui/list.ts api/client.ts", "api/client.ts db/pool.ts", "api/auth.ts db/pool.ts", "db/pool.ts log/log.ts")
  const concepts: Partition = {
    groups: [{ id: "product", label: "Product" }],
    modules: [
      { id: "forms", label: "Forms", group: "product" },
      { id: "data", label: "Data access", group: "product" },
      { id: "auth", label: "Auth", group: "product" },
    ],
    // ui/ splits in two concepts' worth of files; api/client and db/pool join one concept across folders; log/ is unmapped.
    moduleOf: new Map([
      ["ui/form.ts", "forms"],
      ["ui/list.ts", "forms"],
      ["api/client.ts", "data"],
      ["db/pool.ts", "data"],
      ["api/auth.ts", "auth"],
    ]),
  }
  const map = project(edges, { partition: concepts })
  assert.deepEqual(map.unmapped, ["log/log.ts"])
  assert.deepEqual(
    map.graph.edges.map((edge) => [edge.id, edge.fileCount, edge.symbols]),
    [
      [id("auth", "data"), 1, ["x"]],
      [id("forms", "data"), 2, ["x"]],
    ],
  )
  assert.deepEqual(
    map.files.map((file) => [file.path, file.moduleId, file.group]),
    [
      ["api/auth.ts", "auth", "product"],
      ["api/client.ts", "data", "product"],
      ["db/pool.ts", "data", "product"],
      ["ui/form.ts", "forms", "product"],
      ["ui/list.ts", "forms", "product"],
    ],
  )
  assert.deepEqual(
    map.graph.nodes.map((node) => [node.id, node.label, node.loc]),
    [
      ["auth", "Auth", 10],
      ["forms", "Forms", 20],
      ["data", "Data access", 20],
    ],
  )
})

test("the projection is the same whatever order its inputs come in", () => {
  const edges = imports("a/1.ts b/1.ts", "b/1.ts c/1.ts", "c/1.ts a/1.ts", "d/1.ts a/1.ts", "a/1.ts c/1.ts type T", "e/1.ts b/1.ts")
  assert.deepEqual(project([...edges].reverse()), project(edges))
})

/** Edge ids as "source>target", read from the graph so an assertion never depends on how ids are spelled. */
const ends = (map: ReturnType<typeof project>, ids: readonly string[]) =>
  ids.map((edgeId) => {
    const edge = map.graph.edges.find((item) => item.id === edgeId)!
    return `${edge.source}>${edge.target}`
  })

test("a type-only cycle's break leaves no type-only import on any loop, even one closed inside the runtime cycle", () => {
  // Runtime a b c loop and c reaches d; the type imports a->c and d->a both sit on loops.
  const map = project(imports("a/1.ts b/1.ts", "b/1.ts c/1.ts", "c/1.ts a/1.ts", "c/1.ts d/1.ts", "a/1.ts c/1.ts type T", "d/1.ts a/1.ts type T"))
  assert.deepEqual(
    map.checks.cycles.runtime.map((cycle) => cycle.modules),
    [["a", "b", "c"]],
  )
  const [cycle] = map.checks.cycles.typeOnly
  assert.deepEqual(cycle?.modules, ["a", "b", "c", "d"])
  assert.deepEqual(ends(map, cycle!.breakEdges), ["a>c", "d>a"])
  const left = map.graph.edges.filter((edge) => !cycle!.breakEdges.includes(edge.id))
  const typeOnly = new Set(map.edgeDetails.filter((edge) => edge.typeOnly).map((edge) => edge.id))
  const loops = structureOf(["a", "b", "c", "d"], left).cycles
  const onLoop = left.filter((edge) => typeOnly.has(edge.id) && loops.some((loop) => loop.includes(edge.source) && loop.includes(edge.target)))
  assert.deepEqual(ends(map, onLoop.map((edge) => edge.id)), [], "a type-only import still closes a loop")
  assert.deepEqual(structureOf(["a", "b", "c", "d"], left).cycles, [["a", "b", "c"]], "the runtime cycle stays as it is")
})

test("a runtime import is never implied by a path through a type-only import", () => {
  // a's only runtime route to c is its own import; b reaches c through types alone.
  const runtimeOnly = project(imports("a/1.ts b/1.ts", "a/1.ts c/1.ts", "b/1.ts c/1.ts type T"))
  assert.deepEqual(runtimeOnly.checks.redundant, [])
  // A type import is implied by any path, and a runtime one by a runtime path.
  const typeImplied = project(imports("a/1.ts b/1.ts type T", "b/1.ts c/1.ts", "a/1.ts c/1.ts type T"))
  assert.deepEqual(
    typeImplied.checks.redundant.map((item) => [ends(typeImplied, [item.edge])[0], item.via]),
    [["a>c", ["b"]]],
  )
  const runtimeImplied = project(imports("a/1.ts b/1.ts", "b/1.ts c/1.ts", "a/1.ts c/1.ts"))
  assert.deepEqual(
    runtimeImplied.checks.redundant.map((item) => ends(runtimeImplied, [item.edge])[0]),
    ["a>c"],
  )
})

test("module ids holding the id separator never merge two edges", () => {
  const edges = imports("p/1.ts q/1.ts", "r/1.ts s/1.ts")
  const map = project(edges, {
    partition: {
      groups: [{ id: "g", label: "g" }],
      modules: ["a->b", "c", "a", "b->c"].map((moduleId) => ({ id: moduleId, label: moduleId, group: "g" })),
      // a->b depends on c, and a depends on b->c: two different edges whose ends join to the same text.
      moduleOf: new Map([
        ["p/1.ts", "a->b"],
        ["q/1.ts", "c"],
        ["r/1.ts", "a"],
        ["s/1.ts", "b->c"],
      ]),
    },
  })
  assert.deepEqual(
    map.graph.edges.map((edge) => [edge.source, edge.target]).sort(),
    [
      ["a", "b->c"],
      ["a->b", "c"],
    ],
  )
  assert.equal(new Set(map.graph.edges.map((edge) => edge.id)).size, 2)
})

test("a module folded by hand and listed after what it uses reads as an ordinary reference in the matrix, not a cycle", () => {
  // first imports second at runtime, and a partition folds first by hand, so the matrix lists it last, below second.
  const edges = imports("first/1.ts second/1.ts", "second/1.ts third/1.ts")
  const partition: Partition = {
    groups: ["first", "second", "third"].map((id) => ({ id, label: id })),
    modules: ["first", "second", "third"].map((id) => ({ id, label: id, group: id, ...(id === "first" ? { foundation: true } : {}) })),
    moduleOf: new Map(["first/1.ts", "second/1.ts", "third/1.ts"].map((path) => [path, path.split("/")[0]!])),
  }
  const map = project(edges, { partition })
  const cycleEdges = new Set(map.checks.cycles.runtime.flatMap((cycle) => cycle.edges))
  assert.deepEqual(map.matrix.order, ["second", "third", "first"])
  assert.deepEqual(map.checks.cycles.runtime, [])
  const at = (module: string) => map.matrix.order.indexOf(module)
  assert.equal(cellTone(id("first", "second"), at("first"), at("second"), new Set(), cycleEdges), "forward")
  // A real cycle's back edge stays red, and a type-only one keeps its own tone either way.
  const loop = project(imports("a/1.ts b/1.ts", "a/2.ts b/1.ts", "b/1.ts a/1.ts", "c/1.ts a/1.ts type T"))
  const loopEdges = new Set(loop.checks.cycles.runtime.flatMap((cycle) => cycle.edges))
  const where = (module: string) => loop.matrix.order.indexOf(module)
  assert.equal(cellTone(id("b", "a"), where("b"), where("a"), new Set(), loopEdges), "cycle")
  assert.equal(cellTone(id("a", "b"), where("a"), where("b"), new Set(), loopEdges), "forward")
  assert.equal(cellTone(id("c", "a"), 1, 0, new Set([id("c", "a")]), loopEdges), "type-back")
})
