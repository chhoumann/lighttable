import { countWords, readingSeconds, WALKTHROUGH_SECONDS, wordBudget } from "../types/budgets"
import { MODEL_CHECK_KINDS, SPECIMEN_VIEW_KINDS, TRADEOFF_KINDS, WALKTHROUGH_BLOCK_KINDS, WALKTHROUGH_KINDS } from "../types/vocab"
import { countOf } from "../kit/count"
import { narrativeRefs, narrativeTexts, parseRef, plainText, tokenize } from "../kit/narrative/inline"
import { filled, list, type Data, type Report } from "./check"
import { diagramNodeIds } from "./diagram"
import { checkViewRef, CODE, TALLY, tally, type Index, type ReviewData } from "./gates"

/*
  The walkthrough gates (data/walkthrough.json). Its sections are well
  formed and every block holds what its kind needs; pele can draw every
  diagram, and each node a diagram links is one it draws; every citation,
  inline, in an evidence list or on a diagram node, resolves; every visual slot is one the packet
  registers; each tradeoff states what it did, the standard or the reason,
  and its impact, and an unverified one says how to verify it; each model
  check has a prompt, a reveal and at most one right answer; the concept map
  names three to eight distinct pillars; the prose is specific; and the
  walkthrough keeps its pacing caps.
*/

/** Phrases that fill space instead of saying something. */
const BOILERPLATE =
  /\b(let'?s (?:dive|explore|take a (?:closer )?look)|dive (?:deep )?into|delves?|it(?:'s| is) worth (?:noting|mentioning)|in conclusion|in summary|to summari[sz]e|needless to say|as (?:we|you) can see|at the end of the day|game[- ]?changer|seamless(?:ly)?|cutting[- ]edge|state[- ]of[- ]the[- ]art)\b/i
/** A concept map shorter than this is a summary; longer, it stops being a map a tutor can walk. */
const PILLARS = { min: 3, max: 8 }

export interface WalkthroughSpend {
  words: number
  sections: number
  visuals: number
  diagrams: number
  checks: number
  tradeoffs: number
}

const REF_GRAMMAR = "hunk:<id>[#<line>], receipt:<id>, specimen:<id>, screen:<id>, projection:<id> or view:<tab>[/<id>]"

/** The words of rich text a reader reads as prose: labels count, code spans do not. */
const prose = (text: string) =>
  tokenize(text)
    .filter((token) => token.kind !== "code")
    .map((token) => (token.kind === "text" ? token.text : token.label))
    .join(" ")

function checkBlock(r: Report, block: Data, where: string, index: Index, visuals: ReadonlySet<string>): void {
  r.oneOf(WALKTHROUGH_BLOCK_KINDS, block?.kind, `${where}.kind`)
  switch (block?.kind) {
    case "prose":
      r.require(filled(block.text), `${where} has no text`)
      break
    case "analogy":
      r.require(filled(block.text), `${where} has no text`)
      break
    case "callout":
      r.require(filled(block.title) && filled(block.text), `${where} needs a title and text`)
      break
    case "specimen": {
      const specimen = index.specimens.get(block.specimenId)
      r.require(specimen, `${where} shows specimen "${block.specimenId}", which does not exist`)
      if (specimen && block.scenarioId !== undefined) {
        r.require(list(specimen.scenarios).some((scenario) => scenario.id === block.scenarioId), `${where} shows scenario "${block.scenarioId}", which specimen ${block.specimenId} does not have`)
      }
      break
    }
    case "payload":
      r.require(filled(block.title), `${where} needs a title`)
      r.oneOf(SPECIMEN_VIEW_KINDS, block.view?.kind, `${where}.view.kind`)
      break
    case "table": {
      const columns = list(block.columns)
      const rows = list(block.rows)
      // The first column may go unnamed: it labels the rows.
      r.require(columns.length >= 2 && columns.every((column) => typeof column === "string") && columns.slice(1).every(filled), `${where} needs at least two columns, each named but the first`)
      r.require(rows.length > 0, `${where} has no rows`)
      for (const [i, row] of rows.entries()) r.require(Array.isArray(row) && row.length === columns.length && row.every((cell) => typeof cell === "string"), `${where}.rows[${i}] needs one text cell per column (${columns.length})`)
      break
    }
    case "diagram": {
      if (!filled(block.source)) {
        r.fail(`${where} has no source; write Mermaid, e.g. "flowchart LR\\n  A[Client] --> B[API]"`)
        break
      }
      const drawn = diagramNodeIds(block.source)
      if (!(drawn instanceof Set)) r.fail(`${where}.source: pele cannot draw it (${drawn.code}): ${drawn.message}`)
      if (block.nodeLinks === undefined) break
      if (!block.nodeLinks || typeof block.nodeLinks !== "object" || Array.isArray(block.nodeLinks)) {
        r.fail(`${where}.nodeLinks must map a node id to a ref, e.g. { "B": "hunk:api-handler#12" }`)
        break
      }
      for (const [id, raw] of Object.entries(block.nodeLinks)) {
        if (drawn instanceof Set) r.require(drawn.has(id), `${where}.nodeLinks names node "${id}", which the diagram does not draw; it draws ${[...drawn].join(", ")}`)
        r.require(typeof raw === "string" && parseRef(raw) !== null, `${where}.nodeLinks.${id} is ${JSON.stringify(raw)}, which is not a ref; write ${REF_GRAMMAR}`)
      }
      break
    }
    case "visual":
      r.require(visuals.has(block.slot), `${where} shows visual "${block.slot}", which index.tsx does not register; export packet = definePacket({ visuals: [{ id: "${block.slot}", component }] }) from index.tsx`)
      r.require(filled(block.caption), `${where} needs a caption`)
      r.require(block.heightHint === undefined || (Number.isInteger(block.heightHint) && block.heightHint > 0), `${where}.heightHint must be a positive whole number of pixels`)
      break
  }
}

