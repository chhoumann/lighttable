import { createHash } from "node:crypto"
import { existsSync, readdirSync, readFileSync } from "node:fs"
import path from "node:path"
import { BUDGET_SECONDS, countWords, FINDING_TITLE_CHARS, readingSeconds, wordBudget } from "../types/budgets"
import type { PacketData, PacketFinding, PacketReceipt } from "../schema/packet"
import type { CodeHunk, DataSpecimenItem, JourneyScreen, ViewRef } from "../types/review"
import { anchorOverlaps, matchesCommit, tryParseAnchor } from "../kit/code/anchors"
import { countOf } from "../kit/count"
import { PACKET_DATA_FILES } from "../kit/packet"
import { narrativeRefs, narrativeVisuals } from "../kit/narrative/inline"
import { filled, list, type Report } from "./check"

/*
  The gates that make a packet a review instead of a form: a plain-words
  brief with one real example, findings that each rest on a proof, receipts
  that match their logs, prose that states what is true, a reading path
  inside its time budget, and no view that nothing cites. The walkthrough's
  own gates are in walkthrough.ts.
*/

export interface ReviewData extends PacketData {
  packetDir: string
  visuals: string[]
}

export interface Index {
  hunks: Map<string, CodeHunk>
  specimens: Map<string, DataSpecimenItem>
  screens: Map<string, JourneyScreen>
  receipts: Map<string, PacketReceipt>
  /** The ids a view ref may focus, per architecture tab the packet has. */
  views: Map<string, Set<string>>
  /** The ids of the stored comparisons in projections/. */
  projections: Set<string>
}

const BRIEF_FIELDS = ["context", "problem", "change"] as const
const HTTPS = /^https:\/\/\S+$/
/** Words that turn a finding into a guess. */
const HEDGE = /\b(could|might|may|potentially|possibly|presumably|probably|perhaps|likely|appears? to|seems? to|in theory|should work)\b/i
/** Behavior only running the code can show. */
const RUNTIME = /\b(crash(?:es|ed|ing)?|races?|racing|deadlocks?|hangs?|hanging|leaks?|leaking|OOM|out of memory|time(?:s|d)? out|timeouts?|slow(?:er|ly|s)?|under load|in production)\b/i
/** A finding that reports nothing. */
const FILLER = /\b(no issues?|nothing to report|none found|n\/a|as expected|looks good|works as intended)\b/i
/** Internal finding and claim codes such as T01, R01, H1, C1. */
export const CODE = /\b[A-Z]\d{1,2}\b/
/** Process tallies such as "124/124 captures" or "10,000 contrast checks". */
export const TALLY = /\b\d[\d,]*\s*\/\s*\d[\d,]*\s+[a-z]+|\b\d[\d,]*\s+(?:captures?|screenshots?|contrast checks?)\b/i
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

/** The ids of the comparisons `lighttable extract` stored in a packet's projections/ folder. */
export function storedProjections(packetDir: string): string[] {
  const dir = path.join(packetDir, "projections")
  return existsSync(dir) ? readdirSync(dir).filter((name) => name.endsWith(".json")).map((name) => name.slice(0, -".json".length)) : []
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
    views,
    projections: new Set(storedProjections(review.packetDir)),
  }
}

/* Receipts: P2 */

