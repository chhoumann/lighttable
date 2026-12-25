import { packets, standalone } from "virtual:lighttable/packets"
import { fromDataPack } from "../kit/packet"
import type { AuthoredReview, LoadedReview } from "../types/ui"

/*
  The review packets this build holds: every packet folder in the reviews
  dir, or only one in a standalone build. A packet is its data/*.json files
  plus what its index.tsx's `packet = definePacket(...)` adds. A packet's id
  is its folder name; its screens and recordings, receipt logs, probe
  snapshots, stripped Projections comparisons and trace excerpts are the
  files in its screens/, receipts/, receipts/probes/, projections/ and
  traces/ folders.
*/
export const REVIEWS: LoadedReview[] = packets
  .map(({ id, module, data, screens, screenSizes, logs, probes, projections, traces }) => {
    if (module && !module.packet) throw new Error(`${id}/index.tsx must export \`packet = definePacket({ ... })\`.`)
    const review: AuthoredReview = { ...fromDataPack(data), ...module?.packet }
    const slots = new Set(review.visuals?.map((visual) => visual.id))
    for (const section of review.walkthrough ?? []) {
      const missing = section.blocks.find((block) => block.kind === "visual" && !slots.has(block.slot))
      if (missing?.kind === "visual") throw new Error(`${id}: walkthrough section "${section.id}" shows visual "${missing.slot}", which definePacket({ visuals }) does not register.`)
    }
    const journeys = review.journeys && { ...review.journeys, assets: screens }
    return { ...review, id, journeys, screenFiles: screens, screenSizes, receiptLogs: logs, probeSources: probes, projectionFiles: projections, traceFiles: traces }
  })
  .sort((a, b) => a.meta.repository.localeCompare(b.meta.repository) || (a.meta.pullRequest ?? 0) - (b.meta.pullRequest ?? 0) || a.id.localeCompare(b.id))

/** The one review a standalone build shows, with no hub and no switcher. */
export const STANDALONE: LoadedReview | null = standalone ? (REVIEWS[0] ?? null) : null
