import type { ArchitectureTab, DataSpecimenItem, JourneyScreen, PacketTraceFlow, Receipt, ViewRef } from "../../types/review"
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

/** The words of rich text a reader reads as prose: labels count, code spans do not. */
export function proseOf(text: string): string {
  return tokenize(text)
    .filter((token) => token.kind !== "code")
    .map((token) => (token.kind === "text" ? token.text : token.label))
    .join(" ")
}

/** The parts of the Brief page that hold authored text. */
export interface Narrative {
  example?: unknown
  walkthrough?: unknown
  primers?: unknown
  decisions?: unknown
  openQuestions?: unknown
}

/** Which part of the reading flow a string sits in, for the budgets. */
type NarrativePart = "example" | "walkthrough" | "primer" | "decision" | "question"

/** One authored string, named the way a verify failure names it. */
export interface NarrativeText {
  where: string
  text: string
  part: NarrativePart
  /** The example, walkthrough section, primer, decision or question it belongs to, for its budget. */
  owner: string
  /** A title or label rendered literally, without inline citations. */
  plain?: true
  lead?: true
  /** Parallel answers to the same check can share wording. */
  choiceGroup?: string
  /** Requires an interaction, such as opening a disclosure, answering or advancing a step. */
  hidden?: true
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
    ...example.map((item) => ({ part: "example" as const, item, owner: "example", where: "brief.example" })),
    ...items(narrative.primers).map((item, i) => ({ part: "primer" as const, item, owner: idOf(item, i), where: `primer ${idOf(item, i)}` })),
    ...items(narrative.walkthrough).map((item, i) => ({ part: "walkthrough" as const, item, owner: idOf(item, i), where: `walkthrough section ${idOf(item, i)}` })),
    ...items(narrative.decisions).map((item, i) => ({ part: "decision" as const, item, owner: idOf(item, i), where: `decision ${idOf(item, i)}` })),
    ...items(narrative.openQuestions).map((item, i) => ({ part: "question" as const, item, owner: idOf(item, i), where: `open question ${idOf(item, i)}` })),
  ]
}

/** The words around embedded evidence are prose. The raw payload, code and logs are data. */
interface InlineEvidence {
  specimens: ReadonlyMap<string, DataSpecimenItem>
  screens: ReadonlyMap<string, JourneyScreen>
  receipts: ReadonlyMap<string, Receipt>
  flows: ReadonlyMap<string, PacketTraceFlow>
}

