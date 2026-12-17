import type { CodeHunk, FileTreeNode, Finding, Receipt, Json, SpecimenView, Tradeoff, WalkthroughSection } from "../types/review.js"
import * as vocab from "../types/vocab.ts"
import { parseRef } from "../kit/narrative/inline.ts"
import { array, bool, invalid, isObject, nullableText, num, object, oneOf, optional, record, tagged, text, type Infer, type Issue, type Schema } from "./runtime.ts"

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
})
const evidence = optional(array(ref))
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
// Missing proof, impact and run facts are independent diagnostic gates. Keep their typed siblings for verify.
const finding = object({
  id: text, title: text, claim: text, ask: optText, disproveNote: optText, proof: optional(proof), see: evidence,
  severity: oneOf(vocab.FINDING_SEVERITIES), recommendation: optional(oneOf(vocab.RECOMMENDATIONS)), reason: optText,
  productionEngineerCheck: optText, impact: optional(object({ whoIsHurt: optText, how: optText, likelihood: optText })),
})
const receipt = object({
  id: text, label: optText, command: text, setup: optText, probeFiles: optStrings, probeSha256: optStrings,
  exitCode: optNum, sha: optText, excerpt: optText, log: text, logSha256: optText, durationMs: optNum,
})
const receipts = object({ receipts: array(receipt) })
const example = tagged(vocab.BRIEF_EXAMPLE_KINDS, {
  specimen: { specimenId: text, scenarioId: optText },
  screens: { beforeScreenId: text, afterScreenId: text },
  receipts: { baseReceiptId: text, headReceiptId: text },
})
const hunkFields = object({
  id: text, title: text, anchor: text, language: optText, code: optText, diff: optText,
  annotations: optional(array(object({ line: num, kind: oneOf(vocab.ANNOTATION_KINDS), text }))),
  structuralTags: optional(array(tag)), structuralSpans: optional(array(span)),
})
const hunk: Schema<CodeHunk> = (v, p, issue) => {
  const fields = hunkFields(v, p, issue)
  if (!fields) return
  const { code, diff, ...rest } = fields
  if (code !== undefined && diff === undefined) return { ...rest, code }
  if (diff !== undefined && code === undefined) return { ...rest, diff }
  return invalid(issue, p + " needs exactly one of code or diff")
}
const core = object({
  meta: object({
    repository: text, pullRequest: num, title: text, base: text, head: text, ...counts, pullRequestUrl: optText,
    verdict: object({ status: oneOf(vocab.VERDICT_STATUSES), title: text }),
    stackContext: optional(object({
      stackName: optText, position: num, total: num, items: array(object({ prNumber: num, title: text, role: optText, url: optText })),
    })),
    structuralSummary: optional(breakdown),
  }),
  ownerContext: optional(object({ deploy: text, audience: text, rules: optStrings })),
  brief: object({ context: text, problem: text, change: text, example }),
  findings: array(finding), unchecked: optStrings, history: optText, hunks: optional(array(hunk)),
  subsystems: array(object({ id: text, label: text, summary: text, ...counts, skim: optBool, structuralBreakdown: optional(breakdown) })),
})