/** Every receipt names a command that ran at a pinned SHA, and its log is on disk, matches its digest and holds its excerpt, and its probe snapshots match theirs. */
export function checkReceipts(r: Report, review: ReviewData, index: Index): void {
  const meta = review.core.meta
  for (const [id, receipt] of index.receipts) {
    const at = `receipt ${id}`
    r.require(filled(receipt.command), `${at} names no command`)
    const sha = receipt.sha
    if (sha !== undefined) r.require(sha.length === 40 && (matchesCommit(sha, meta.head) || matchesCommit(sha, meta.base)), `${at} ran at "${sha}", which is neither meta.base nor meta.head`)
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
    if (receipt.logSha256 !== undefined) r.require(createHash("sha256").update(bytes).digest("hex") === receipt.logSha256, `${at}: ${log} does not match its logSha256`)
    if (receipt.excerpt !== undefined) r.require(filled(receipt.excerpt) && bytes.toString("utf8").includes(receipt.excerpt), `${at}: excerpt is not in ${log}`)
    const probes = list(receipt.probeFiles)
    // Receipts from before 0.4 carry no digests; one that has them must match every snapshot.
    const digests = receipt.probeSha256
    r.require(digests === undefined || digests.length === probes.length, `${at}: probeSha256 has ${countOf(digests?.length ?? 0, "digest")} for ${countOf(probes.length, "probe snapshot")}`)
    for (const [i, probe] of probes.entries()) {
      const snapshot = path.join(review.packetDir, probe)
      if (!(probe.startsWith("receipts/probes/") && existsSync(snapshot))) {
        r.fail(`${at}: probe snapshot ${probe} does not exist; rerun lighttable prove with --with`)
        continue
      }
      if (digests !== undefined) r.require(digests[i] === createHash("sha256").update(readFileSync(snapshot)).digest("hex"), `${at}: probe snapshot ${probe} does not match its probeSha256; rerun lighttable prove with --with`)
    }
  }
}

/* The brief: C1 */

export function checkBrief(r: Report, review: ReviewData, index: Index): void {
  const { brief, meta } = review.core
  r.require(filled(meta.verdict.title), "meta.verdict.title is empty; name the smallest action in one or two sentences")
  for (const key of BRIEF_FIELDS) r.require(filled(brief[key]), `brief.${key} is empty`)
  const example = brief.example
  const points = (id: string, target: ReadonlyMap<string, unknown>) => r.require(target.has(id), `brief.example points at "${id}", which does not exist`)
  if (example.kind === "specimen") {
    points(example.specimenId, index.specimens)
    const specimen = index.specimens.get(example.specimenId)
    if (specimen && example.scenarioId !== undefined) {
      r.require(specimen.scenarios.some((scenario) => scenario.id === example.scenarioId), `brief.example points at scenario "${example.scenarioId}", which specimen ${example.specimenId} does not have`)
    }
  } else if (example.kind === "screens") {
    points(example.beforeScreenId, index.screens)
    points(example.afterScreenId, index.screens)
  } else if (example.kind === "receipts") {
    points(example.baseReceiptId, index.receipts)
    points(example.headReceiptId, index.receipts)
    const ranAt = (id: string, sha: string, side: string) => {
      const receipt = index.receipts.get(id)
      if (receipt?.sha) r.require(matchesCommit(receipt.sha, sha), `brief.example ${side} receipt ${id} did not run at meta.${side}`)
    }
    ranAt(example.baseReceiptId, meta?.base, "base")
    ranAt(example.headReceiptId, meta?.head, "head")
  }
  const owner = review.core.ownerContext
  if (owner !== undefined) {
    r.require(filled(owner?.deploy) && filled(owner?.audience), "ownerContext needs deploy and audience")
    r.require(owner.rules === undefined || owner.rules.every(filled), "ownerContext.rules must list non-empty rules")
  }
  r.require(review.core.unchecked === undefined || review.core.unchecked.every(filled), "unchecked must list non-empty facts")
  r.require(review.core.history === undefined || filled(review.core.history), "history must be a non-empty note")
}

/* Findings: P1, P4-P6, earned severity, decisions, see refs */

