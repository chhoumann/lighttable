import { packets, standalone } from "virtual:lighttable/packets"
import type { ReviewDefinition } from "../types/review"

/*
  The review packets this build holds: every <reviews dir>/<slug>/index.tsx,
  or only one in a standalone build. A packet's id is its folder name, and
  its journey screens are the images in its screens/ folder.
*/
export const REVIEWS: ReviewDefinition[] = packets
  .map(({ id, module, screens }) => {
    const review = module.review
    if (!review) throw new Error(`${id}/index.tsx must export \`review = defineReview(...)\`.`)
    if (review.id !== undefined && review.id !== id) throw new Error(`${id}/index.tsx names itself "${review.id}"; a packet's id is its folder name, "${id}".`)
    const journeys = review.journeys && { ...review.journeys, assets: { ...screens, ...review.journeys.assets } }
    return { ...review, id, journeys }
  })
  .sort((a, b) => a.meta.repository.localeCompare(b.meta.repository) || a.meta.pullRequest - b.meta.pullRequest || a.id.localeCompare(b.id))

/** The one review a standalone build shows, with no hub and no switcher. */
export const STANDALONE: ReviewDefinition | null = standalone ? (REVIEWS[0] ?? null) : null
