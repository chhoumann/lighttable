import { UsageError } from "../usageError.ts"
import { resolveCommit } from "../git.ts"
import type { Dependent, FileEdge, MapDiff, MapProjection } from "../types/map.ts"
import type { ExtractedFile, ExtractedImport } from "./adapter.ts"
import { analyzeProjection, type Partition } from "./analyze.ts"
import { resolveExport } from "./edges.ts"
import { extract, type Extraction } from "./extract.ts"
import { checkout } from "./snapshot.ts"

export function extractRange(dir: string, range: { base?: string; head?: string }) {
  const resolve = (ref: string) => {
    const sha = resolveCommit(dir, ref)
    if (!sha) throw new UsageError(`Cannot resolve commit "${ref}" in ${dir}.`)
    return sha
  }
  const baseSha = range.base === undefined ? undefined : resolve(range.base)
  const headSha = range.head === undefined ? undefined : resolve(range.head)
  const head = headSha ? checkout(dir, headSha, !!baseSha) : extract(dir, !!baseSha)
  if (!baseSha) return { head, headSha }
  const base = checkout(dir, baseSha, true)
  return { head, headSha, base, diff: compare(baseSha, base, head) }
}

/** Line movement alone does not add or remove a dependency. */
function difference(edges: FileEdge[], other: FileEdge[]) {
  const key = (edge: FileEdge) => JSON.stringify([edge.sourceFile, edge.targetFile, edge.kind, edge.symbols])
  const known = new Set(other.map(key))
  return edges.filter((edge) => !known.has(key(edge)))
}

/** Include the public names supplied by a changed star barrel, keeping local overrides and excluding ambiguous names. */
function definitions(index: Map<string, ExtractedFile>, path: string) {
  const file = index.get(path)
  if (!file?.definitions) return undefined
  const result = file.definitions()
  if (!file.imports.some((item) => item.exported === "*")) return result
  const visited = new Set([path])
  for (const current of visited) {
    for (const item of index.get(current)?.imports ?? []) {
      if (item.exported === "*") visited.add(item.target)
    }
    for (const name of index.get(current)?.exports ?? []) {
      if (name === "default" || result.has(name)) continue
      const binding = resolveExport(index, path, name)
      if (binding) result.set(name, JSON.stringify([binding.file, binding.name, binding.typeOnly]))
    }
  }
  return result
}

function compare(baseSha: string, base: Extraction, head: Extraction): MapDiff {
  const paths = new Set([...base.index.keys(), ...head.index.keys()])
  const files: MapDiff["files"] = [...paths].sort().map((path) => {
    const before = base.index.get(path)
    const after = head.index.get(path)
    const status = !before ? "added" : !after ? "removed" : before.source === after.source ? "unchanged" : "modified"
    if (status === "unchanged") return { path, status, symbols: [] }
    const old = definitions(base.index, path)
    const current = definitions(head.index, path)
    const names = new Set([...(old?.keys() ?? []), ...(current?.keys() ?? [])])
    const symbols = [...names].filter((name) => old?.get(name) !== current?.get(name)).sort()
    return { path, status, symbols }
  })
  const closest = new Map<string, Dependent>()
  const changed = files.filter((file) => file.status !== "unchanged")
  trace(head, "head", changed, closest)
  trace(base, "base", changed, closest)
  const affected = [...closest.values()].sort((a, b) => a.hop - b.hop || (a.file < b.file ? -1 : 1))
  const test = (item: Dependent) => head.tests.has(item.file) || base.tests.has(item.file)
  return {
    base: baseSha, files,
    addedEdges: difference(head.fileEdges, base.fileEdges),
    removedEdges: difference(base.fileEdges, head.fileEdges),
    dependents: affected.filter((item) => !test(item)),
    affectedTests: affected.filter(test),
  }
}