export function checkFindings(r: Report, review: ReviewData, index: Index): Map<string, PacketFinding> {
  const { core } = review
  const meta = core.meta
  const findings = r.index(core.findings, "findings")
  for (const [id, finding] of findings) {
    const at = `finding ${id}`
    r.require(filled(finding.title), `${at} has no title`)
    r.require(filled(finding.claim), `${at} has no claim`)
    const proof = finding.proof
    if (proof?.kind === "executed") r.require(index.receipts.has(proof.receiptId), `${at} cites receipt "${proof.receiptId}", which ${PACKET_DATA_FILES.receipts} does not have`)
    else if (proof?.kind === "static-witness") r.require(tryParseAnchor(proof.anchor) && filled(proof.quote), `${at}: a static witness needs a <sha>:<path>:<start>-<end> anchor and a quote`)
    else if (proof?.kind === "ci-check") {
      r.require(filled(proof.name) && HTTPS.test(proof.url ?? ""), `${at}: a CI check needs a name, an https url and a conclusion of success or failure`)
      r.require(matchesCommit(proof.headSha, meta.head), `${at}: CI ran at ${proof.headSha}, not the pinned head`)
    } else if (proof?.kind === "doc-citation") r.require(HTTPS.test(proof.url ?? "") && filled(proof.quote), `${at}: a doc citation needs an https url and a quote`)
    if (finding.severity === "confirmed") {
      r.require(proof?.kind !== "static-witness", `${at} says it holds but nothing ran; prove it with a receipt or CI, or drop it`)
    }
    for (const [i, ref] of list(finding.see).entries()) checkViewRef(r, ref, index, `${at} see[${i}]`)
  }

  const status = meta.verdict?.status
  const all = [...findings.values()]
  const blockers = all.filter((finding) => finding.severity === "blocker")
  const fixNow = all.filter((finding) => finding.severity !== "confirmed" && finding.recommendation === "fix-now")
  if (status === "APPROVE") {
    for (const finding of blockers) r.fail(`verdict APPROVE, but finding ${finding.id} is a blocker`)
    for (const finding of fixNow.filter((item) => item.severity !== "blocker")) r.fail(`verdict APPROVE, but finding ${finding.id} is marked fix-now`)
  }
  if (status === "HOLD") r.require(fixNow.length > 0, "verdict HOLD needs a blocker or concern marked fix-now")
  if (status === "BLOCK") r.require(blockers.length > 0, "verdict BLOCK needs a blocker finding")
  return findings
}

export function checkViewRef(r: Report, ref: ViewRef, index: Index, at: string): void {
  r.require(ref.label === undefined || filled(ref.label), `${at} has an empty label`)
  const exists = (target: ReadonlyMap<string, unknown> | Set<string>, name: string) => r.require(ref.id !== undefined && target.has(ref.id), `${at} points at ${name} "${ref.id}", which does not exist`)
  if (ref.kind === "hunk") exists(index.hunks, "hunk")
  else if (ref.kind === "specimen") exists(index.specimens, "specimen")
  else if (ref.kind === "screen") exists(index.screens, "screen")
  else if (ref.kind === "receipt") exists(index.receipts, "receipt")
  else if (ref.kind === "projection") r.require(index.projections.has(ref.id), `${at} points at projection "${ref.id}", but projections/${ref.id}.json does not exist; run lighttable extract`)
  else if (ref.kind === "view") {
    if (!index.views.has(ref.view)) r.fail(`${at} points at the ${ref.view} view, which this packet does not have`)
    else if (ref.id !== undefined) r.require(index.views.get(ref.view)!.has(ref.id), `${at} points at "${ref.id}" in the ${ref.view} view, which does not exist`)
  }
}

/* Prose: P7, P8, B5, internal codes, tallies, C2 */

interface ProseField {
  /** How a failure names the field, e.g. `finding webhook-key claim`. */
  where: string
  text: string
  hedge?: boolean
  runtime?: boolean
  filler?: boolean
  symbols?: boolean
}

/** Every string on the reading path, each with the lints it answers to. */
function readingPath(core: PacketData["core"], findings: Map<string, PacketFinding>): ProseField[] {
  const fields: ProseField[] = []
  const add = (where: string, text: unknown, lints: Omit<ProseField, "where" | "text"> = {}) => {
    if (typeof text === "string") fields.push({ where, text, ...lints })
  }
  for (const key of BRIEF_FIELDS) add(`brief.${key}`, core.brief[key], { hedge: true, symbols: true })
  add("meta.verdict.title", core.meta.verdict.title, { hedge: true, symbols: true })
  for (const [id, finding] of findings) {
    const runtime = finding.proof?.kind === "static-witness"
    add(`finding ${id} title`, finding.title, { hedge: true, runtime, filler: true, symbols: true })
    add(`finding ${id} claim`, finding.claim, { hedge: true, runtime, filler: true })
    for (const key of ["ask", "reason", "productionEngineerCheck", "disproveNote"] as const) add(`finding ${id} ${key}`, finding[key])
    for (const key of IMPACT) add(`finding ${id} impact.${key}`, finding.impact?.[key])
  }
  for (const [i, line] of list(core.unchecked).entries()) add(`unchecked[${i}]`, line, { hedge: true })
  add("ownerContext.deploy", core.ownerContext?.deploy)
  add("ownerContext.audience", core.ownerContext?.audience)
  for (const [i, rule] of list(core.ownerContext?.rules).entries()) add(`ownerContext.rules[${i}]`, rule)
  return fields
}

