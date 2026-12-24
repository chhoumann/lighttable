import { condense, FOUNDATION_CALLERS, FOUNDATION_SHARE, foundationIds, structureOf, transitiveReduction, type GraphEdge } from "../kit/architecture/graph.ts"
import type { ArchitectureEdge, ArchitectureGraph, ArchitectureLayer, ArchitectureNode } from "../types/review.ts"
import type { CycleFinding, EdgeDetail, FileEdge, Hotspot, ImportKind, MapProjection, RepoFile, RepoGroup, RepoModule, StructuralChecks } from "../types/map.ts"
import { IMPORT_KINDS } from "../types/vocab.ts"

/*
  Layer 2 of `lighttable map`: one partition of files into modules, and
  everything it implies, computed from the file-level imports alone. The
  default partition groups files by folder (src/map/extract.ts); any other,
  such as concepts that cut across folders, goes through the same function
  and gets the same drawing, matrix and checks. It is pure: the same files,
  imports and partition always give the same answer.
*/

export interface Partition {
  groups: RepoGroup[]
  /** `foundation` folds a module into the Foundation Bar, or keeps it on the map, whatever the usual rule says. */
  modules: { id: string; label: string; group: string; foundation?: boolean }[]
  /** Each file's module id. A file it leaves out is unmapped: no module counts it. */
  moduleOf: ReadonlyMap<string, string>
}

export interface ProjectionInput {
  files: readonly { path: string; loc: number; exports: string[] }[]
  fileEdges: readonly FileEdge[]
  /** Files nothing needs to import, and the rules that found them. */
  entry: { files: readonly string[]; rules: readonly string[] }
}

export interface Projection extends Omit<MapProjection, "annotations"> {
  /** Files the partition leaves out. */
  unmapped: string[]
}

/** A module past three times the median holds what three typical modules do. */
const GOD_LOC_FACTOR = 3

interface ModuleEdge extends ArchitectureEdge {
  symbols: string[]
  fileCount: number
  kinds: ImportKind[]
  typeOnly: boolean
}

const byText = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0)

const KIND_WORDS: Record<ImportKind, string> = { static: "imports", dynamic: "lazy imports", worker: "worker loads", reexport: "re-exports", type: "type imports" }

/** Ids and keys are JSON tuples, so no character a module id may hold can make two different pairs or lists read the same. */
const tuple = (...parts: readonly string[]) => JSON.stringify(parts)

/**
 * The edges to remove, cheapest first, until no removable edge is left on a
 * loop among `members` (an edge is on one when its ends share a strongly
 * connected component): each pick is the cheapest removable edge still on a
 * loop, and among equally cheap ones the edge that leaves the fewest
 * removable edges looping. Every pick is checked by recomputing the loops, so
 * the set is proven to do it. A runtime cycle may remove any edge and ends
 * with no loop; a type-only cycle removes only type-only imports and ends with
 * none of them on a loop, the runtime cycles inside it left as they are.
 */
function breakEdges(members: readonly string[], inside: readonly ModuleEdge[], removable: (edge: ModuleEdge) => boolean): string[] {
  const removed = new Set<string>()
  const looping = (edges: readonly ModuleEdge[]) => {
    const { groupOf } = condense(members, edges)
    return edges.filter((edge) => removable(edge) && groupOf.get(edge.source) === groupOf.get(edge.target))
  }
  for (;;) {
    const left = inside.filter((edge) => !removed.has(edge.id))
    const candidates = looping(left)
    if (!candidates.length) return [...removed]
    const leaves = new Map(candidates.map((edge) => [edge.id, looping(left.filter((other) => other !== edge)).length]))
    removed.add(candidates.sort((a, b) => a.fileCount - b.fileCount || a.symbols.length - b.symbols.length || leaves.get(a.id)! - leaves.get(b.id)! || byText(a.id, b.id))[0]!.id)
  }
}

function cycleFindings(cycles: readonly string[][], edges: readonly ModuleEdge[], removable: (edge: ModuleEdge) => boolean = () => true): CycleFinding[] {
  return cycles.map((modules) => {
    const inside = edges.filter((edge) => modules.includes(edge.source) && modules.includes(edge.target))
    return { modules, edges: inside.map((edge) => edge.id), breakEdges: breakEdges(modules, inside, removable) }
  })
}

