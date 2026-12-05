import { createContext, useContext, useMemo, type ReactNode } from "react"
import type {
  ArchitectureNode,
  CodeAnchor,
  CodeHunk,
  DataSpecimenItem,
  DecisionEntry,
  JourneyScreen,
  ReviewDefinition,
  SubsystemEntry,
} from "../types/review"
import type { Route } from "./router"

/** What the evidence drawer shows. Any citation, node, decision or specimen can open one. */
export type EvidenceTarget =
  | { kind: "index" }
  | { kind: "hunk"; id: string; line?: number }
  | { kind: "anchors"; title: string; anchors: CodeAnchor[] }
  | { kind: "specimen"; id: string }

export interface ReviewIndex {
  subsystems: Map<string, SubsystemEntry>
  nodes: Map<string, ArchitectureNode>
  decisions: Map<string, DecisionEntry>
  hunks: Map<string, CodeHunk>
  specimens: Map<string, DataSpecimenItem>
  screens: Map<string, JourneyScreen>
}

interface ReviewContextValue {
  review: ReviewDefinition
  index: ReviewIndex
  route: Route
  /** The href of a page in this review. */
  href: (route: Route) => string
  navigate: (route: Route, options?: { replace?: boolean }) => void
  openEvidence: (target: EvidenceTarget) => void
}

const ReviewContext = createContext<ReviewContextValue | null>(null)

function byId<T extends { id: string }>(items: readonly T[] | undefined): Map<string, T> {
  return new Map((items ?? []).map((item) => [item.id, item]))
}

export function buildIndex(review: ReviewDefinition): ReviewIndex {
  return {
    subsystems: byId(review.subsystems),
    nodes: byId(review.architecture?.nodes),
    decisions: byId(review.decisions),
    hunks: byId(review.hunks),
    specimens: byId(review.specimens),
    screens: byId(review.journeys?.screens),
  }
}

export function ReviewProvider({
  review,
  route,
  href,
  navigate,
  openEvidence,
  children,
}: Omit<ReviewContextValue, "index"> & { children: ReactNode }) {
  const index = useMemo(() => buildIndex(review), [review])
  const value = useMemo(
    () => ({ review, index, route, href, navigate, openEvidence }),
    [review, index, route, href, navigate, openEvidence],
  )
  return <ReviewContext.Provider value={value}>{children}</ReviewContext.Provider>
}

/** For kit parts that also work outside a review shell, like a CodeViewer in a custom page. */
export function useOptionalReview(): ReviewContextValue | null {
  return useContext(ReviewContext)
}

/**
 * The review a page or playground renders in. `review` is the packet, and
 * `href(route)` links to one of its pages, e.g. `{ page: "subsystem", id }`
 * or `{ page: "extra", id }`, correctly in a hub build (#/r/<slug>/...) and a
 * standalone build (#/...). `navigate(route)` goes there, and
 * `openEvidence(target)` opens the evidence drawer, as `Cite` does.
 */
export function useReview(): ReviewContextValue {
  const value = useContext(ReviewContext)
  if (!value) throw new Error("useReview() needs a <ReviewShell> or <ReviewProvider> above it.")
  return value
}
