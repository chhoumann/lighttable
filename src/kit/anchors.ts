import type { LineSide } from "../types/review"

/*
  The DOM contract feedback anchors to. Every element a reviewer can point
  at carries `data-lt-anchor`: one deterministic name built from packet ids,
  in [a-zA-Z0-9._:-] so it drops into a selector as it is. verify holds the
  ids these names are built from to lowercase letters, digits and dashes.
*/

const SAFE = /^[a-zA-Z0-9._:-]+$/

export const ltAnchor = {
  brief: (field: "touches" | "before" | "after" | "judgment" | "example") => `brief:${field}`,
  primer: (id: string) => `primer:${id}`,
  decision: (id: string) => `decision:${id}`,
  option: (decisionId: string, optionId: string) => `decision:${decisionId}:option:${optionId}`,
  section: (sectionId: string) => `walkthrough:${sectionId}`,
  block: (sectionId: string, index: number) => `walkthrough:${sectionId}:block:${index}`,
  /** Null for a Mermaid id outside the alphabet, which then takes no anchor. */
  node: (diagramId: string, nodeId: string) => (SAFE.test(nodeId) ? `diagram:${diagramId}:node:${nodeId}` : null),
  media: (id: string) => `media:${id}`,
  question: (id: string) => `question:${id}`,
  /** A codepath step, inside its walkthrough block. */
  step: (stepId: string) => `step:${stepId}`,
  scenario: (specimenId: string, scenarioId: string) => `specimen:${specimenId}:scenario:${scenarioId}`,
  hunk: (hunkId: string) => `hunk:${hunkId}`,
  /** One line of a hunk on one side; an excerpt's lines are on neither. */
  line: (hunkId: string, side: LineSide | "excerpt", line: number) => `hunk:${hunkId}:${side}:${line}`,
  /** A line note's trigger, by the line it starts on, and the card it opens. */
  note: (hunkId: string, side: LineSide | "excerpt", start: number) => `note:${hunkId}:${side}:${start}`,
  noteCard: (hunkId: string, side: LineSide | "excerpt", start: number) => `note:${hunkId}:${side}:${start}:card`,
  traceExcerpt: (traceId: string) => `trace:${traceId}:excerpt`,
  systemNode: (nodeId: string) => `system:node:${nodeId}`,
  /** A node's changes, opened from a map: `system` or a diagram's id. */
  diff: (host: string, nodeId: string) => `diff:${host}:${nodeId}`,
}

const byAnchor = (name: string) => `[data-lt-anchor="${name}"]`

/**
 * A selector that matches only this element on its page: its own anchor, prefixed by the anchors around it until no
 * other element matches. One screen can show in the brief's example and in the walkthrough; its media anchor names the
 * screen, and the anchor of the figure around it tells the two apart.
 */
export function domSelector(el: Element): string {
  const chain: string[] = []
  for (let at: Element | null = el.closest("[data-lt-anchor]"); at; at = at.parentElement?.closest("[data-lt-anchor]") ?? null) {
    chain.unshift(byAnchor(at.getAttribute("data-lt-anchor")!))
    const selector = chain.join(" ")
    if (el.ownerDocument.querySelectorAll(selector).length === 1) return selector
  }
  return chain.join(" ")
}

/** Label text in a Mermaid line: node shapes, quoted strings and edge labels, which can hold any word. */
const LABELS = /\[[^\]]*\]|\([^)]*\)|\{[^}]*\}|"[^"]*"|\|[^|]*\|/g

/** The 1-based line of a Mermaid source that first names a node id outside label text, after the diagram's header line. */
export function nodeLine(source: string, nodeId: string): number | undefined {
  const word = new RegExp(`(^|[^\\w-])${nodeId.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}($|[^\\w-])`)
  const lines = source.split("\n")
  const header = lines.findIndex((line) => line.trim() !== "" && !line.trim().startsWith("%%"))
  for (let i = header + 1; i < lines.length; i++) if (word.test(lines[i]!.replace(LABELS, " "))) return i + 1
  return undefined
}
