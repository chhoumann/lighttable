declare module "virtual:lighttable/packets" {
  import type { PacketOptions } from "../kit/packet"

  /** The packet slug of a standalone build, or null in a hub build. */
  export const standalone: string | null
  /**
   * One entry per packet folder: its slug; its index.tsx module, or null when it has none; its data/*.json files
   * keyed as PACKET_DATA_FILES keys them; its screens/ image and recording URLs and its PNGs' sizes keyed by file name, its receipts/ log
   * URLs keyed by receipt id, loaders of its probe snapshots' text keyed by packet path, its projections/ comparison
   * URLs keyed by projection proof id, and its traces/ excerpt URLs keyed by packet path.
   */
  export const packets: {
    id: string
    module: { packet?: PacketOptions } | null
    data: Record<string, unknown>
    screens: Record<string, string>
    screenSizes: Record<string, [width: number, height: number]>
    logs: Record<string, string>
    probes: Record<string, () => Promise<string>>
    projections: Record<string, string>
    traces: Record<string, string>
  }[]
}
