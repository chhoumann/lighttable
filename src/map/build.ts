import path from "node:path"
import { git } from "../git.ts"
import type { MapEnrichment, RepoMapData, RepoMapMeta } from "../types/map.ts"
import { analyzeProjection } from "./analyze.ts"
import { groundEnrichment } from "./enrich.ts"
import { extract, folderPartition, type Extraction } from "./extract.ts"

/** Where the map comes from: the repo's name and the commit it shows. Never a local path, so a built map can be shared. */
function provenance(extraction: Extraction, maxModules: number): RepoMapMeta {
  const { root } = extraction
  const origin = git(root, ["remote", "get-url", "origin"])?.trim()
  const github = origin && /github\.com[:/]([^/\s]+\/[^/\s]+?)(?:\.git)?\/?$/.exec(origin)
  const head = git(root, ["rev-parse", "--verify", "HEAD"])?.trim() || null
  return {
    name: github?.[1] ?? path.basename(root),
    branch: git(root, ["symbolic-ref", "--short", "-q", "HEAD"])?.trim() || null,
    head,
    date: head ? git(root, ["log", "-1", "--format=%cI", head])?.trim() || null : null,
    dirty: Boolean(git(root, ["status", "--porcelain"])?.trim()),
    adapters: extraction.adapters,
    sourceRoot: extraction.sourceRoot,
    excludedFiles: extraction.excludedFiles,
    unresolvedImports: extraction.unresolvedImports,
    maxModules,
  }
}

/** The whole-repo map of `dir`: its files and imports, grouped into folder modules, and into the concepts `enrichment` defines. */
export function buildRepoMap(dir: string, maxModules: number, enrichment?: MapEnrichment): RepoMapData {
  const extraction = extract(dir)
  const partition = folderPartition(extraction, maxModules)
  // The folder partition puts every file in a module, so nothing is unmapped.
  const { unmapped: _, ...projection } = analyzeProjection(extraction, partition)
  const grounded = enrichment ? groundEnrichment(extraction, { partition, projection }, enrichment) : {}
  return { meta: provenance(extraction, maxModules), fileEdges: extraction.fileEdges, ...projection, ...grounded }
}
