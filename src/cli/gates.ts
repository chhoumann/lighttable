import { createHash } from "node:crypto"
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs"
import path from "node:path"
import type { PacketData } from "../schema/packet"
import type { AuthoredCodeHunk, DataSpecimenItem, DecisionItem, JourneyScreen, OpenQuestion, PacketTraceFlow, Proof, Receipt, TraceExcerpt, ViewRef } from "../types/review"
import { matchesCommit, tryParseAnchor } from "../kit/code/anchors"
import { failed, locate, readLines, scopeOf } from "../kit/code/lines"
import { countOf } from "../kit/count"
import { PACKET_DATA_FILES } from "../kit/packet"
import { narrativeJourneys, narrativeRefs, tokenize, type Narrative } from "../kit/narrative/inline"
import { filled, list, type Report } from "./check"

export interface ReviewData extends PacketData {
  packetDir: string
  visuals: string[]
  /** The file names in the packet's screens/ folder. */
  screenFiles: Set<string>
}

export interface Index {
  hunks: Map<string, AuthoredCodeHunk>
  specimens: Map<string, DataSpecimenItem>
  screens: Map<string, JourneyScreen>
  receipts: Map<string, Receipt>
  traces: Map<string, TraceExcerpt>
  primers: Set<string>
  decisions: Map<string, DecisionItem>
  questions: Map<string, OpenQuestion>
  flows: Map<string, PacketTraceFlow>
  /** The ids a view ref may focus, per architecture tab the packet has. */
  views: Map<string, Set<string>>
  /** The ids of the comparisons in projections/. */
  projections: Set<string>
}

const BRIEF_FIELDS = ["touches", "before", "after", "judgment"] as const
const HTTPS = /^https:\/\/\S+$/
const ID = /^[a-z0-9][a-z0-9-]*$/
const SHA256 = /^[0-9a-f]{64}$/
/**
 * A trace file is an excerpt, not a session log: a few screens of context around one quote is a few KB, and 256 KB
 * holds hundreds of pages of text. A raw agent session log runs to megabytes and ships to every reader of the site.
 */
export const TRACE_MAX_BYTES = 256 * 1024
/** An id a feedback anchor or a step is built from: lowercase letters, digits and dashes. */
export const isSlug = (id: string) => ID.test(id)

/** The ids of the comparisons `lighttable extract` stored in a packet's projections/ folder. */
export function storedProjections(packetDir: string): string[] {
  const dir = path.join(packetDir, "projections")
  return existsSync(dir) ? readdirSync(dir).filter((name) => name.endsWith(".json")).map((name) => name.slice(0, -".json".length)) : []
}

/** The reading flow's parts, as the shared narrative walker reads them. */
export function narrativeOf(review: Pick<ReviewData, "core" | "walkthrough" | "primers" | "decisions">): Narrative {
  return { example: review.core.brief.example, walkthrough: review.walkthrough?.sections, primers: review.primers?.primers, decisions: review.decisions?.decisions, openQuestions: review.core.openQuestions }
}

export function buildIndex(r: Report, review: ReviewData): Index {
  const { core, architecture, fileTree, databaseSchema } = review
  const views = new Map<string, Set<string>>()
  if (architecture?.nodes.length) views.set("system", new Set(architecture.nodes.map((node) => node.id)))
  if (fileTree) views.set("file-tree", new Set())
  if (databaseSchema) views.set("database", new Set([...databaseSchema.tables, ...databaseSchema.relations, ...databaseSchema.migrations].map((item) => item.id)))
  return {
    hunks: r.index(core.hunks, "hunks"),
    specimens: r.index(review.specimens?.specimens, "specimens"),
    screens: r.index(review.journeys?.screens, "journeys.screens"),
    receipts: r.index(review.receipts?.receipts, "receipts"),
    traces: r.index(review.traces?.traces, "traces"),
    primers: new Set(r.index(review.primers?.primers, "primers").keys()),
    decisions: r.index(review.decisions?.decisions, "decisions"),
    questions: r.index(core.openQuestions, "openQuestions"),
    flows: r.index(architecture?.flows, "architecture.flows"),
    views,
    projections: new Set(storedProjections(review.packetDir)),
  }
}

