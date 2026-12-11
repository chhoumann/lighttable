import { existsSync, readFileSync, writeFileSync } from "node:fs"
import path from "node:path"
import { countOf } from "../kit/count"
import type { StructuralData } from "../types/review"
import { STRUCTURAL_TAGS } from "../types/vocab"
import { UsageError, type ParsedArgs } from "./args"
import { requirePackets, reviewsDir, type Packet } from "./reviews"
import { classifyGitRange, type RangeClassification } from "./semJiff"
import { shortSha } from "../kit/code/anchors"

export function formatClassificationSummary(slug: string, result: RangeClassification): string {
  const { summary, files } = result
  const pct = Math.round((summary.mechanicalRatio ?? 0) * 100)
  const tagParts = STRUCTURAL_TAGS.filter((tag) => (summary.tagCounts?.[tag] ?? 0) > 0).map(
    (tag) => `${tag}: ${summary.tagCounts?.[tag]}`,
  )
  const lines = [
    `${slug} (${shortSha(result.base)}..${shortSha(result.head)})`,
    `  Mechanical motion: ${pct}% (${countOf(summary.mechanicalLines, "skim line")} vs ${countOf(summary.behavioralLines, "behavioral line")})`,
    `  Files: ${countOf(files.length, "file")} (${countOf(summary.supportedFiles ?? 0, "grammar-parsed file")}, ${countOf(summary.unsupportedFiles ?? 0, "plain-diff fallback")})`,
    ...(tagParts.length > 0 ? [`  Tags: ${tagParts.join(", ")}`] : []),
    ...files.map((file) => {
      const tagLabel = file.tags.length > 0 ? file.tags.join(", ") : "unclassified"
      const grammar = file.supported ? file.language : "plain-diff"
      const rename = file.oldPath && file.oldPath !== file.path ? `${file.oldPath} -> ${file.path}` : file.path
      return `    ${file.status.padEnd(4)} ${rename} [${grammar}] -> ${tagLabel}`
    }),
  ]
  return lines.join("\n")
}

/** What data/structural.json stores: the range, its summary and each file sorted by path, so a rerun over one range writes the same bytes. */
export function structuralData(result: RangeClassification): StructuralData {
  const files = result.files.map(({ operationCounts: _counts, ...file }) => file).sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0))
  return { base: result.base, head: result.head, summary: result.summary, files }
}

/** Writes data/structural.json, and only that file: the loader derives each hunk's and file tree node's structure from it. */
function writeStructural(packet: Packet, result: RangeClassification): string {
  const file = path.join(packet.dir, "data", "structural.json")
  writeFileSync(file, JSON.stringify(structuralData(result), null, 2) + "\n")
  return `Wrote ${packet.slug}/data/structural.json (${countOf(result.files.length, "file")}); the review loads each hunk's and file tree node's structure from it.`
}

export async function classify(args: ParsedArgs): Promise<number> {
  const dir = reviewsDir(args)
  const target = args.get("target-repo")
  if (target === undefined) throw new UsageError("--target-repo <path> is required for lighttable classify.")
  const targetRepo = path.resolve(target)
  if (!existsSync(targetRepo)) throw new UsageError(`--target-repo ${targetRepo} does not exist.`)

  const packets = requirePackets(dir, args.get("review"))
  const asJson = args.has("json")
  const write = args.has("write")
  const reports: Record<string, RangeClassification> = {}

  for (const packet of packets) {
    const corePath = path.join(packet.dir, "data", "review-core.json")
    if (!existsSync(corePath)) throw new UsageError(`${packet.slug}/data/review-core.json is missing.`)
    const core = JSON.parse(readFileSync(corePath, "utf8")) as { meta?: { base?: string; head?: string } }
    const base = core.meta?.base
    const head = core.meta?.head
    if (!base || !head || /^0+$/.test(base) || /^0+$/.test(head)) {
      throw new UsageError(`${packet.slug} needs real meta.base and meta.head SHAs before running classify.`)
    }
    let result: RangeClassification
    try {
      result = await classifyGitRange(targetRepo, base, head)
    } catch (error) {
      throw new UsageError((error as Error).message)
    }
    const written = write ? writeStructural(packet, result) : null
    reports[packet.slug] = result
    if (!asJson) {
      console.log(formatClassificationSummary(packet.slug, result))
      if (written) console.log(`  ${written}`)
    }
  }

  if (asJson) console.log(JSON.stringify(packets.length === 1 ? reports[packets[0]!.slug] : reports, null, 2))
  return 0
}