function checkTradeoff(r: Report, tradeoff: Data, where: string): void {
  r.oneOf(TRADEOFF_KINDS, tradeoff?.kind, `${where}.kind`)
  const missing = ["title", "whatWeDid", "standardOrWhy", "impact"].filter((key) => !filled(tradeoff?.[key]))
  r.require(missing.length === 0, `${where} needs ${missing.join(", ")}`)
  if (tradeoff?.kind === "unverified") r.require(filled(tradeoff.howToVerify), `${where} is unverified, so it needs howToVerify: the concrete check that would settle it`)
}

function checkModelCheck(r: Report, check: Data, where: string): void {
  r.oneOf(MODEL_CHECK_KINDS, check?.kind, `${where}.kind`)
  r.require(filled(check?.prompt), `${where} has no prompt`)
  r.require(filled(check?.reveal), `${where} has no reveal`)
  if (check?.choices === undefined) return
  const choices = list(check.choices)
  r.require(choices.length >= 2, `${where} offers ${countOf(choices.length, "choice")}; offer two or more, or none`)
  r.index(choices, `${where}.choices`)
  r.require(choices.every((choice) => filled(choice?.label)), `${where} has a choice with no label`)
  const correct = choices.filter((choice) => choice?.correct === true).length
  r.require(correct === 1, `${where} marks ${correct} choices correct; mark exactly one`)
}