const digest = (bytes: Buffer) => createHash("sha256").update(bytes).digest("hex")

/* Receipts */

/** Every receipt names a command that ran at a pinned SHA, and its log is on disk, matches its digest and holds its excerpt, and its probe snapshots match theirs. */
export function checkReceipts(r: Report, review: ReviewData, index: Index): void {
  const meta = review.core.meta
  for (const [id, receipt] of index.receipts) {
    const at = `receipt ${id}`
    r.require(filled(receipt.command), `${at} names no command`)
    r.require(receipt.sha.length === 40 && (matchesCommit(receipt.sha, meta.head) || matchesCommit(receipt.sha, meta.base)), `${at} ran at "${receipt.sha}", which is neither meta.base nor meta.head`)
    const log = `receipts/${id}.log`
    if (receipt.log !== log) {
      r.fail(`${at}: log must be ${log}`)
      continue
    }
    const file = path.join(review.packetDir, log)
    if (!existsSync(file)) {
      r.fail(`${at}: ${log} does not exist`)
      continue
    }
    const bytes = readFileSync(file)
    r.require(digest(bytes) === receipt.logSha256, `${at}: ${log} does not match its logSha256`)
    r.require(filled(receipt.excerpt) && bytes.toString("utf8").includes(receipt.excerpt), `${at}: excerpt is not in ${log}`)
    const probes = list(receipt.probeFiles)
    const digests = list(receipt.probeSha256)
    r.require(digests.length === probes.length, `${at}: probeSha256 has ${countOf(digests.length, "digest")} for ${countOf(probes.length, "probe snapshot")}`)
    for (const [i, probe] of probes.entries()) {
      const snapshot = path.join(review.packetDir, probe)
      if (!(probe.startsWith("receipts/probes/") && existsSync(snapshot))) {
        r.fail(`${at}: probe snapshot ${probe} does not exist; rerun lighttable prove with --with`)
        continue
      }
      if (digests[i] !== undefined) r.require(digests[i] === digest(readFileSync(snapshot)), `${at}: probe snapshot ${probe} does not match its probeSha256; rerun lighttable prove with --with`)
    }
  }
}

/* Trace excerpts */

/** Each excerpt is a small file under traces/, named for its id, that matches its digest and holds its quote verbatim; no file there goes unlisted. */
export function checkTraces(r: Report, review: ReviewData, index: Index): number {
  const listed = new Set<string>()
  for (const [id, trace] of index.traces) {
    const at = `trace ${id}`
    r.require(ID.test(id), `${at}: an id is lowercase letters, digits and dashes`)
    r.require(filled(trace.title), `${at} has no title`)
    r.require(trace.timestamp === undefined || !Number.isNaN(Date.parse(trace.timestamp)), `${at}: timestamp "${trace.timestamp}" is not an ISO 8601 time`)
    const expected = new RegExp(`^traces/${id.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\.[a-z0-9]+$`)
    if (!expected.test(trace.file)) {
      r.fail(`${at}: file must be traces/${id}.<ext>, as lighttable trace writes it`)
      continue
    }
    listed.add(trace.file)
    const file = path.join(review.packetDir, trace.file)
    if (!existsSync(file)) {
      r.fail(`${at}: ${trace.file} does not exist`)
      continue
    }
    const size = statSync(file).size
    if (size > TRACE_MAX_BYTES) {
      r.fail(`${at}: ${trace.file} is ${Math.ceil(size / 1024)} KB, over the ${TRACE_MAX_BYTES / 1024} KB a trace excerpt may take; keep only the lines around the excerpt`)
      continue
    }
    const bytes = readFileSync(file)
    r.require(SHA256.test(trace.sha256) && digest(bytes) === trace.sha256, `${at}: ${trace.file} does not match its sha256; rerun lighttable trace`)
    r.require(filled(trace.excerpt) && bytes.toString("utf8").includes(trace.excerpt), `${at}: excerpt is not in ${trace.file}`)
  }
  const dir = path.join(review.packetDir, "traces")
  for (const name of existsSync(dir) ? readdirSync(dir) : []) {
    r.require(listed.has(`traces/${name}`), `traces/${name} is in no ${PACKET_DATA_FILES.traces} entry; add it with lighttable trace, or delete it`)
  }
  return index.traces.size
}

