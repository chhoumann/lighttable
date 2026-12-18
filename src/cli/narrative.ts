import { countWords, readingSeconds, WALKTHROUGH_SECONDS, wordBudget } from "../types/budgets"
import type { CodepathBlock, JourneyScreen, ModelCheck, WalkthroughBlock } from "../types/review"
import { ltAnchor } from "../kit/anchors"
import { failed, locate, readLines } from "../kit/code/lines"
import { countOf } from "../kit/count"
import { narrativeTexts, plainText, proseOf, REF_GRAMMAR, tokenize } from "../kit/narrative/inline"
import { filled, list, type Report } from "./check"
import { diagramNodeIds } from "./diagram"
import { checkScope, CODE, isSlug, narrativeOf, TALLY, tally, type Index, type ReviewData } from "./gates"

/*
  The gates of the reading flow's prose: the walkthrough, the primers, the
  decisions and the open questions. Every walkthrough block holds what its
  kind needs; pele can draw every diagram, and each node a diagram links is
  one it draws; every visual slot is one the packet registers; every inline
  map has the data it draws; each model check has a prompt, a reveal and at
  most one right answer; the prose is specific; no paragraph is a wall; and
  the walkthrough keeps its pacing caps.
*/

/** Phrases that fill space instead of saying something. */
const BOILERPLATE =
  /\b(let'?s (?:dive|explore|take a (?:closer )?look)|dive (?:deep )?into|delves?|it(?:'s| is) worth (?:noting|mentioning)|in conclusion|in summary|to summari[sz]e|needless to say|as (?:we|you) can see|at the end of the day|game[- ]?changer|seamless(?:ly)?|cutting[- ]edge|state[- ]of[- ]the[- ]art)\b/i

export interface WalkthroughSpend {
  words: number
  sections: number
  visuals: number
  diagrams: number
  maps: number
  checks: number
}

const RECORDING = /\.(?:mp4|webm)$/i
/** A codepath's title and labels render as plain text, so they hold no code span or citation. */
const plain = (text: string) => tokenize(text).every((token) => token.kind === "text")

/**
 * A codepath: titled, with uniquely named, labeled steps, each showing lines its hunk has. A screen step shows a
 * screen its journey lists, with every file of it pinned by a digest, reached from the screen step before it by one
 * of the journey's transitions. A time marks only a recording, whose steps then all carry one, run together from
 * 0 ms and increase. A payload step shows a scenario its specimen has. The refs themselves resolve in checkRefs.
 */
function checkCodepath(r: Report, block: CodepathBlock, where: string, review: ReviewData, index: Index): void {
  r.require(filled(block.title) && plain(block.title), `${where} needs a plain title`)
  r.require(block.steps.length > 0, `${where} has no steps`)
  const ids = new Set<string>()
  const recordings = new Map<string, { step: number; atMs?: number }[]>()
  let previous: JourneyScreen | undefined
  for (const [i, step] of block.steps.entries()) {
    const at = `${where} step ${step.id}`
    if (!isSlug(step.id)) r.fail(`${where} steps[${i}]: an id is lowercase letters, digits and dashes`)
    else if (ids.has(step.id)) r.fail(`${where} has two steps "${step.id}"`)
    ids.add(step.id)
    r.require(filled(step.label) && plain(step.label), `${at} needs a plain label`)
    const hunk = index.hunks.get(step.hunkId)
    const read = hunk && step.lineRange ? readLines(hunk) : null
    const found = read && !failed(read) ? locate(read, step.lineRange) : null
    if (found && failed(found)) r.fail(`${at} shows lines of hunk ${step.hunkId}: ${found.error}`)
    if (step.kind === "payload") {
      const specimen = index.specimens.get(step.specimenId)
      if (specimen) r.require(specimen.scenarios.some((scenario) => scenario.id === step.scenarioId), `${at} shows scenario "${step.scenarioId}", which specimen ${step.specimenId} does not have`)
      continue
    }
    const screen = index.screens.get(step.screenId)
    if (!screen) continue
    const journey = list(review.journeys?.journeys).find((item) => item.id === screen.journeyId)
    r.require(journey?.screenIds.includes(screen.id), `${at} shows screen ${screen.id}, which journey ${screen.journeyId} does not list`)
    r.require(screen.assetSha256 && (!screen.asset2xFile || screen.asset2xSha256), `${at} shows screen ${screen.id}; give each of its files a sha256, so verify can match what the reader sees`)
    if (RECORDING.test(screen.assetFile) || screen.mediaKind === "video") recordings.set(screen.id, [...(recordings.get(screen.id) ?? []), { step: i, atMs: step.atMs }])
    else if (step.atMs !== undefined) r.fail(`${at} marks ${step.atMs} ms on screen ${screen.id}, which is a still image`)
    if (previous && previous.id !== screen.id && !list(review.journeys?.transitions).some((item) => item.source === previous!.id && item.target === screen.id)) {
      r.fail(`${at} goes from screen ${previous.id} to ${screen.id}, but no transition of the journey leads there`)
    }
    previous = screen
  }
  for (const [screen, uses] of recordings) {
    const timed = uses.filter((use) => use.atMs !== undefined)
    if (!timed.length) continue
    if (timed.length !== uses.length) r.fail(`${where} shows recording ${screen} with and without a time; mark a time on each of its steps, or on none`)
    else if (uses.some((use, k) => k > 0 && use.step !== uses[k - 1]!.step + 1)) r.fail(`${where}: the timed steps of recording ${screen} must follow one another`)
    else if (timed[0]!.atMs !== 0) r.fail(`${where}: the first timed step of recording ${screen} starts at ${timed[0]!.atMs} ms; start it at 0`)
    else if (timed.some((use, k) => k > 0 && use.atMs! <= timed[k - 1]!.atMs!)) r.fail(`${where}: the times on recording ${screen} must increase from step to step`)
  }
}