function firstSymbol(text: string, codeWords: ReadonlySet<string>): string | null {
  for (const pattern of SYMBOLS) {
    const match = pattern.exec(text)
    if (match) return match[0].trim()
  }
  return text.match(CAMEL)?.find((word) => codeWords.has(word)) ?? null
}

export function checkProse(r: Report, review: ReviewData, findings: Map<string, PacketFinding>): void {
  const { core } = review
  const codeWords = new Set<string>()
  for (const hunk of list(core.hunks)) for (const text of [hunk.code, hunk.diff, hunk.anchor]) if (typeof text === "string") for (const word of text.match(CAMEL) ?? []) codeWords.add(word)
  const fields: ProseField[] = [...readingPath(core, findings), ...(typeof core.history === "string" ? [{ where: "history", text: core.history }] : [])]
  for (const field of fields) {
    const { where, text } = field
    const hedge = field.hedge && HEDGE.exec(text)
    if (hedge) r.fail(`${where} hedges ("${hedge[0]}"); prove it, or move it to unchecked as a fact about what was not tested`)
    const runtime = field.runtime && RUNTIME.exec(text)
    if (runtime) r.fail(`${where} claims runtime behavior ("${runtime[0]}") on a static witness; run it with lighttable prove`)
    const filler = field.filler && FILLER.exec(text)
    if (filler) r.fail(`${where} reports nothing ("${filler[0]}"); delete the finding`)
    const code = CODE.exec(text)
    if (code) r.fail(`${where} names an internal code ("${code[0]}"); say what it is in words`)
    const tally = TALLY.exec(text)
    if (tally) r.fail(`${where} holds a process tally ("${tally[0]}"); counts belong in a receipt`)
    const symbol = field.symbols && firstSymbol(text, codeWords)
    if (symbol) r.fail(`${where} names a code symbol ("${symbol}"); use plain words, and keep symbols for the claim`)
  }
  for (const [id, finding] of findings) {
    if (typeof finding.title === "string" && finding.title.length > FINDING_TITLE_CHARS) r.fail(`finding ${id} title is ${finding.title.length} of ${FINDING_TITLE_CHARS} characters; cut ${finding.title.length - FINDING_TITLE_CHARS}`)
  }
}

/* Budgets: B1-B4 */

const FINDING_BODY = ["claim", "ask", "reason", "productionEngineerCheck", "disproveNote"] as const
const IMPACT = ["whoIsHurt", "how", "likelihood"] as const

/** Keys whose strings are identifiers, verbatim source or data, not prose a reader reads. */
const NOT_PROSE = new Set([
  "id", "anchor", "anchors", "code", "diff", "language", "kind", "status", "tone", "layer", "source", "target", "path", "paths", "oldPath", "url",
  "assetFile", "asset2xFile", "assetSha256", "asset2xSha256", "type", "beforeType", "name", "columns", "view", "example", "beforeRow", "afterRow",
  "references", "fromTable", "fromColumn", "toTable", "toColumn", "journeyId", "structuralTags", "structuralSpans",
  "structuralBreakdown", "tag", "route", "lockLevel", "lockRisk", "cardinality", "door", "constraintName", "defaultValue", "onDeleteBefore",
  "onDeleteAfter", "timing", "position", "layout", "totals", "directCounts", "provenance", "engine", "group",
])

function proseWords(value: unknown, key = ""): number {
  if (NOT_PROSE.has(key) || /Ids?$/.test(key) || /^touched/.test(key)) return 0
  if (typeof value === "string") return /[a-z]/i.test(value) ? countWords(value) : 0
  if (Array.isArray(value)) return value.reduce((sum: number, item) => sum + proseWords(item, key), 0)
  if (value && typeof value === "object") return Object.entries(value).reduce((sum, [k, item]) => sum + proseWords(item, k), 0)
  return 0
}