export function checkWalkthrough(r: Report, review: ReviewData, index: Index): WalkthroughSpend | null {
  const doc = review.walkthrough
  if (!doc) return null
  const visuals = new Set(review.visuals)
  const sectionsList = list(doc.sections)
  r.require(sectionsList.length > 0, "walkthrough.json has no sections")
  const sections = r.index(sectionsList, "walkthrough sections")
  const checkIds = new Map<string, string>()
  const tradeoffIds = new Set<string>()
  let visualCount = 0
  let diagramCount = 0
  let checkCount = 0
  let tradeoffCount = 0

  for (const [i, section] of sectionsList.entries()) {
    const at = `walkthrough section ${section?.id ?? `[${i}]`}`
    r.oneOf(WALKTHROUGH_KINDS, section?.kind, `${at} kind`)
    r.require(filled(section?.title), `${at} has no title`)
    r.require(section?.lead === undefined || filled(section.lead), `${at} has an empty lead`)
    const blocks = list(section?.blocks)
    const tradeoffs = list(section?.tradeoffs)
    if (section?.kind === "tradeoffs") r.require(tradeoffs.length > 0, `${at} is a tradeoffs section with no tradeoffs`)
    else r.require(section?.tradeoffs === undefined, `${at} holds tradeoffs, which only a tradeoffs section may`)
    r.require(blocks.length > 0 || tradeoffs.length > 0, `${at} has no blocks`)
    for (const [j, block] of blocks.entries()) {
      checkBlock(r, block, `${at} blocks[${j}]`, index, visuals)
      if (block?.kind === "visual") visualCount++
      if (block?.kind === "diagram") diagramCount++
    }
    for (const [j, tradeoff] of tradeoffs.entries()) {
      const where = `${at} tradeoff ${tradeoff?.id ?? `[${j}]`}`
      r.require(filled(tradeoff?.id) && !tradeoffIds.has(tradeoff.id), `${where} needs an id no other tradeoff has`)
      if (filled(tradeoff?.id)) tradeoffIds.add(tradeoff.id)
      checkTradeoff(r, tradeoff, where)
      tradeoffCount++
    }
    for (const [j, check] of list(section?.checks).entries()) {
      const where = `${at} check ${check?.id ?? `[${j}]`}`
      if (!filled(check?.id)) r.fail(`${where} has no id`)
      else if (checkIds.has(check.id)) r.fail(`${where}: id "${check.id}" is also a check in ${checkIds.get(check.id)}`)
      else checkIds.set(check.id, at)
      checkModelCheck(r, check, where)
      checkCount++
    }
  }

  if (doc.conceptMap !== undefined) {
    const pillars = list(doc.conceptMap)
    r.require(pillars.length >= PILLARS.min && pillars.length <= PILLARS.max, `conceptMap has ${countOf(pillars.length, "pillar")}; name ${PILLARS.min} to ${PILLARS.max}`)
    r.index(pillars, "conceptMap")
    const names = new Set<string>()
    for (const [i, pillar] of pillars.entries()) {
      const where = `conceptMap ${pillar?.id ?? `[${i}]`}`
      r.require(filled(pillar?.name) && filled(pillar?.summary), `${where} needs a name and a summary`)
      const name = String(pillar?.name ?? "").trim().toLowerCase()
      r.require(!names.has(name), `${where} repeats the pillar name "${pillar?.name}"`)
      names.add(name)
      if (pillar?.sectionId !== undefined) r.require(sections.has(pillar.sectionId), `${where} points at walkthrough section "${pillar.sectionId}", which does not exist`)
    }
  }

  for (const { where, ref } of narrativeRefs(doc.sections, doc.conceptMap)) checkViewRef(r, ref, index, where)
  const texts = narrativeTexts(doc.sections, doc.conceptMap)
  for (const { where, text } of texts) {
    for (const token of tokenize(text)) if (token.kind === "bad-ref") r.fail(`${where} cites "${token.raw}", which is not a ref; write ${REF_GRAMMAR}`)
    const words = prose(text)
    const boilerplate = BOILERPLATE.exec(words)
    if (boilerplate) r.fail(`${where} is boilerplate ("${boilerplate[0]}"); say the specific thing`)
    const code = CODE.exec(words)
    if (code) r.fail(`${where} names an internal code ("${code[0]}"); say what it is in words`)
    const tally = TALLY.exec(words)
    if (tally) r.fail(`${where} holds a process tally ("${tally[0]}"); counts belong in a receipt`)
  }

  // Pacing: a paragraph, a section, the whole.
  const paragraph = wordBudget(WALKTHROUGH_SECONDS.paragraph)
  const perSection = new Map<string, [string, number][]>()
  for (const { where, text, sectionId, hidden } of texts) {
    const words = countWords(plainText(text))
    r.require(words <= paragraph, `${where} is ${words} of ${paragraph} words (${WALKTHROUGH_SECONDS.paragraph} s); cut ${words - paragraph}, or split it`)
    if (sectionId !== undefined && !hidden) perSection.set(sectionId, [...(perSection.get(sectionId) ?? []), [where.replace(/^walkthrough section \S+ /, ""), words]])
  }
  const sectionWords: [string, number][] = []
  for (const [i, section] of sectionsList.entries()) {
    const id = typeof section?.id === "string" ? section.id : `[${i}]`
    const parts: [string, number][] = [["title", countWords(String(section?.title ?? ""))], ...(perSection.get(id) ?? [])]
    const words = parts.reduce((sum, [, count]) => sum + count, 0)
    sectionWords.push([`section ${id}`, words])
    const [seconds, advice] = section?.kind === "tradeoffs" ? [WALKTHROUGH_SECONDS.tradeoffs, " from the tradeoffs a reviewer would not challenge"] : [WALKTHROUGH_SECONDS.section, ", or split it into two sections"]
    const budget = wordBudget(seconds)
    r.require(words <= budget, `walkthrough section ${id} is ${words} of ${budget} words (${seconds / 60} min), the longest ${tally(parts, true).split(" + ").slice(0, 4).join(", ")}; cut ${words - budget}${advice}`)
  }
  const total = sectionWords.reduce((sum, [, words]) => sum + words, 0)
  const totalBudget = wordBudget(WALKTHROUGH_SECONDS.total)
  r.require(total <= totalBudget, `walkthrough is ${total} of ${totalBudget} words (${WALKTHROUGH_SECONDS.total / 60} min): ${tally(sectionWords)}; cut ${total - totalBudget} the reader does not need to judge this PR`)
  return { words: total, sections: sectionsList.length, visuals: visualCount, diagrams: diagramCount, checks: checkCount, tradeoffs: tradeoffCount }
}

export function formatWalkthroughSpend(spend: WalkthroughSpend): string {
  const minutes = (readingSeconds(spend.words) / 60).toFixed(1)
  return `walkthrough: ${countOf(spend.sections, "section")}, ${minutes} of ${(WALKTHROUGH_SECONDS.total / 60).toFixed(1)} min (${spend.words} of ${wordBudget(WALKTHROUGH_SECONDS.total)} words), ${countOf(spend.visuals, "inline visual")}, ${countOf(spend.diagrams, "diagram")}, ${countOf(spend.tradeoffs, "tradeoff")}, ${countOf(spend.checks, "model check")}`
}