/** Follow actual imports on each revision separately, so a path cannot splice an old edge onto a new one. */
function trace({ index, tests }: Extraction, side: Dependent["side"], changed: MapDiff["files"], closest: Map<string, Dependent>) {
  const reverse = new Map<string, { file: string; site: ExtractedImport }[]>()
  for (const [file, source] of index) {
    for (const site of source.imports) {
      if (!index.has(site.target) || (tests.has(site.target) && !tests.has(file))) continue
      const refs = reverse.get(site.target) ?? []
      refs.push({ file, site })
      reverse.set(site.target, refs)
    }
  }
  const roots = new Set(changed.map((file) => file.path))
  const queue = changed.flatMap(({ path, symbols }) => (symbols.length ? symbols : ["*"]).map((name) => ({ path, name, hop: 0 })))
  const visited = new Set<string>()
  for (const { path, name, hop } of queue) {
    const key = JSON.stringify([path, name])
    if (visited.has(key)) continue
    visited.add(key)
    for (const { file, site } of reverse.get(path) ?? []) {
      const read = site.reads?.find((item) => name === "*" || item.symbol === name)
      if (site.passThrough?.includes(name)) continue
      if (name !== "*" && site.symbols.length && !site.symbols.includes("*") && !site.symbols.includes(name)) continue
      // Only a star which actually forwards this binding can propagate its change.
      if (site.exported === "*" && name !== "*") {
        if (name === "default" || index.get(file)!.exports.includes(name)) continue
        const binding = resolveExport(index, file, name)
        if (!binding || binding.via[0]?.line !== site.line) continue
      }
      if (!roots.has(file) && (closest.get(file)?.hop ?? Infinity) > hop + 1) {
        closest.set(file, { file, hop: hop + 1, line: read?.line ?? site.line, target: path, side })
      }
      // A regular consumer can use its import anywhere. A barrel passes on just the public name.
      queue.push({ path: file, name: site.exported === "*" ? name : site.exported ?? "*", hop: hop + 1 })
    }
  }
}

/** Keep counts and checks at head. Give the drawing both pictures, with the same grouping for surviving files and `old`'s for deleted ones. */
export function markChanges(view: MapProjection, base: Extraction, diff: MapDiff, old: Partition) {
  const moduleOf = new Map(view.files.map((file) => [file.path, file.moduleId]))
  const modules = new Map(view.modules.map(({ id, label, group }) => [id, { id, label, group }]))
  const oldModules = new Map(old.modules.map((module) => [module.id, module]))
  const statuses = new Map(diff.files.map((file) => [file.path, file.status]))
  for (const file of base.files) {
    if (statuses.get(file.path) !== "removed") continue
    const id = old.moduleOf.get(file.path)
    if (id !== undefined) {
      moduleOf.set(file.path, id)
      modules.set(id, oldModules.get(id)!)
    }
  }
  const before = analyzeProjection(base, { moduleOf, modules: [...modules.values()], groups: view.groups })
  const changed = new Set(diff.files.filter((file) => file.status !== "unchanged").map((file) => moduleOf.get(file.path)))
  const existing = new Set(before.files.map((file) => file.moduleId))
  for (const node of view.graph.nodes) node.status = !existing.has(node.id) ? "added" : changed.has(node.id) ? "modified" : "unchanged"
  const kept = new Set(view.modules.map((module) => module.id))
  const removed = before.graph.nodes.filter((node) => !kept.has(node.id))
  if (removed.length) view.graph.layers.push({ id: "removed", label: "Removed" })
  for (const node of removed) view.graph.nodes.push({ ...node, layer: "removed", status: "removed", foundation: false })
  const previous = new Map(before.graph.edges.map((edge) => [edge.id, edge]))
  for (const edge of view.graph.edges) {
    const prior = previous.get(edge.id)
    if (!prior) edge.status = "added"
    else if (prior.label !== edge.label || prior.fileCount !== edge.fileCount || JSON.stringify(prior.symbols) !== JSON.stringify(edge.symbols)) edge.status = "modified"
    previous.delete(edge.id)
  }
  for (const edge of previous.values()) view.graph.edges.push({ ...edge, status: "removed" })
  view.edgeDetails.push(...before.edgeDetails.filter((detail) => previous.has(detail.id)))
}
