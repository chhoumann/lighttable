import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from "react"
import type {
  ArchitectureNode,
  CodeAnchor,
  CodeHunk,
  ConceptPrimerData,
  DataSpecimenItem,
  Finding,
  JourneyScreen,
  ProjectionProof,
  Receipt,
  ReviewDefinition,
  ReviewerNote,
} from "../types/review"
import {
  deleteReviewerNote,
  loadReviewedState,
  loadReviewerNotes,
  saveReviewedState,
  saveReviewerNotes,
  toggleItemInList,
  upsertReviewerNote,
  type ReviewedState,
  type ReviewerNoteDraft,
} from "./reviewState"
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
  primers: Map<string, ConceptPrimerData>
  nodes: Map<string, ArchitectureNode>
  hunks: Map<string, CodeHunk>
  specimens: Map<string, DataSpecimenItem>
  screens: Map<string, JourneyScreen>
  /** Projection proofs by their stored comparison's id; findings citing one comparison share it. */
  projections: Map<string, ProjectionProof>
}

interface ReviewContextValue {
  review: ReviewDefinition
  index: ReviewIndex
  route: Route
  /** The href of a page in this review. */
  href: (route: Route) => string
  navigate: (route: Route, options?: { replace?: boolean }) => void
  openEvidence: (target: EvidenceTarget) => void
  /** Multi-sitting reviewed marks on findings, scoped to review.id + review.meta.head. */
  reviewedCount: number
  isFindingReviewed: (findingId: string) => boolean
  toggleFindingReviewed: (findingId: string) => void
  /** Inline reviewer feedback notes, scoped to review.id + review.meta.head. */
  notes: readonly ReviewerNote[]
  noteForTarget: (targetKey: string) => ReviewerNote | undefined
  saveNote: (draft: ReviewerNoteDraft) => void
  deleteNote: (noteId: string) => void
  clearNotes: () => void
  openFeedback: () => void
}

const ReviewContext = createContext<ReviewContextValue | null>(null)

function byId<T extends { id: string }>(items: readonly T[] | undefined): Map<string, T> {
  return new Map((items ?? []).map((item) => [item.id, item]))
}

export function buildIndex(review: ReviewDefinition): ReviewIndex {
  return {
    findings: byId(review.findings),
    receipts: byId(review.receipts),
    primers: byId(review.primers),
    nodes: byId(review.architecture?.nodes),
    hunks: byId(review.hunks),
    specimens: byId(review.specimens),
    screens: byId(review.journeys?.screens),
    projections: new Map(review.findings.flatMap((finding) => (finding.proof.kind === "projection" ? [[finding.proof.id, finding.proof] as const] : []))),
  }
}

interface ReviewProviderProps {
  review: ReviewDefinition
  route: Route
  href: (route: Route) => string
  navigate: (route: Route, options?: { replace?: boolean }) => void
  openEvidence: (target: EvidenceTarget) => void
  onOpenFeedback?: () => void
  children: ReactNode
}

export function ReviewProvider({
  review,
  route,
  href,
  navigate,
  openEvidence,
  onOpenFeedback,
  children,
}: ReviewProviderProps) {
  const index = useMemo(() => buildIndex(review), [review])
  const reviewId = review.id
  const headSha = review.meta.head

  const [reviewed, setReviewed] = useState<ReviewedState>(() => loadReviewedState(reviewId, headSha))
  const [notes, setNotes] = useState<ReviewerNote[]>(() => loadReviewerNotes(reviewId, headSha))

  useEffect(() => {
    setReviewed(loadReviewedState(reviewId, headSha))
    setNotes(loadReviewerNotes(reviewId, headSha))
  }, [reviewId, headSha])

  const reviewedFindings = useMemo(() => new Set(reviewed.findings.filter((id) => index.findings.has(id))), [reviewed.findings, index])
  const reviewedCount = reviewedFindings.size

  const toggleFindingReviewed = useCallback(
    (findingId: string) => {
      setReviewed((prev) => {
        const next: ReviewedState = { findings: toggleItemInList(prev.findings, findingId), updatedAt: new Date().toISOString() }
        saveReviewedState(reviewId, headSha, next)
        return next
      })
    },
    [reviewId, headSha],
  )
  const isFindingReviewed = useCallback((findingId: string) => reviewedFindings.has(findingId), [reviewedFindings])

  const notesByTarget = useMemo(() => new Map(notes.map((note) => [note.targetKey, note])), [notes])
  const noteForTarget = useCallback((targetKey: string) => notesByTarget.get(targetKey), [notesByTarget])

  const saveNote = useCallback(
    (draft: ReviewerNoteDraft) => {
      setNotes((prev) => {
        const next = upsertReviewerNote(prev, draft)
        saveReviewerNotes(reviewId, headSha, next)
        return next
      })
    },
    [reviewId, headSha],
  )

  const deleteNote = useCallback(
    (noteId: string) => {
      setNotes((prev) => {
        const next = deleteReviewerNote(prev, noteId)
        saveReviewerNotes(reviewId, headSha, next)
        return next
      })
    },
    [reviewId, headSha],
  )

  const clearNotes = useCallback(() => {
    setNotes([])
    saveReviewerNotes(reviewId, headSha, [])
  }, [reviewId, headSha])

  const openFeedback = useCallback(() => {
    onOpenFeedback?.()
  }, [onOpenFeedback])

  const value = useMemo<ReviewContextValue>(
    () => ({
      review,
      index,
      route,
      href,
      navigate,
      openEvidence,
      reviewedCount,
      isFindingReviewed,
      toggleFindingReviewed,
      notes,
      noteForTarget,
      saveNote,
      deleteNote,
      clearNotes,
      openFeedback,
    }),
    [
      review,
      index,
      route,
      href,
      navigate,
      openEvidence,
      reviewedCount,
      isFindingReviewed,
      toggleFindingReviewed,
      notes,
      noteForTarget,
      saveNote,
      deleteNote,
      clearNotes,
      openFeedback,
    ],
  )
  return <ReviewContext.Provider value={value}>{children}</ReviewContext.Provider>
}

/** For kit parts that also work outside a review shell, like a CodeViewer in a custom page. */
export function useOptionalReview(): ReviewContextValue | null {
  return useContext(ReviewContext)
}

/**
 * The review a page or playground renders in. `review` is the packet, and
 * `href(route)` links to one of its pages, e.g. `{ page: "brief", findingId }`
 * or `{ page: "extra", id }`, correctly in a hub build (#/r/<slug>/...) and a
 * standalone build (#/...). `navigate(route)` goes there, and
 * `openEvidence(target)` opens the evidence drawer, as `Cite` does.
 */
export function useReview(): ReviewContextValue {
  const value = useContext(ReviewContext)
  if (!value) throw new Error("useReview() needs a <ReviewShell> or <ReviewProvider> above it.")
  return value
}
