import assert from "node:assert/strict"
import { test } from "node:test"
import { nodeLine } from "../../src/kit/anchors.ts"
import { toStashFeedbackBatch } from "../../src/feedback.ts"
import type { AnchorTarget, FeedbackBundle, FeedbackDraftItem } from "../../src/types/feedback.ts"

const item = (anchor: Partial<AnchorTarget>, extra: Partial<FeedbackDraftItem> = {}): FeedbackDraftItem => ({
  id: "item-1",
  kind: "annotation",
  note: "The refund button sits under the fold.",
  anchor: { ltAnchor: "media:refund-after", domSelector: '[data-lt-anchor="media:refund-after"]', ...anchor },
  createdAt: "2026-12-17T10:00:00.000Z",
  ...extra,
})

const bundle = (...items: FeedbackDraftItem[]): FeedbackBundle => ({
  schemaVersion: 1,
  bundleId: "b1c2d3e4f5a6b7c8d9e0f1a2b3c4d5e6",
  reviewId: "acme-ledger-pr42",
  repository: "acme/ledger",
  pullRequest: 42,
  head: "5ead60774",
  items,
  submittedAt: "2026-12-17T10:05:00.000Z",
})

const only = (anchor: Partial<AnchorTarget>, extra?: Partial<FeedbackDraftItem>) => toStashFeedbackBatch(bundle(item(anchor, extra)), "rev-1").body.items[0]!

test("the batch keys on the bundle id and carries the revision", () => {
  const batch = toStashFeedbackBatch(bundle(item({}), item({}, { id: "item-2", path: "screens/refund-after.png" })), "rev-9")
  assert.equal(batch.idempotencyKey, "b1c2d3e4f5a6b7c8d9e0f1a2b3c4d5e6")
  assert.equal(batch.body.revision_id, "rev-9")
  assert.deepEqual(
    batch.body.items.map((entry) => [entry.item_id, entry.path]),
    [
      ["item-1", "index.html"],
      ["item-2", "screens/refund-after.png"],
    ],
  )
})

test("a region stays a region, outranking a point and a moment, which the body keeps", () => {
  const entry = only({ imageRegion: [0.1, 0.2, 0.3, 0.4], imageXy: [0.5, 0.5], videoTimestampMs: 1200 })
  assert.deepEqual(entry.target, { image_rect: [0.1, 0.2, 0.3, 0.4] })
  assert.match(entry.body, /^point: 0\.5, 0\.5$/m)
  assert.match(entry.body, /^video ms: 1200$/m)
  assert.doesNotMatch(entry.body, /^region:/m)
})

test("each locator outranks the next: point, moment, lines, quote, selector", () => {
  const quote = { exact: "posts the mirror image", prefix: "it ", suffix: "," }
  const full: Partial<AnchorTarget> = { imageXy: [0.25, 0.75], videoTimestampMs: 3000, lineRange: [12, 14], textQuote: quote }
  assert.deepEqual(only(full).target, { image_xy: [0.25, 0.75] })
  assert.deepEqual(only({ ...full, imageXy: undefined }).target, { video_time: 3000 })
  assert.deepEqual(only({ lineRange: [12, 14], textQuote: quote }).target, { line_range: [12, 14] })
  assert.deepEqual(only({ textQuote: quote }).target, { text_quote: quote })
  assert.deepEqual(only({}).target, { dom_anchor: { selector: '[data-lt-anchor="media:refund-after"]' } })
})

test("a video's first frame, at 0 ms, is still a moment", () => {
  assert.deepEqual(only({ videoTimestampMs: 0, textQuote: { exact: "refund" } }).target, { video_time: 0 })
})

test("an anchor with no locator sends no target", () => {
  const entry = only({ domSelector: "" })
  assert.equal("target" in entry, false)
})

test("the body carries the note, then each fact Stash has no field for, and every locator the target did not use", () => {
  const entry = only(
    { ltAnchor: "diagram:how-it-works-2:node:B", domSelector: '[data-lt-anchor="diagram:how-it-works-2:node:B"]', diagramNode: { diagramId: "how-it-works-2", nodeId: "B", line: 3 }, textQuote: { exact: "API" } },
    { kind: "question", note: "  Why does the API retry here?  " },
  )
  assert.deepEqual(entry.target, { text_quote: { exact: "API" } })
  assert.equal(
    entry.body,
    [
      "Why does the API retry here?",
      "",
      "kind: question",
      "node: B in diagram how-it-works-2, line 3",
      "anchor: diagram:how-it-works-2:node:B",
      'selector: [data-lt-anchor="diagram:how-it-works-2:node:B"]',
    ].join("\n"),
  )
})

test("a picked option with no note sends the pick alone", () => {
  const entry = only(
    { ltAnchor: "decision:mirror-entry:option:status-column", domSelector: '[data-lt-anchor="decision:mirror-entry:option:status-column"]' },
    { kind: "decision", optionId: "status-column", note: "" },
  )
  assert.equal(entry.body, "kind: decision\noption: status-column\nanchor: decision:mirror-entry:option:status-column")
})

test("a diagram node's line is where the source first names it, outside labels and after the header", () => {
  const source = ["%% the reversal path", "flowchart LR", "  C[A client] --> A[API]", "  A -->|B retries| B[(Ledger)]"].join("\n")
  assert.equal(nodeLine(source, "C"), 3)
  assert.equal(nodeLine(source, "A"), 3)
  assert.equal(nodeLine(source, "B"), 4)
  assert.equal(nodeLine(source, "LR"), undefined)
  assert.equal(nodeLine(source, "Ledger"), undefined)
})
