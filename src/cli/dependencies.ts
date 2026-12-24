import { git, resolveCommit } from "../git.ts"
import { countOf } from "../kit/count"
import { extractRange } from "../map/diff.ts"
import { collectEdges } from "../map/edges.ts"
import type { Extraction } from "../map/extract.ts"
import type { FileEdge } from "../types/map"
import { UsageError } from "./args"
import type { Report } from "./check"
import type { ReviewData } from "./gates"

/** A file path can exist even if no statically read symbol on that path changed. */
function reachesChange(snapshot: Extraction, file: string, changed: Set<string>) {
  const visited = new Set([file])
  for (const path of visited) {
    for (const { target } of snapshot.index.get(path)?.imports ?? []) {
      if (!snapshot.index.has(target) || (snapshot.tests.has(target) && !snapshot.tests.has(path))) continue
      if (changed.has(target)) return true
      visited.add(target)
    }
  }
  return false
}

function importsSymbol(edge: FileEdge, symbol: string) {
  const binding = symbol.split(".")[0]!
  return edge.symbols.includes(symbol) || edge.symbols.includes(binding) || edge.sites?.some((site) => site.localDefault === binding)
}

export function checkDependencies(r: Report, review: ReviewData, repo: string, explicitBase?: string) {
  const { architecture, core: { meta } } = review
  if (!architecture?.edges.length && !architecture?.blastRadius?.length) return
  const baseRef = resolveCommit(repo, explicitBase ?? meta.base)
  if (!baseRef && explicitBase !== undefined) throw new UsageError(`Cannot resolve commit "${explicitBase}" in ${repo}.`)
  const files = new Map(architecture.nodes.map((node) => [node.id, node.files]))
  const edges = architecture.edges.flatMap((edge) => {
    const claim = `architecture edge ${edge.id} (${edge.source} -> ${edge.target})`
    const from = files.get(edge.source)
    const to = files.get(edge.target)
    if (!from?.length || !to?.length) {
      console.log(`UNVERIFIED ${claim}: bind both nodes with files to check a dependency`)
      return []
    }
    return [{ edge, claim, from, to }]
  })
  if (!edges.length && !architecture.blastRadius?.length) return
  const headRef = resolveCommit(repo, meta.head)
  if (!baseRef || !headRef) {
    const missing = !baseRef ? `base ${explicitBase ?? meta.base}` : `head ${meta.head}`
    console.log(`UNVERIFIED dependency map: ${missing} is unavailable locally`)
    return
  }
  try {
    const root = git(repo, ["rev-parse", "--show-toplevel"])?.trim() ?? repo
    const { base, head, diff } = extractRange(root, { base: baseRef, head: headRef })
    if (!base || !diff) return
    const bound = new Set(architecture.nodes.flatMap((node) => node.files ?? []))
    const sources = (snapshot: Extraction) => {
      const includesTests = [...bound].some((file) => snapshot.tests.has(file))
      const graph = includesTests ? collectEdges(snapshot.index, new Set(snapshot.index.keys())) : snapshot
      return { snapshot, edges: [...graph.fileEdges, ...graph.forwardedEdges] }
    }
    const before = sources(base)
    const after = sources(head)
    for (const { edge, claim, from, to } of edges) {
      const removed = edge.status === "removed"
      const side = removed ? before : after
      const unmapped = [from, to].find((paths) => !paths.some((file) => side.snapshot.index.has(file)))
      if (unmapped) {
        r.fail(`${claim}: no mapped source at ${unmapped.join(", ")}`)
        continue
      }
      const connections = (graph: typeof side) => graph.edges.filter((item) => from.includes(item.sourceFile) && to.includes(item.targetFile))
      const imports = connections(side)
      const missing = (items: FileEdge[]) => (edge.symbols ?? []).filter((name) => !items.some((item) => importsSymbol(item, name)))
      const absent = missing(imports)
      if (imports.length && !absent.length) {
        if (removed || edge.status === "added") {
          const other = connections(removed ? after : before)
          if (other.length && !missing(other).length) {
            r.fail(`${claim}: marked ${edge.status} but ${removed ? "still exists at head" : "already exists at base"}`)
            continue
          }
        }
        const locations = new Set(imports.flatMap((item) => (item.sites ?? []).map((site) => `${item.sourceFile}:${site.line}`)))
        console.log(`PASS ${claim} at ${[...locations].join(", ")}`)
        continue
      }
      const dynamic = side.snapshot.dynamicBoundaries.find((item) => from.includes(item.file) && (item.kind === "import" || item.kind === "require" || item.kind === "worker" || imports.some((dep) => dep.sourceFile === item.file && dep.sites?.some((site) => site.reads))))
      const whole = imports.find((item) => item.symbols.includes("*"))
      if (dynamic) console.log(`UNVERIFIED ${claim}: dynamic boundary at ${dynamic.file}:${dynamic.line} (${dynamic.expression})`)
      else if (whole) console.log(`UNVERIFIED ${claim}: whole module at ${whole.sourceFile}:${whole.line}, cannot check ${absent.join(", ")}`)
      else r.fail(`${claim}: no import${absent.length ? " of " + absent.join(", ") : ""} in ${removed ? "base" : "head"}`)
    }
    const affected = new Map([...diff.dependents, ...diff.affectedTests].map((item) => [item.file, item]))
    const changed = new Set(diff.files.filter((file) => file.status !== "unchanged").map((file) => file.path))
    for (const { file, hop } of architecture.blastRadius ?? []) {
      bound.add(file)
      const found = affected.get(file)
      if (found) r.require(found.hop === hop, `blast radius ${file} claims hop ${hop}, found hop ${found.hop} at ${file}:${found.line}`)
      else if (head.dynamicBoundaries.some((item) => item.file === file)) console.log(`UNVERIFIED blast radius ${file}: dynamic boundary`)
      else if (reachesChange(head, file, changed) || reachesChange(base, file, changed)) console.log(`UNVERIFIED blast radius ${file}: import path without a matched changed symbol`)
      else r.fail(`blast radius ${file} claims hop ${hop}, no dependency path found`)
    }
    for (const item of head.dynamicBoundaries) {
      if (bound.has(item.file)) console.log(`Dynamic boundary ${item.file}:${item.line} (${item.kind}): ${item.expression}`)
    }
    r.pass(`dependency map: ${countOf(diff.dependents.length, "dependent")}, ${countOf(diff.affectedTests.length, "affected test")}`)
  } catch (error) {
    r.fail(`dependency map: ${(error as Error).message}`)
  }
}