function checkBlock(r: Report, block: WalkthroughBlock, where: string, review: ReviewData, index: Index, visuals: ReadonlySet<string>): void {
  switch (block.kind) {
    case "prose":
      r.require(filled(block.text), `${where} has no text`)
      break
    case "callout":
      r.require(filled(block.title) && filled(block.text), `${where} needs a title and text`)
      break
    case "specimen": {
      const specimen = index.specimens.get(block.specimenId)
      r.require(specimen, `${where} shows specimen "${block.specimenId}", which does not exist`)
      if (specimen && block.scenarioId !== undefined) {
        r.require(specimen.scenarios.some((scenario) => scenario.id === block.scenarioId), `${where} shows scenario "${block.scenarioId}", which specimen ${block.specimenId} does not have`)
      }
      break
    }
    case "payload":
      r.require(filled(block.title), `${where} needs a title`)
      break
    case "table": {
      // The first column may go unnamed: it labels the rows.
      r.require(block.columns.length >= 2 && block.columns.slice(1).every(filled), `${where} needs at least two columns, each named but the first`)
      r.require(block.rows.length > 0, `${where} has no rows`)
      for (const [i, row] of block.rows.entries()) r.require(row.length === block.columns.length, `${where}.rows[${i}] needs one text cell per column (${block.columns.length})`)
      break
    }
    case "diagram": {
      if (!filled(block.source)) {
        r.fail(`${where} has no source; write Mermaid, e.g. "flowchart LR\\n  A[Client] --> B[API]"`)
        break
      }
      const drawn = diagramNodeIds(block.source)
      if (!(drawn instanceof Set)) r.fail(`${where}.source: pele cannot draw it (${drawn.code}): ${drawn.message}`)
      for (const id of Object.keys(block.nodeLinks ?? {})) {
        if (drawn instanceof Set) r.require(drawn.has(id), `${where}.nodeLinks names node "${id}", which the diagram does not draw; it draws ${[...drawn].join(", ")}`)
      }
      for (const [id, hunks] of Object.entries(block.nodeHunks ?? {})) {
        const at = `${where}.nodeHunks.${id}`
        if (drawn instanceof Set) r.require(drawn.has(id), `${at} names node "${id}", which the diagram does not draw; it draws ${[...drawn].join(", ")}`)
        r.require(ltAnchor.node("d", id) !== null, `${at}: a node that opens its changes needs an id of letters, digits, dots, colons, dashes and underscores`)
        r.require(!block.nodeLinks?.[id], `${where} names node "${id}" in both nodeLinks and nodeHunks; a node opens one thing`)
        checkScope(r, hunks, at, index.hunks)
      }
      break
    }
    case "visual":
      r.require(visuals.has(block.slot), `${where} shows visual "${block.slot}", which index.tsx does not register; export packet = definePacket({ visuals: [{ id: "${block.slot}", component }] }) from index.tsx`)
      r.require(filled(block.caption), `${where} needs a caption`)
      r.require(block.heightHint === undefined || (Number.isInteger(block.heightHint) && block.heightHint > 0), `${where}.heightHint must be a positive whole number of pixels`)
      break
    // A missing map is named once, as the view ref the block cites (checkRefs); its focus is checked only against a map that exists.
    case "system-map": {
      const nodes = index.views.get("system")
      if (nodes) for (const id of list(block.focus)) r.require(nodes.has(id), `${where} focuses node "${id}", which the system map does not have`)
      break
    }
    case "schema": {
      const ids = index.views.get("database")
      if (ids) for (const id of list(block.focus)) r.require(ids.has(id), `${where} focuses "${id}", which no table, relation or migration has`)
      break
    }
    case "journey": {
      const journey = list(review.journeys?.journeys).find((item) => item.id === block.journeyId)
      if (journey && block.screenId !== undefined) r.require(journey.screenIds.includes(block.screenId), `${where} opens at screen "${block.screenId}", which journey ${journey.id} does not show`)
      break
    }
    case "media":
      r.require(filled(block.alt), `${where} needs alt text that says what the media shows`)
      r.require((block.screenId === undefined) !== (block.src === undefined), `${where} needs exactly one of screenId and src`)
      if (block.src !== undefined) r.require(/^[\w.-]+\.(?:webp|png|jpe?g|avif|gif|svg|mp4|webm)$/i.test(block.src) && review.screenFiles.has(block.src), `${where} shows screens/${block.src}, which does not exist`)
      break
    case "codepath":
      checkCodepath(r, block, where, review, index)
      break
    default:
      block satisfies never
  }
  if ("height" in block && block.height !== undefined) r.require(Number.isInteger(block.height) && block.height > 0, `${where}.height must be a positive whole number of pixels`)
}

