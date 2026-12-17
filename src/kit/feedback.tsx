import { createContext, useCallback, useContext, useEffect, useMemo, useState, type Dispatch, type ReactNode, type SetStateAction } from "react"
import type { AnchorTarget, AskAgentResult, FeedbackBundle, FeedbackDraftItem, FeedbackSubmissionResult } from "../types/feedback"
import type { DecisionItem, LoadedReview } from "../types/review"
import { domSelector, ltAnchor } from "./anchors"
import { draftKey, storeDraft, storedDraft } from "./draftStore"
import { EXPORT_TRANSPORT, randomId, resolveTransport } from "./feedbackTransport"

/*
  The reviewer's draft: an option picked on each decision that offers
  options, and notes and questions pinned to what they read. Nothing leaves
  the page until the reviewer sends the draft as one bundle, and a send
  that fails keeps it.
*/

/** A spot the reviewer pointed at: selected text, a diagram node, or a region of a screenshot. */
export interface AnchorCandidate {
  anchor: AnchorTarget
  path?: string
  /** Where focus returns when the popover closes. */
  returnFocus: Element | null
  /** The spot's box in the viewport when it was picked, which the pill and the popover face. */
  rect: { top: number; left: number; bottom: number; right: number }
}

/** A spot waiting for the reviewer's note or question. */
export interface PendingAnchor extends AnchorCandidate {
  mode: "ask" | "note"
}

/** The outcome of asking about a spot: an answer, or the question sent out as a bundle of one. */
export type AskOutcome = { kind: "answer"; result: AskAgentResult } | { kind: "bundle"; result: FeedbackSubmissionResult }

interface Feedback {
  items: FeedbackDraftItem[]
  /** The decisions that offer options, in reading order. */
  choices: DecisionItem[]
  pickOf: (decisionId: string) => FeedbackDraftItem | undefined
  pick: (decisionId: string, optionId: string, el: Element) => void
  notePick: (decisionId: string, note: string) => void
  /** Pinned notes and questions, numbered from 1 in the order they were added. */
  pins: FeedbackDraftItem[]
  addNote: (pending: PendingAnchor, kind: "annotation" | "question", note: string) => void
  remove: (itemId: string) => void
  /** Exporting saves a file the reviewer holds; sending hands the bundle to a host. */
  exports: boolean
  /** Sends the whole draft as one bundle; the draft stays until settle. */
  send: () => Promise<FeedbackSubmissionResult>
  /** Drops what a result carried from the draft and shows its receipt. */
  settle: (result: FeedbackSubmissionResult) => void
  receipt: FeedbackSubmissionResult | null
  dismissReceipt: () => void
  ask: (pending: PendingAnchor, question: string) => Promise<AskOutcome>
  /** The spot the Ask and Note pill offers. */
  candidate: AnchorCandidate | null
  offer: Dispatch<SetStateAction<AnchorCandidate | null>>
  /** The spot the popover is open on. */
  pending: PendingAnchor | null
  setPending: (pending: PendingAnchor | null) => void
}

const FeedbackContext = createContext<Feedback | null>(null)

export function useFeedback(): Feedback {
  const feedback = useContext(FeedbackContext)
  if (!feedback) throw new Error("useFeedback needs a FeedbackProvider")
  return feedback
}

const now = () => new Date().toISOString()

