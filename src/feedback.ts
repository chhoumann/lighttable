import type { AnchorTarget, FeedbackBundle, FeedbackDraftItem } from "./types/feedback.js"

/*
  The Node-safe entry a feedback host imports, with no UI and no stylesheet:
  the bundle's types and a pure mapping onto Stash's feedback batches. It
  makes no request and holds no credential; the host sends the batch.
*/

export type * from "./types/feedback.js"

/** Exactly one locator, as Stash's feedback batch takes it. */
export type StashFeedbackTarget =
  | { image_rect: [number, number, number, number] }
  | { image_xy: [number, number] }
  | { video_time: number }
  | { line_range: [number, number] }
  | { text_quote: { exact: string; prefix?: string; suffix?: string } }
  | { dom_anchor: { selector: string } }

export interface StashFeedbackItem {
  item_id: string
  path: string
  body: string
  target?: StashFeedbackTarget
}

/** A `POST /v1/feedback/batches` request: its idempotency key and its JSON body. */
export interface StashFeedbackBatch {
  idempotencyKey: string
  body: { revision_id: string; items: StashFeedbackItem[] }
}

type Locator = "imageRegion" | "imageXy" | "videoTimestampMs" | "lineRange" | "textQuote" | "domSelector"

/** The most precise locator an anchor has, as a Stash target: a region outranks a point, a point a moment, and so on down to the selector. */
function stashTarget(anchor: AnchorTarget): [Locator, StashFeedbackTarget] | null {
  if (anchor.imageRegion) return ["imageRegion", { image_rect: anchor.imageRegion }]
  if (anchor.imageXy) return ["imageXy", { image_xy: anchor.imageXy }]
  if (anchor.videoTimestampMs !== undefined) return ["videoTimestampMs", { video_time: anchor.videoTimestampMs }]
  if (anchor.lineRange) return ["lineRange", { line_range: anchor.lineRange }]
  if (anchor.textQuote) return ["textQuote", { text_quote: anchor.textQuote }]
  if (anchor.domSelector) return ["domSelector", { dom_anchor: { selector: anchor.domSelector } }]
  return null
}

/** The note, then one `key: value` line for each fact Stash has no field for, so nothing the reviewer pinned is lost. */
function stashBody(item: FeedbackDraftItem, used: Locator | undefined): string {
  const { anchor } = item
  const facts: string[] = [`kind: ${item.kind}`]
  if (item.optionId !== undefined) facts.push(`option: ${item.optionId}`)
  if (anchor.diagramNode) {
    const { nodeId, diagramId, line } = anchor.diagramNode
    facts.push(`node: ${nodeId} in diagram ${diagramId}${line === undefined ? "" : `, line ${line}`}`)
  }
  facts.push(`anchor: ${anchor.ltAnchor}`)
  const rest: Record<Locator, string | undefined> = {
    imageRegion: anchor.imageRegion && `region: ${anchor.imageRegion.join(", ")}`,
    imageXy: anchor.imageXy && `point: ${anchor.imageXy.join(", ")}`,
    videoTimestampMs: anchor.videoTimestampMs === undefined ? undefined : `video ms: ${anchor.videoTimestampMs}`,
    lineRange: anchor.lineRange && `lines: ${anchor.lineRange.join("-")}`,
    textQuote: anchor.textQuote && `quote: ${JSON.stringify(anchor.textQuote)}`,
    domSelector: anchor.domSelector && `selector: ${anchor.domSelector}`,
  }
  for (const [locator, line] of Object.entries(rest)) if (line && locator !== used) facts.push(line)
  return [item.note.trim(), facts.join("\n")].filter(Boolean).join("\n\n")
}

/**
 * Maps a bundle onto one Stash feedback batch for a revision, with no request made. The bundle id is the idempotency
 * key, so a retried send stores the batch once. An item on the page itself sits in index.html, the build's one page.
 */
export function toStashFeedbackBatch(bundle: FeedbackBundle, revisionId: string): StashFeedbackBatch {
  return {
    idempotencyKey: bundle.bundleId,
    body: {
      revision_id: revisionId,
      items: bundle.items.map((item) => {
        const target = stashTarget(item.anchor)
        return { item_id: item.id, path: item.path ?? "index.html", body: stashBody(item, target?.[0]), ...(target && { target: target[1] }) }
      }),
    },
  }
}
