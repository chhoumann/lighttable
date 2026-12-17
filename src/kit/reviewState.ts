import type { LoadedReview, ReviewerNote } from "../types/review"
import { shortSha } from "./code/anchors.ts"

export function resolveFeedbackEndpoint(configured: string | undefined, location: Pick<Location, "search" | "origin">): string | null {
  if (configured?.trim()) return configured.trim()
  const param = new URLSearchParams(location.search).get("feedbackEndpoint")
  if (!param) return null
  try {
    const url = new URL(param)
    if (url.protocol !== "http:" && url.protocol !== "https:") return null
    return url.origin === location.origin || ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname) ? url.href : null
  } catch {
    return null
  }
}

export interface StorageLike {
  getItem(key: string): string | null
  setItem(key: string, value: string): void
  removeItem(key: string): void
}

/** The findings a reviewer marked as reviewed, by id. */
export interface ReviewedState {
  findings: string[]
  updatedAt: string
}

interface StoredReviewedEnvelope extends ReviewedState {
  version: 2
  reviewId: string
  headSha: string
}

interface StoredNotesEnvelope {
  version: 1
  reviewId: string
  headSha: string
  notes: ReviewerNote[]
}

function defaultStorage(): StorageLike | null {
  try {
    return typeof globalThis.localStorage !== "undefined" ? globalThis.localStorage : null
  } catch {
    return null
  }
}

/** Scoped strictly to packet slug + head SHA so new commits never inherit stale reviewed marks. */
export function reviewedStorageKey(reviewId: string, headSha: string): string {
  return `lighttable:reviewed:${reviewId}:${headSha}`
}

/** Scoped strictly to packet slug + head SHA so pinned notes always match the exact commit range. */
export function notesStorageKey(reviewId: string, headSha: string): string {
  return `lighttable:notes:${reviewId}:${headSha}`
}

export function loadReviewedState(reviewId: string, headSha: string, storage: StorageLike | null = defaultStorage()): ReviewedState {
  const empty: ReviewedState = { findings: [], updatedAt: "" }
  if (!storage || !reviewId || !headSha) return empty
  try {
    const raw = storage.getItem(reviewedStorageKey(reviewId, headSha))
    if (!raw) return empty
    const parsed = JSON.parse(raw) as Partial<StoredReviewedEnvelope>
    if (parsed.version !== 2 || parsed.reviewId !== reviewId || parsed.headSha !== headSha) return empty
    return {
      findings: Array.isArray(parsed.findings) ? parsed.findings.filter((id): id is string => typeof id === "string") : [],
      updatedAt: typeof parsed.updatedAt === "string" ? parsed.updatedAt : "",
    }
  } catch {
    return empty
  }
}

export function saveReviewedState(reviewId: string, headSha: string, state: ReviewedState, storage: StorageLike | null = defaultStorage()): void {
  if (!storage || !reviewId || !headSha) return
  const key = reviewedStorageKey(reviewId, headSha)
  try {
    if (state.findings.length === 0) {
      storage.removeItem(key)
      return
    }
    const payload: StoredReviewedEnvelope = {
      version: 2,
      reviewId,
      headSha,
      findings: [...new Set(state.findings)],
      updatedAt: state.updatedAt || new Date().toISOString(),
    }
    storage.setItem(key, JSON.stringify(payload))
  } catch {
    // Ignore storage quota or private-mode restrictions.
  }
}

export function toggleItemInList(items: readonly string[], id: string): string[] {
  return items.includes(id) ? items.filter((item) => item !== id) : [...items, id]
}

export function loadReviewerNotes(reviewId: string, headSha: string, storage: StorageLike | null = defaultStorage()): ReviewerNote[] {
  if (!storage || !reviewId || !headSha) return []
  try {
    const raw = storage.getItem(notesStorageKey(reviewId, headSha))
    if (!raw) return []
    const parsed = JSON.parse(raw) as Partial<StoredNotesEnvelope>
    if (parsed.version !== 1 || parsed.reviewId !== reviewId || parsed.headSha !== headSha || !Array.isArray(parsed.notes)) return []
    return parsed.notes.filter(
      (note): note is ReviewerNote =>
        Boolean(note && typeof note.id === "string" && typeof note.targetKey === "string" && typeof note.label === "string" && typeof note.text === "string"),
    )
  } catch {
    return []
  }
}

export function saveReviewerNotes(reviewId: string, headSha: string, notes: readonly ReviewerNote[], storage: StorageLike | null = defaultStorage()): void {
  if (!storage || !reviewId || !headSha) return
  const key = notesStorageKey(reviewId, headSha)
  try {
    if (notes.length === 0) {
      storage.removeItem(key)
      return
    }
    const payload: StoredNotesEnvelope = {
      version: 1,
      reviewId,
      headSha,
      notes: [...notes],
    }
    storage.setItem(key, JSON.stringify(payload))
  } catch {
    // Ignore storage quota or private-mode restrictions.
  }
}

export type ReviewerNoteDraft = Omit<ReviewerNote, "id" | "createdAt" | "updatedAt"> & { id?: string }

function makeNoteId(targetKey: string, now: string): string {
  const slug = targetKey.replace(/[^a-z0-9_-]+/gi, "-").replace(/^-+|-+$/g, "").slice(0, 48)
  return `note-${slug}-${now.replace(/\D/g, "").slice(-9)}`
}

