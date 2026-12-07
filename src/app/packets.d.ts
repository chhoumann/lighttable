declare module "virtual:lighttable/packets" {
  import type { ReviewPacket } from "../kit/packet"

  /** The packet slug of a standalone build, or null in a hub build. */
  export const standalone: string | null
  /** One entry per packet folder: its slug, its index.tsx module, its screens/ image URLs keyed by file name and its receipts/ log URLs keyed by receipt id. */
  export const packets: { id: string; module: { review?: ReviewPacket }; screens: Record<string, string>; logs: Record<string, string> }[]
}
