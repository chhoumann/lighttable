import type { ArchitectureTab, ViewRef, WalkthroughSection } from "../../types/review"
import { ARCHITECTURE_TABS } from "../../types/vocab.ts"

/*
  Rich text in the walkthrough: `code` in backticks, and `[label](<ref>)`
  for an inline citation. The app renders the tokens and `lighttable
  verify` checks every ref, so both read the walkthrough through this one
  file. It runs on packet JSON before verify has vouched for it, so every
  walk tolerates a missing or misshapen field.
*/

export type InlineToken =
  | { kind: "text"; text: string }
  | { kind: "code"; text: string }
  | { kind: "ref"; label: string; ref: ViewRef }
  /** A `[label](...)` whose target is not a ref, kept so verify can name it. */
  | { kind: "bad-ref"; label: string; raw: string }

const INLINE = /`([^`\n]+)`|\[([^\]\n]+)\]\(([^)\s]+)\)/g
const REF = /^(hunk|receipt|specimen|screen|view|projection):([^#\s]+)(?:#(\d+))?$/

/** `hunk:<id>[#<line>]`, `receipt:<id>`, `specimen:<id>`, `screen:<id>`, `projection:<id>` or `view:<tab>[/<id>]`, or null. */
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

/** One rich-text string of the walkthrough or concept map, named the way a verify failure names it. */
export interface NarrativeText {
  where: string
  text: string
  /** The section it belongs to, for the per-section budget. Absent on the concept map. */
  sectionId?: string
  /** Shown only after the reader answers or reveals a model check, so it is off the scrolling pace. */
  hidden?: true
}

/** One ref the walkthrough cites, inline or in an `evidence` list, with where it sits. */
interface NarrativeRef<T = unknown> {
  where: string
  ref: T
}

type Loose = Record<string, unknown>
const items = (value: unknown): Loose[] => (Array.isArray(value) ? value.filter((item): item is Loose => Boolean(item) && typeof item === "object") : [])
const at = (section: Loose, i: number) => `walkthrough section ${typeof section.id === "string" ? section.id : `[${i}]`}`

/** Every rich-text string in the walkthrough sections and the concept map. Titles, names and labels are plain and not listed. */
export function narrativeTexts(sections: unknown, conceptMap?: unknown): NarrativeText[] {
  const out: NarrativeText[] = []
  for (const [i, section] of items(sections).entries()) {
    const where = at(section, i)
    const sectionId = typeof section.id === "string" ? section.id : `[${i}]`
    const add = (name: string, text: unknown, hidden?: true) => typeof text === "string" && out.push({ where: `${where} ${name}`, text, sectionId, ...(hidden && { hidden }) })
    add("lead", section.lead)
    for (const [j, block] of items(section.blocks).entries()) {
      const name = `blocks[${j}]`
      add(`${name}.text`, block.text)
      add(`${name}.caption`, block.caption)
      for (const [r, row] of (Array.isArray(block.rows) ? block.rows : []).entries()) {
        for (const [c, cell] of (Array.isArray(row) ? row : []).entries()) add(`${name}.rows[${r}][${c}]`, cell)
      }
    }
    for (const tradeoff of items(section.tradeoffs)) {
      for (const key of ["whatWeDid", "standardOrWhy", "impact", "howToVerify"]) add(`tradeoff ${tradeoff.id} ${key}`, tradeoff[key])
    }
    for (const check of items(section.checks)) {
      add(`check ${check.id} prompt`, check.prompt)
      add(`check ${check.id} reveal`, check.reveal, true)
      for (const choice of items(check.choices)) {
        add(`check ${check.id} choice ${choice.id} label`, choice.label)
        add(`check ${check.id} choice ${choice.id} feedback`, choice.feedback, true)
      }
    }
  }
  for (const pillar of items(conceptMap)) if (typeof pillar.summary === "string") out.push({ where: `conceptMap ${pillar.id} summary`, text: pillar.summary })
  return out
}

/**
 * Every ref the walkthrough cites: inline in its text, in `evidence` lists, the specimens its blocks show, and what its
 * diagrams' nodes open. A diagram's nodeLinks are ref strings in walkthrough.json and parsed refs once loaded; a string
 * that is not a ref is left for verify to name.
 */
export function narrativeRefs(sections: WalkthroughSection[] | undefined, conceptMap?: unknown): NarrativeRef<ViewRef>[]
export function narrativeRefs(sections: unknown, conceptMap?: unknown): NarrativeRef[]
export function narrativeRefs(sections: unknown, conceptMap?: unknown): NarrativeRef[] {
  const out: NarrativeRef[] = []
  for (const text of narrativeTexts(sections, conceptMap)) {
    for (const token of tokenize(text.text)) if (token.kind === "ref") out.push({ where: text.where, ref: token.ref })
  }
  for (const [i, section] of items(sections).entries()) {
    const where = at(section, i)
    for (const [j, block] of items(section.blocks).entries()) {
      if (block.kind === "specimen") out.push({ where: `${where} blocks[${j}]`, ref: { kind: "specimen", id: block.specimenId } })
      if (block.kind === "diagram" && block.nodeLinks && typeof block.nodeLinks === "object") {
        for (const [node, raw] of Object.entries(block.nodeLinks)) {
          const ref = typeof raw === "string" ? parseRef(raw) : raw
          if (ref) out.push({ where: `${where} blocks[${j}].nodeLinks.${node}`, ref })
        }
      }
    }
    for (const tradeoff of items(section.tradeoffs)) for (const [k, ref] of (Array.isArray(tradeoff.evidence) ? tradeoff.evidence : []).entries()) out.push({ where: `${where} tradeoff ${tradeoff.id} evidence[${k}]`, ref })
    for (const check of items(section.checks)) for (const [k, ref] of (Array.isArray(check.evidence) ? check.evidence : []).entries()) out.push({ where: `${where} check ${check.id} evidence[${k}]`, ref })
  }
  return out
}

/** The visual slots the walkthrough's blocks render, in order. */
export function narrativeVisuals(sections: unknown): string[] {
  return items(sections).flatMap((section) => items(section.blocks).filter((block) => block.kind === "visual" && typeof block.slot === "string").map((block) => block.slot as string))
}
