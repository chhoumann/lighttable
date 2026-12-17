import type { FeedbackDraftItem } from "../types/feedback"

/*
  The reviewer's unsent draft, kept in sessionStorage so a reload does not
  lose it. Storage can be missing (no window), blocked, or full; then the
  draft lives only as long as the page, and nothing throws.
*/

/** An unsent draft waits out a reload under its review and head, so a new head starts with a clean draft. */
export const draftKey = (reviewId: string, head: string) => `lighttable-draft:${reviewId}:${head}`

/** The draft stored for a review, or none where storage is missing, blocked, or holds something else. */
export function storedDraft(key: string): FeedbackDraftItem[] {
  try {
    const items: unknown = JSON.parse(sessionStorage.getItem(key) ?? "[]")
    return Array.isArray(items) ? items : []
  } catch {
    return []
  }
}

export function storeDraft(key: string, items: FeedbackDraftItem[]) {
  try {
    if (items.length) sessionStorage.setItem(key, JSON.stringify(items))
    else sessionStorage.removeItem(key)
  } catch {
    // Blocked or full storage keeps the draft for as long as the page lives.
  }
}
