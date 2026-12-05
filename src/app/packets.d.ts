declare module "virtual:lighttable/packets" {
  import type { ReviewPacket } from "../kit/packet"

  /** The packet slug of a standalone build, or null in a hub build. */
  export const standalone: string | null
  /** One entry per packet folder: its slug, its index.tsx module and its screens/ image URLs keyed by file name. */
  export const packets: { id: string; module: { review?: ReviewPacket }; screens: Record<string, string> }[]
}
