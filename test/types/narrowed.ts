import { definePacket } from "../../src/kit/packet.ts"
import type { AuthoredReview, Finding, QaState, Tradeoff } from "../../src/types/review.ts"

/*
  Packet states the types rule out, checked by `npm run typecheck`. Each
  illegal value spreads a legal one and changes one field, so each
  @ts-expect-error can only be that field's error, and typecheck fails the
  day the state becomes representable again.
*/

const proof = { kind: "ci-check", name: "ci", url: "https://ci.acme.example/1", conclusion: "success", headSha: "a".repeat(40) } as const
const impact = { whoIsHurt: "Agents", how: "They refund twice.", likelihood: "Every retry." }

const blocker: Finding = { id: "b", severity: "blocker", title: "T", claim: "C", impact, productionEngineerCheck: "Yes.", recommendation: "fix-now", reason: "R", proof }
const concern: Finding = { id: "c", severity: "concern", title: "T", claim: "C", recommendation: "known-limit", reason: "R", proof }
const confirmed: Finding = { id: "d", severity: "confirmed", title: "T", claim: "C", proof }
const { impact: _impact, ...blockerWithoutImpact } = blocker

export const illegalFindings: Finding[] = [
  // @ts-expect-error A blocker states who it hurts.
  { ...blockerWithoutImpact, severity: "blocker" },
  // @ts-expect-error A blocker is fixed now, or it is a concern.
  { ...blocker, recommendation: "known-limit" },
  // @ts-expect-error A concern says what to do about it.
  { ...concern, recommendation: undefined },
  // @ts-expect-error Only a blocker states impact.
  { ...concern, impact },
  // @ts-expect-error A confirmed finding holds, so it asks for nothing.
  { ...confirmed, recommendation: "fix-now" },
]

const shortcut: Tradeoff = { id: "t", kind: "shortcut", title: "T", whatWeDid: "W", standardOrWhy: "S", impact: "I" }
// @ts-expect-error An unverified assumption names the check that would settle it.
export const unverifiedWithoutCheck: Tradeoff = { ...shortcut, kind: "unverified" }

export const routes: QaState[] = [
  { id: "brief", route: "" },
  { id: "tab", route: "architecture/database/orders" },
  // @ts-expect-error qa reaches only a page a review has; extra routes are gone.
  { id: "lab", route: "refund-lab" },
]

const review: AuthoredReview = {
  meta: { repository: "acme/shop", pullRequest: 1, title: "T", base: "a".repeat(40), head: "b".repeat(40), fileCount: 1, additions: 1, deletions: 0, verdict: { status: "APPROVE", title: "Ship it." } },
  brief: { context: "C", problem: "P", change: "C", example: { kind: "receipts", baseReceiptId: "r1", headReceiptId: "r2" } },
  findings: [confirmed],
  subsystems: [],
}
// @ts-expect-error lighttable fills a review's logs from receipts/ when it loads; a packet cannot set them.
export const authoredLogs: AuthoredReview = { ...review, receiptLogs: {} }

// @ts-expect-error index.tsx adds only what code expresses; findings come from data/.
export const packetWithData = definePacket({ findings: [] })