/* The change brief */

export function checkBrief(r: Report, review: ReviewData, index: Index): void {
  const { brief, meta } = review.core
  for (const key of BRIEF_FIELDS) r.require(filled(brief[key]), `brief.${key} is empty`)
  const example = brief.example
  const points = (id: string, target: ReadonlyMap<string, unknown>) => r.require(target.has(id), `brief.example points at "${id}", which does not exist`)
  // A story's prose and evidence are part of the reading flow, so the narrative gates and checkRefs read them.
  if (example.kind === "story") {
    const missing = (["setup", "before", "after"] as const).filter((key) => !filled(example[key]))
    r.require(missing.length === 0, `brief.example is a story with no ${missing.join(", ")}; write who is involved, what happened before, and what happens now`)
    r.require(example.title === undefined || filled(example.title), "brief.example has an empty title")
  } else if (example.kind === "specimen") {
    points(example.specimenId, index.specimens)
    const specimen = index.specimens.get(example.specimenId)
    if (specimen && example.scenarioId !== undefined) {
      r.require(specimen.scenarios.some((scenario) => scenario.id === example.scenarioId), `brief.example points at scenario "${example.scenarioId}", which specimen ${example.specimenId} does not have`)
    }
  } else if (example.kind === "screens") {
    points(example.beforeScreenId, index.screens)
    points(example.afterScreenId, index.screens)
  } else {
    points(example.baseReceiptId, index.receipts)
    points(example.headReceiptId, index.receipts)
    const ranAt = (id: string, sha: string, side: string) => {
      const receipt = index.receipts.get(id)
      if (receipt) r.require(matchesCommit(receipt.sha, sha), `brief.example ${side} receipt ${id} did not run at meta.${side}`)
    }
    ranAt(example.baseReceiptId, meta.base, "base")
    ranAt(example.headReceiptId, meta.head, "head")
  }
  r.require(review.core.unchecked === undefined || review.core.unchecked.every(filled), "unchecked must list non-empty facts")
}

/* Open questions, decisions and primers */

function checkProof(r: Report, proof: Proof, at: string, index: Index, head: string): void {
  if (proof.kind === "executed") r.require(index.receipts.has(proof.receiptId), `${at} cites receipt "${proof.receiptId}", which ${PACKET_DATA_FILES.receipts} does not have`)
  else if (proof.kind === "static-witness") r.require(tryParseAnchor(proof.anchor) && filled(proof.quote), `${at}: a static witness needs a <sha>:<path>:<start>-<end> anchor and a quote`)
  else if (proof.kind === "ci-check") {
    r.require(filled(proof.name) && HTTPS.test(proof.url), `${at}: a CI check needs a name, an https url and a conclusion of success or failure`)
    r.require(matchesCommit(proof.headSha, head), `${at}: CI ran at ${proof.headSha}, not the pinned head`)
  } else if (proof.kind === "doc-citation") r.require(HTTPS.test(proof.url) && filled(proof.quote), `${at}: a doc citation needs an https url and a quote`)
}

/** A judgment call's options: two or more, each with a label and a summary, at most one recommended, and its media on disk. */
function checkOptions(r: Report, review: ReviewData, decision: DecisionItem, at: string): void {
  const options = decision.options ?? []
  if (decision.kind !== "judgment") return r.fail(`${at} is a routine call, which offers the reviewer no choice; move its options to a judgment call`)
  r.require(options.length >= 2, `${at} offers ${countOf(options.length, "option")}; offer two or more, or none`)
  r.index(options, `${at} options`)
  const recommended = options.filter((option) => option.recommended).map((option) => option.id)
  if (decision.alternatives?.length) r.fail(`${at} already lists options; drop alternatives`)
  if (recommended.length && filled(decision.recommendation)) r.fail(`${at} already marks a recommended option; drop recommendation`)
  r.require(recommended.length <= 1, `${at} recommends ${recommended.join(" and ")}; recommend one option at most`)
  for (const option of options) {
    const where = `${at} option ${option.id}`
    r.require(ID.test(option.id), `${where}: an id is lowercase letters, digits and dashes`)
    r.require(filled(option.label) && filled(option.summary), `${where} needs a label and a summary`)
    r.require([...list(option.pros), ...list(option.cons)].every(filled), `${where} lists an empty pro or con`)
    if (option.media) {
      const { src, alt } = option.media
      r.require(filled(alt), `${where} media needs alt text that says what it shows`)
      r.require(/^[\w.-]+\.(?:webp|png|jpe?g|avif|gif|svg|mp4|webm)$/i.test(src) && review.screenFiles.has(src), `${where} shows screens/${src}, which does not exist`)
    }
  }
}