/**
 * Layers for the modules on the map, top to bottom: a module sits one layer
 * above the deepest module it depends on at runtime, so the modules that
 * depend on nothing drawn sit at the bottom. `acyclic` leaves out each
 * cycle's break edges, so a cycle spreads over layers and its cheapest
 * references are the ones that point back up. Within a layer, one pass down
 * and one pass up order the modules by the mean position of their neighbors
 * in the layer beside them, so lines between layers cross less; ties keep
 * group, then id, order.
 */
function layered(ids: readonly string[], acyclic: readonly GraphEdge[], all: readonly GraphEdge[], groupOf: ReadonlyMap<string, string>): string[][] {
  const { groups, groupOf: unitOf, next } = condense(ids, acyclic)
  const height: number[] = []
  groups.forEach((_, unit) => (height[unit] = Math.max(-1, ...[...next[unit]!].map((to) => height[to]!)) + 1))
  const top = Math.max(0, ...height)
  const rank = (unit: number) => {
    const first = groups[unit]![0]!
    return `${groupOf.get(first)}\0${first}`
  }
  const layers: number[][] = Array.from({ length: top + 1 }, () => [])
  groups.forEach((_, unit) => layers[top - height[unit]!]!.push(unit))
  for (const layer of layers) layer.sort((a, b) => byText(rank(a), rank(b)))
  const neighbors = new Map<number, number[]>()
  for (const edge of all) {
    const a = unitOf.get(edge.source)
    const b = unitOf.get(edge.target)
    if (a === undefined || b === undefined || a === b) continue
    neighbors.set(a, [...(neighbors.get(a) ?? []), b])
    neighbors.set(b, [...(neighbors.get(b) ?? []), a])
  }
  const sweep = (layer: number[], beside: number[]) => {
    const at = new Map(beside.map((unit, i) => [unit, i]))
    const center = new Map(
      layer.map((unit, i) => {
        const near = (neighbors.get(unit) ?? []).flatMap((other) => (at.has(other) ? [at.get(other)! * (layer.length / Math.max(1, beside.length))] : []))
        return [unit, near.length ? near.reduce((sum, value) => sum + value, 0) / near.length : i] as const
      }),
    )
    layer.sort((a, b) => center.get(a)! - center.get(b)! || byText(rank(a), rank(b)))
  }
  for (let i = 1; i < layers.length; i++) sweep(layers[i]!, layers[i - 1]!)
  for (let i = layers.length - 2; i >= 0; i--) sweep(layers[i]!, layers[i + 1]!)
  return layers.map((layer) => layer.flatMap((unit) => groups[unit]!))
}

/**
 * The matrix's order: each cycle's modules together, cycles and modules in
 * dependency order with callers first, and inside a cycle by layer, so the
 * only references below the diagonal are a cycle's break edges and type-only
 * imports. Ties keep the map's order.
 */
function matrixOrder(ids: readonly string[], runtime: readonly GraphEdge[], layerOf: ReadonlyMap<string, number>, position: ReadonlyMap<string, number>): string[] {
  const { groups, next } = condense(ids, runtime)
  const waiting = groups.map(() => 0)
  for (const targets of next) for (const to of targets) waiting[to]!++
  const first = (unit: number) => Math.min(...groups[unit]!.map((id) => position.get(id)!))
  const ready = groups.flatMap((_, unit) => (waiting[unit] ? [] : [unit]))
  const order: string[] = []
  while (ready.length) {
    ready.sort((a, b) => first(a) - first(b))
    const unit = ready.shift()!
    order.push(...[...groups[unit]!].sort((a, b) => layerOf.get(a)! - layerOf.get(b)! || position.get(a)! - position.get(b)!))
    for (const to of next[unit]!) if (!--waiting[to]!) ready.push(to)
  }
  return order
}

/** Foundations in dependency order, the ones that depend on others first, then by how many modules use them. */
function foundationOrder(ids: readonly string[], all: readonly GraphEdge[], fanIn: ReadonlyMap<string, number>): string[] {
  const { groups, next } = condense(ids, all)
  const height: number[] = []
  groups.forEach((_, unit) => (height[unit] = Math.max(-1, ...[...next[unit]!].map((to) => height[to]!)) + 1))
  const heightOf = new Map(groups.flatMap((group, unit) => group.map((id) => [id, height[unit]!] as const)))
  return [...ids].sort((a, b) => heightOf.get(b)! - heightOf.get(a)! || fanIn.get(b)! - fanIn.get(a)! || byText(a, b))
}

