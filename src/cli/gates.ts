import { createHash } from "node:crypto"
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs"
import path from "node:path"
import { BRIEF_WORDS, BUDGET_SECONDS, countWords, readingSeconds, TITLE_CHARS, wordBudget } from "../types/budgets"
import type { PacketData } from "../schema/packet"
import type { AuthoredCodeHunk, DataSpecimenItem, DecisionItem, JourneyScreen, OpenQuestion, PacketTraceFlow, Proof, Receipt, TraceExcerpt, ViewRef } from "../types/review"
import { anchorOverlaps, matchesCommit, tryParseAnchor } from "../kit/code/anchors"
import { failed, locate, readLines, scopeOf } from "../kit/code/lines"
import { countOf } from "../kit/count"
import { PACKET_DATA_FILES } from "../kit/packet"
import { narrativeJourneys, narrativeRefs, narrativeTexts, narrativeVisuals, plainText, proseOf, tokenize, type Narrative, type NarrativeText } from "../kit/narrative/inline"
import { filled, list, type Report } from "./check"

/*
  The gates that make a packet a review instead of a form: a plain-words
  change brief with one real example, open questions that rest on a proof
  when they claim one, decisions that each point at what shows them,
  receipts and trace excerpts that match their files, prose that states
  what is true, a Brief page inside its time budget, no view that
  nothing shows, and evidence the reading flow cites. The walkthrough and rich-text
  checks are in narrative.ts.
*/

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
/** Words that turn a claim into a guess. */
const HEDGE = /\b(could|might|may|potentially|possibly|presumably|probably|perhaps|likely|appears? to|seems? to|in theory|should work)\b/i
/** Behavior only running the code can show. */
const RUNTIME = /\b(crash(?:es|ed|ing)?|races?|racing|deadlocks?|hangs?|hanging|leaks?|leaking|OOM|out of memory|time(?:s|d)? out|timeouts?|slow(?:er|ly|s)?|under load|in production)\b/i
/** A question that asks nothing. */
const FILLER = /\b(no issues?|nothing to report|none found|n\/a|as expected|looks good|works as intended)\b/i
/** Internal claim codes such as T01, R01, H1, C1. */
export const CODE = /\b[A-Z]\d{1,2}\b/
/** Process tallies such as "124/124 captures" or "10,000 contrast checks". */
export const TALLY = /\b\d[\d,]*\s*\/\s*\d[\d,]*\s+[a-z]+|\b\d[\d,]*\s+(?:captures?|screenshots?|contrast checks?)\b/i
/**
 * Code symbols a reader with no context cannot read: a code span, a call, a snake_case or dotted identifier, a file
 * name and an absolute path. Capitalized names and acronyms (SQLite, OAuth, HTTP 404) are words, not symbols.
 */
