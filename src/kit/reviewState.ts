import type { ReviewDefinition, ReviewerNote, RiskRating, SubsystemEntry } from "../types/review"

export interface StorageLike {
  getItem(key: string): string | null
  setItem(key: string, value: string): void
  removeItem(key: string): void
}

export interface ReviewedState {
  subsystems: string[]
  sections: string[]
  updatedAt: string
}

interface StoredReviewedEnvelope extends ReviewedState {
  version: 1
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
  const empty: ReviewedState = { subsystems: [], sections: [], updatedAt: "" }
  if (!storage || !reviewId || !headSha) return empty
  try {
    const raw = storage.getItem(reviewedStorageKey(reviewId, headSha))
    if (!raw) return empty
    const parsed = JSON.parse(raw) as Partial<StoredReviewedEnvelope>
    if (parsed.version !== 1 || parsed.reviewId !== reviewId || parsed.headSha !== headSha) return empty
    return {
      subsystems: Array.isArray(parsed.subsystems) ? parsed.subsystems.filter((id): id is string => typeof id === "string") : [],
      sections: Array.isArray(parsed.sections) ? parsed.sections.filter((id): id is string => typeof id === "string") : [],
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
    if (state.subsystems.length === 0 && state.sections.length === 0) {
      storage.removeItem(key)
      return
    }
    const payload: StoredReviewedEnvelope = {
      version: 1,
      reviewId,
      headSha,
      subsystems: [...new Set(state.subsystems)],
      sections: [...new Set(state.sections)],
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

const UNCERTAINTY_ORDER: Record<RiskRating, number> = {
  high: 0,
  medium: 1,
  low: 2,
}

export function hasSubsystemUncertainty(subsystems: readonly SubsystemEntry[]): boolean {
  return subsystems.some((subsystem) => subsystem.uncertainty !== undefined)
}

/** Orders subsystems from highest authoring uncertainty ("high") to lowest ("low"), keeping relative order within ties. */
export function orderSubsystemsByUncertainty(subsystems: readonly SubsystemEntry[]): SubsystemEntry[] {
  if (!hasSubsystemUncertainty(subsystems)) return [...subsystems]
  return subsystems
    .map((subsystem, index) => ({ subsystem, index }))
    .sort((a, b) => {
      const rankA = a.subsystem.uncertainty ? UNCERTAINTY_ORDER[a.subsystem.uncertainty] : 3
      const rankB = b.subsystem.uncertainty ? UNCERTAINTY_ORDER[b.subsystem.uncertainty] : 3
      return rankA - rankB || a.index - b.index
    })
    .map(({ subsystem }) => subsystem)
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

/** Formats reviewer notes into clean, agent-ready Markdown with zero em dashes. */
export function formatFeedbackMarkdown(
  review: Pick<ReviewDefinition, "id" | "meta" | "subsystems">,
  notes: readonly ReviewerNote[],
): string {
  const { meta } = review
  const baseShort = meta.baseShort ?? meta.base.slice(0, 9)
  const headShort = meta.headShort ?? meta.head.slice(0, 9)
  const header = [
    `# Review Feedback: ${meta.repository} #${meta.pullRequest} - ${meta.title}`,
    "",
    `- Repository: \`${meta.repository}\` (PR #${meta.pullRequest})`,
    `- Review packet: \`${review.id}\``,
    `- Range: \`${baseShort}..${headShort}\` (\`head\`: \`${meta.head}\`)`,
    `- Notes: ${notes.length}`,
  ]
  if (notes.length === 0) return [...header, "", "No reviewer notes recorded."].join("\n")

  const subsystemMap = new Map(review.subsystems.map((subsystem) => [subsystem.id, subsystem.label]))
  const groups = new Map<string, ReviewerNote[]>()
  for (const subsystem of review.subsystems) groups.set(subsystem.id, [])
  const GENERAL = "__general__"
  groups.set(GENERAL, [])

  for (const note of notes) {
    const key = note.subsystemId && subsystemMap.has(note.subsystemId) ? note.subsystemId : GENERAL
    groups.set(key, [...(groups.get(key) ?? []), note])
  }

  const sections: string[] = []
  let counter = 1
  for (const [groupId, items] of groups) {
    if (items.length === 0) continue
    const heading = groupId === GENERAL ? "Architecture & General" : `${subsystemMap.get(groupId)} (\`${groupId}\`)`
    sections.push("", `## ${heading}`)
    for (const note of items) {
      sections.push("", formatNoteHeading(counter++, note), note.text)
    }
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
  review: Pick<ReviewDefinition, "id" | "meta" | "subsystems">,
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