export function narrativeTexts(narrative: Narrative, index?: InlineEvidence): NarrativeText[] {
  const out: NarrativeText[] = []
  for (const { part, item, owner, where } of owners(narrative)) {
    // The entire routine list, including its summaries, starts closed.
    const folded = part === "decision" && item.kind === "routine"
    const add = (name: string, text: unknown, flags?: Pick<NarrativeText, "plain" | "lead" | "hidden" | "choiceGroup">) => {
      if (typeof text === "string") out.push({ where: `${where} ${name}`, text, part, owner, ...(folded && { hidden: true }), ...flags })
    }
    const literal = (name: string, text: unknown) => add(name, text, { plain: true })
    const viewLabels = (name: string, view: unknown) => {
      if (!view || typeof view !== "object") return
      for (const key of ["label", "beforeLabel", "afterLabel"]) literal(`${name} ${key}`, (view as Loose)[key])
    }
    const specimen = (name: string, ref: Loose) => {
      const data = index?.specimens.get(String(ref.specimenId))
      if (!data) return
      const scenario = ref.scenarioId ? data.scenarios.find((row) => row.id === ref.scenarioId) : data.scenarios[0]
      const tabs = part === "walkthrough" && !ref.scenarioId && data.scenarios.length > 1
      const sameTitle = (text?: string) => text?.trim().toLowerCase() === data.title.trim().toLowerCase()
      if (part !== "decision") {
        literal(`${name} title`, data.title)
        if (!sameTitle(data.summary)) literal(`${name} summary`, data.summary)
      }
      if (tabs) for (const row of data.scenarios) literal(`${name} ${row.id} label`, row.label)
      else if (part === "decision" || !sameTitle(scenario?.label)) literal(`${name} label`, scenario?.label)
      literal(`${name} note`, scenario?.note)
      viewLabels(`${name} view`, scenario?.view)
      for (const [i, takeaway] of (data.takeaways ?? []).entries()) literal(`${name} takeaways[${i}]`, takeaway.text)
      literal(`${name} provenance`, data.provenance)
    }
    literal("title", item.title)
    // Only explicit citation labels are authored here. The kit supplies the other chip names.
    for (const list of ["evidence", "see"]) for (const [i, ref] of items(item[list]).entries()) literal(`${list}[${i}] label`, ref.label)
    if (part === "primer") viewLabels("example", item.example)
    if (part === "example") {
      if (item.kind === "story") for (const key of ["setup", "before", "after"]) add(key, item[key])
      if (item.kind === "specimen") specimen("specimen", item)
      if (item.kind === "screens") for (const side of ["before", "after"]) literal(side, index?.screens.get(String(item[`${side}ScreenId`]))?.title)
      if (item.kind === "receipts") for (const side of ["base", "head"]) literal(side, index?.receipts.get(String(item[`${side}ReceiptId`]))?.label)
      continue
    }
    add("lead", item.lead, { lead: true })
    add("summary", item.summary, part === "question" ? undefined : { lead: true })
    for (const key of ["explanation", "scenario", "choice", "recommendation", "why", "impact", "whyItMatters", "question"]) add(key, item[key])
    if (part === "primer" && item.scenario && typeof item.scenario === "object") {
      const scenario = item.scenario as Loose
      add("scenario.setup", scenario.setup)
      for (const [i, step] of strings(scenario.steps).entries()) add(`scenario.steps[${i}]`, step)
    }
    for (const [i, alternative] of strings(item.alternatives).entries()) add(`alternatives[${i}]`, alternative)
    // An option's trade-offs fold behind a disclosure; its label and summary show side by side with the others.
    for (const option of items(item.options)) {
      const at = `option ${option.id}`
      add(`${at} label`, option.label)
      add(`${at} summary`, option.summary, { lead: true })
      if (option.specimenId) specimen(`${at} specimen`, option)
      for (const list of ["pros", "cons"]) for (const [i, text] of strings(option[list]).entries()) add(`${at} ${list}[${i}]`, text, { hidden: true })
    }
    for (const [j, block] of items(item.blocks).entries()) {
      const name = `blocks[${j}]`
      if (block.kind !== "codepath") literal(`${name}.title`, block.title)
      if (block.kind === "specimen") specimen(name, block)
      if (block.kind === "payload") viewLabels(`${name}.view`, block.view)
      for (const [i, column] of strings(block.columns).entries()) literal(`${name}.columns[${i}]`, column)
      add(`${name}.text`, block.text)
      add(`${name}.caption`, block.caption)
      // A map opened on a flow shows its first step; the map's own gates read the rest, and every flow no block opens.
      const flow = block.kind === "system-map" ? index?.flows.get(String(block.flow)) : undefined
      if (flow) {
        const at = `${name} flow ${flow.id}`
        literal(`${at} title`, flow.title)
        add(`${at} summary`, flow.summary)
        add(`${at} step 1 label`, flow.steps[0]?.label)
        add(`${at} step 1 data`, flow.steps[0]?.data)
      }
      // The player opens at the first step. Later labels still get the local checks.
      if (block.kind === "codepath") {
        add(`${name}.title`, block.title)
        for (const [k, step] of items(block.steps).entries()) {
          const at = `${name} step ${idOf(step, k)}`
          add(`${at} label`, step.label, k ? { hidden: true } : undefined)
          if (k === 0 && step.kind === "payload") specimen(at, step)
        }
      }
      for (const [r, row] of (Array.isArray(block.rows) ? block.rows : []).entries()) {
        for (const [c, cell] of (Array.isArray(row) ? row : []).entries()) add(`${name}.rows[${r}][${c}]`, cell)
      }
    }
    for (const check of items(item.checks)) {
      literal(`check ${check.id} title`, check.title)
      add(`check ${check.id} prompt`, check.prompt)
      add(`check ${check.id} reveal`, check.reveal, { hidden: true })
      for (const choice of items(check.choices)) {
        add(`check ${check.id} choice ${choice.id} label`, choice.label, { choiceGroup: `${where} check ${check.id}` })
        add(`check ${check.id} choice ${choice.id} feedback`, choice.feedback, { hidden: true })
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
    if (text.plain) continue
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

/** The visual slots the walkthrough's blocks render, in order. */
export function narrativeVisuals(sections: unknown): string[] {
  return items(sections).flatMap((section) => items(section.blocks).filter((block) => block.kind === "visual" && typeof block.slot === "string").map((block) => block.slot as string))
}

/** The journeys the walkthrough's journey blocks draw inline, each of which shows all its screens. */
export function narrativeJourneys(sections: unknown): { where: string; journeyId: string }[] {
  return items(sections).flatMap((section, i) =>
    items(section.blocks).flatMap((block, j) =>
      block.kind === "journey" && typeof block.journeyId === "string" ? [{ where: `walkthrough section ${idOf(section, i)} blocks[${j}]`, journeyId: block.journeyId }] : [],
    ),
  )
}
