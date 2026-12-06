import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from "react"
import type {
  ArchitectureNode,
  CodeAnchor,
  CodeHunk,
  DataSpecimenItem,
  DecisionEntry,
  JourneyScreen,
  ReviewDefinition,
  ReviewerNote,
  SubsystemEntry,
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
  /** Multi-sitting reviewed state, scoped to review.id + review.meta.head. */
  reviewedSubsystems: ReadonlySet<string>
  reviewedSections: ReadonlySet<string>
  reviewedCount: number
  isSubsystemReviewed: (subsystemId: string) => boolean
  toggleSubsystemReviewed: (subsystemId: string) => void
  isSectionReviewed: (sectionKey: string) => boolean
  toggleSectionReviewed: (sectionKey: string) => void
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
    subsystems: byId(review.subsystems),
    nodes: byId(review.architecture?.nodes),
    decisions: byId(review.decisions),
    hunks: byId(review.hunks),
    specimens: byId(review.specimens),
    screens: byId(review.journeys?.screens),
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

  const validSubsystemIds = useMemo(() => new Set(review.subsystems.map((item) => item.id)), [review.subsystems])
  const reviewedSubsystems = useMemo(
    () => new Set(reviewed.subsystems.filter((id) => validSubsystemIds.has(id))),
    [reviewed.subsystems, validSubsystemIds],
  )
  const reviewedSections = useMemo(() => new Set(reviewed.sections), [reviewed.sections])
  const reviewedCount = reviewedSubsystems.size

  const toggleSubsystemReviewed = useCallback(
    (subsystemId: string) => {
      setReviewed((prev) => {
        const next: ReviewedState = {
          subsystems: toggleItemInList(prev.subsystems, subsystemId),
          sections: prev.sections,
          updatedAt: new Date().toISOString(),
        }
        saveReviewedState(reviewId, headSha, next)
        return next
      })
    },
    [reviewId, headSha],
  )

  const toggleSectionReviewed = useCallback(
    (sectionKey: string) => {
      setReviewed((prev) => {
        const next: ReviewedState = {
          subsystems: prev.subsystems,
          sections: toggleItemInList(prev.sections, sectionKey),
          updatedAt: new Date().toISOString(),
        }
        saveReviewedState(reviewId, headSha, next)
        return next
      })
    },
    [reviewId, headSha],
  )

  const isSubsystemReviewed = useCallback((subsystemId: string) => reviewedSubsystems.has(subsystemId), [reviewedSubsystems])
  const isSectionReviewed = useCallback((sectionKey: string) => reviewedSections.has(sectionKey), [reviewedSections])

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
      reviewedSubsystems,
      reviewedSections,
      reviewedCount,
      isSubsystemReviewed,
      toggleSubsystemReviewed,
      isSectionReviewed,
      toggleSectionReviewed,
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
      reviewedSubsystems,
      reviewedSections,
      reviewedCount,
      isSubsystemReviewed,
      toggleSubsystemReviewed,
      isSectionReviewed,
      toggleSectionReviewed,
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
