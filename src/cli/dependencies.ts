import { git, resolveCommit } from "../git.ts"
import { tryParseAnchor } from "../kit/code/anchors"
import { extractRange } from "../map/diff.ts"
import { collectEdges } from "../map/edges.ts"
import { folderPartition, type Extraction } from "../map/extract.ts"
import type { ArchitectureNode } from "../types/review"
import type { Report } from "./check"
import type { Index, ReviewData } from "./gates"
import { MAX_MODULES } from "./map"

/** Hunk links and quotations provide evidence for a concept, including non-import
 * relations like HTTP requests. Only an exact file or module binding is exhaustive. */
function endpoints(snapshot: Extraction, index: Index, nodes: ArchitectureNode[]) {
  const { moduleOf } = folderPartition(snapshot, MAX_MODULES)
  return new Map(nodes.map((node) => {
    const paths = new Set(node.files)
    if (!node.files) {
      if (snapshot.index.has(node.id) || /\.[cm]?[jt]sx?$/.test(node.id)) paths.add(node.id)
      else for (const [file, id] of moduleOf) if (id === node.id) paths.add(file)
    }
    const explicit = !!node.files || paths.size > 0
    if (!explicit) {
      const anchors = [...(node.anchors ?? []), ...(node.hunkIds ?? []).map((id) => index.hunks.get(id)?.anchor)]
      for (const anchor of anchors) {
        const file = tryParseAnchor(anchor)?.path
        if (file && snapshot.index.has(file)) paths.add(file)
      }
    }
    return [node.id, { paths, explicit }]
  }))
}

export function checkDependencies(r: Report, review: ReviewData, index: Index, repo: string, explicitBase?: string) {
  const { architecture, core: { meta } } = review
  if (!architecture?.edges.length && !architecture?.blastRadius?.length) return
  const baseRef = explicitBase ?? resolveCommit(repo, meta.base)
  if (baseRef === null) return
  const headRef = resolveCommit(repo, meta.head)
  try {
    const root = git(repo, ["rev-parse", "--show-toplevel"])?.trim() ?? repo
    const { base, head, diff } = extractRange(root, { base: baseRef, head: headRef ?? undefined })
    if (!base || !diff) return
    const sources = (snapshot: Extraction) => {
      const nodes = endpoints(snapshot, index, architecture.nodes)
      const includesTests = [...nodes.values()].some(({ paths }) => [...paths].some((file) => snapshot.tests.has(file)))
      const graph = includesTests ? collectEdges(snapshot.index, new Set(snapshot.index.keys())) : snapshot
      return { nodes, edges: [...graph.fileEdges, ...graph.forwardedEdges], ...snapshot }
    }
    const before = sources(base)
    const after = sources(head)
    for (const edge of architecture.edges) {
      const side = edge.status === "removed" ? before : after
      const from = side.nodes.get(edge.source)
      const to = side.nodes.get(edge.target)
      if (!from || !to) continue // checkArchitecture already reports unknown nodes.
      const claim = `architecture edge ${edge.id} (${edge.source} -> ${edge.target})`
      const unknown = [...from.paths, ...to.paths].filter((file) => !side.index.has(file))
      if (unknown.length || (from.explicit && !from.paths.size) || (to.explicit && !to.paths.size)) {
        r.fail(`${claim}: no mapped source at ${unknown.join(", ") || "empty files list"}`)
        continue
      }
      const connections = (graph: typeof side) => graph.edges.filter((item) => graph.nodes.get(edge.source)!.paths.has(item.sourceFile) && graph.nodes.get(edge.target)!.paths.has(item.targetFile))
      const imports = connections(side)
      const missing = (items: typeof imports) => (edge.symbols ?? []).filter((name) => !items.some((item) => item.symbols.includes(name)))
      const absent = missing(imports)
      if (imports.length && !absent.length) {
        if (from.explicit && to.explicit && (edge.status === "removed" || edge.status === "added")) {
          const removed = edge.status === "removed"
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
      const dynamic = side.dynamicBoundaries.find((item) => from.paths.has(item.file) && (item.kind === "import" || item.kind === "require" || imports.some((dep) => dep.sourceFile === item.file && dep.sites?.some((site) => site.reads))))
      if (dynamic) console.log(`UNVERIFIED ${claim}: dynamic boundary at ${dynamic.file}:${dynamic.line} (${dynamic.expression})`)
      else if (!from.explicit || !to.explicit) console.log(`UNVERIFIED ${claim}: no matching import in cited code, bind both nodes with files to check a dependency`)
      else r.fail(`${claim}: no import${absent.length ? " of " + absent.join(", ") : ""} in ${edge.status === "removed" ? "base" : "head"}`)
    }
    const affected = new Map([...diff.dependents, ...diff.affectedTests].map((item) => [item.file, item]))
    for (const { file, hop } of architecture.blastRadius ?? []) {
      const found = affected.get(file)
      if (found) r.require(found.hop === hop, `blast radius ${file} claims hop ${hop}, found hop ${found.hop} at ${file}:${found.line}`)
      else if (head.dynamicBoundaries.some((item) => item.file === file)) console.log(`UNVERIFIED blast radius ${file}: dynamic boundary`)
      else r.fail(`blast radius ${file} claims hop ${hop}, no dependency path found`)
    }
    for (const item of head.dynamicBoundaries) console.log(`Dynamic boundary ${item.file}:${item.line} (${item.kind}): ${item.expression}`)
    r.pass(`dependency map: ${diff.dependents.length} dependents, ${diff.affectedTests.length} affected tests`)
  } catch (error) {
    r.fail(`dependency map: ${(error as Error).message}`)
  }
}
