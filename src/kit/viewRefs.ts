import type { ArchitectureTab, AuthoredReview, LoadedReview, ViewRef } from "../types/review"
import type { ReviewIndex, EvidenceTarget } from "./ReviewContext"
import type { Route } from "./router"
import { matchesCommit } from "./code/anchors.ts"
import { narrativeJourneys, narrativeRefs } from "./narrative/inline.ts"

/*
  Where a citation leads: a page (a map or a screen), a card on the brief
  (a primer or a decision), or the evidence drawer (code, data, a run's
  log, an extraction, a trace excerpt). The brief's "Go deeper" links and
  the rail list only the pages something cites, so nothing shows that
  nothing points at.
*/

export const VIEW_LABEL: Record<ArchitectureTab, string> = {
  system: "Architecture map",
  "file-tree": "File tree",
  database: "Database schema",
}

/** The brief's element ids, which the rail's contents and every citation of a card scroll to. */
export const BRIEF_ANCHORS = { primers: "br-primers", decisions: "br-decisions", walkthrough: "br-walkthrough", questions: "br-questions" } as const
export const sectionAnchor = (id: string) => `wt-${id}`
export const primerAnchor = (id: string) => `primer-${id}`
export const decisionAnchor = (id: string) => `decision-${id}`
export const questionAnchor = (id: string) => `question-${id}`

export type RefTarget = { label: string; route: Route } | { label: string; evidence: EvidenceTarget } | { label: string; anchor: string }

export type GoTarget = Route | { anchor: string } | ViewRef | { evidence: EvidenceTarget }

export function resolveTarget(target: GoTarget, resolve: (ref: ViewRef) => RefTarget | null): RefTarget | { route: Route } | { anchor: string } | { evidence: EvidenceTarget } | null {
  if ("page" in target) return { route: target }
  if ("anchor" in target || "evidence" in target) return target
  return resolve(target)
}

/** Each projection file has one drawer entry, even when a proof also cites it. */
export function evidenceCount(review: Pick<LoadedReview, "hunks" | "receipts" | "specimens" | "traces" | "projectionFiles">): number {
  return (review.hunks?.length ?? 0) + (review.receipts?.length ?? 0) + (review.specimens?.length ?? 0) + (review.traces?.length ?? 0) + Object.keys(review.projectionFiles).length
}

function byId<T extends { id: string }>(items: readonly T[] | undefined): Map<string, T> {
  return new Map((items ?? []).map((item) => [item.id, item]))
}

/** Every item a citation can name, by id. */
export function buildIndex(review: Omit<AuthoredReview, "visuals">): ReviewIndex {
  return {
    receipts: byId(review.receipts),
    nodes: byId(review.architecture?.nodes),
    hunks: byId(review.hunks),
    specimens: byId(review.specimens),
    screens: byId(review.journeys?.screens),
    primers: byId(review.primers),
    decisions: byId(review.decisions),
    questions: byId(review.openQuestions),
    traces: byId(review.traces),
    projections: new Map((review.openQuestions ?? []).flatMap((question) => (question.proof?.kind === "projection" ? [[question.proof.id, question.proof] as const] : []))),
  }
}

/** What a reference needs of the review beyond the index: the pinned base, and the stored comparisons. */
type RefReview = Pick<LoadedReview, "meta" | "projectionFiles">

/** The label and destination of one reference, or null when it points at nothing this review has. */
export function refTarget(ref: ViewRef, review: RefReview, index: ReviewIndex): RefTarget | null {
  const target = derivedTarget(ref, review, index)
  return target && ref.label ? { ...target, label: ref.label } : target
}

function derivedTarget(ref: ViewRef, review: RefReview, index: ReviewIndex): RefTarget | null {
  switch (ref.kind) {
    case "hunk": {
      const hunk = index.hunks.get(ref.id)
      return hunk ? { label: `Code: ${hunk.title}`, evidence: { kind: "hunk", id: ref.id, line: ref.line } } : null
    }
    case "specimen": {
      const specimen = index.specimens.get(ref.id)
      return specimen ? { label: `Data: ${specimen.title}`, evidence: { kind: "specimen", id: ref.id } } : null
    }
    case "receipt": {
      const receipt = index.receipts.get(ref.id)
      if (!receipt) return null
      const side = matchesCommit(receipt.sha, review.meta.base) ? "Base" : "Head"
      return { label: receipt.label ?? `${side} run: ${receipt.id}`, evidence: { kind: "receipt", id: ref.id } }
    }
    case "screen": {
      const screen = index.screens.get(ref.id)
      return screen ? { label: `Screen: ${screen.title}`, route: { page: "journeys", journeyId: screen.journeyId, screenId: screen.id } } : null
    }
    case "view":
      return { label: VIEW_LABEL[ref.view], route: { page: "architecture", tab: ref.view, nodeId: ref.id } }
    case "projection": {
      const proof = index.projections.get(ref.id)
      return proof || review.projectionFiles[ref.id] ? { label: `Extraction: ${proof?.projectionId ?? ref.id}`, evidence: { kind: "projection", id: ref.id } } : null
    }
    case "trace": {
      const trace = index.traces.get(ref.id)
      return trace ? { label: `Trace: ${trace.title}`, evidence: { kind: "trace", id: ref.id } } : null
    }
    case "primer": {
      const primer = index.primers.get(ref.id)
      return primer ? { label: primer.title, anchor: primerAnchor(ref.id) } : null
    }
    case "decision": {
      const decision = index.decisions.get(ref.id)
      return decision ? { label: decision.title, anchor: decisionAnchor(ref.id) } : null
    }
  }
}

export interface DeeperPage {
  key: string
  label: string
  route: Route
  kind: "architecture" | "journeys"
}

/** Everything the reading flow cites, from the brief's example to the open questions. */
export function reviewRefs(review: LoadedReview): ViewRef[] {
  return narrativeRefs({ example: review.brief.example, walkthrough: review.walkthrough, primers: review.primers, decisions: review.decisions, openQuestions: review.openQuestions }).map((item) => item.ref)
}

/** The pages the brief's example or the reading flow cites, once each, in the order they are first cited. */
export function citedPages(review: LoadedReview, index: ReviewIndex): DeeperPage[] {
  const pages = new Map<string, DeeperPage>()
  const add = (page: DeeperPage) => pages.has(page.key) || pages.set(page.key, page)
  const screens = new Set<string>()
  const example = review.brief.example
  if (example.kind === "screens") [example.beforeScreenId, example.afterScreenId].forEach((id) => screens.add(id))
  for (const ref of reviewRefs(review)) {
    if (ref.kind === "view") add({ key: `view:${ref.view}`, label: VIEW_LABEL[ref.view], route: { page: "architecture", tab: ref.view }, kind: "architecture" })
    else if (ref.kind === "screen") screens.add(ref.id)
  }
  for (const { journeyId } of narrativeJourneys(review.walkthrough)) {
    for (const screen of review.journeys?.screens ?? []) if (screen.journeyId === journeyId) screens.add(screen.id)
  }
  const shown = [...screens].filter((id) => index.screens.has(id))
  if (shown.length) add({ key: "journeys", label: shown.length === 1 ? "1 screen" : `${shown.length} screens`, route: { page: "journeys" }, kind: "journeys" })
  return [...pages.values()]
}
