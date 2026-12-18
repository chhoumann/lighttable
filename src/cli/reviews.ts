import { existsSync, readdirSync, readFileSync } from "node:fs"
import path from "node:path"
import type { ViewRef } from "../types/review"
import { isCommitSha } from "../kit/code/anchors"
import { narrativeRefs } from "../kit/narrative/inline"
import { PACKET_DATA_FILES } from "../kit/packet"
import { isPlaceholderSha } from "./init"
import { UsageError, type FlagSpec, type ParsedArgs } from "./args"

/*
  The one owner of where review packets live. A reviews dir holds one folder
  per packet; a folder is a packet when it has data/review-core.json or an
  index.tsx. dev, build, verify and qa all find packets here.
*/

export const DEFAULT_REVIEWS_DIR = ".lighttable"

export const DIR_FLAG: FlagSpec = { name: "dir", value: "<reviewsDir>", help: `The folder holding one folder per review packet (default ${DEFAULT_REVIEWS_DIR}).` }
export const REVIEW_FLAG: FlagSpec = { name: "review", value: "<slug>", help: "Only this packet." }

export interface Packet {
  slug: string
  /** Absolute path of the packet folder. */
  dir: string
  /** Absolute path of its index.tsx, or null when the packet is data alone. */
  entry: string | null
}

export function dataFile(packet: Packet, key: keyof typeof PACKET_DATA_FILES): string {
  return path.join(packet.dir, "data", PACKET_DATA_FILES[key])
}

export function pinnedRange(packet: Packet): { base: string; head: string } {
  const file = dataFile(packet, "core")
  if (!existsSync(file)) throw new UsageError(`${packet.slug}/data/${PACKET_DATA_FILES.core} is missing.`)
  const meta = JSON.parse(readFileSync(file, "utf8"))?.meta
  const pin = (side: "base" | "head") => {
    const sha = meta?.[side]
    if (!isCommitSha(sha) || isPlaceholderSha(sha)) throw new UsageError(`${packet.slug} has no real meta.${side} SHA.`)
    return sha
  }
  return { base: pin("base"), head: pin("head") }
}

export function reviewsDir(args: ParsedArgs): string {
  return path.resolve(args.get("dir") ?? DEFAULT_REVIEWS_DIR)
}

/** Every packet in `dir`, by slug. A missing dir holds none. */
export function discoverPackets(dir: string): Packet[] {
  if (!existsSync(dir)) return []
  return readdirSync(dir, { withFileTypes: true })
    .filter((item) => item.isDirectory())
    .map((item) => {
      const folder = path.join(dir, item.name)
      const entry = path.join(folder, "index.tsx")
      return { slug: item.name, dir: folder, entry: existsSync(entry) ? entry : null }
    })
    .filter((packet) => packet.entry !== null || existsSync(dataFile(packet, "core")))
    .sort((a, b) => a.slug.localeCompare(b.slug))
}

/** The packet named `only`, or every packet when it is undefined. Naming a packet that is not there is a usage error. */
export function selectPackets(dir: string, only: string | undefined): Packet[] {
  const packets = discoverPackets(dir)
  if (only === undefined) return packets
  const packet = packets.find((item) => item.slug === only)
  if (!packet) {
    const known = packets.map((item) => item.slug).join(", ") || "none"
    throw new UsageError(`No packet "${only}" in ${dir}: ${path.join(dir, only, "data", PACKET_DATA_FILES.core)} does not exist. Packets there: ${known}.`)
  }
  return [packet]
}

/** Like selectPackets, but at least one packet must exist. */
export function requirePackets(dir: string, only: string | undefined): Packet[] {
  const packets = selectPackets(dir, only)
  if (packets.length === 0) throw new UsageError(`No review packets in ${dir}. Create one with lighttable init <slug>${dir === path.resolve(DEFAULT_REVIEWS_DIR) ? "" : ` --dir ${dir}`}.`)
  return packets
}

function readData(packet: Packet, key: keyof typeof PACKET_DATA_FILES): Record<string, unknown> {
  const file = dataFile(packet, key)
  try {
    const value: unknown = existsSync(file) ? JSON.parse(readFileSync(file, "utf8")) : {}
    return value && typeof value === "object" ? (value as Record<string, unknown>) : {}
  } catch {
    return {}
  }
}

/** Where a packet's reading flow cites `kind:id`, as verify names it, read from its data files without vouching for them. */
export function citersOf(packet: Packet, kind: ViewRef["kind"], id: string): string[] {
  const core = readData(packet, "core")
  const brief = core.brief
  const where = narrativeRefs({
    example: brief && typeof brief === "object" ? (brief as Record<string, unknown>).example : undefined,
    walkthrough: readData(packet, "walkthrough").sections,
    primers: readData(packet, "primers").primers,
    decisions: readData(packet, "decisions").decisions,
    openQuestions: core.openQuestions,
  })
    .filter(({ ref }) => ref.kind === kind && "id" in ref && ref.id === id)
    .map((item) => item.where)
  const questions = Array.isArray(core.openQuestions) ? (core.openQuestions as { id?: string; proof?: { receiptId?: string } }[]) : []
  if (kind === "receipt") for (const question of questions) if (question.proof?.receiptId === id) where.push(`open question ${question.id} proof`)
  return [...new Set(where)]
}
