/*
  Reviewer feedback as a portable bundle. A reviewer picks options on
  decisions and pins notes and questions to what they read; lighttable
  gathers them into one FeedbackBundle and hands it to a FeedbackTransport.
  A host that serves the build injects its transport at runtime, so the
  static HTML holds no endpoint and no credential. With none, lighttable
  exports the bundle as a JSON file and says so.

  Every anchor names a `data-lt-anchor` value, [a-zA-Z0-9._:-]+, that the
  app renders on the element: `brief:judgment`, `primer:<id>`,
  `decision:<id>`, `decision:<id>:option:<optionId>`,
  `walkthrough:<sectionId>:block:<index>`, `diagram:<diagramId>:node:<nodeId>`,
  `media:<screenId>` and `question:<id>`.
*/

/** A quote of the text a note is pinned to, with a little context on each side to find it again. */
export interface TextQuoteAnchor {
  exact: string
  prefix?: string
  suffix?: string
}

/** A node of a walkthrough diagram, by the id its Mermaid source gives it, and the source line that declares it. */
export interface DiagramNodeAnchor {
  diagramId: string
  nodeId: string
  /** 1-based, in the diagram's Mermaid source. */
  line?: number
}

/** Where a note points: the anchored element, and within it a quote, a node, lines, a point, a region or a moment. */
export interface AnchorTarget {
  /** The element's `data-lt-anchor` value. */
  ltAnchor: string
  /** A CSS selector that matches only that element on its page. */
  domSelector: string
  textQuote?: TextQuoteAnchor
  diagramNode?: DiagramNodeAnchor
  /** 1-based, inclusive. */
  lineRange?: [number, number]
  /** A point, normalized to [0, 1] from the top left. */
  imageXy?: [number, number]
  /** A region, normalized [x, y, width, height] in [0, 1]. A region is never reduced to a point. */
  imageRegion?: [number, number, number, number]
  /** A moment in a video, in whole milliseconds; 0 is the first frame. */
  videoTimestampMs?: number
}

/** One drafted piece of feedback: an option picked on a decision, a note, or a question. */
export interface FeedbackDraftItem {
  id: string
  kind: "decision" | "annotation" | "question"
  /** The file the anchor sits in, relative to the packet, e.g. `screens/refund-after.png`. Absent for the page itself. */
  path?: string
  /** The option picked, for a decision. */
  optionId?: string
  note: string
  anchor: AnchorTarget
  /** ISO 8601. */
  createdAt: string
}

/** Everything a reviewer sends at once about one review of one pull request head. */
export interface FeedbackBundle {
  schemaVersion: 1
  bundleId: string
  /** The review packet's folder name. */
  reviewId: string
  repository: string
  pullRequest?: number
  head: string
  /** The host's revision of the published review, when it has one. */
  revisionId?: string
  items: FeedbackDraftItem[]
  /** ISO 8601. */
  submittedAt: string
}

/**
 * What became of a bundle. `exported` means the reviewer holds it and nobody received it; only a host transport that
 * stored or delivered it may say `stored` or `delivered`.
 */
export interface FeedbackSubmissionResult {
  status: "exported" | "stored" | "delivered" | "failed"
  transport: string
  deliveryId?: string
  itemReceipts?: Array<{ itemId: string; annotationId: string }>
  payload: FeedbackBundle
  note?: string
}

/** A question about one anchored spot, for an agent that knows the change. */
export interface AskAgentRequest {
  reviewId: string
  repository: string
  pullRequest?: number
  head: string
  revisionId?: string
  path?: string
  anchor: AnchorTarget
  question: string
}

export interface AskAgentResult {
  status: "answered" | "queued" | "exported" | "failed"
  answer?: string
  deliveryId?: string
  note?: string
}

/** Where feedback goes. A host injects one as `window.__LIGHTTABLE_TRANSPORT__`, or a packet passes one to definePacket. */
export interface FeedbackTransport {
  name: string
  submitBundle(bundle: FeedbackBundle): Promise<FeedbackSubmissionResult>
  /** Answers a question now. Without it, a question goes out as a bundle of one. */
  askQuestion?(request: AskAgentRequest): Promise<AskAgentResult>
}

declare global {
  interface Window {
    /** A host's transport, injected before the app loads. */
    __LIGHTTABLE_TRANSPORT__?: FeedbackTransport
  }
}
