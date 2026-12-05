import { existsSync, readdirSync } from "node:fs"
import path from "node:path"
import { UsageError, type FlagSpec, type ParsedArgs } from "./args"

/*
  The one owner of where review packets live. A reviews dir holds one folder
  per packet; a folder is a packet when it has an index.tsx. dev, build,
  verify and qa all find packets here.
*/

export const DEFAULT_REVIEWS_DIR = ".lighttable"

export const DIR_FLAG: FlagSpec = { name: "dir", value: "<reviewsDir>", help: `The folder holding one folder per review packet (default ${DEFAULT_REVIEWS_DIR}).` }
export const REVIEW_FLAG: FlagSpec = { name: "review", value: "<slug>", help: "Only this packet." }

export interface Packet {
  slug: string
  /** Absolute path of the packet folder. */
  dir: string
  /** Absolute path of its index.tsx. */
  entry: string
}

export function reviewsDir(args: ParsedArgs): string {
  return path.resolve(args.get("dir") ?? DEFAULT_REVIEWS_DIR)
}

/** Every packet in `dir`, by slug. A missing dir holds none. */
export function discoverPackets(dir: string): Packet[] {
  if (!existsSync(dir)) return []
  return readdirSync(dir, { withFileTypes: true })
    .filter((entry) => entry.isDirectory() && existsSync(path.join(dir, entry.name, "index.tsx")))
    .map((entry) => ({ slug: entry.name, dir: path.join(dir, entry.name), entry: path.join(dir, entry.name, "index.tsx") }))
    .sort((a, b) => a.slug.localeCompare(b.slug))
}

/** The packet named `only`, or every packet when it is undefined. Naming a packet that is not there is a usage error. */
export function selectPackets(dir: string, only: string | undefined): Packet[] {
  const packets = discoverPackets(dir)
  if (only === undefined) return packets
  const packet = packets.find((item) => item.slug === only)
  if (!packet) {
    const known = packets.map((item) => item.slug).join(", ") || "none"
    throw new UsageError(`No packet "${only}" in ${dir}: ${path.join(dir, only, "index.tsx")} does not exist. Packets there: ${known}.`)
  }
  return [packet]
}

/** Like selectPackets, but at least one packet must exist. */
export function requirePackets(dir: string, only: string | undefined): Packet[] {
  const packets = selectPackets(dir, only)
  if (packets.length === 0) throw new UsageError(`No review packets in ${dir}. Create one with lighttable init <slug>${dir === path.resolve(DEFAULT_REVIEWS_DIR) ? "" : ` --dir ${dir}`}.`)
  return packets
}
