import { narrativeRefs, narrativeVisuals } from "../kit/narrative/inline"
import { blockKey } from "../kit/narrative/Walkthrough"
import { architectureTabs } from "../kit/pages/architectureTabs"
import { reviewBase } from "../kit/router"
import type { LoadedReview, ViewRef } from "../types/review"

/** The first migration in run order, a changed table, and the first migration whose source the review carries. */
function databaseTargets(review: LoadedReview) {
  const schema = review.databaseSchema!
  const migrations = [...schema.migrations].sort((a, b) => a.order - b.order)
  const hunks = new Set(review.hunks?.map((hunk) => hunk.id))
  return {
    migration: migrations[0]?.id ?? null,
    table: schema.tables.find((table) => table.status !== "unchanged")?.id ?? schema.tables[0]?.id ?? null,
    inspectMigration: migrations.find((migration) => (migration.hunkId && hunks.has(migration.hunkId)) || migration.anchors?.length)?.id ?? null,
  }
}

/** Each walkthrough diagram's key, and the first node it links, which qa clicks. */
function diagramTargets(review: LoadedReview) {
  return (review.walkthrough ?? []).flatMap((section) =>
    (section.blocks ?? []).flatMap((block, i) => (block.kind === "diagram" ? [{ id: blockKey(section.id, i), linked: Object.keys(block.nodeLinks ?? {})[0] ?? null }] : [])),
  )
}

/** The first finding proven each way, to open its proof; an open finding shows the brief with it unfolded. */
function findingTargets(review: LoadedReview) {
  const first = (kind: string) => review.findings.find((finding) => finding.proof.kind === kind)?.id ?? null
  return { executed: first("executed"), staticWitness: first("static-witness"), projection: first("projection") }
}

/**
 * What `lighttable qa` reads from `window.lighttable` to reach every review,
 * change map and packet QA state without knowing any review itself.
 */
export function qaManifest(reviews: LoadedReview[], standalone: string | null) {
  return {
    standalone,
    reviews: reviews.map((review) => {
      const firstJourney = review.journeys?.journeys.find((journey) => journey.screenIds.length > 0)
      return {
        id: review.id,
        base: reviewBase(review.id, standalone !== null),
        architectureTabs: architectureTabs(review).map((tab) => tab.id),
        journey: firstJourney ? { journeyId: firstJourney.id, screenId: firstJourney.screenIds[0]! } : null,
        hasEvidence: (review.hunks?.length ?? 0) > 0 || (review.specimens?.length ?? 0) > 0,
        annotatedHunk: review.hunks?.find((hunk) => hunk.annotations?.length)?.id ?? null,
        searchText: (review.findings[0]?.title ?? review.meta.title).split(" ")[0]?.toLowerCase() ?? "",
        findings: findingTargets(review),
        hasAreas: review.subsystems.length > 0,
        hasConfirmed: review.findings.some((finding) => finding.severity === "confirmed"),
        database: review.databaseSchema ? databaseTargets(review) : null,
        visuals: narrativeVisuals(review.walkthrough),
        diagrams: diagramTargets(review),
        projectionCite: narrativeRefs(review.walkthrough).map((item) => item.ref as ViewRef).find((ref) => ref.kind === "projection")?.id ?? null,
        sourceProjections: { system: review.architecture?.sourceProjection ?? null, database: review.databaseSchema?.sourceProjection ?? null },
        modelChecks: (review.walkthrough ?? []).flatMap((section) => (section.checks ?? []).map((check) => ({ id: check.id, choices: check.choices?.length ?? 0 }))),
        hasQuiz: (review.conceptMap?.length ?? 0) > 0,
        qaStates: review.qaStates ?? [],
      }
    }),
  }
}

export type QaManifest = ReturnType<typeof qaManifest>
