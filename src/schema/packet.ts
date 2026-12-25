import type { AuthoredCodeHunk, Json } from "../types/review.js"
import * as vocab from "../types/vocab.ts"
import { parseRef } from "../kit/narrative/inline.ts"
import { array, bool, invalid, isObject, nullableText, num, object, oneOf, optional, record, tagged, text, type Infer, type Issue, type Schema } from "./runtime.ts"

/*
  The one parser of packet JSON. The app loads data/ through it and
  `lighttable verify` reports what it rejects, so both read a packet the same
  way. test/types/parity.ts checks these shapes against src/types/review.ts.
*/

const strings = array(text)
const optText = optional(text)
const optStrings = optional(strings)
const optNum = optional(num)
const optBool = optional(bool)
const count: Schema<number> = (v, p, issue) => typeof v === "number" && Number.isInteger(v) && v >= 0 ? v : invalid(issue, p + " must be a count")
const counts = { fileCount: count, additions: count, deletions: count }
const xy = { x: num, y: num }
const position = optional(object(xy))
const status = oneOf(vocab.CHANGE_STATUSES)
const tag = oneOf(vocab.STRUCTURAL_TAGS)
const mediaKind = optional(oneOf(vocab.MEDIA_KINDS))
const breakdown = object({
  mechanicalLines: count, behavioralLines: count, supportedFiles: optional(count), unsupportedFiles: optional(count),
  mechanicalRatio: optional((v, p, issue) => typeof v === "number" && v >= 0 && v <= 1 ? v : invalid(issue, p + " must be within 0..1")),
  tagCounts: optional(record(count, tag)),
})
const span = object({ startLine: num, endLine: optNum, tag, detail: optText })
const structural = object({
  base: text, head: text, summary: breakdown,
  files: array(object({
    path: text, oldPath: nullableText, status: text, language: nullableText, supported: bool, additions: count, deletions: count,
    mechanicalLines: count, behavioralLines: count, tags: array(tag), spans: array(span),
  })),
})

const ref = tagged(vocab.VIEW_REF_KINDS, {
  hunk: { id: text, line: optNum, label: optText },
  specimen: { id: text, label: optText },
  receipt: { id: text, label: optText },
  projection: { id: text, label: optText },
  screen: { id: text, label: optText },
  view: { id: optText, view: oneOf(vocab.ARCHITECTURE_TABS), label: optText },
  trace: { id: text, label: optText },
  primer: { id: text, label: optText },
  decision: { id: text, label: optText },
})
const refs = array(ref)
const proof = tagged(vocab.PROOF_KINDS, {
  executed: { receiptId: text },
  "static-witness": { anchor: text, quote: text },
  "ci-check": { name: text, url: text, conclusion: oneOf(vocab.CI_CONCLUSIONS), headSha: text },
  "doc-citation": { url: text, quote: text, title: optText },
  projection: {
    id: text, projectionId: text, schema: text, comparator: text, file: text, sha256: text, toolchain: optText,
    counts: optional(object({ added: count, removed: count, modified: count, breaking: optional(count) })),
    enforce: optional(object({ status: oneOf(vocab.ENFORCE_STATUSES), rulesChecked: optional(count), violations: optional(count), summary: optText })),
  },
})
const openQuestion = object({ id: text, title: text, summary: text, question: optText, proof: optional(proof), see: optional(refs) })
const receipt = object({
  id: text, label: optText, command: text, setup: optText, env: optStrings, probeFiles: optStrings, probeSha256: optStrings,
  exitCode: num, sha: text, excerpt: text, log: text, logSha256: text, durationMs: count,
})
const receipts = object({ receipts: array(receipt) })
const example = tagged(vocab.BRIEF_EXAMPLE_KINDS, {
  story: { title: optText, setup: text, before: text, after: text, evidence: optional(refs) },
  specimen: { specimenId: text, scenarioId: optText },
  screens: { beforeScreenId: text, afterScreenId: text },
  receipts: { baseReceiptId: text, headReceiptId: text },
})
const integerFrom = (min: number): Schema<number> => (v, p, issue) =>
  typeof v === "number" && Number.isSafeInteger(v) && v >= min ? v : invalid(issue, p + " must be a safe integer >= " + min)
