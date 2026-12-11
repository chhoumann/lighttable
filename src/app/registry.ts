import { packets, standalone } from "virtual:lighttable/packets"
import { defineReview, fromDataPack, type DataPack } from "../kit/packet"
import type { ReviewDefinition } from "../types/review"

/*
  The review packets this build holds: every packet folder in the reviews
  dir, or only one in a standalone build. A packet is its data/*.json files
  plus what its index.tsx's `packet = definePacket(...)` adds, or whatever
  its index.tsx's `review = defineReview(...)` says. A packet's id is its folder name, its
  journey screens are the images in its screens/ folder, its receipt logs
  and probe snapshots are the files in its receipts/ and receipts/probes/
  folders, and its stripped Projections comparisons are the files in its
  projections/ folder.
*/
export const REVIEWS: ReviewDefinition[] = packets
  .map(({ id, module, data, screens, logs, probes, projections }) => {
    if (module && !module.review && !module.packet) throw new Error(`${id}/index.tsx must export \`packet = definePacket({ ... })\`, or \`review = defineReview(...)\` with the data it loads.`)
    const review = module?.review ?? defineReview({ ...fromDataPack(data as DataPack), ...module?.packet })
    if (review.id !== undefined && review.id !== id) throw new Error(`${id}/index.tsx names itself "${review.id}"; a packet's id is its folder name, "${id}".`)
    const journeys = review.journeys && { ...review.journeys, assets: { ...screens, ...review.journeys.assets } }
    return { ...review, id, journeys, receiptLogs: logs, probeSources: probes, projectionFiles: projections }
  })
  .sort((a, b) => a.meta.repository.localeCompare(b.meta.repository) || a.meta.pullRequest - b.meta.pullRequest || a.id.localeCompare(b.id))

/** The one review a standalone build shows, with no hub and no switcher. */
export const STANDALONE: ReviewDefinition | null = standalone ? (REVIEWS[0] ?? null) : null
