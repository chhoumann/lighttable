import type { ArchitectureTab, ViewRef } from "../../types/review"
import { ARCHITECTURE_TABS } from "../../types/vocab.ts"

/*
  Rich text: `code` in backticks, and `[label](<ref>)` for an inline
  citation. The app renders the tokens and `lighttable verify` checks every
  ref, so both read the prose through this one file. It runs on packet JSON
  before verify has vouched for it, so every walk tolerates a missing or
  misshapen field.
*/

export type InlineToken =
  | { kind: "text"; text: string }
  | { kind: "code"; text: string }
  | { kind: "ref"; label: string; ref: ViewRef }
  /** A `[label](...)` whose target is not a ref, kept so verify can name it. */
  | { kind: "bad-ref"; label: string; raw: string }

const INLINE = /`([^`\n]+)`|\[([^\]\n]+)\]\(([^)\s]+)\)/g
const REF = /^(hunk|receipt|specimen|screen|view|projection|trace|primer|decision):([^#\s]+)(?:#(\d+))?$/

/** The ref grammar, as a verify failure spells it. */
export const REF_GRAMMAR = "hunk:<id>[#<line>], receipt:<id>, specimen:<id>, screen:<id>, projection:<id>, trace:<id>, primer:<id>, decision:<id> or view:<tab>[/<id>]"

/** One ref in the grammar above, or null. */
export function parseRef(raw: string): ViewRef | null {
  const match = REF.exec(raw)
  if (!match) return null
  const [, kind, id, line] = match as unknown as [string, ViewRef["kind"], string, string | undefined]
  if (kind === "hunk") return line === undefined ? { kind, id } : { kind, id, line: Number(line) }
  if (line !== undefined) return null
  if (kind !== "view") return { kind, id }
  const [view, node, ...rest] = id.split("/")
  if (rest.length || !(ARCHITECTURE_TABS as readonly string[]).includes(view!)) return null
  return node ? { kind, view: view as ArchitectureTab, id: node } : { kind, view: view as ArchitectureTab }
}

export function tokenize(text: string): InlineToken[] {
  const tokens: InlineToken[] = []
  let last = 0
  for (const match of text.matchAll(INLINE)) {
    if (match.index > last) tokens.push({ kind: "text", text: text.slice(last, match.index) })
    if (match[1] !== undefined) tokens.push({ kind: "code", text: match[1] })
    else {
      const ref = parseRef(match[3]!)
      tokens.push(ref ? { kind: "ref", label: match[2]!, ref } : { kind: "bad-ref", label: match[2]!, raw: match[3]! })
    }
    last = match.index + match[0].length
  }
  if (last < text.length) tokens.push({ kind: "text", text: text.slice(last) })
  return tokens
}

/** The words a reader sees: labels without their targets, code without backticks. */
export function plainText(text: string): string {
  return tokenize(text)
    .map((token) => (token.kind === "ref" || token.kind === "bad-ref" ? token.label : token.text))
    .join("")
}

/** The parts of the Brief page that hold authored text. */
export interface Narrative {
  example?: unknown
  walkthrough?: unknown
  primers?: unknown
  decisions?: unknown
  openQuestions?: unknown
}

/** One ref the prose cites, inline or in an evidence list, a block or a diagram node, with where it sits. */
export interface NarrativeRef<T = unknown> {
  where: string
  ref: T
}

type Loose = Record<string, unknown>
const items = (value: unknown): Loose[] => (Array.isArray(value) ? value.filter((item): item is Loose => Boolean(item) && typeof item === "object") : [])
const idOf = (item: Loose, i: number) => (typeof item.id === "string" ? item.id : `[${i}]`)
const strings = (value: unknown): string[] => (Array.isArray(value) ? value.filter((item): item is string => typeof item === "string") : [])

/** Each part's items, named as verify names them. */
function owners(narrative: Narrative) {
  const example = items([narrative.example])
  return [
    ...example.map((item) => ({ item, where: "brief.example" })),
    ...items(narrative.primers).map((item, i) => ({ item, where: `primer ${idOf(item, i)}` })),
    ...items(narrative.walkthrough).map((item, i) => ({ item, where: `walkthrough section ${idOf(item, i)}` })),
    ...items(narrative.decisions).map((item, i) => ({ item, where: `decision ${idOf(item, i)}` })),
    ...items(narrative.openQuestions).map((item, i) => ({ item, where: `open question ${idOf(item, i)}` })),
  ]
}

/** Only rich text fields can hold inline references. */
export function narrativeTexts(narrative: Narrative) {
  const out: { where: string; text: string }[] = []
  for (const { item, where } of owners(narrative)) {
    const add = (name: string, text: unknown) => {
      if (typeof text === "string") out.push({ where: `${where} ${name}`, text })
    }
    if (item.kind === "story") for (const key of ["setup", "before", "after"]) add(key, item[key])
    add("lead", item.lead)
    add("summary", item.summary)
    for (const key of ["explanation", "scenario", "choice", "recommendation", "why", "impact", "whyItMatters", "question"]) add(key, item[key])
    if (item.scenario && typeof item.scenario === "object") {
      const scenario = item.scenario as Loose
      add("scenario.setup", scenario.setup)
      for (const [i, step] of strings(scenario.steps).entries()) add(`scenario.steps[${i}]`, step)
    }
    for (const [i, alternative] of strings(item.alternatives).entries()) add(`alternatives[${i}]`, alternative)
    for (const option of items(item.options)) {
      const at = `option ${option.id}`
      add(`${at} label`, option.label)
      add(`${at} summary`, option.summary)
      for (const list of ["pros", "cons"]) for (const [i, text] of strings(option[list]).entries()) add(`${at} ${list}[${i}]`, text)
    }
    for (const [j, block] of items(item.blocks).entries()) {
      const name = `blocks[${j}]`
      add(`${name}.text`, block.text)
      add(`${name}.caption`, block.caption)
      for (const [r, row] of (Array.isArray(block.rows) ? block.rows : []).entries()) {
        for (const [c, cell] of (Array.isArray(row) ? row : []).entries()) add(`${name}.rows[${r}][${c}]`, cell)
      }
    }
    for (const check of items(item.checks)) {
      add(`check ${check.id} prompt`, check.prompt)
      add(`check ${check.id} reveal`, check.reveal)
      for (const choice of items(check.choices)) {
        add(`check ${check.id} choice ${choice.id} label`, choice.label)
        add(`check ${check.id} choice ${choice.id} feedback`, choice.feedback)
      }
    }
  }
  return out
}

/**
 * Every ref the reading flow cites: inline in its text (a story example's included), in `evidence` and `see` lists, the
 * specimens and screens its blocks show, the maps its inline map blocks draw, what its diagrams' nodes open, and each
 * codepath step's code, screen or payload and run. A diagram's nodeLinks are ref
 * strings in walkthrough.json and parsed refs once loaded; a string that is not a ref is left for verify to name.
 */
export function narrativeRefs(narrative: Narrative): NarrativeRef<ViewRef>[] {
  const out: NarrativeRef[] = []
  for (const text of narrativeTexts(narrative)) {
    for (const token of tokenize(text.text)) if (token.kind === "ref") out.push({ where: text.where, ref: token.ref })
  }
  for (const { item, where } of owners(narrative)) {
    for (const list of ["evidence", "see"]) for (const [k, ref] of (Array.isArray(item[list]) ? item[list] : []).entries()) out.push({ where: `${where} ${list}[${k}]`, ref })
    for (const check of items(item.checks)) for (const [k, ref] of (Array.isArray(check.evidence) ? check.evidence : []).entries()) out.push({ where: `${where} check ${check.id} evidence[${k}]`, ref })
    for (const option of items(item.options)) if (typeof option.specimenId === "string") out.push({ where: `${where} option ${option.id}.specimenId`, ref: { kind: "specimen", id: option.specimenId } })
    for (const [j, block] of items(item.blocks).entries()) {
      const at = `${where} blocks[${j}]`
      if (block.kind === "specimen") out.push({ where: at, ref: { kind: "specimen", id: block.specimenId } })
      if (block.kind === "system-map") out.push({ where: at, ref: { kind: "view", view: "system" } })
      if (block.kind === "schema") out.push({ where: at, ref: { kind: "view", view: "database" } })
      if ((block.kind === "media" || block.kind === "journey") && typeof block.screenId === "string") out.push({ where: `${at}.screenId`, ref: { kind: "screen", id: block.screenId } })
      if (block.kind === "diagram" && block.nodeLinks && typeof block.nodeLinks === "object") {
        for (const [node, raw] of Object.entries(block.nodeLinks)) {
          const ref = typeof raw === "string" ? parseRef(raw) : raw
          if (ref) out.push({ where: `${at}.nodeLinks.${node}`, ref })
        }
      }
      // A diagram node that zooms into its changes opens each of its hunks.
      if (block.kind === "diagram" && block.nodeHunks && typeof block.nodeHunks === "object") {
        for (const [node, ids] of Object.entries(block.nodeHunks)) for (const id of strings(ids)) out.push({ where: `${at}.nodeHunks.${node}`, ref: { kind: "hunk", id } })
      }
      // Each codepath step shows its hunk, its screen or payload, and the run it cites.
      if (block.kind === "codepath") {
        for (const [k, step] of items(block.steps).entries()) {
          const where = `${at} step ${idOf(step, k)}`
          if (typeof step.hunkId === "string") out.push({ where, ref: { kind: "hunk", id: step.hunkId } })
          if (step.kind === "screen" && typeof step.screenId === "string") out.push({ where, ref: { kind: "screen", id: step.screenId } })
          if (step.kind === "payload" && typeof step.specimenId === "string") out.push({ where, ref: { kind: "specimen", id: step.specimenId } })
          if (typeof step.receiptId === "string") out.push({ where, ref: { kind: "receipt", id: step.receiptId } })
        }
      }
    }
  }
  return out as NarrativeRef<ViewRef>[]
}

/** The journeys the walkthrough's journey blocks draw inline, each of which shows all its screens. */
export function narrativeJourneys(sections: unknown): { where: string; journeyId: string }[] {
  return items(sections).flatMap((section, i) =>
    items(section.blocks).flatMap((block, j) =>
      block.kind === "journey" && typeof block.journeyId === "string" ? [{ where: `walkthrough section ${idOf(section, i)} blocks[${j}]`, journeyId: block.journeyId }] : [],
    ),
  )
}
