/** Every gate SKILL.md documents, each a total in report.json's summary. */
export const GATES = [
  "consoleErrors",
  "exceptions",
  "failedRequests",
  "brokenImages",
  "overflowFailures",
  "stripsCut",
  "pluralCounts",
  "contrastViolations",
  "contrastSkipped",
  "codeViewerMaxShiftPx",
  "edgeLabelOverlaps",
  "labelsOnNodes",
  "unmaskedLabels",
  "markerOverlaps",
  "nodeOverlaps",
  "edgesThroughNodes",
  "canvasesOpenClipped",
  "canvasesOpenEmpty",
  "selectionsPushOut",
  "touchTraps",
  "briefBelowFold",
  "judgmentBelowFold",
  "exampleBelowFold",
  "visualsBroken",
  "diagramsBroken",
]

export interface Capture {
  config: string
  review: string | null
  route?: string
  id?: string
  screenshot: string
  problems: string[]
  pass: boolean
}
