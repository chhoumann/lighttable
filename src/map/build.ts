import { realpathSync } from "node:fs"
import path from "node:path"
import { git } from "../git.ts"
import type { MapEnrichment, RepoMapData, RepoMapMeta } from "../types/map.ts"
import { analyzeProjection } from "./analyze.ts"
import { groundEnrichment, type Grounded } from "./enrich.ts"
import { extractRange, markChanges } from "./diff.ts"
import { folderPartition, type Extraction } from "./extract.ts"

/** Where the map comes from: the repo's name and the commit it shows. Never a local path, so a built map can be shared. */
function provenance(root: string, extraction: Extraction, maxModules: number, pinned?: string): RepoMapMeta {
  const origin = git(root, ["remote", "get-url", "origin"])?.trim()
  const github = origin && /github\.com[:/]([^/\s]+\/[^/\s]+?)(?:\.git)?\/?$/.exec(origin)
  const head = pinned ?? git(root, ["rev-parse", "--verify", "HEAD"])?.trim() ?? null
  return {
    name: github?.[1] ?? path.basename(root),
    branch: pinned ? null : git(root, ["symbolic-ref", "--short", "-q", "HEAD"])?.trim() || null,
    head,
    date: head ? git(root, ["log", "-1", "--format=%cI", head])?.trim() || null : null,
    dirty: !pinned && Boolean(git(root, ["status", "--porcelain"])?.trim()),
    adapters: extraction.adapters,
    sourceRoot: extraction.sourceRoot,
    excludedFiles: extraction.excludedFiles,
    unresolvedImports: extraction.unresolvedImports,
    maxModules,
  }
}

/** The whole-repo map of `dir`: its files and imports, grouped into folder modules, and into the concepts `enrichment` defines. */
export function buildRepoMap(dir: string, maxModules: number, enrichment?: MapEnrichment, range: { base?: string; head?: string } = {}): RepoMapData {
  const root = realpathSync(dir)
  const { head: extraction, base, headSha, diff } = extractRange(root, range)
  const partition = folderPartition(extraction, maxModules)
  // The folder partition puts every file in a module, so nothing is unmapped.
  const { unmapped: _, ...projection } = analyzeProjection(extraction, partition)
  const oldPartition = base && folderPartition(base, maxModules)
  const { before, ...grounded }: Grounded = enrichment ? groundEnrichment(extraction, { partition, projection }, enrichment, oldPartition && { files: base.files, workspaces: base.workspaces, partition: oldPartition }) : {}
  if (base && diff) {
    markChanges(projection, base, diff, oldPartition!)
    if (grounded.conceptual) markChanges(grounded.conceptual, base, diff, before!)
  }
  const { fileEdges, forwardedEdges, dynamicBoundaries } = extraction
  return { meta: provenance(root, extraction, maxModules, headSha), ...(diff && { diff }), fileEdges, forwardedEdges, dynamicBoundaries, ...projection, ...grounded }
}