const SYMBOLS = [
  /`[^`]+`/,
  /\b[A-Za-z_$][\w$]*\(\)/,
  /\b[A-Za-z][A-Za-z0-9]*_[A-Za-z0-9_]+\b/,
  /\b[a-z_$][\w$]*\.[a-z_$][\w$]+\b/,
  /\b[a-z0-9_][\w-]*\.(?:js|jsx|ts|tsx|mjs|cjs|json|sql|py|rb|go|rs|java|kt|swift|css|html|md|ya?ml|toml|prisma)\b/,
  /(?:^|\s)\/[\w:.-]+\/[\w/:.-]*/,
]
const CAMEL = /\b[a-z]+[A-Z][A-Za-z0-9]*\b/g
const TAB_FILES: Record<string, string> = {
  system: PACKET_DATA_FILES.architecture,
  "file-tree": PACKET_DATA_FILES.fileTree,
  database: PACKET_DATA_FILES.databaseSchema,
}
/** Diff paths that change stored data, so the packet must show the schema. */
const SCHEMA_PATH = /(?:^|\/)migrations?\/|\.sql$|(?:^|\/)schema\.prisma$|(?:^|\/)drizzle\//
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
 * in tips, the inspector and a running flow, so they answer to the reading flow's own prose and citation gates.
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

interface ProseField {
  /** How a failure names the field, e.g. `open question key-default summary`. */
  where: string
  /** The text as written. */
  raw: string
  /** The words a reader sees. */
  text: string
  hedge?: boolean
  runtime?: boolean
  filler?: boolean
  /**
   * Where code symbols fail. `plain` text shows as typed (the brief, titles and labels), so any symbol fails there, a
   * code span included. `teaching` prose renders rich text: an author may name a real term or flag as `code`, and only
   * a symbol outside a code span fails.
   */
  symbols?: "plain" | "teaching"
  /** Rich text the narrative gates already read for internal codes and tallies. */
  narrative?: boolean
}

/** Every plain-words string a reviewer reads to judge, each with the lints it answers to. */
function plainFields(review: ReviewData): ProseField[] {
  const { core } = review
  const fields: ProseField[] = []
  const add = (where: string, text: unknown, lints: Omit<ProseField, "where" | "raw" | "text">) => {
    if (typeof text === "string") fields.push({ where, raw: text, text: plainText(text), ...lints })
  }
  for (const key of BRIEF_FIELDS) add(`brief.${key}`, core.brief[key], { hedge: true, symbols: "plain" })
  const example = core.brief.example
  if (example.kind === "story") {
    add("brief.example title", example.title, { hedge: true, symbols: "plain" })
    for (const key of ["setup", "before", "after"] as const) add(`brief.example ${key}`, example[key], { hedge: true, symbols: "teaching", narrative: true })
  }
  for (const [i, line] of list(core.unchecked).entries()) add(`unchecked[${i}]`, line, { hedge: true })
  for (const question of list(core.openQuestions)) {
    const runtime = question.proof?.kind === "static-witness"
    add(`open question ${question.id} title`, question.title, { hedge: true, runtime, filler: true, symbols: "plain" })
    add(`open question ${question.id} summary`, question.summary, { hedge: true, runtime, filler: true, narrative: true })
  }
  for (const decision of list(review.decisions?.decisions)) {
    add(`decision ${decision.id} title`, decision.title, { hedge: true, symbols: "plain" })
    add(`decision ${decision.id} summary`, decision.summary, { hedge: true, symbols: "teaching", narrative: true })
    add(`decision ${decision.id} choice`, decision.choice, { hedge: true, narrative: true })
    for (const option of list(decision.options)) {
      const at = `decision ${decision.id} option ${option.id}`
      add(`${at} label`, option.label, { hedge: true, symbols: "plain" })
      add(`${at} summary`, option.summary, { hedge: true, symbols: "teaching", narrative: true })
      for (const [i, text] of [...list(option.pros), ...list(option.cons)].entries()) add(`${at} trade-off ${i + 1}`, text, { hedge: true, narrative: true })
    }
  }
  for (const primer of list(review.primers?.primers)) {
    add(`primer ${primer.id} title`, primer.title, { hedge: true, symbols: "plain" })
    add(`primer ${primer.id} summary`, primer.summary, { hedge: true, symbols: "teaching", narrative: true })
  }
  for (const trace of list(review.traces?.traces)) add(`trace ${trace.id} title`, trace.title, { symbols: "plain" })
  for (const section of list(review.walkthrough?.sections)) {
    for (const [j, block] of section.blocks.entries()) {
      if (block.kind !== "codepath") continue
      const at = `walkthrough section ${section.id} blocks[${j}]`
      add(`${at}.title`, block.title, { hedge: true, symbols: "plain", narrative: true })
      for (const step of block.steps) add(`${at} step ${step.id} label`, step.label, { hedge: true, symbols: "plain", narrative: true })
    }
  }
  for (const { where, text } of mapTexts(review.architecture)) add(where, text, { hedge: true, narrative: true })
  // A note that links evidence states a reason the reader can check, so it reads as a claim.
  for (const hunk of list(review.core.hunks)) {
    for (const note of list(hunk.annotations)) {
      if (note.traceId || note.receiptId || note.decisionId) add(`hunk ${hunk.id} note on line ${note.line}`, note.text, { hedge: true })
    }
  }
  return fields
}

/** The first code symbol a reader would meet in `text`, or null. */
function firstSymbol(text: string, codeWords: ReadonlySet<string>): string | null {
  for (const pattern of SYMBOLS) {
    const match = pattern.exec(text)
    if (match) return match[0].trim()
  }
  return text.match(CAMEL)?.find((word) => codeWords.has(word)) ?? null
}

export function checkProse(r: Report, review: ReviewData): void {
  const example = review.core.brief.example
  const codeWords = new Set<string>()
  for (const hunk of list(review.core.hunks)) for (const text of [hunk.code, hunk.diff, hunk.anchor]) if (typeof text === "string") for (const word of text.match(CAMEL) ?? []) codeWords.add(word)
  for (const field of plainFields(review)) {
    const { where, text } = field
    const hedge = field.hedge && HEDGE.exec(text)
    if (hedge) r.fail(`${where} hedges ("${hedge[0]}"); prove it, or move it to unchecked as a fact about what was not tested`)
    const runtime = field.runtime && RUNTIME.exec(text)
    if (runtime) r.fail(`${where} claims runtime behavior ("${runtime[0]}") on a static witness; run it with lighttable prove`)
    const filler = field.filler && FILLER.exec(text)
    if (filler) r.fail(`${where} reports nothing ("${filler[0]}"); delete the question`)
    const code = !field.narrative && CODE.exec(text)
    if (code) r.fail(`${where} names an internal code ("${code[0]}"); say what it is in words`)
    const tally = !field.narrative && TALLY.exec(text)
    if (tally) r.fail(`${where} holds a process tally ("${tally[0]}"); counts belong in a receipt`)
    const symbol = field.symbols && firstSymbol(field.symbols === "plain" ? field.raw : proseOf(field.raw), codeWords)
    if (symbol) {
      const fix = field.symbols === "plain" ? "use plain words, and keep symbols for the detail" : "use plain words, or name the real term as `code` where you introduce it"
      r.fail(`${where} names a code symbol ("${symbol}"); ${fix}`)
    }
  }
  const titles = [
    ...(example.kind === "story" && example.title !== undefined ? [["brief.example", example.title] as const] : []),
    ...list(review.core.openQuestions).map((item) => [`open question ${item.id}`, item.title] as const),
    ...list(review.decisions?.decisions).map((item) => [`decision ${item.id}`, item.title] as const),
    ...list(review.primers?.primers).map((item) => [`primer ${item.id}`, item.title] as const),
  ]
  for (const [where, title] of titles) {
    if (typeof title === "string" && title.length > TITLE_CHARS) r.fail(`${where} title is ${title.length} of ${TITLE_CHARS} characters; cut ${title.length - TITLE_CHARS}`)
  }
}

/* Budgets */

/** Keys whose strings are identifiers, verbatim source or data, not prose a reader reads. */
const NOT_PROSE = new Set([
  "id", "anchor", "anchors", "code", "diff", "language", "kind", "status", "tone", "layer", "source", "target", "path", "paths", "oldPath", "url",
  "assetFile", "asset2xFile", "assetSha256", "asset2xSha256", "mediaKind", "type", "beforeType", "name", "columns", "view", "example", "beforeRow", "afterRow",
  "references", "fromTable", "fromColumn", "toTable", "toColumn", "journeyId", "structuralTags", "structuralSpans",
  "structuralBreakdown", "tag", "route", "lockLevel", "lockRisk", "cardinality", "door", "constraintName", "defaultValue", "onDeleteBefore",
  "onDeleteAfter", "timing", "position", "layout", "directCounts", "provenance", "engine", "group", "keyTypes",
])

function proseWords(value: unknown, key = ""): number {
  if (NOT_PROSE.has(key) || /Ids?$/.test(key) || /^touched/.test(key)) return 0
  if (typeof value === "string") return /[a-z]/i.test(value) ? countWords(value) : 0
  if (Array.isArray(value)) return value.reduce((sum: number, item) => sum + proseWords(item, key), 0)
  if (value && typeof value === "object") return Object.entries(value).reduce((sum, [k, item]) => sum + proseWords(item, k), 0)
  return 0
}

const minutes = (words: number) => (readingSeconds(words) / 60).toFixed(1)

const tally = (parts: readonly (readonly [string, number])[]) => parts.map(([name, words]) => `${name} ${words}`).join(" + ")

function checkLimit(r: Report, where: string, count: number, seconds: number): void {
  const budget = wordBudget(seconds)
  if (count > budget) r.fail(`${where} is ${count} of ${budget} words (${seconds} s); cut ${count - budget}`)
}

// Eight consecutive words catch repeated claims while allowing short shared terms.
const REPEATED_WORDS = 8
type BudgetText = Omit<NarrativeText, "part" | "owner">

function checkRestatements(r: Report, shown: BudgetText[]): void {
  const seen = new Map<string, BudgetText>()
  for (const field of shown) {
    const words = proseOf(field.text).toLowerCase().replace(/[^\p{L}\p{M}\p{N}\s]/gu, "").match(/\S+/g) ?? []
    // Report only the first match per string, but index the rest for later strings.
    let reported = false
    for (let i = 0; i + REPEATED_WORDS <= words.length; i++) {
      const run = words.slice(i, i + REPEATED_WORDS).join(" ")
      const first = seen.get(run)
      if (!first) seen.set(run, field)
      else if (!reported && first !== field && !(field.choiceGroup && field.choiceGroup === first.choiceGroup)) {
        r.fail(`${field.where} repeats "${run}" from ${first.where}; say it once`)
        reported = true
      }
    }
  }
}

const OWNER_LIMITS = {
  primer: ["primer", BUDGET_SECONDS.card],
  walkthrough: ["walkthrough section", BUDGET_SECONDS.section],
  decision: ["decision", BUDGET_SECONDS.card],
  question: ["open question", BUDGET_SECONDS.question],
} as const

export function checkBudget(r: Report, review: ReviewData, index: Index): string {
  const { core } = review
  const shown: BudgetText[] = []
  const measure = (field: BudgetText) => {
    const count = countWords(field.plain ? field.text : plainText(field.text))
    checkLimit(r, field.where, count, field.lead ? BUDGET_SECONDS.lead : BUDGET_SECONDS.paragraph)
    if (field.hidden) return 0
    shown.push(field)
    return count
  }

  const briefParts = BRIEF_FIELDS.map((key) => [key, measure({ where: `brief.${key}`, text: core.brief[key], plain: true })] as const)
  const brief = briefParts.reduce((sum, [, count]) => sum + count, 0)
  if (brief > BRIEF_WORDS) r.fail(`brief is ${brief} of ${BRIEF_WORDS} words: ${tally(briefParts)}; cut ${brief - BRIEF_WORDS}; aim for one sentence per field`)

  const { example, ...rest } = narrativeOf(review)
  const exampleWords = narrativeTexts({ example }, index).reduce((sum, field) => sum + measure(field), 0)
  const unchecked = list(core.unchecked).reduce((sum, text, i) => sum + measure({ where: `unchecked[${i}]`, text, plain: true }), 0)
  const parts = { example: exampleWords, primer: 0, walkthrough: 0, decision: 0, question: 0 }
  const owners = new Map<string, { count: number; seconds: number }>()
  for (const field of narrativeTexts(rest, index)) {
    const { part, owner } = field
    const count = measure(field)
    parts[part] += count
    if (part === "example" || field.hidden) continue
    const [name, seconds] = OWNER_LIMITS[part]
    const key = `${name} ${owner}`
    owners.set(key, { count: (owners.get(key)?.count ?? 0) + count, seconds })
  }
  for (const [where, { count, seconds }] of owners) checkLimit(r, where, count, seconds)
  checkRestatements(r, shown)

  const pageParts = Object.entries({ brief, example: parts.example, unchecked, primers: parts.primer, "how it works": parts.walkthrough, decisions: parts.decision, "open questions": parts.question })
    .filter(([, count]) => count > 0)
  const total = pageParts.reduce((sum, [, count]) => sum + count, 0)
  const budget = wordBudget(BUDGET_SECONDS.page)
  const page = `page ${minutes(total)} of ${minutes(budget)} min (${total} of ${budget} words)`
  if (total > budget) {
    const largest = pageParts.toSorted((a, b) => b[1] - a[1]).slice(0, 3)
    r.fail(`${page}; cut ${total - budget}, starting with the largest parts: ${tally(largest)}`)
  }
  const offPathWords =
    proseWords(review.architecture) +
    proseWords(review.specimens) +
    proseWords(review.fileTree) +
    proseWords(review.journeys) +
    proseWords(review.databaseSchema) +
    proseWords(core.subsystems) +
    proseWords(list(core.hunks).map((hunk) => hunk.annotations))
  return `${page}: ${tally(pageParts)}, off-path ${countOf(offPathWords, "word")}`
}

/* Cited views and evidence */

/** The views the reading flow cites, by kind and id: what the brief's example shows, every ref, what a cited view carries, and what the notes on a cited hunk link. */
function citedViews(review: ReviewData, index: Index) {
  const cited = { hunk: new Set<string>(), specimen: new Set<string>(), screen: new Set<string>(), receipt: new Set<string>(), view: new Set<string>(), trace: new Set<string>() }
  const example = review.core.brief.example
  if (example.kind === "specimen") cited.specimen.add(example.specimenId)
  if (example.kind === "screens") [example.beforeScreenId, example.afterScreenId].forEach((id) => cited.screen.add(id))
  if (example.kind === "receipts") [example.baseReceiptId, example.headReceiptId].forEach((id) => cited.receipt.add(id))
  for (const { ref } of narrativeRefs(narrativeOf(review))) {
    if (ref.kind === "view") cited.view.add(ref.view)
    else if (ref.kind in cited) cited[ref.kind as keyof typeof cited].add(ref.id)
  }
  for (const { journeyId } of narrativeJourneys(review.walkthrough?.sections)) {
    for (const screen of list(review.journeys?.screens)) if (screen.journeyId === journeyId) cited.screen.add(screen.id)
  }
  for (const question of index.questions.values()) {
    const proof = question.proof
    if (proof?.kind === "executed") cited.receipt.add(proof.receiptId)
    if (proof?.kind === "static-witness") {
      const anchor = tryParseAnchor(proof.anchor)
      if (anchor) {
        for (const [id, hunk] of index.hunks) {
          const parsed = tryParseAnchor(hunk.anchor)
          if (parsed && anchorOverlaps(parsed, anchor)) cited.hunk.add(id)
        }
      }
    }
  }
  // A cited view carries what it opens: the database view its migrations' code, the system map its edges' data.
  if (cited.view.has("database")) {
    for (const item of [...list(review.databaseSchema?.tables), ...list(review.databaseSchema?.migrations)]) if (item.hunkId) cited.hunk.add(item.hunkId)
  }
  if (cited.view.has("system")) {
    for (const edge of list(review.architecture?.edges)) if (edge.specimenId) cited.specimen.add(edge.specimenId)
    for (const node of list(review.architecture?.nodes)) for (const id of list(node.hunkIds)) cited.hunk.add(id)
  }
  // A line note's evidence is read only on a hunk the reader reaches, so an orphan note cannot vouch for an orphan trace.
  for (const id of cited.hunk) {
    for (const note of list(index.hunks.get(id)?.annotations)) {
      if (note.traceId) cited.trace.add(note.traceId)
      if (note.receiptId) cited.receipt.add(note.receiptId)
    }
  }
  return cited
}

export interface Cited {
  /** Specimens, screens, visuals and maps, each of which the brief or the reading flow shows. */
  views: number
  /** Code hunks, runs, data examples and trace excerpts: everything the evidence drawer lists. */
  evidence: number
  /** How many of those the brief or the reading flow cites. */
  evidenceCited: number
}

/**
 * Every specimen, screen, visual and map is shown by the brief's example or the reading flow: nothing else opens one,
 * so one nothing shows is dead. The file tree is exempt: the brief's "Where the files went" fold always links it.
 * Code hunks, runs and trace excerpts back the prose, and the evidence drawer lists every one of them, so the flow
 * cites the ones that carry its claims and the rest stay browsable there. Each kind the packet has needs one citation,
 * or nothing in the reading flow rests on it.
 */
export function checkCited(r: Report, review: ReviewData, index: Index): Cited {
  const cited = citedViews(review, index)
  const shown = new Set(narrativeVisuals(review.walkthrough?.sections))
  const unshown = (name: string) => r.fail(`nothing cites ${name}; delete it, or show it from the brief's example, the walkthrough, a primer, a decision or an open question`)
  for (const id of index.specimens.keys()) if (!cited.specimen.has(id)) unshown(`specimen "${id}"`)
  for (const id of index.screens.keys()) if (!cited.screen.has(id)) unshown(`screen "${id}"`)
  for (const id of review.visuals) if (!shown.has(id)) r.fail(`nothing shows visual "${id}"; delete it, or place it in the walkthrough with a visual block`)
  const maps = [...index.views.keys()].filter((tab) => tab !== "file-tree")
  for (const tab of maps) if (!cited.view.has(tab)) unshown(`data/${TAB_FILES[tab]}`)

  const backing = [
    ["hunk", "code hunk", index.hunks, cited.hunk],
    ["receipt", "run", index.receipts, cited.receipt],
    ["trace", "trace excerpt", index.traces, cited.trace],
  ] as const
  for (const [kind, noun, items, citedIds] of backing) {
    const ids = [...items.keys()]
    if (ids.length === 0 || ids.some((id) => citedIds.has(id))) continue
    const which = ids.length === 1 ? `${kind} "${ids[0]}"` : `any of the ${countOf(ids.length, noun)} (${ids.join(", ")})`
    r.fail(`nothing cites ${which}; cite the one that shows a claim from the brief's example, the walkthrough, a primer, a decision or an open question, or delete ${ids.length === 1 ? "it" : "them"}`)
  }
  // Whether each item the evidence drawer lists is cited: code, runs, trace excerpts and data examples.
  const isCited = [...backing.flatMap(([, , items, citedIds]) => [...items.keys()].map((id) => citedIds.has(id))), ...[...index.specimens.keys()].map((id) => cited.specimen.has(id))]
  return {
    views: index.specimens.size + index.screens.size + review.visuals.length + maps.length,
    evidence: isCited.length,
    evidenceCited: isCited.filter(Boolean).length,
  }
}

