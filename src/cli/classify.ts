import { existsSync, readFileSync, writeFileSync } from "node:fs"
import path from "node:path"
import { countOf } from "../kit/count"
import { STRUCTURAL_TAGS } from "../types/vocab"
import { UsageError, type ParsedArgs } from "./args"
import { requirePackets, reviewsDir, type Packet } from "./reviews"
import { applyClassificationToPacketData, classifyGitRange, type RangeClassification } from "./semJiff"

export { applyClassificationToPacketData, classifyFileDiff, classifyGitRange, mapSemJiffOperationType, summarizeClassifiedFiles } from "./semJiff"

export function formatClassificationSummary(slug: string, result: RangeClassification): string {
  const { summary, files } = result
  const pct = Math.round((summary.mechanicalRatio ?? 0) * 100)
  const tagParts = STRUCTURAL_TAGS.filter((tag) => (summary.tagCounts?.[tag] ?? 0) > 0).map(
    (tag) => `${tag}: ${summary.tagCounts?.[tag]}`,
  )
  const lines = [
    `${slug} (${result.base.slice(0, 9)}..${result.head.slice(0, 9)})`,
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

/** Writes the classification into the packet and says what it changed: the summary always, tags only where a hunk or file tree takes them. */
function writePacketClassification(packet: Packet, classification: RangeClassification): string {
  const corePath = path.join(packet.dir, "data", "review-core.json")
  const impPath = path.join(packet.dir, "data", "implications-risk.json")
  const core = JSON.parse(readFileSync(corePath, "utf8")) as Record<string, unknown>
  const implications = existsSync(impPath) ? (JSON.parse(readFileSync(impPath, "utf8")) as Record<string, unknown>) : null
  applyClassificationToPacketData(core, implications, classification)
  writeFileSync(corePath, JSON.stringify(core, null, 2) + "\n")
  if (implications) writeFileSync(impPath, JSON.stringify(implications, null, 2) + "\n")
  const hunks = Array.isArray(core.hunks) ? (core.hunks as { structuralTags?: unknown }[]) : []
  const tagged = hunks.filter((hunk) => hunk.structuralTags !== undefined).length
  const tree = Boolean(implications?.refactorFileTree)
  if (tagged === 0 && !tree) return `Wrote meta.structuralSummary only into ${packet.slug}/data/review-core.json: the packet has no hunk on a changed file and no file tree to tag.`
  return `Wrote meta.structuralSummary, tags on ${countOf(tagged, "hunk")} of ${hunks.length}${tree ? " and on the file tree" : ""} into ${packet.slug}/data/.`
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
    const written = write ? writePacketClassification(packet, result) : null
    reports[packet.slug] = result
    if (!asJson) {
      console.log(formatClassificationSummary(packet.slug, result))
      if (written) console.log(`  ${written}`)
    }
  }

  if (asJson) console.log(JSON.stringify(packets.length === 1 ? reports[packets[0]!.slug] : reports, null, 2))
  return 0
}