function checkModelCheck(r: Report, check: ModelCheck, where: string): void {
  r.require(filled(check.prompt), `${where} has no prompt`)
  r.require(filled(check.reveal), `${where} has no reveal`)
  if (check.choices === undefined) return
  r.require(check.choices.length >= 2, `${where} offers ${countOf(check.choices.length, "choice")}; offer two or more, or none`)
  r.index(check.choices, `${where}.choices`)
  r.require(check.choices.every((choice) => filled(choice.label)), `${where} has a choice with no label`)
  const correct = check.choices.filter((choice) => choice.correct === true).length
  r.require(correct === 1, `${where} marks ${correct} choices correct; mark exactly one`)
}

/** Model checks wherever they sit, with ids unique across the review. */
function checkModelChecks(r: Report, review: ReviewData): number {
  const owners = [
    ...list(review.walkthrough?.sections).map((item) => [`walkthrough section ${item.id}`, item.checks] as const),
    ...list(review.primers?.primers).map((item) => [`primer ${item.id}`, item.checks] as const),
    ...list(review.decisions?.decisions).map((item) => [`decision ${item.id}`, item.checks] as const),
  ]
  const seen = new Map<string, string>()
  let count = 0
  for (const [owner, checks] of owners) {
    for (const check of list(checks)) {
      const where = `${owner} check ${check.id}`
      if (seen.has(check.id)) r.fail(`${where}: id "${check.id}" is also a check in ${seen.get(check.id)}`)
      else seen.set(check.id, owner)
      checkModelCheck(r, check, where)
      count++
    }
  }
  return count
}