const minutes = (words: number) => (readingSeconds(words) / 60).toFixed(1)

/** The parts a budget counted, each with its words, largest first when `bySize`: "problem 44 + context 31". */
export function tally(parts: readonly (readonly [string, number])[], bySize = false): string {
  const counted = parts.filter(([, words]) => words > 0)
  return (bySize ? [...counted].sort((a, b) => b[1] - a[1]) : counted).map(([name, words]) => `${name} ${words}`).join(" + ")
}

export interface Spend {
  briefWords: number
  pathWords: number
  offPathWords: number
}

export function checkBudget(r: Report, review: ReviewData, findings: Map<string, PacketFinding>): Spend {
  const { core } = review
  const words = (text: unknown) => (typeof text === "string" ? countWords(text) : 0)
  const briefParts = [...BRIEF_FIELDS.map((key) => [key, words(core.brief[key])] as const), ["verdict.title", words(core.meta.verdict.title)] as const]
  const briefWords = briefParts.reduce((sum, [, count]) => sum + count, 0)
  const briefBudget = wordBudget(BUDGET_SECONDS.brief)
  r.require(briefWords <= briefBudget, `brief is ${briefWords} of ${briefBudget} words (${BUDGET_SECONDS.brief} s): ${tally(briefParts)}; cut ${briefWords - briefBudget}, keeping what changed for a user`)
  const findingBudget = wordBudget(BUDGET_SECONDS.finding)
  const findingWords: [string, number][] = []
  for (const [id, finding] of findings) {
    const parts = [...FINDING_BODY.map((key) => [key, words(finding[key])] as const), ...IMPACT.map((key) => [`impact.${key}`, words(finding.impact?.[key])] as const)]
    const body = parts.reduce((sum, [, count]) => sum + count, 0)
    r.require(
      body <= findingBudget,
      `finding ${id} is ${body} of ${findingBudget} words (${BUDGET_SECONDS.finding} s): ${tally(parts)}; cut ${body - findingBudget}, split it, or move detail into its proof (the title has its own ${FINDING_TITLE_CHARS}-character limit)`,
    )
    findingWords.push([id, words(finding.title) + body])
  }
  const pathParts = [
    ["brief", briefWords],
    [countOf(findingWords.length, "finding"), findingWords.reduce((sum, [, count]) => sum + count, 0)],
    ["unchecked", list(core.unchecked).reduce((sum: number, line) => sum + words(line), 0)],
    ["ownerContext", words(core.ownerContext?.deploy) + words(core.ownerContext?.audience) + list(core.ownerContext?.rules).reduce((sum: number, rule) => sum + words(rule), 0)],
  ] as const
  const pathWords = pathParts.reduce((sum, [, count]) => sum + count, 0)
  const pathBudget = wordBudget(BUDGET_SECONDS.path)
  r.require(
    pathWords <= pathBudget,
    `reading path is ${minutes(pathWords)} of ${minutes(pathBudget)} min (${pathWords} of ${pathBudget} words): ${tally(pathParts)}; cut ${pathWords - pathBudget}, starting with the longest: ${tally([pathParts[0], ...findingWords.map(([id, count]) => [`finding ${id}`, count] as const), pathParts[2], pathParts[3]], true).split(" + ").slice(0, 3).join(", ")}`,
  )
  const offPathWords =
    proseWords(review.architecture) +
    proseWords(review.specimens) +
    proseWords(review.fileTree) +
    proseWords(review.journeys) +
    proseWords(review.databaseSchema) +
    proseWords(core.subsystems) +
    proseWords(list(core.hunks).map((hunk) => hunk.annotations)) +
    words(core.history)
  return { briefWords, pathWords, offPathWords }
}

