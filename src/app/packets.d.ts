declare module "virtual:lighttable/packets" {
  import type { ReviewPacket } from "../kit/packet"

  /** The packet slug of a standalone build, or null in a hub build. */
  export const standalone: string | null
  /** One entry per packet folder: its slug, its index.tsx module, its screens/ image URLs keyed by file name, its receipts/ log URLs keyed by receipt id, loaders of its probe snapshots' text keyed by packet path, and its projections/ comparison URLs keyed by projection proof id. */
  export const packets: { id: string; module: { review?: ReviewPacket }; screens: Record<string, string>; logs: Record<string, string>; probes: Record<string, () => Promise<string>>; projections: Record<string, string> }[]
}