export function FeedbackProvider({ review, children }: { review: LoadedReview; children: ReactNode }) {
  const key = draftKey(review.id, review.meta.head)
  const [items, setItems] = useState(() => storedDraft(key))
  // A send that settles empties the draft, which clears what was stored.
  useEffect(() => storeDraft(key, items), [key, items])
  const [receipt, setReceipt] = useState<FeedbackSubmissionResult | null>(null)
  const [pending, setPending] = useState<PendingAnchor | null>(null)
  const [candidate, offer] = useState<AnchorCandidate | null>(null)
  const choices = useMemo(() => (review.decisions ?? []).filter((decision) => decision.options?.length), [review])
  const transport = resolveTransport(review.feedbackTransport)

  const bundle = useCallback(
    (sent: FeedbackDraftItem[]): FeedbackBundle => ({
      schemaVersion: 1,
      bundleId: randomId(),
      reviewId: review.id,
      repository: review.meta.repository,
      pullRequest: review.meta.pullRequest,
      head: review.meta.head,
      items: sent,
      submittedAt: now(),
    }),
    [review],
  )

  const value = useMemo<Feedback>(() => {
    const send = async (sent: FeedbackDraftItem[]): Promise<FeedbackSubmissionResult> => {
      const payload = bundle(sent)
      const current = resolveTransport(review.feedbackTransport)
      try {
        return await current.submitBundle(payload)
      } catch (error) {
        return { status: "failed", transport: current.name, payload, note: error instanceof Error ? error.message : String(error) }
      }
    }
    const draft = (kind: FeedbackDraftItem["kind"], pending: PendingAnchor, note: string): FeedbackDraftItem => ({
      id: randomId(),
      kind,
      ...(pending.path !== undefined && { path: pending.path }),
      note,
      anchor: pending.anchor,
      createdAt: now(),
    })
    return {
      items,
      choices,
      pickOf: (decisionId) => items.find((item) => item.kind === "decision" && item.anchor.ltAnchor.startsWith(`${ltAnchor.decision(decisionId)}:option:`)),
      pick: (decisionId, optionId, el) => {
        const name = ltAnchor.option(decisionId, optionId)
        setReceipt(null)
        setItems((current) => {
          const prefix = `${ltAnchor.decision(decisionId)}:option:`
          const previous = current.find((item) => item.kind === "decision" && item.anchor.ltAnchor.startsWith(prefix))
          if (previous?.optionId === optionId) return current
          const next: FeedbackDraftItem = { id: previous?.id ?? randomId(), kind: "decision", optionId, note: previous?.note ?? "", anchor: { ltAnchor: name, domSelector: domSelector(el) }, createdAt: previous?.createdAt ?? now() }
          return previous ? current.map((item) => (item === previous ? next : item)) : [...current, next]
        })
      },
      notePick: (decisionId, note) => {
        const prefix = `${ltAnchor.decision(decisionId)}:option:`
        setItems((current) => current.map((item) => (item.kind === "decision" && item.anchor.ltAnchor.startsWith(prefix) ? { ...item, note } : item)))
      },
      pins: items.filter((item) => item.kind !== "decision"),
      addNote: (pending, kind, note) => {
        setReceipt(null)
        setItems((current) => [...current, draft(kind, pending, note)])
      },
      remove: (itemId) => setItems((current) => current.filter((item) => item.id !== itemId)),
      exports: transport.name === EXPORT_TRANSPORT,
      send: () => send(items),
      settle: (result) => {
        setItems((current) => current.filter((item) => !result.payload.items.some((sent) => sent.id === item.id)))
        setReceipt(result)
      },
      receipt,
      dismissReceipt: () => setReceipt(null),
      ask: async (pending, question) => {
        const current = resolveTransport(review.feedbackTransport)
        if (current.askQuestion) {
          const request = { reviewId: review.id, repository: review.meta.repository, pullRequest: review.meta.pullRequest, head: review.meta.head, ...(pending.path !== undefined && { path: pending.path }), anchor: pending.anchor, question }
          try {
            return { kind: "answer", result: await current.askQuestion(request) }
          } catch (error) {
            return { kind: "answer", result: { status: "failed", note: error instanceof Error ? error.message : String(error) } }
          }
        }
        // No agent answers here: the question goes out as a bundle of one, and the reviewer sees what became of it.
        return { kind: "bundle", result: await send([draft("question", pending, question)]) }
      },
      candidate,
      offer,
      pending,
      setPending,
    }
  }, [items, choices, receipt, candidate, pending, transport.name, bundle, review])

  return <FeedbackContext.Provider value={value}>{children}</FeedbackContext.Provider>
}