const line = integerFrom(1)
const side = optional(oneOf(vocab.LINE_SIDES))
const lineRange = optional(object({ start: line, end: line, side }))
const atStep = { id: text, label: text, hunkId: text, lineRange }
const step = tagged(vocab.CODEPATH_STEP_KINDS, {
  screen: { ...atStep, screenId: text, atMs: optional(integerFrom(0)), receiptId: optText },
  payload: { ...atStep, specimenId: text, scenarioId: text, receiptId: text },
})
const annotation = object({
  line, endLine: optional(line), side, kind: oneOf(vocab.ANNOTATION_KINDS), text,
  traceId: optText, receiptId: optText, decisionId: optText,
})
const hunkFields = object({
  id: text, title: text, anchor: text, language: optText, code: optText, diff: optText,
  annotations: optional(array(annotation)),
})
/** A hunk holds exactly one of a verbatim excerpt and a diff. Its structural tags are derived at load. */
const hunk: Schema<AuthoredCodeHunk> = (v, p, issue) => {
  const fields = hunkFields(v, p, issue)
  if (!fields) return
  const { code, diff, ...rest } = fields
  if (code !== undefined && diff === undefined) return { ...rest, code }
  if (diff !== undefined && code === undefined) return { ...rest, diff }
  return invalid(issue, p + " needs exactly one of code or diff")
}
const meta = object({
  repository: text, pullRequest: optional(integerFrom(1)), title: text, base: text, head: text, ...counts,
  pullRequestUrl: optional((v, p, issue) =>
    typeof v === "string" && /^https:\/\/\S+$/i.test(v) && URL.canParse(v) ? v : invalid(issue, p + " must be an https URL")),
  stackContext: optional(object({ stackName: optText, position: num, total: num })),
})
const subsystem = object({ id: text, label: text, summary: text, ...counts, skim: optBool, structuralBreakdown: optional(breakdown) })
const core = object({
  meta,
  brief: object({ touches: text, before: text, after: text, example, judgment: text }),
  unchecked: optStrings, subsystems: array(subsystem), hunks: optional(array(hunk)), openQuestions: optional(array(openQuestion)),
})

/** What a module owns and keeps true, on a packet's node and in a whole-repo map's notes. */
export const moduleFacts = { owns: optText, invariants: optStrings, keyTypes: optStrings }
/** Also the drawing a whole-repo map carries (src/schema/map.ts). */
export const architecture = object({
  blastRadius: optional(array(object({ file: text, hop: count }))),
  layers: array(object({ id: text, label: text, y: optNum })),
  nodes: array(object({
    id: text, label: text, subtitle: optText, layer: text, status, fileCount: optional(count), additions: optional(count), deletions: optional(count),
    loc: optional(count), foundation: optBool, files: optStrings,
    beforeSummary: optional(nullableText), afterSummary: optional(nullableText), ...moduleFacts, anchors: optStrings, hunkIds: optStrings, position,
  })),
  edges: array(object({
    id: text, source: text, target: text, label: text, status, why: optText, dataFlow: optText, symbols: optStrings, fileCount: optional(count),
    beforeNote: optional(nullableText), afterNote: optional(nullableText), specimenId: optText,
  })),
  flows: optional(array(object({ id: text, title: text, summary: optText, steps: array(object({ nodeId: text, fromNodeId: optText, label: text, data: optText })) }))),
  layout: optional(object({ nodeWidth: num, nodeHeight: num })), sourceProjection: optText,
})
const fileTreeNodeFields = { path: text, kind: text, summary: text, ...counts, status: optText, oldPath: optional(nullableText), directCounts: optional(object(counts)) }
const fileTreeNode = object(fileTreeNodeFields)
/** The authored tree. Its structural tags and breakdowns are derived from data/structural.json at load. */
type AuthoredTreeNode = Infer<typeof fileTreeNode> & { children: AuthoredTreeNode[] }
const fileTree: Schema<AuthoredTreeNode> = object({ ...fileTreeNodeFields, children: array((v, p, issue) => fileTree(v, p, issue)) })
const journeys = object({
  journeys: array(object({ id: text, title: text, actors: optStrings, summary: optText, screenIds: strings })),
  screens: array(object({
    id: text, journeyId: text, title: text, actor: optText, route: optional(nullableText),
    caption: text, assetFile: text, mediaKind, assetSha256: optText, asset2xFile: optional(nullableText), asset2xSha256: optText, provenance: optText,
    pins: array(object({ id: text, ...xy, label: text, explanation: text, target: position, region: optional(object({ ...xy, w: num, h: num })) })),
  })),
  transitions: array(object({ id: text, source: text, target: text, kind: oneOf(vocab.TRANSITION_KINDS), label: text })),
  endpoints: optional(array(object({ id: text, journeyId: text, label: text }))), provenance: optional(record(text)),
})