export function formatCited({ views, evidence, evidenceCited }: Cited): string {
  const shown = `${countOf(views, "specimen, screen, visual and map", "specimens, screens, visuals and maps")} shown by the brief or the reading flow`
  return evidence ? `${shown}; ${evidenceCited} of ${countOf(evidence, "evidence item")} cited, all ${evidence} browsable in the evidence drawer` : shown
}

/* Against the target repo */

export function staticWitnesses(core: PacketData["core"]): { id: string; anchor: string; quote: string }[] {
  return list(core.openQuestions).flatMap(({ id, proof }) => (proof?.kind === "static-witness" && tryParseAnchor(proof.anchor) && filled(proof.quote) ? [{ id, anchor: proof.anchor, quote: proof.quote }] : []))
}

/** A diff that changes migrations or a schema file must show the schema, cited from anywhere in the reading flow. */
export function checkSchemaShown(r: Report, review: ReviewData, index: Index, changedPaths: string[]): void {
  const schemaFile = changedPaths.find((file) => SCHEMA_PATH.test(file))
  if (!schemaFile) return
  r.require(index.views.has("database") && citedViews(review, index).view.has("database"), `the diff changes ${schemaFile}, so data/${PACKET_DATA_FILES.databaseSchema} must exist and the reading flow must show it; add a walkthrough schema block, or cite view:database`)
}