export function upsertReviewerNote(notes: readonly ReviewerNote[], draft: ReviewerNoteDraft, now = new Date().toISOString()): ReviewerNote[] {
  const trimmed = draft.text.trim()
  if (!trimmed) {
    if (draft.id) return notes.filter((item) => item.id !== draft.id)
    return notes.filter((item) => item.targetKey !== draft.targetKey)
  }
  const existingIndex = notes.findIndex((item) => (draft.id ? item.id === draft.id : item.targetKey === draft.targetKey))
  if (existingIndex !== -1) {
    const existing = notes[existingIndex]!
    const updated: ReviewerNote = {
      ...existing,
      ...draft,
      id: existing.id,
      text: trimmed,
      createdAt: existing.createdAt,
      updatedAt: now,
    }
    return notes.map((item, idx) => (idx === existingIndex ? updated : item))
  }
  const created: ReviewerNote = {
    ...draft,
    id: draft.id ?? makeNoteId(draft.targetKey, now),
    text: trimmed,
    createdAt: now,
    updatedAt: now,
  }
  return [...notes, created]
}

export function deleteReviewerNote(notes: readonly ReviewerNote[], noteId: string): ReviewerNote[] {
  return notes.filter((item) => item.id !== noteId)
}

function formatNoteHeading(index: number, note: ReviewerNote): string {
  const details: string[] = []
  if (note.kind === "code-line" && note.file && note.line !== undefined) {
    if (note.itemId) details.push(`hunk \`${note.itemId}\``)
    if (note.anchor) details.push(`\`${note.anchor}\``)
    const suffix = details.length > 0 ? ` (${details.join(", ")})` : ""
    return `### ${index}. \`${note.file}:${note.line}\`${suffix}`
  }
  if (note.file && note.line !== undefined) details.push(`\`${note.file}:${note.line}\``)
  else if (note.file) details.push(`\`${note.file}\``)
  if (note.itemId) details.push(`\`${note.itemId}\``)
  if (note.anchor) details.push(`\`${note.anchor}\``)
  const suffix = details.length > 0 ? ` (${details.join(", ")})` : ""
  return `### ${index}. ${note.label}${suffix}`
}

/** The notes grouped for reading: one group per finding with notes, in finding order, then the rest. */
export function groupNotes(findings: LoadedReview["findings"], notes: readonly ReviewerNote[]): { id: string; label: string; notes: ReviewerNote[] }[] {
  const groups = findings.map((finding) => ({ id: finding.id, label: finding.title, notes: notes.filter((note) => note.findingId === finding.id) }))
  const known = new Set(findings.map((finding) => finding.id))
  groups.push({ id: "", label: "Code and views", notes: notes.filter((note) => !note.findingId || !known.has(note.findingId)) })
  return groups.filter((group) => group.notes.length > 0)
}

/** Formats reviewer notes into clean, agent-ready Markdown with zero em dashes. */
export function formatFeedbackMarkdown(review: Pick<LoadedReview, "id" | "meta" | "findings">, notes: readonly ReviewerNote[]): string {
  const { meta } = review
  const header = [
    `# Review Feedback: ${meta.repository} #${meta.pullRequest} - ${meta.title}`,
    "",
    `- Repository: \`${meta.repository}\` (PR #${meta.pullRequest})`,
    `- Review packet: \`${review.id}\``,
    `- Range: \`${shortSha(meta.base)}..${shortSha(meta.head)}\` (\`head\`: \`${meta.head}\`)`,
    `- Notes: ${notes.length}`,
  ]
  if (notes.length === 0) return [...header, "", "No reviewer notes recorded."].join("\n")
  const sections: string[] = []
  let counter = 1
  for (const group of groupNotes(review.findings, notes)) {
    sections.push("", group.id ? `## ${group.label} (\`${group.id}\`)` : `## ${group.label}`)
    for (const note of group.notes) sections.push("", formatNoteHeading(counter++, note), note.text)
  }
  return [...header, ...sections, ""].join("\n")
}

export interface FeedbackExportPayload {
  repository: string
  pullRequest: number
  reviewId: string
  base: string
  head: string
  noteCount: number
  markdown: string
  notes: readonly ReviewerNote[]
  exportedAt: string
}

export function buildFeedbackPayload(
  review: Pick<LoadedReview, "id" | "meta" | "findings">,
  notes: readonly ReviewerNote[],
  exportedAt = new Date().toISOString(),
): FeedbackExportPayload {
  return {
    repository: review.meta.repository,
    pullRequest: review.meta.pullRequest,
    reviewId: review.id,
    base: review.meta.base,
    head: review.meta.head,
    noteCount: notes.length,
    markdown: formatFeedbackMarkdown(review, notes),
    notes,
    exportedAt,
  }
}

function persisted<T>(initial: T, save: (value: T) => void) {
  let snapshot = initial
  const listeners = new Set<() => void>()
  return {
    getSnapshot: () => snapshot,
    subscribe(listener: () => void) {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
    update(next: T) {
      snapshot = next
      save(next)
      for (const listener of listeners) listener()
    },
  }
}

export function reviewStores(id: string, head: string, storage = defaultStorage()) {
  const reviewed = persisted(loadReviewedState(id, head, storage), (state) => saveReviewedState(id, head, state, storage))
  const notes = persisted(loadReviewerNotes(id, head, storage), (state) => saveReviewerNotes(id, head, state, storage))
  return {
    reviewed: {
      subscribe: reviewed.subscribe,
      getSnapshot: reviewed.getSnapshot,
      toggleFindingReviewed(findingId: string) {
        reviewed.update({ findings: toggleItemInList(reviewed.getSnapshot().findings, findingId), updatedAt: new Date().toISOString() })
      },
    },
    notes: {
      subscribe: notes.subscribe,
      getSnapshot: notes.getSnapshot,
      saveNote: (draft: ReviewerNoteDraft) => notes.update(upsertReviewerNote(notes.getSnapshot(), draft)),
      deleteNote: (noteId: string) => notes.update(deleteReviewerNote(notes.getSnapshot(), noteId)),
      clearNotes: () => notes.update([]),
    },
  }
}