const json: Schema<Json> = (v, p, issue) => {
  if (v === null || typeof v === "string" || typeof v === "boolean") return v
  if (typeof v === "number") return num(v, p, issue)
  if (Array.isArray(v)) return array(json)(v, p, issue)
  return record(json)(v, p, issue)
}
const message = object({ line: text, headers: optional(record(text)), body: optional(json) })
const view = tagged(vocab.SPECIMEN_VIEW_KINDS, {
  compare: { before: json, after: json, beforeLabel: optText, afterLabel: optText },
  http: { request: message, response: message },
  table: { table: text, columns: strings, rows: array(object({ change: oneOf(vocab.TABLE_ROW_CHANGES), cells: record(json), changedColumns: optStrings })) },
  json: { value: json, label: optText },
})
const specimens = object({
  specimens: array(object({
    id: text, title: text, summary: optText, provenance: optText, anchors: optStrings,
    scenarios: array(object({ id: text, label: text, view, note: optText })),
    takeaways: optional(array(object({ path: text, text }))),
  })),
})
const databaseSchema = object({
  engine: text, summary: text, sourceProjection: optText,
  tables: array(object({
    id: text, name: text, group: optText, status, summary: text, beforeSummary: optText, afterSummary: optText,
    columns: array(object({
      name: text, type: text, nullable: optBool, defaultValue: optText, isPrimaryKey: optBool, isForeignKey: optBool,
      references: optText, status, beforeType: optText, note: optText,
    })),
    indexes: optional(array(object({ name: text, columns: strings, unique: optBool, status, note: optText }))),
    triggers: optional(array(object({ name: text, timing: text, status, summary: text, anchors: optStrings }))),
    touchedByMigrations: strings, hunkId: optText, anchors: optStrings, position,
  })),
  relations: array(object({
    id: text, fromTable: text, fromColumn: text, toTable: text, toColumn: text, status, cardinality: oneOf(vocab.ERD_CARDINALITIES),
    onDeleteBefore: optText, onDeleteAfter: optText, constraintName: optText, label: optText, touchedByMigrations: optStrings, note: optText,
  })),
  migrations: array(object({
    id: text, order: num, title: text, path: text, summary: text, touchedTables: strings, touchedRelations: optStrings,
    operations: array(object({ kind: oneOf(vocab.MIGRATION_OPERATION_KINDS), target: text, detail: text })),
    lockLevel: text, lockRisk: oneOf(vocab.RISK_RATINGS),
    backfill: optional(object({ summary: text, beforeRow: optional(record(json)), afterRow: optional(record(json)) })),
    rollback: object({ door: oneOf(vocab.ROLLBACK_DOORS), note: text }), hunkId: optText, anchors: optStrings,
  })),
})

const check = object({
  id: text, kind: oneOf(vocab.MODEL_CHECK_KINDS), title: optText, prompt: text, reveal: text, evidence: optional(refs),
  choices: optional(array(object({ id: text, label: text, correct: optBool, feedback: optText }))),
})
const checks = optional(array(check))
const nodeLinks = record((v, p, issue) => (typeof v === "string" && parseRef(v)) || invalid(issue, `${p}: ${JSON.stringify(v)} is not a ref.`))
const block = tagged(vocab.WALKTHROUGH_BLOCK_KINDS, {
  prose: { text },
  callout: { title: text, text },
  specimen: { specimenId: text, scenarioId: optText, caption: optText },
  payload: { title: text, view, caption: optText },
  table: { columns: strings, rows: array(strings), caption: optText },
  visual: { slot: text, caption: text, heightHint: optNum },
  diagram: {
    source: text, title: optText, caption: optText,
    nodeLinks: optional((v, p, issue) => isObject(v) ? nodeLinks(v, p, issue) : invalid(issue, p + ' must map a node id to a ref, e.g. { "B": "hunk:api-handler#12" }')),
    nodeHunks: optional(record(strings)),
  },
  "system-map": { title: optText, caption: optText, focus: optStrings, flow: optText, height: optNum },
  schema: { title: optText, caption: optText, focus: optStrings, mode: optional(oneOf(vocab.SCHEMA_BLOCK_MODES)), height: optNum },
  journey: { title: optText, caption: optText, journeyId: text, screenId: optText, height: optNum },
  media: { title: optText, caption: optText, screenId: optText, src: optText, alt: text, mediaKind },
  codepath: { title: text, steps: array(step) },
})
const walkthrough = object({ sections: array(object({ id: text, title: text, lead: optText, blocks: array(block), checks })) })

const primers = object({
  primers: array(object({
    id: text, title: text, summary: text, explanation: text, scenario: optional(object({ setup: text, steps: strings })),
    example: optional(view), whyItMatters: text, evidence: optional(refs), checks,
  })),
})
const option = object({
  id: text, label: text, summary: text, recommended: optBool, pros: optStrings, cons: optStrings,
  media: optional(object({ src: text, alt: text, mediaKind })), specimenId: optText,
})
const decisions = object({
  decisions: array(object({
    id: text, title: text, kind: oneOf(vocab.DECISION_KINDS), summary: text, scenario: optText, choice: text, alternatives: optStrings,
    recommendation: optText, why: text, impact: optText, evidence: refs, checks, options: optional(array(option)),
  })),
})
const traces = object({ traces: array(object({ id: text, title: text, sourceLabel: optText, timestamp: optText, file: text, sha256: text, excerpt: text })) })

const packet = object({
  core, receipts: optional(receipts), architecture: optional(architecture), specimens: optional(specimens),
  fileTree: optional(fileTree), journeys: optional(journeys), databaseSchema: optional(databaseSchema),
  walkthrough: optional(walkthrough), structural: optional(structural),
  primers: optional(primers), decisions: optional(decisions), traces: optional(traces),
})
export type PacketData = Infer<typeof packet>

/* The parsers' own shapes, for test/types/parity.ts. */
export type ParsedHunkFields = Infer<typeof hunkFields>
export type ParsedFileTreeNode = Infer<typeof fileTreeNode>

export function parsePacket(value: unknown, issue: Issue): PacketData | undefined {
  return packet(value, "", (message) => issue(message.replace(/^(core|specimens|primers|decisions|traces)\./, "")))
}
