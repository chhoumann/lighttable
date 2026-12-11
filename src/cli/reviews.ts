import { existsSync, readdirSync } from "node:fs"
import path from "node:path"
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

const CORE = path.join("data", "review-core.json")

/** An index.tsx that exports a whole `review` loads its data itself; one that exports a `packet` lets lighttable load data/. */
export const EXPLICIT_ENTRY = /\bexport\s+const\s+review\s*=/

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
      return { slug: item.name, dir: folder, entry: existsSync(entry) ? entry : null, core: existsSync(path.join(folder, CORE)) }
    })
    .filter((packet) => packet.entry !== null || packet.core)
    .map(({ slug, dir: folder, entry }) => ({ slug, dir: folder, entry }))
    .sort((a, b) => a.slug.localeCompare(b.slug))
}

/** The packet named `only`, or every packet when it is undefined. Naming a packet that is not there is a usage error. */
export function selectPackets(dir: string, only: string | undefined): Packet[] {
  const packets = discoverPackets(dir)
  if (only === undefined) return packets
  const packet = packets.find((item) => item.slug === only)
  if (!packet) {
    const known = packets.map((item) => item.slug).join(", ") || "none"
    throw new UsageError(`No packet "${only}" in ${dir}: ${path.join(dir, only, CORE)} does not exist. Packets there: ${known}.`)
  }
  return [packet]
}

/** Like selectPackets, but at least one packet must exist. */
export function requirePackets(dir: string, only: string | undefined): Packet[] {
  const packets = selectPackets(dir, only)
  if (packets.length === 0) throw new UsageError(`No review packets in ${dir}. Create one with lighttable init <slug>${dir === path.resolve(DEFAULT_REVIEWS_DIR) ? "" : ` --dir ${dir}`}.`)
  return packets
}