function median(values: readonly number[]): number {
  const sorted = [...values].sort((a, b) => a - b)
  const mid = Math.floor(sorted.length / 2)
  return sorted.length % 2 ? sorted[mid]! : (sorted[mid - 1]! + sorted[mid]!) / 2
}

/** The modules a partition implies from file-level imports: their drawing, matrix and structure checks. */
export function analyzeProjection(input: ProjectionInput, partition: Partition): Projection {
  const { moduleOf } = partition
  const ids = partition.modules.map((module) => module.id).sort(byText)
  const info = new Map(partition.modules.map((module) => [module.id, module]))
  const groupOf = new Map(partition.modules.map((module) => [module.id, module.group]))
  const loc = new Map(ids.map((id) => [id, 0]))
  const fileCount = new Map(ids.map((id) => [id, 0]))
  const files: RepoFile[] = []
  const unmapped: string[] = []
  for (const file of input.files) {
    const moduleId = moduleOf.get(file.path)
    if (moduleId === undefined || !info.has(moduleId)) {
      unmapped.push(file.path)
      continue
    }
    loc.set(moduleId, loc.get(moduleId)! + file.loc)
    fileCount.set(moduleId, fileCount.get(moduleId)! + 1)
    files.push({ ...file, moduleId, group: groupOf.get(moduleId)! })
  }

  // Module edges: every file-level import that crosses from one module to another.
  const crossing = new Map<string, { source: string; target: string; files: Set<string>; symbols: Set<string>; kinds: Set<ImportKind> }>()
  for (const edge of input.fileEdges) {
    const source = moduleOf.get(edge.sourceFile)
    const target = moduleOf.get(edge.targetFile)
    if (source === undefined || target === undefined || source === target || !info.has(source) || !info.has(target)) continue
    const id = tuple(source, target)
    const item = crossing.get(id) ?? { source, target, files: new Set(), symbols: new Set(), kinds: new Set() }
    crossing.set(id, item)
    item.files.add(edge.sourceFile)
    for (const symbol of edge.symbols) item.symbols.add(symbol)
    item.kinds.add(edge.kind)
  }
  const edges: ModuleEdge[] = [...crossing]
    .sort(([, a], [, b]) => byText(a.source, b.source) || byText(a.target, b.target))
    .map(([id, item]) => {
      const kinds = IMPORT_KINDS.filter((kind) => item.kinds.has(kind))
      return {
        id,
        source: item.source,
        target: item.target,
        label: kinds.map((kind) => KIND_WORDS[kind]).join(", "),
        status: "unchanged",
        symbols: [...item.symbols].sort(byText),
        fileCount: item.files.size,
        kinds,
        typeOnly: kinds.every((kind) => kind === "type"),
      }
    })
  const runtime = edges.filter((edge) => !edge.typeOnly)
  const fanIn = new Map(ids.map((id) => [id, edges.filter((edge) => edge.target === id).length]))
  const fanOut = new Map(ids.map((id) => [id, edges.filter((edge) => edge.source === id).length]))
  const entryModules = new Set(input.entry.files.flatMap((file) => moduleOf.get(file) ?? []))

  // Foundations fold into the bar under the map; the rest stand in layers.
  const folded = foundationIds(ids.map((id) => ({ id, status: "unchanged" as const, foundation: info.get(id)!.foundation })), edges)
  const main = ids.filter((id) => !folded.has(id))
  const mainSet = new Set(main)
  const among = (list: readonly ModuleEdge[]) => list.filter((edge) => mainSet.has(edge.source) && mainSet.has(edge.target))
  const runtimeStructure = structureOf(ids, runtime)
  const runtimeFindings = cycleFindings(runtimeStructure.cycles, runtime)
  const feedback = new Set(runtimeFindings.flatMap((finding) => finding.breakEdges))
  const layers = layered(main, among(runtime.filter((edge) => !feedback.has(edge.id))), among(edges), groupOf)
  const foundations = foundationOrder([...folded], edges.filter((edge) => folded.has(edge.source) && folded.has(edge.target)), fanIn)
  const graphLayers: ArchitectureLayer[] = layers.map((_, i) => ({ id: `layer-${i + 1}`, label: `Layer ${i + 1}` }))
  if (folded.size) graphLayers.push({ id: "foundation", label: "Foundation" })
  const node = (id: string, layer: string): ArchitectureNode => ({
    id,
    label: info.get(id)!.label,
    layer,
    status: "unchanged",
    fileCount: fileCount.get(id)!,
    loc: loc.get(id)!,
    // The map folds again from the drawing, so a module kept off the bar says so.
    ...(folded.has(id) ? { foundation: true } : info.get(id)!.foundation === false ? { foundation: false } : {}),
  })
  // The bar keys its first hubs in color, so the most used come first.
  const byUse = [...foundations].sort((a, b) => fanIn.get(b)! - fanIn.get(a)! || byText(a, b))
  const graph: ArchitectureGraph = {
    layers: graphLayers,
    nodes: [...layers.flatMap((layer, i) => layer.map((id) => node(id, `layer-${i + 1}`))), ...byUse.map((id) => node(id, "foundation"))],
    edges: edges.map(({ id, source, target, label, status, symbols, fileCount }) => ({ id, source, target, label, status, symbols, fileCount })),
    // A module card holds its name and one footer line, so it needs less height than a review's annotated nodes.
    layout: { nodeWidth: 248, nodeHeight: 88 },
  }

  const runtimeCycles = new Set(runtimeStructure.cycles.map((cycle) => tuple(...cycle)))
  const typeOnlyCycles = structureOf(ids, edges).cycles.filter((cycle) => !runtimeCycles.has(tuple(...cycle)))

  const totalLoc = [...loc.values()].reduce((sum, value) => sum + value, 0)
  const typical = median([...loc.values()])
  const reach = Math.max(FOUNDATION_CALLERS, Math.ceil((ids.length - 1) * FOUNDATION_SHARE))
  const hotspots: Hotspot[] = ids
    .flatMap((id): Hotspot[] => {
      const into = fanIn.get(id)!
      const out = fanOut.get(id)!
      // As depended on as a foundation while it depends as widely, or both coupled and far larger than a typical module.
      const godModule = !folded.has(id) && ((into >= reach && out >= reach) || (into >= FOUNDATION_CALLERS && out >= FOUNDATION_CALLERS && loc.get(id)! > GOD_LOC_FACTOR * typical))
      // A module no other one touches, such as a lone concept folded by hand, couples nothing and has no instability to read.
      if (into + out === 0 || (!folded.has(id) && !godModule && into + out < reach)) return []
      return [{ module: id, fanIn: into, fanOut: out, loc: loc.get(id)!, locShare: totalLoc ? loc.get(id)! / totalLoc : 0, instability: out / (into + out), role: folded.has(id) ? "foundation" : godModule ? "god-module" : "coupled" }]
    })
    .sort((a, b) => b.fanIn + b.fanOut - (a.fanIn + a.fanOut) || b.loc - a.loc || byText(a.module, b.module))

  const checks: StructuralChecks = {
    cycles: { runtime: runtimeFindings, typeOnly: cycleFindings(typeOnlyCycles, edges, (edge) => edge.typeOnly) },
    chain: runtimeStructure.chain,
    hotspots,
    orphans: { rules: [...input.entry.rules], modules: ids.filter((id) => fanIn.get(id) === 0 && !entryModules.has(id)) },
    // Over the modules the map draws, by the rule its Implied refs switch hides them with: a runtime edge only through runtime edges.
    redundant: [...transitiveReduction(main, among(edges), new Set(edges.filter((edge) => edge.typeOnly).map((edge) => edge.id)))].map(([edge, witness]) => ({ edge, via: witness.nodes.slice(1, -1) })).sort((a, b) => byText(a.edge, b.edge)),
    indirections: ids
      .filter((id) => fanIn.get(id) === 1 && fanOut.get(id)! <= 1 && !entryModules.has(id))
      .map((id) => {
        const callee = edges.find((edge) => edge.source === id)?.target
        return { module: id, caller: edges.find((edge) => edge.target === id)!.source, ...(callee ? { callee } : {}) }
      }),
  }

  const modules: RepoModule[] = ids.map((id) => ({ id, label: info.get(id)!.label, group: groupOf.get(id)!, fanIn: fanIn.get(id)!, fanOut: fanOut.get(id)!, entrypoint: entryModules.has(id) }))
  const edgeDetails: EdgeDetail[] = edges.map(({ id, kinds, typeOnly }) => ({ id, kinds, typeOnly }))
  return {
    files,
    unmapped,
    groups: partition.groups,
    modules,
    graph,
    edgeDetails,
    matrix: {
      order: [
        ...matrixOrder(
          main,
          among(runtime),
          new Map(layers.flatMap((layer, i) => layer.map((id) => [id, i] as const))),
          new Map(graph.nodes.map((item, i) => [item.id, i])),
        ),
        ...foundations,
      ],
    },
    checks,
  }
}