const architecture = object({
  layers: array(object({ id: text, label: text, y: optNum })),
  nodes: array(object({
    id: text, label: text, subtitle: optText, layer: text, status, fileCount: optional(count), additions: optional(count), deletions: optional(count),
    beforeSummary: optional(nullableText), afterSummary: optional(nullableText), dataCrossing: optText, anchors: optStrings, position,
  })),
  edges: array(object({
    id: text, source: text, target: text, label: text, status, beforeNote: optional(nullableText), afterNote: optional(nullableText), specimenId: optText,
  })),
  layout: optional(object({ nodeWidth: num, nodeHeight: num })), totals: optional(object(counts)), sourceProjection: optText,
})
const fileTree: Schema<FileTreeNode> = object({
  path: text, kind: text, summary: text, ...counts, status: optText, oldPath: optional(nullableText), directCounts: optional(object(counts)),
  children: array((v, p, issue) => fileTree(v, p, issue)),
  structuralTags: optional(array(tag)), structuralBreakdown: optional(breakdown), semJiffSupported: optBool,
})
const journeys = object({
  journeys: array(object({ id: text, title: text, actors: optStrings, summary: optText, screenIds: strings })),
  screens: array(object({
    id: text, journeyId: text, title: text, actor: optText, route: optional(nullableText), scenario: optional(nullableText),
    caption: text, assetFile: text, assetSha256: optText, asset2xFile: optional(nullableText), asset2xSha256: optText,
    provenance: optText, sourceComponents: optStrings,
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
const viewFields = tagged(vocab.SPECIMEN_VIEW_KINDS, {
  compare: { before: json, after: json, beforeLabel: optText, afterLabel: optText },
  http: { request: message, response: message },
  table: {
    columns: strings, rows: array(object({ change: oneOf(vocab.TABLE_ROW_CHANGES), cells: record(json), changedColumns: optStrings })), table: optText,
  },
  json: { value: json, label: optText },
})
const view: Schema<SpecimenView> = (v, p, issue) => {
  const fields = viewFields(v, p, issue)
  if (fields?.kind !== "table") return fields
  if (fields.table === undefined) return invalid(issue, p + ".table must be a string")
  return { ...fields, table: fields.table }
}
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

const nodeLinks = record((v, p, issue) => (typeof v === "string" && parseRef(v)) || invalid(issue, `${p}: ${JSON.stringify(v)} is not a ref.`))
const block = tagged(vocab.WALKTHROUGH_BLOCK_KINDS, {
  prose: { text },
  analogy: { title: optText, text },
  callout: { title: text, text },
  specimen: { specimenId: text, scenarioId: optText, caption: optText },
  payload: { title: text, view, caption: optText },
  table: { columns: strings, rows: array(strings), caption: optText },
  visual: { slot: text, caption: text, heightHint: optNum },
  diagram: {
    source: text, title: optText, caption: optText,
    nodeLinks: optional((v, p, issue) => isObject(v) ? nodeLinks(v, p, issue) : invalid(issue, p + ' must map a node id to a ref, e.g. { "B": "hunk:api-handler#12" }')),
  },
})
const check = object({
  id: text, kind: oneOf(vocab.MODEL_CHECK_KINDS), title: optText, prompt: text, reveal: text, evidence,
  choices: optional(array(object({ id: text, label: text, correct: optBool, feedback: optText }))),
})
const tradeoffFields = object({
  id: text, kind: oneOf(vocab.TRADEOFF_KINDS), title: text, whatWeDid: text, standardOrWhy: text, impact: text, howToVerify: optText, evidence,
})
const tradeoff: Schema<Tradeoff> = (v, p, issue) => {
  const fields = tradeoffFields(v, p, issue)
  if (!fields) return
  const { kind, howToVerify, ...rest } = fields
  if (kind !== "unverified") return { ...rest, kind, howToVerify }
  if (!howToVerify?.trim()) return invalid(issue, p + " is unverified, so it needs howToVerify: the concrete check that would settle it")
  return { ...rest, kind, howToVerify }
}
const sectionFields = object({
  id: text, kind: oneOf(vocab.WALKTHROUGH_KINDS), title: text, lead: optText,
  blocks: optional(array(block)), checks: optional(array(check)), tradeoffs: optional(array(tradeoff)),
})
const section: Schema<WalkthroughSection> = (v, p, issue) => {
  const fields = sectionFields(v, p, issue)
  if (!fields) return
  const { kind, tradeoffs, ...rest } = fields
  if (kind === "tradeoffs") {
    if (!tradeoffs) return invalid(issue, p + " is a tradeoffs section with no tradeoffs")
    return { ...rest, kind, tradeoffs }
  }
  if (tradeoffs) return invalid(issue, p + " holds tradeoffs, which only a tradeoffs section may")
  return { ...rest, kind }
}
const walkthrough = object({
  sections: array(section), conceptMap: optional(array(object({ id: text, name: text, summary: text, sectionId: optText }))),
})

const packet = object({
  core, receipts: optional(receipts), architecture: optional(architecture), specimens: optional(specimens),
  fileTree: optional(fileTree), journeys: optional(journeys), databaseSchema: optional(databaseSchema),
  walkthrough: optional(walkthrough), structural: optional(structural),
})
export type PacketData = Infer<typeof packet>
export type PacketFinding = Infer<typeof finding>
export type PacketReceipt = Infer<typeof receipt>

export function parsePacket(value: unknown, issue: Issue): PacketData | undefined {
  return packet(value, "", (message) => issue(message.replace(/^(core|specimens)\./, "")))
}

/** Narrow only once the severity-specific fields are present. Verify still checks the prose of incomplete findings. */
export function completeFinding(finding: PacketFinding, i: number, issue: Issue): finding is Finding {
  const { id, severity, impact, productionEngineerCheck, recommendation, reason, proof } = finding
  let valid = true
  const fail = (message: string) => {
    valid = false
    issue(`findings[${i}]: ${message}`)
  }
  if (!proof) fail(`finding ${id} has no proof`)
  if (severity === "confirmed") {
    const asks = (["recommendation", "reason", "impact", "productionEngineerCheck"] as const).filter((key) => finding[key] !== undefined)
    if (asks.length) fail(`finding ${id} is confirmed, so it holds and asks for nothing; delete ${asks.join(", ")}, or make it a concern`)
  } else if (!recommendation || !reason?.trim()) {
    fail(`finding ${id} needs a recommendation (fix-now, known-limit or drop) and a one-line reason`)
  }
  if (severity === "blocker") {
    const missing = (["whoIsHurt", "how", "likelihood"] as const).filter((key) => !impact?.[key]?.trim()).map((key) => "impact." + key)
    if (!productionEngineerCheck?.trim()) missing.push("productionEngineerCheck")
    if (missing.length) fail(`blocker ${id} does not earn its severity: state ${missing.join(", ")}`)
    if (recommendation && recommendation !== "fix-now") fail(`blocker ${id} is recommended "${recommendation}"; a blocker is fixed now, or it is a concern`)
  }
  if (severity === "concern") {
    const blockerOnly = (["impact", "productionEngineerCheck"] as const).filter((key) => finding[key] !== undefined)
    if (blockerOnly.length) fail(`finding ${id} is a concern with ${blockerOnly.join(" and ")}, which only a blocker states; make it a blocker, or delete them`)
  }
  return valid
}

export function completeReceipt(receipt: PacketReceipt, i: number, issue: Issue): receipt is Receipt {
  const at = `receipts[${i}]: receipt ${receipt.id}`
  const errors = []
  if (!Number.isInteger(receipt.exitCode)) errors.push(" has no integer exitCode")
  if (receipt.durationMs === undefined || !Number.isInteger(receipt.durationMs) || receipt.durationMs < 0) errors.push(" has no durationMs")
  if (receipt.sha === undefined) errors.push(' ran at "", which is neither meta.base nor meta.head')
  if (receipt.logSha256 === undefined) errors.push(" has no logSha256")
  if (receipt.excerpt === undefined) errors.push(" has no excerpt")
  for (const error of errors) issue(at + error)
  return !errors.length
}