/** Ids a feedback anchor is built from stay lowercase letters, digits and dashes, so every `data-lt-anchor` drops into a selector as it is. */
export function checkAnchorIds(r: Report, review: ReviewData): void {
  const ids: [string, { id: string }[] | undefined][] = [
    ["primer", review.primers?.primers],
    ["decision", review.decisions?.decisions],
    ["open question", review.core.openQuestions],
    ["walkthrough section", review.walkthrough?.sections],
    ["screen", review.journeys?.screens],
    ["architecture node", review.architecture?.nodes],
  ]
  for (const [kind, items] of ids) for (const { id } of list(items)) r.require(ID.test(id), `${kind} ${id}: an id is lowercase letters, digits and dashes`)
}

export function checkClaims(r: Report, review: ReviewData, index: Index): void {
  const head = review.core.meta.head
  for (const [id, question] of index.questions) {
    const at = `open question ${id}`
    r.require(filled(question.title) && filled(question.summary), `${at} needs a title and a summary`)
    r.require(question.question === undefined || filled(question.question), `${at} has an empty question`)
    if (question.proof) checkProof(r, question.proof, at, index, head)
  }
  for (const [id, decision] of index.decisions) {
    const at = `decision ${id}`
    const missing = (["title", "summary", "choice", "why"] as const).filter((key) => !filled(decision[key]))
    r.require(missing.length === 0, `${at} needs ${missing.join(", ")}`)
    r.require(decision.evidence.length > 0, `${at} cites no evidence; point at the code, a run or a trace excerpt that shows the choice`)
    r.require(list(decision.alternatives).every(filled), `${at} lists an empty alternative`)
    r.require(decision.kind === "judgment" || decision.checks === undefined, `${at} is a routine call; drop its model check`)
    if (decision.options) checkOptions(r, review, decision, at)
  }
  for (const primer of list(review.primers?.primers)) {
    const at = `primer ${primer.id}`
    const missing = (["title", "summary", "explanation", "whyItMatters"] as const).filter((key) => !filled(primer[key]))
    r.require(missing.length === 0, `${at} needs ${missing.join(", ")}`)
    if (primer.scenario) r.require(filled(primer.scenario.setup) && primer.scenario.steps.length > 0 && primer.scenario.steps.every(filled), `${at}: a scenario needs a setup and at least one step`)
  }
}

function checkViewRef(r: Report, ref: ViewRef, index: Index, at: string): void {
  r.require(ref.label === undefined || filled(ref.label), `${at} has an empty label`)
  const exists = (target: { has: (id: string) => boolean }, name: string) => r.require(ref.id !== undefined && target.has(ref.id), `${at} points at ${name} "${ref.id}", which does not exist`)
  if (ref.kind === "hunk") {
    exists(index.hunks, "hunk")
    const hunk = index.hunks.get(ref.id)
    // A cited line resolves the way the drawer opens it; a hunk whose lines do not read already failed on its own.
    const read = hunk && ref.line !== undefined && tryParseAnchor(hunk.anchor) ? readLines(hunk) : null
    const found = read && !failed(read) ? locate(read, { start: ref.line!, end: ref.line! }) : null
    if (found && failed(found)) r.fail(`${at} cites line ${ref.line} of hunk ${ref.id}: ${found.error}`)
  } else if (ref.kind === "specimen") exists(index.specimens, "specimen")
  else if (ref.kind === "screen") exists(index.screens, "screen")
  else if (ref.kind === "receipt") exists(index.receipts, "receipt")
  else if (ref.kind === "trace") exists(index.traces, "trace")
  else if (ref.kind === "primer") exists(index.primers, "primer")
  else if (ref.kind === "decision") exists(index.decisions, "decision")
  else if (ref.kind === "projection") r.require(index.projections.has(ref.id), `${at} points at projection "${ref.id}", but projections/${ref.id}.json does not exist; run lighttable extract`)
  else if (ref.kind === "view") {
    if (!index.views.has(ref.view)) r.fail(`${at} points at the ${ref.view} view, which this packet does not have`)
    else if (ref.id !== undefined) r.require(index.views.get(ref.view)!.has(ref.id), `${at} points at "${ref.id}" in the ${ref.view} view, which does not exist`)
  }
}

