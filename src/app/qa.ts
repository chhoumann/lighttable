import { ltAnchor } from "../kit/anchors"
import { blockKey } from "../kit/narrative/Walkthrough"
import { architectureTabs } from "../kit/pages/architectureTabs"
import { reviewBase } from "../kit/router"
import { reviewRefs } from "../kit/viewRefs"
import type { LoadedReview } from "../types/review"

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

/** Each walkthrough block of one kind, by its key. */
function blocksOf(review: LoadedReview, kind: string) {
  return (review.walkthrough ?? []).flatMap((section) => section.blocks.flatMap((block, i) => (block.kind === kind ? [{ id: blockKey(section.id, i), block }] : [])))
}

/** Each walkthrough diagram's key, and the first node it links, which qa clicks. */
function diagramTargets(review: LoadedReview) {
  return blocksOf(review, "diagram").map(({ id, block }) => ({ id, linked: block.kind === "diagram" ? (Object.keys(block.nodeLinks ?? {})[0] ?? null) : null }))
}

/** The first proof chip of each kind an open question carries, to open its evidence. */
function questionTargets(review: LoadedReview) {
  const first = (kind: string) => review.openQuestions?.find((question) => question.proof?.kind === kind)?.id ?? null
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
      const refs = reviewRefs(review)
      return {
        id: review.id,
        base: reviewBase(review.id, standalone !== null),
        architectureTabs: architectureTabs(review).map((tab) => tab.id),
        journey: firstJourney ? { journeyId: firstJourney.id, screenId: firstJourney.screenIds[0]! } : null,
        hasEvidence: (review.hunks?.length ?? 0) > 0 || (review.specimens?.length ?? 0) > 0,
        annotatedHunk: review.hunks?.find((hunk) => hunk.annotations?.length)?.id ?? null,
        searchText: (review.decisions?.[0]?.title ?? review.meta.title).split(" ")[0]?.toLowerCase() ?? "",
        questions: questionTargets(review),
        hasAreas: review.subsystems.length > 0,
        primers: review.primers?.map((primer) => primer.id) ?? [],
        judgments: review.decisions?.filter((decision) => decision.kind === "judgment").map((decision) => decision.id) ?? [],
        routine: review.decisions?.filter((decision) => decision.kind === "routine").map((decision) => decision.id) ?? [],
        options: (review.decisions ?? []).flatMap((decision) => (decision.options?.length ? [{ id: decision.id, options: decision.options.map((option) => option.id) }] : [])),
        // The first anchored text qa can select: a packet just scaffolded by init has no judgment yet.
        quotable: review.brief.judgment.trim() ? ltAnchor.brief("judgment") : review.openQuestions?.[0] ? ltAnchor.question(review.openQuestions[0].id) : review.primers?.[0] ? ltAnchor.primer(review.primers[0].id) : null,
        trace: refs.find((ref) => ref.kind === "trace")?.id ?? null,
        database: review.databaseSchema ? databaseTargets(review) : null,
        visuals: (review.walkthrough ?? []).flatMap((section) => section.blocks.flatMap((block) => (block.kind === "visual" ? [block.slot] : []))),
        diagrams: diagramTargets(review),
        inlineMaps: ["system-map", "schema", "journey"].flatMap((kind) => blocksOf(review, kind).map(({ id }) => ({ id, kind }))),
        projectionCite: refs.find((ref) => ref.kind === "projection")?.id ?? null,
        sourceProjections: { system: review.architecture?.sourceProjection ?? null, database: review.databaseSchema?.sourceProjection ?? null },
        // A routine call's checks stay folded with it; qa answers the ones a reader meets scrolling.
        modelChecks: [...(review.primers ?? []), ...(review.decisions ?? []).filter((decision) => decision.kind === "judgment"), ...(review.walkthrough ?? [])].flatMap((item) =>
          (item.checks ?? []).map((check) => ({ id: check.id, choices: check.choices?.length ?? 0 })),
        ),
        qaStates: review.qaStates ?? [],
      }
    }),
  }
}

export type QaManifest = ReturnType<typeof qaManifest>
