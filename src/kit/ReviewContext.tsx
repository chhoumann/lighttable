import { createContext, useContext, useMemo, useSyncExternalStore, type ReactNode } from "react"
import type {
  ArchitectureNode,
  CodeAnchor,
  CodeHunk,
  DataSpecimenItem,
  Finding,
  JourneyScreen,
  ProjectionProof,
  Receipt,
  ReviewerNote,
  LoadedReview,
  ViewRef,
} from "../types/ui"
import { evidenceStore } from "./evidenceStore"
import { reviewStores } from "./reviewState"
import type { GoTarget, RefTarget } from "./viewRefs"
import type { Route } from "./router"

/** What the evidence drawer shows. Any finding, citation, node or specimen can open one. */
export type EvidenceTarget =
  | { kind: "index" }
  | { kind: "hunk"; id: string; line?: number }
  | { kind: "anchors"; title: string; anchors: CodeAnchor[] }
  | { kind: "specimen"; id: string }
  | { kind: "receipt"; id: string }
  | { kind: "projection"; id: string }

export interface ReviewIndex {
  findings: Map<string, Finding>
  receipts: Map<string, Receipt>
  nodes: Map<string, ArchitectureNode>
  hunks: Map<string, CodeHunk>
  specimens: Map<string, DataSpecimenItem>
  screens: Map<string, JourneyScreen>
  /** Projection proofs by their stored comparison's id; findings citing one comparison share it. */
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
  resolve: (ref: ViewRef, finding?: Finding) => RefTarget | null
  navigate: (route: Route, options?: { replace?: boolean }) => void
  showSection: (anchor: string) => void
  openEvidence: (target: EvidenceTarget, anchorEl?: Element) => void
  openFeedback: () => void
}

type Stores = ReturnType<typeof reviewStores>
const ReviewPacketContext = createContext<Packet | null>(null)
const ReviewNavContext = createContext<ReviewNav | null>(null)
const ReviewedFindingsContext = createContext<ReturnType<typeof useReviewedValue> | null>(null)
const ReviewerNotesContext = createContext<ReturnType<typeof useNotesValue> | null>(null)

function byId<T extends { id: string }>(items: readonly T[] | undefined): Map<string, T> {
  return new Map((items ?? []).map((item) => [item.id, item]))
}

export function buildIndex(review: LoadedReview): ReviewIndex {
  return {
    findings: byId(review.findings),
    receipts: byId(review.receipts),
    nodes: byId(review.architecture?.nodes),
    hunks: byId(review.hunks),
    specimens: byId(review.specimens),
    screens: byId(review.journeys?.screens),
    projections: new Map(review.findings.flatMap((finding) => (finding.proof.kind === "projection" ? [[finding.proof.id, finding.proof] as const] : []))),
  }
}

export function ReviewProvider({ packet, nav, children }: { packet: Packet; nav: ReviewNav; children: ReactNode }) {
  const { id, meta } = packet.review
  const stores = useMemo(() => reviewStores(id, meta.head), [id, meta.head])
  const reviewed = useReviewedValue(stores.reviewed, packet.index)
  const notes = useNotesValue(stores.notes)
  return (
    <ReviewPacketContext value={packet}>
      <ReviewNavContext value={nav}>
        <ReviewedFindingsContext value={reviewed}>
          <ReviewerNotesContext value={notes}>{children}</ReviewerNotesContext>
        </ReviewedFindingsContext>
      </ReviewNavContext>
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

function useReviewedValue(store: Stores["reviewed"], index: ReviewIndex) {
  const state = useSyncExternalStore(store.subscribe, store.getSnapshot, store.getSnapshot)
  return useMemo(() => {
    const reviewed = new Set(state.findings.filter((id) => index.findings.has(id)))
    return {
      reviewedCount: reviewed.size,
      isFindingReviewed: (id: string) => reviewed.has(id),
      toggleFindingReviewed: store.toggleFindingReviewed,
    }
  }, [store, state, index])
}

export const useReviewed = () => required(useContext(ReviewedFindingsContext))

function useNotesValue(store: Stores["notes"]) {
  const notes: readonly ReviewerNote[] = useSyncExternalStore(store.subscribe, store.getSnapshot, store.getSnapshot)
  return useMemo(() => {
    const byTarget = new Map(notes.map((note) => [note.targetKey, note]))
    return {
      notes,
      noteForTarget: (key: string) => byTarget.get(key),
      saveNote: store.saveNote,
      deleteNote: store.deleteNote,
      clearNotes: store.clearNotes,
    }
  }, [notes, store])
}

export const useOptionalNotes = () => useContext(ReviewerNotesContext)
export const useNotes = () => required(useOptionalNotes())

/** For packet visuals that can also render outside a review. */
export function useOptionalReview() {
  const packet = useOptionalPacket()
  const nav = useOptionalNav()
  const reviewed = useContext(ReviewedFindingsContext)
  const notes = useOptionalNotes()
  return useMemo(() => packet && nav && reviewed && notes && {
    review: packet.review, index: packet.index, ...nav, ...reviewed, ...notes,
  }, [packet, nav, reviewed, notes])
}

/**
 * The review a page or visual renders in. `review` is the packet, and
 * `href(route)` links to one of its pages, e.g. `{ page: "brief", findingId }`
 * or `{ page: "architecture", tab: "database" }`, correctly in a hub build
 * (#/r/<slug>/...) and a standalone build (#/...). `navigate(route)` goes there, and
 * `openEvidence(target)` opens the evidence drawer, as `Cite` does.
 */
export function useReview() {
  return required(useOptionalReview())
}
