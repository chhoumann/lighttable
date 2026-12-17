import { definePacket } from "../../src/kit/packet.ts"
import type { AuthoredCodeHunk, AuthoredReview, QaState, WalkthroughBlock } from "../../src/types/review.ts"

/*
  Packet states the types rule out, checked by `npm run typecheck`. Each
  illegal value spreads a legal one and changes one field, so each
  @ts-expect-error can only be that field's error, and typecheck fails the
  day the state becomes representable again.
*/

const excerpt: AuthoredCodeHunk = { id: "h", title: "T", anchor: `${"a".repeat(40)}:src/a.ts:1-2`, code: "a\nb" }
// @ts-expect-error A hunk holds an excerpt or a diff, never both.
export const both: AuthoredCodeHunk = { ...excerpt, diff: "@@ -1 +1 @@\n+a" }

const media: WalkthroughBlock = { kind: "media", alt: "The console after a refund", screenId: "s1" }
// @ts-expect-error A media block says what it shows.
export const mediaWithoutAlt: WalkthroughBlock = { ...media, alt: undefined }

export const routes: QaState[] = [
  { id: "brief", route: "" },
  { id: "tab", route: "architecture/database/orders" },
  // @ts-expect-error qa reaches only a page a review has; a finding route is gone.
  { id: "finding", route: "finding/refund-race" },
]

const review: AuthoredReview = {
  meta: { repository: "acme/shop", pullRequest: 1, title: "T", base: "a".repeat(40), head: "b".repeat(40), fileCount: 1, additions: 1, deletions: 0 },
  brief: { touches: "T", before: "B", after: "A", example: { kind: "receipts", baseReceiptId: "r1", headReceiptId: "r2" }, judgment: "J" },
  subsystems: [],
}
// @ts-expect-error lighttable fills a review's logs from receipts/ when it loads; a packet cannot set them.
export const authoredLogs: AuthoredReview = { ...review, receiptLogs: {} }
// @ts-expect-error A review states what to judge, not a verdict.
export const verdict: AuthoredReview = { ...review, meta: { ...review.meta, verdict: { status: "APPROVE", title: "Ship it." } } }

// @ts-expect-error index.tsx adds only what code expresses; decisions come from data/.
export const packetWithData = definePacket({ decisions: [] })