/** The prose of the whole reading flow: refs that parse, no boilerplate, codes or tallies, and no paragraph over its cap. */
export function checkNarrative(r: Report, review: ReviewData): number {
  const texts = narrativeTexts(narrativeOf(review))
  const paragraph = wordBudget(WALKTHROUGH_SECONDS.paragraph)
  for (const { where, text } of texts) {
    for (const token of tokenize(text)) if (token.kind === "bad-ref") r.fail(`${where} cites "${token.raw}", which is not a ref; write ${REF_GRAMMAR}`)
    const words = proseOf(text)
    const boilerplate = BOILERPLATE.exec(words)
    if (boilerplate) r.fail(`${where} is boilerplate ("${boilerplate[0]}"); say the specific thing`)
    const code = CODE.exec(words)
    if (code) r.fail(`${where} names an internal code ("${code[0]}"); say what it is in words`)
    const tallied = TALLY.exec(words)
    if (tallied) r.fail(`${where} holds a process tally ("${tallied[0]}"); counts belong in a receipt`)
    const count = countWords(plainText(text))
    r.require(count <= paragraph, `${where} is ${count} of ${paragraph} words (${WALKTHROUGH_SECONDS.paragraph} s); cut ${count - paragraph}, or split it`)
  }
  return checkModelChecks(r, review)
}

export function checkWalkthrough(r: Report, review: ReviewData, index: Index): WalkthroughSpend | null {
  const doc = review.walkthrough
  if (!doc) return null
  const visuals = new Set(review.visuals)
  r.require(doc.sections.length > 0, "walkthrough.json has no sections")
  r.index(doc.sections, "walkthrough sections")
  const counts = { visuals: 0, diagrams: 0, maps: 0 }
  for (const section of doc.sections) {
    const at = `walkthrough section ${section.id}`
    r.require(filled(section.title), `${at} has no title`)
    r.require(section.lead === undefined || filled(section.lead), `${at} has an empty lead`)
    r.require(section.blocks.length > 0, `${at} has no blocks`)
    for (const [j, block] of section.blocks.entries()) {
      checkBlock(r, block, `${at} blocks[${j}]`, review, index, visuals)
      if (block.kind === "visual") counts.visuals++
      if (block.kind === "diagram") counts.diagrams++
      if (block.kind === "system-map" || block.kind === "schema" || block.kind === "journey") counts.maps++
    }
  }

  // Pacing: a section, the whole. A model check's answer stays folded, so it is off the scrolling pace.
  const perSection = new Map<string, [string, number][]>()
  for (const { where, text, owner, part, hidden } of narrativeTexts(narrativeOf(review))) {
    if (part !== "walkthrough" || hidden) continue
    perSection.set(owner, [...(perSection.get(owner) ?? []), [where.replace(/^walkthrough section \S+ /, ""), countWords(plainText(text))]])
  }
  const sectionWords: [string, number][] = []
  for (const section of doc.sections) {
    const parts: [string, number][] = [["title", countWords(section.title)], ...(perSection.get(section.id) ?? [])]
    const words = parts.reduce((sum, [, count]) => sum + count, 0)
    sectionWords.push([`section ${section.id}`, words])
    const budget = wordBudget(WALKTHROUGH_SECONDS.section)
    r.require(words <= budget, `walkthrough section ${section.id} is ${words} of ${budget} words (${WALKTHROUGH_SECONDS.section / 60} min), the longest ${tally(parts, true).split(" + ").slice(0, 4).join(", ")}; cut ${words - budget}, or split it into two sections`)
  }
  const total = sectionWords.reduce((sum, [, words]) => sum + words, 0)
  const totalBudget = wordBudget(WALKTHROUGH_SECONDS.total)
  r.require(total <= totalBudget, `walkthrough is ${total} of ${totalBudget} words (${WALKTHROUGH_SECONDS.total / 60} min): ${tally(sectionWords)}; cut ${total - totalBudget} the reader does not need to judge this PR`)
  const checks = list(doc.sections).reduce((sum, section) => sum + list(section.checks).length, 0)
  return { words: total, sections: doc.sections.length, ...counts, checks }
}

export function formatWalkthroughSpend(spend: WalkthroughSpend): string {
  const minutes = (readingSeconds(spend.words) / 60).toFixed(1)
  return `walkthrough: ${countOf(spend.sections, "section")}, ${minutes} of ${(WALKTHROUGH_SECONDS.total / 60).toFixed(1)} min (${spend.words} of ${wordBudget(WALKTHROUGH_SECONDS.total)} words), ${countOf(spend.visuals, "inline visual")}, ${countOf(spend.diagrams, "diagram")}, ${countOf(spend.maps, "inline map")}, ${countOf(spend.checks, "model check")}`
}
