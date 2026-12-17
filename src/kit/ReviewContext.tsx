import { createContext, useContext, useMemo, type ReactNode } from "react"
import type {
  ArchitectureNode,
  CodeAnchor,
  CodeHunk,
  ConceptPrimer,
  DataSpecimenItem,
  DecisionItem,
  JourneyScreen,
  LoadedReview,
  OpenQuestion,
  ProjectionProof,
  Receipt,
  TraceExcerpt,
  ViewRef,
} from "../types/ui"
import { evidenceStore } from "./evidenceStore"
import type { GoTarget, RefTarget } from "./viewRefs"
import type { Route } from "./router"

/** What the evidence drawer shows. Any citation, node or specimen can open one. */
export type EvidenceTarget =
  | { kind: "index" }
  | { kind: "hunk"; id: string; line?: number }
  | { kind: "anchors"; title: string; anchors: CodeAnchor[] }
  | { kind: "specimen"; id: string }
  | { kind: "receipt"; id: string }
  | { kind: "projection"; id: string }
  | { kind: "trace"; id: string }

export interface ReviewIndex {
  receipts: Map<string, Receipt>
  nodes: Map<string, ArchitectureNode>
  hunks: Map<string, CodeHunk>
  specimens: Map<string, DataSpecimenItem>
  screens: Map<string, JourneyScreen>
  primers: Map<string, ConceptPrimer>
  decisions: Map<string, DecisionItem>
  questions: Map<string, OpenQuestion>
  traces: Map<string, TraceExcerpt>
  /**
   * Projection proofs by their stored comparison's id. Open questions are the only proof holders; a decision, primer or
   * walkthrough cites a stored comparison by ref, which resolves to its file in projectionFiles.
   */
  projections: Map<string, ProjectionProof>
}

interface Packet {
  review: LoadedReview
  index: ReviewIndex
  files: ReturnType<typeof evidenceStore>
}

export interface ReviewNav {
  route: Route
  href: (route: Route) => string
  go: (target: GoTarget, anchorEl?: Element, options?: { replace?: boolean }) => void
  resolve: (ref: ViewRef) => RefTarget | null
  navigate: (route: Route, options?: { replace?: boolean }) => void
  /** Scrolls the brief to an element id, from any page. */
  showSection: (anchor: string) => void
  openEvidence: (target: EvidenceTarget, anchorEl?: Element) => void
}

const ReviewPacketContext = createContext<Packet | null>(null)
const ReviewNavContext = createContext<ReviewNav | null>(null)

function byId<T extends { id: string }>(items: readonly T[] | undefined): Map<string, T> {
  return new Map((items ?? []).map((item) => [item.id, item]))
}

export function buildIndex(review: LoadedReview): ReviewIndex {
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

export function ReviewProvider({ packet, nav, children }: { packet: Packet; nav: ReviewNav; children: ReactNode }) {
  return (
    <ReviewPacketContext value={packet}>
      <ReviewNavContext value={nav}>{children}</ReviewNavContext>
    </ReviewPacketContext>
  )
}

function required<T>(value: T | null): T {
  if (!value) throw new Error("useReview() needs a <ReviewShell> or <ReviewProvider> above it.")
  return value
}

export const useOptionalPacket = () => useContext(ReviewPacketContext)
export const usePacket = () => required(useOptionalPacket())
export const useOptionalNav = () => useContext(ReviewNavContext)
export const useNav = () => required(useOptionalNav())

/** For packet visuals that can also render outside a review. */
export function useOptionalReview() {
  const packet = useOptionalPacket()
  const nav = useOptionalNav()
  return useMemo(() => packet && nav && { review: packet.review, index: packet.index, ...nav }, [packet, nav])
}

/**
 * The review a page or visual renders in. `review` is the packet, and
 * `href(route)` links to one of its pages, e.g. `{ page: "brief" }` or
 * `{ page: "architecture", tab: "database" }`, correctly in a hub build
 * (#/r/<slug>/...) and a standalone build (#/...). `navigate(route)` goes
 * there, `showSection(anchor)` scrolls the brief to a card, and
 * `openEvidence(target)` opens the evidence drawer, as `Cite` does.
 */
export function useReview() {
  return required(useOptionalReview())
}