/** Every ref the reading flow, the open questions' proofs and the system map's text cite, each checked against what the packet holds. */
export function checkRefs(r: Report, review: ReviewData, index: Index): void {
  for (const { where, ref } of narrativeRefs(narrativeOf(review))) checkViewRef(r, ref, index, where)
  for (const { where, text } of mapTexts(review.architecture)) for (const token of tokenize(text)) if (token.kind === "ref") checkViewRef(r, token.ref, index, where)
  for (const { where, journeyId } of narrativeJourneys(review.walkthrough?.sections)) {
    r.require(list(review.journeys?.journeys).some((journey) => journey.id === journeyId), `${where} draws journey "${journeyId}", which ${PACKET_DATA_FILES.journeys} does not have`)
  }
}

/**
 * The changes a map node opens: one or more diff hunks, each named once, and no edit shown by two of them, so its
 * totals count each changed line once. A hunk that does not exist is named where the node's ref is checked.
 */
export function checkScope(r: Report, ids: readonly string[], where: string, hunks: ReadonlyMap<string, AuthoredCodeHunk>): void {
  r.require(ids.length > 0, `${where} maps no hunks; map the diff hunks the node opens, or leave the node out`)
  const named = new Set<string>()
  const found: AuthoredCodeHunk[] = []
  for (const id of ids) {
    if (named.has(id)) {
      r.fail(`${where} names hunk ${id} twice`)
      continue
    }
    named.add(id)
    const hunk = hunks.get(id)
    if (!hunk) continue
    if (typeof hunk.diff !== "string") r.fail(`${where} maps hunk ${id}, an excerpt; a node opens what changed, so map a diff hunk`)
    else found.push(hunk)
  }
  for (const { at, hunks: [a, b] } of scopeOf(found).overlaps) r.fail(`${where}: hunks ${a} and ${b} both show the edit at ${at}`)
}

/* Prose */

/**
 * Every sentence the system map shows about a node, an edge or a flow, named as verify names it. A reader meets them
 * in tips, the inspector and a running flow, so verify checks their inline citations too.
 */
export function mapTexts(map: PacketData["architecture"]): { where: string; text: string }[] {
  const out: { where: string; text: string }[] = []
  const add = (where: string, text: string | null | undefined) => typeof text === "string" && out.push({ where, text })
  for (const node of list(map?.nodes)) {
    const at = `architecture node ${node.id}`
    add(`${at} beforeSummary`, node.beforeSummary)
    add(`${at} afterSummary`, node.afterSummary)
    add(`${at} owns`, node.owns)
    for (const [i, text] of list(node.invariants).entries()) add(`${at} invariants[${i}]`, text)
  }
  for (const edge of list(map?.edges)) for (const key of ["why", "dataFlow", "beforeNote", "afterNote"] as const) add(`architecture edge ${edge.id} ${key}`, edge[key])
  for (const flow of list(map?.flows)) {
    const at = `architecture flow ${flow.id}`
    add(`${at} title`, flow.title)
    add(`${at} summary`, flow.summary)
    for (const [i, step] of flow.steps.entries()) for (const key of ["label", "data"] as const) add(`${at} step ${i + 1} ${key}`, step[key])
  }
  return out
}

/* Against the target repo */

export function staticWitnesses(core: PacketData["core"]): { id: string; anchor: string; quote: string }[] {
  return list(core.openQuestions).flatMap(({ id, proof }) => (proof?.kind === "static-witness" && tryParseAnchor(proof.anchor) && filled(proof.quote) ? [{ id, anchor: proof.anchor, quote: proof.quote }] : []))
}
