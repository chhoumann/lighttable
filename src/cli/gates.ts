import { createHash } from "node:crypto"
import { existsSync, readdirSync, readFileSync } from "node:fs"
import path from "node:path"
import { BUDGET_SECONDS, countWords, FINDING_TITLE_CHARS, readingSeconds, wordBudget } from "../types/budgets"
import {
  ARCHITECTURE_TABS,
  BRIEF_EXAMPLE_KINDS,
  CI_CONCLUSIONS,
  FINDING_SEVERITIES,
  PROOF_KINDS,
  RECOMMENDATIONS,
  SPECIMEN_VIEW_KINDS,
  VERDICT_STATUSES,
  VIEW_REF_KINDS,
} from "../types/vocab"
import { countOf } from "../kit/count"
import { narrativeRefs, narrativeVisuals } from "../kit/narrative/inline"
import { ANCHOR, filled, list, type Data, type Report } from "./check"

/*
  The gates that make a packet a review instead of a form: a plain-words
  brief with one real example, findings that each rest on a proof, receipts
  that match their logs, prose that states what is true, a reading path
  inside its time budget, and no view that nothing cites. The walkthrough's
  own gates are in walkthrough.ts.
*/

export interface ReviewData {
  packetDir: string
  core: Data
  receipts: Data[]
  architecture: Data | null
  specimens: Data | null
  implications: Data | null
  journeys: Data | null
  databaseSchema: Data | null
  walkthrough: Data | null
  /** Extra route ids, read from index.tsx. */
  extraRoutes: string[]
  /** Visual slot ids, read from index.tsx. */
  visuals: string[]
}

export interface Index {
  hunks: Map<string, Data>
  specimens: Map<string, Data>
  screens: Map<string, Data>
  receipts: Map<string, Data>
  primers: Map<string, Data>
  /** The ids a view ref may focus, per architecture tab the packet has. */
  views: Map<string, Set<string>>
  /** The ids of the stored comparisons in projections/. */
  projections: Set<string>
}

const SHA40 = /^[0-9a-f]{40}$/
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
const TAB_SOURCE: Record<string, string> = {
  system: "data/architecture-diff.json",
  "ui-flow": "data/implications-risk.json uiComponentFlow",
  "side-effects": "data/implications-risk.json backendSideEffectPaths",
  "file-tree": "data/implications-risk.json refactorFileTree",
  database: "data/database-schema.json",
}
/** Diff paths that change stored data, so the packet must show the schema. */
const SCHEMA_PATH = /(?:^|\/)migrations?\/|\.sql$|(?:^|\/)schema\.prisma$|(?:^|\/)drizzle\//

/** The ids of the comparisons `lighttable extract` stored in a packet's projections/ folder. */
export function storedProjections(packetDir: string): string[] {
  const dir = path.join(packetDir, "projections")
  return existsSync(dir) ? readdirSync(dir).filter((name) => name.endsWith(".json")).map((name) => name.slice(0, -".json".length)) : []
}

export function buildIndex(r: Report, review: ReviewData): Index {
  const { core, architecture, implications, databaseSchema } = review
  const views = new Map<string, Set<string>>()
  if (list(architecture?.nodes).length) views.set("system", new Set(list(architecture.nodes).map((node) => node.id)))
  if (list(implications?.uiComponentFlow).length) views.set("ui-flow", new Set(list(implications.uiComponentFlow).map((flow) => flow.id)))
  if (list(implications?.backendSideEffectPaths).length) views.set("side-effects", new Set(list(implications.backendSideEffectPaths).map((item) => item.id)))
  if (implications?.refactorFileTree) views.set("file-tree", new Set())
  if (databaseSchema) views.set("database", new Set([...list(databaseSchema.tables), ...list(databaseSchema.relations), ...list(databaseSchema.migrations)].map((item) => item.id)))
  return {
    hunks: r.index(core.hunks, "hunks"),
    specimens: r.index(review.specimens?.specimens, "specimens"),
    screens: r.index(review.journeys?.screens, "journeys.screens"),
    receipts: r.index(review.receipts, "receipts"),
    primers: r.index(core.primers, "primers"),
    views,
    projections: new Set(storedProjections(review.packetDir)),
  }
}

