import type { FileEdge, ImportSite } from "../types/map.ts"
import { IMPORT_KINDS } from "../types/vocab.ts"
import type { ExtractedFile } from "./adapter.ts"

interface Binding {
  file: string
  name: string
  typeOnly: boolean
  via: { file: string; line: number }[]
}

/**
 * Follow explicit exports before stars. A diamond can reach the same binding twice,
 * but two different definitions make the export ambiguous. Visit each (file, name)
 * once, in breadth-first order, so the witness is a shortest forwarding path.
 */
export function resolveExport(index: ReadonlyMap<string, ExtractedFile>, file: string, name: string): Binding | undefined {
  const queue: Binding[] = [{ file, name, typeOnly: false, via: [] }]
  const visited = new Set<string>()
  let found: Binding | undefined
  for (const binding of queue) {
    const key = JSON.stringify([binding.file, binding.name])
    if (visited.has(key)) continue
    visited.add(key)
    const source = index.get(binding.file)
    if (!source) continue
    const explicit = source.exports.includes(binding.name)
    const links = source.imports.filter((item) => item.exported === (explicit ? binding.name : "*"))
    if (binding.name === "*" || source.localExports.has(binding.name)) {
      if (found) return undefined
      found = binding
      continue
    }
    if (!explicit && binding.name === "default") continue
    for (const link of links) {
      const next = explicit ? link.symbols[0]! : binding.name
      queue.push({ file: link.target, name: next, typeOnly: binding.typeOnly || link.kind === "type", via: [...binding.via, { file: binding.file, line: link.line }] })
    }
  }
  return found
}

const compare = (a: string, b: string) => a < b ? -1 : a > b ? 1 : 0

/** Merge by file pair and kind, retaining all import sites, even repeated imports. */
export function collectEdges(index: ReadonlyMap<string, ExtractedFile>, sources: ReadonlySet<string>) {
  const direct = new Map<string, FileEdge>()
  const forwarded = new Map<string, FileEdge>()
  for (const sourceFile of sources) {
    for (const { target, kind, passThrough: _, ...site } of index.get(sourceFile)!.imports) {
      if (!sources.has(target) || target === sourceFile) continue
      const add = (edges: Map<string, FileEdge>, targetFile: string, item: ImportSite, edgeKind = kind) => {
        const key = JSON.stringify([sourceFile, targetFile, edgeKind])
        const edge = edges.get(key) ?? { sourceFile, targetFile, kind: edgeKind, symbols: [], sites: [] }
        edge.sites!.push(item)
        edges.set(key, edge)
      }
      add(direct, target, site)
      for (const symbol of site.symbols) {
        if (symbol === "*") continue
        const binding = resolveExport(index, target, symbol)
        if (!binding?.via.length || binding.file === sourceFile || !sources.has(binding.file)) continue
        const line = site.reads?.find((read) => read.symbol === symbol)?.line ?? site.line
        add(forwarded, binding.file, { line, symbols: [binding.name], via: binding.via }, binding.typeOnly ? "type" : kind)
      }
    }
  }
  const sorted = (edges: Map<string, FileEdge>) => {
    for (const edge of edges.values()) {
      edge.sites!.sort((a, b) => a.line - b.line)
      edge.line = edge.sites![0]!.line
      edge.symbols = [...new Set(edge.sites!.flatMap((site) => site.symbols))].sort()
    }
    return [...edges.values()].sort((a, b) => compare(a.sourceFile, b.sourceFile) || compare(a.targetFile, b.targetFile) || IMPORT_KINDS.indexOf(a.kind) - IMPORT_KINDS.indexOf(b.kind))
  }
  return { fileEdges: sorted(direct), forwardedEdges: sorted(forwarded) }
}