export function formatSpend({ briefWords, pathWords, offPathWords }: Spend): string {
  return `budget: brief ${briefWords} of ${wordBudget(BUDGET_SECONDS.brief)} words, reading path ${minutes(pathWords)} of ${minutes(wordBudget(BUDGET_SECONDS.path))} min (${pathWords} of ${wordBudget(BUDGET_SECONDS.path)} words), off-path ${countOf(offPathWords, "word")}`
}

/* Citations: B6 */

/** Every view, hunk, specimen, screen, receipt and visual is cited by the brief's example, the walkthrough or a finding. Returns how many are. */
export function checkCited(r: Report, review: ReviewData, index: Index, findings: Map<string, PacketFinding>): number {
  const cited = { hunk: new Set<string>(), specimen: new Set<string>(), screen: new Set<string>(), receipt: new Set<string>(), view: new Set<string>() }
  const example = review.core.brief?.example
  if (example.kind === "specimen") cited.specimen.add(example.specimenId)
  if (example.kind === "screens") [example.beforeScreenId, example.afterScreenId].forEach((id) => cited.screen.add(id))
  if (example.kind === "receipts") [example.baseReceiptId, example.headReceiptId].forEach((id) => cited.receipt.add(id))
  const cite = (ref: ViewRef) => {
    if (ref?.kind === "view") cited.view.add(ref.view)
    else if (ref.kind !== "projection") cited[ref.kind].add(ref.id)
  }
  for (const finding of findings.values()) {
    const proof = finding.proof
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
    list(finding.see).forEach(cite)
  }
  const walkthrough = review.walkthrough
  for (const { ref } of narrativeRefs(walkthrough?.sections, walkthrough?.conceptMap)) cite(ref)
  const shown = new Set(narrativeVisuals(walkthrough?.sections))
  // A cited view carries what it opens: the database view its migrations' code, the system map its edges' data.
  if (cited.view.has("database")) {
    for (const item of [...list(review.databaseSchema?.tables), ...list(review.databaseSchema?.migrations)]) if (item.hunkId) cited.hunk.add(item.hunkId)
  }
  if (cited.view.has("system")) for (const edge of list(review.architecture?.edges)) if (edge.specimenId) cited.specimen.add(edge.specimenId)

  const uncited = (name: string) => r.fail(`nothing cites ${name}; delete it, or cite it from the walkthrough or a finding`)
  for (const id of index.hunks.keys()) if (!cited.hunk.has(id)) uncited(`hunk "${id}"`)
  for (const id of index.specimens.keys()) if (!cited.specimen.has(id)) uncited(`specimen "${id}"`)
  for (const id of index.screens.keys()) if (!cited.screen.has(id)) uncited(`screen "${id}"`)
  for (const id of index.receipts.keys()) if (!cited.receipt.has(id)) uncited(`receipt "${id}"`)
  for (const id of review.visuals) if (!shown.has(id)) r.fail(`nothing shows visual "${id}"; delete it, or place it in the walkthrough with a visual block`)
  for (const tab of index.views.keys()) if (!cited.view.has(tab)) uncited(`data/${TAB_FILES[tab]}`)
  return index.hunks.size + index.specimens.size + index.screens.size + index.receipts.size + review.visuals.length + index.views.size
}

/* Against the target repo: P3 and the stored-data gate */

export function staticWitnesses(core: PacketData["core"]): { id: string; anchor: string; quote: string }[] {
  return core.findings.flatMap(({ id, proof }) =>
    proof?.kind === "static-witness" && tryParseAnchor(proof.anchor) && filled(proof.quote)
      ? [{ id, anchor: proof.anchor, quote: proof.quote }] : [],
  )
}

/** A diff that changes migrations or a schema file must show the schema, and a finding must cite it. */
export function checkSchemaShown(r: Report, index: Index, findings: Map<string, PacketFinding>, changedPaths: string[]): void {
  const schemaFile = changedPaths.find((file) => SCHEMA_PATH.test(file))
  if (!schemaFile) return
  const cited = [...findings.values()].some((finding) => list(finding.see).some((ref) => ref?.kind === "view" && ref.view === "database"))
  r.require(index.views.has("database") && cited, `the diff changes ${schemaFile}, so data/${PACKET_DATA_FILES.databaseSchema} must exist and a finding must cite the database view`)
}