/* Receipts: P2 */

/** Every receipt names a command that ran at a pinned SHA, and its log is on disk, matches its digest and holds its excerpt, and its probe snapshots match theirs. */
export function checkReceipts(r: Report, review: ReviewData, index: Index): void {
  const meta = review.core.meta ?? {}
  for (const [id, receipt] of index.receipts) {
    const at = `receipt ${id}`
    r.require(filled(receipt.command), `${at} names no command`)
    r.require(Number.isInteger(receipt.exitCode), `${at} has no integer exitCode`)
    r.require(Number.isInteger(receipt.durationMs) && receipt.durationMs >= 0, `${at} has no durationMs`)
    const sha = String(receipt.sha ?? "")
    r.require(SHA40.test(sha) && (sha.startsWith(meta.head) || sha.startsWith(meta.base)), `${at} ran at "${sha}", which is neither meta.base nor meta.head`)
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
    r.require(createHash("sha256").update(bytes).digest("hex") === receipt.logSha256, `${at}: ${log} does not match its logSha256`)
    r.require(filled(receipt.excerpt) && bytes.toString("utf8").includes(receipt.excerpt), `${at}: excerpt is not in ${log}`)
    const probes = list(receipt.probeFiles)
    // Receipts from before 0.4 carry no digests; one that has them must match every snapshot.
    const digests = receipt.probeSha256 === undefined ? undefined : list(receipt.probeSha256)
    r.require(digests === undefined || digests.length === probes.length, `${at}: probeSha256 has ${countOf(digests?.length ?? 0, "digest")} for ${countOf(probes.length, "probe snapshot")}`)
    for (const [i, probe] of probes.entries()) {
      const snapshot = path.join(review.packetDir, String(probe))
      if (!(typeof probe === "string" && probe.startsWith("receipts/probes/") && existsSync(snapshot))) {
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
  r.oneOf(VERDICT_STATUSES, meta?.verdict?.status, "meta.verdict.status")
  r.require(filled(meta?.verdict?.title), "meta.verdict.title is empty; name the smallest action in one or two sentences")
  if (!brief || typeof brief !== "object") {
    r.fail("brief is missing; write brief.context, brief.problem, brief.change and brief.example")
    return
  }
  for (const key of ["context", "problem", "change"]) r.require(filled(brief[key]), `brief.${key} is empty`)
  const example = brief.example
  r.oneOf(BRIEF_EXAMPLE_KINDS, example?.kind, "brief.example.kind")
  const points = (id: unknown, target: Map<string, Data>) => r.require(target.has(id as string), `brief.example points at "${id}", which does not exist`)
  if (example?.kind === "specimen") {
    points(example.specimenId, index.specimens)
    const specimen = index.specimens.get(example.specimenId)
    if (specimen && example.scenarioId !== undefined) {
      r.require(list(specimen.scenarios).some((scenario) => scenario.id === example.scenarioId), `brief.example points at scenario "${example.scenarioId}", which specimen ${example.specimenId} does not have`)
    }
  } else if (example?.kind === "screens") {
    points(example.beforeScreenId, index.screens)
    points(example.afterScreenId, index.screens)
  } else if (example?.kind === "receipts") {
    points(example.baseReceiptId, index.receipts)
    points(example.headReceiptId, index.receipts)
    const ranAt = (id: string, sha: string, side: string) => {
      const receipt = index.receipts.get(id)
      if (receipt) r.require(String(receipt.sha).startsWith(sha), `brief.example ${side} receipt ${id} did not run at meta.${side}`)
    }
    ranAt(example.baseReceiptId, meta?.base, "base")
    ranAt(example.headReceiptId, meta?.head, "head")
  }
  const owner = review.core.ownerContext
  if (owner !== undefined) {
    r.require(filled(owner?.deploy) && filled(owner?.audience), "ownerContext needs deploy and audience")
    r.require(owner?.rules === undefined || (Array.isArray(owner.rules) && owner.rules.every(filled)), "ownerContext.rules must list non-empty rules")
  }
  r.require(review.core.unchecked === undefined || (Array.isArray(review.core.unchecked) && review.core.unchecked.every(filled)), "unchecked must list non-empty facts")
  r.require(review.core.history === undefined || filled(review.core.history), "history must be a non-empty note")
}

/* Findings: P1, P4-P6, earned severity, decisions, see refs */

export function checkFindings(r: Report, review: ReviewData, index: Index): Map<string, Data> {
  const { core } = review
  const meta = core.meta ?? {}
  const findings = r.index(core.findings, "findings")
  for (const [id, finding] of findings) {
    const at = `finding ${id}`
    r.oneOf(FINDING_SEVERITIES, finding.severity, `${at} severity`)
    r.require(filled(finding.title), `${at} has no title`)
    r.require(filled(finding.claim), `${at} has no claim`)
    const proof = finding.proof
    if (!proof || !(PROOF_KINDS as readonly string[]).includes(proof.kind)) r.fail(`${at} has no proof`)
    else if (proof.kind === "executed") r.require(index.receipts.has(proof.receiptId), `${at} cites receipt "${proof.receiptId}", which receipts.json does not have`)
    else if (proof.kind === "static-witness") r.require(ANCHOR.test(proof.anchor ?? "") && filled(proof.quote), `${at}: a static witness needs a <sha>:<path>:<start>-<end> anchor and a quote`)
    else if (proof.kind === "ci-check") {
      r.require(filled(proof.name) && HTTPS.test(proof.url ?? "") && (CI_CONCLUSIONS as readonly string[]).includes(proof.conclusion), `${at}: a CI check needs a name, an https url and a conclusion of success or failure`)
      r.require(typeof proof.headSha === "string" && proof.headSha.length >= 7 && String(meta.head).startsWith(proof.headSha), `${at}: CI ran at ${proof.headSha}, not the pinned head`)
    } else if (proof.kind === "doc-citation") r.require(HTTPS.test(proof.url ?? "") && filled(proof.quote), `${at}: a doc citation needs an https url and a quote`)
    if (finding.severity === "confirmed") {
      r.require(proof?.kind !== "static-witness", `${at} says it holds but nothing ran; prove it with a receipt or CI, or drop it`)
    } else {
      r.require((RECOMMENDATIONS as readonly string[]).includes(finding.recommendation) && filled(finding.reason), `${at} needs a recommendation (fix-now, known-limit or drop) and a one-line reason`)
    }
    if (finding.severity === "blocker") {
      const missing = [
        ...["whoIsHurt", "how", "likelihood"].filter((key) => !filled(finding.impact?.[key])).map((key) => `impact.${key}`),
        ...(filled(finding.productionEngineerCheck) ? [] : ["productionEngineerCheck"]),
      ]
      r.require(missing.length === 0, `blocker ${id} does not earn its severity: state ${missing.join(", ")}`)
      r.require(finding.recommendation === undefined || finding.recommendation === "fix-now", `blocker ${id} is recommended "${finding.recommendation}"; a blocker is fixed now, or it is a concern`)
    }
    for (const [i, ref] of list(finding.see).entries()) checkViewRef(r, ref, index, review.extraRoutes, `${at} see[${i}]`)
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

export function checkViewRef(r: Report, ref: Data, index: Index, extraRoutes: string[], at: string): void {
  if (!(VIEW_REF_KINDS as readonly string[]).includes(ref?.kind)) {
    r.fail(`${at}: "${ref?.kind}" is not one of ${VIEW_REF_KINDS.join(", ")}`)
    return
  }
  r.require(ref.label === undefined || filled(ref.label), `${at} has an empty label`)
  const exists = (target: Map<string, Data> | Set<string>, name: string) => r.require(target.has(ref.id), `${at} points at ${name} "${ref.id}", which does not exist`)
  if (ref.kind === "hunk") exists(index.hunks, "hunk")
  else if (ref.kind === "specimen") exists(index.specimens, "specimen")
  else if (ref.kind === "screen") exists(index.screens, "screen")
  else if (ref.kind === "receipt") exists(index.receipts, "receipt")
  else if (ref.kind === "primer") exists(index.primers, "primer")
  else if (ref.kind === "route") exists(new Set(extraRoutes), "extra route")
  else if (ref.kind === "projection") r.require(index.projections.has(ref.id), `${at} points at projection "${ref.id}", but projections/${ref.id}.json does not exist; run lighttable extract`)
  else if (ref.kind === "view") {
    if (!(ARCHITECTURE_TABS as readonly string[]).includes(ref.view)) r.fail(`${at}: view "${ref.view}" is not one of ${ARCHITECTURE_TABS.join(", ")}`)
    else if (!index.views.has(ref.view)) r.fail(`${at} points at the ${ref.view} view, which this packet does not have`)
    else if (ref.id !== undefined) r.require(index.views.get(ref.view)!.has(ref.id), `${at} points at "${ref.id}" in the ${ref.view} view, which does not exist`)
  }
}

/* Primers */

/** A primer teaches through named people and real data, or it is not a primer. */
export function checkPrimers(r: Report, index: Index): void {
  for (const [id, primer] of index.primers) {
    const at = `primer ${id}`
    r.require(filled(primer.title) && filled(primer.intro), `${at} needs a title and an intro`)
    const actors = list(primer.scenario?.actors)
    const steps = list(primer.scenario?.steps)
    r.require(actors.length > 0 && actors.every(filled) && steps.length > 0 && steps.every(filled), `${at} needs a scenario with named actors and steps`)
    r.oneOf(SPECIMEN_VIEW_KINDS, primer.example?.kind, `${at} example.kind`)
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
function readingPath(core: Data, findings: Map<string, Data>): ProseField[] {
  const fields: ProseField[] = []
  const add = (where: string, text: unknown, lints: Omit<ProseField, "where" | "text"> = {}) => {
    if (typeof text === "string") fields.push({ where, text, ...lints })
  }
  for (const key of ["context", "problem", "change"]) add(`brief.${key}`, core.brief?.[key], { hedge: true, symbols: true })
  add("meta.verdict.title", core.meta?.verdict?.title, { hedge: true, symbols: true })
  for (const [id, finding] of findings) {
    const runtime = finding.proof?.kind === "static-witness"
    add(`finding ${id} title`, finding.title, { hedge: true, runtime, filler: true, symbols: true })
    add(`finding ${id} claim`, finding.claim, { hedge: true, runtime, filler: true })
    for (const key of ["ask", "reason", "productionEngineerCheck", "disproveNote"]) add(`finding ${id} ${key}`, finding[key])
    for (const key of ["whoIsHurt", "how", "likelihood"]) add(`finding ${id} impact.${key}`, finding.impact?.[key])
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

export function checkProse(r: Report, review: ReviewData, findings: Map<string, Data>): void {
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
    if (typeof finding.title === "string" && finding.title.length > FINDING_TITLE_CHARS) r.fail(`finding ${id} title is ${finding.title.length} characters, budget ${FINDING_TITLE_CHARS}`)
  }
}

/* Budgets: B1-B4 */

const FINDING_BODY = ["claim", "ask", "reason", "productionEngineerCheck", "disproveNote"] as const
const IMPACT = ["whoIsHurt", "how", "likelihood"] as const

/** Keys whose strings are identifiers, verbatim source or data, not prose a reader reads. */
const NOT_PROSE = new Set([
  "id", "anchor", "anchors", "code", "diff", "language", "kind", "status", "tone", "layer", "source", "target", "path", "paths", "oldPath", "url",
  "assetFile", "asset2xFile", "assetSha256", "asset2xSha256", "type", "beforeType", "name", "columns", "view", "example", "beforeRow", "afterRow",
  "references", "fromTable", "fromColumn", "toTable", "toColumn", "entryNodeId", "afterStepId", "journeyId", "structuralTags", "structuralSpans",
  "structuralBreakdown", "tag", "symbol", "route", "lockLevel", "lockRisk", "cardinality", "door", "constraintName", "defaultValue", "onDeleteBefore",
  "onDeleteAfter", "timing", "position", "layout", "totals", "directCounts", "provenance", "engine", "group", "entrypoint",
])

function proseWords(value: unknown, key = ""): number {
  if (NOT_PROSE.has(key) || /Ids?$/.test(key) || /^touched/.test(key)) return 0
  if (typeof value === "string") return /[a-z]/i.test(value) ? countWords(value) : 0
  if (Array.isArray(value)) return value.reduce((sum: number, item) => sum + proseWords(item, key), 0)
  if (value && typeof value === "object") return Object.entries(value).reduce((sum, [k, item]) => sum + proseWords(item, k), 0)
  return 0
}

const minutes = (words: number) => (readingSeconds(words) / 60).toFixed(1)

export interface Spend {
  briefWords: number
  pathWords: number
  offPathWords: number
}

export function checkBudget(r: Report, review: ReviewData, findings: Map<string, Data>): Spend {
  const { core } = review
  const words = (text: unknown) => (typeof text === "string" ? countWords(text) : 0)
  const briefWords = ["context", "problem", "change"].reduce((sum, key) => sum + words(core.brief?.[key]), 0) + words(core.meta?.verdict?.title)
  const briefBudget = wordBudget(BUDGET_SECONDS.brief)
  r.require(briefWords <= briefBudget, `brief (context + problem + change + verdict.title) is ${briefWords} words, budget ${briefBudget} (${BUDGET_SECONDS.brief} s); cut it to what changed for a user`)
  const findingBudget = wordBudget(BUDGET_SECONDS.finding)
  let pathWords = briefWords
  for (const [id, finding] of findings) {
    const parts: [string, unknown][] = [...FINDING_BODY.map((key): [string, unknown] => [key, finding[key]]), ...IMPACT.map((key): [string, unknown] => [`impact.${key}`, finding.impact?.[key]])]
    const counted = parts.filter(([, text]) => words(text) > 0)
    const body = counted.reduce((sum, [, text]) => sum + words(text), 0)
    r.require(
      body <= findingBudget,
      `finding ${id} (${counted.map(([key]) => key).join(" + ")}) is ${body} words, budget ${findingBudget} (${BUDGET_SECONDS.finding} s; the title has its own ${FINDING_TITLE_CHARS}-character limit); split it or move detail into its proof`,
    )
    pathWords += words(finding.title) + body
  }
  pathWords += list(core.unchecked).reduce((sum: number, line) => sum + words(line), 0)
  pathWords += words(core.ownerContext?.deploy) + words(core.ownerContext?.audience) + list(core.ownerContext?.rules).reduce((sum: number, rule) => sum + words(rule), 0)
  const pathBudget = wordBudget(BUDGET_SECONDS.path)
  r.require(pathWords <= pathBudget, `reading path is ${minutes(pathWords)} min (${pathWords} words), budget ${minutes(pathBudget)} min (${pathBudget} words); drop or merge findings`)
  const offPathWords =
    proseWords(review.architecture) +
    proseWords(review.specimens) +
    proseWords(review.implications) +
    proseWords(review.journeys) +
    proseWords(review.databaseSchema) +
    proseWords(core.primers) +
    proseWords(core.subsystems) +
    proseWords(list(core.hunks).map((hunk) => hunk.annotations)) +
    words(core.history)
  return { briefWords, pathWords, offPathWords }
}

export function formatSpend({ briefWords, pathWords, offPathWords }: Spend): string {
  return `budget: brief ${briefWords} of ${wordBudget(BUDGET_SECONDS.brief)} words, reading path ${minutes(pathWords)} of ${minutes(wordBudget(BUDGET_SECONDS.path))} min (${pathWords} of ${wordBudget(BUDGET_SECONDS.path)} words), off-path ${countOf(offPathWords, "word")}`
}

/* Citations: B6 */

/** Whether `anchor` falls inside `hunk`'s lines of the same file. */
function covers(hunk: Data, anchor: string): boolean {
  const have = ANCHOR.exec(hunk.anchor ?? "")
  const want = ANCHOR.exec(anchor)
  if (!have || !want) return false
  const [, , file, start, end = start] = have
  const [, , wantFile, wantStart, wantEnd = wantStart] = want
  return file === wantFile && Number(start) <= Number(wantEnd) && Number(wantStart) <= Number(end)
}

/** Every view, hunk, specimen, screen, receipt, primer, extra route and visual is cited by the brief's example, the walkthrough or a finding. Returns how many are. */
export function checkCited(r: Report, review: ReviewData, index: Index, findings: Map<string, Data>): number {
  const cited = { hunk: new Set<string>(), specimen: new Set<string>(), screen: new Set<string>(), receipt: new Set<string>(), primer: new Set<string>(), route: new Set<string>(), view: new Set<string>() }
  const example = review.core.brief?.example
  if (example?.kind === "specimen") cited.specimen.add(example.specimenId)
  if (example?.kind === "screens") [example.beforeScreenId, example.afterScreenId].forEach((id) => cited.screen.add(id))
  if (example?.kind === "receipts") [example.baseReceiptId, example.headReceiptId].forEach((id) => cited.receipt.add(id))
  const cite = (ref: Data) => {
    if (ref?.kind === "view") cited.view.add(ref.view)
    else if (ref?.kind in cited) cited[ref.kind as keyof typeof cited].add(ref.id)
  }
  for (const finding of findings.values()) {
    const proof = finding.proof
    if (proof?.kind === "executed") cited.receipt.add(proof.receiptId)
    if (proof?.kind === "static-witness") for (const [id, hunk] of index.hunks) if (covers(hunk, proof.anchor)) cited.hunk.add(id)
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
  for (const id of index.primers.keys()) if (!cited.primer.has(id)) uncited(`primer "${id}"`)
  for (const id of review.extraRoutes) if (!cited.route.has(id)) uncited(`extra route "${id}"`)
  for (const id of review.visuals) if (!shown.has(id)) r.fail(`nothing shows visual "${id}"; delete it, or place it in the walkthrough with a visual block`)
  for (const tab of index.views.keys()) if (!cited.view.has(tab)) uncited(TAB_SOURCE[tab]!)
  return index.hunks.size + index.specimens.size + index.screens.size + index.receipts.size + index.primers.size + review.extraRoutes.length + review.visuals.length + index.views.size
}

/* Against the target repo: P3 and the stored-data gate */

export function staticWitnesses(core: Data): { id: string; anchor: string; quote: string }[] {
  return list(core.findings)
    .filter((finding) => finding?.proof?.kind === "static-witness" && ANCHOR.test(finding.proof.anchor ?? "") && filled(finding.proof.quote))
    .map((finding) => ({ id: finding.id, anchor: finding.proof.anchor, quote: finding.proof.quote }))
}

/** A diff that changes migrations or a schema file must show the schema, and a finding must cite it. */
export function checkSchemaShown(r: Report, index: Index, findings: Map<string, Data>, changedPaths: string[]): void {
  const schemaFile = changedPaths.find((file) => SCHEMA_PATH.test(file))
  if (!schemaFile) return
  const cited = [...findings.values()].some((finding) => list(finding.see).some((ref) => ref?.kind === "view" && ref.view === "database"))
  r.require(index.views.has("database") && cited, `the diff changes ${schemaFile}, so data/database-schema.json must exist and a finding must cite the database view`)
}
