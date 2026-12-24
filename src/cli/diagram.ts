import { detectType, render, type DiagramType } from "pele"

/*
  What verify knows about a walkthrough diagram: the node ids pele draws for
  its Mermaid source, the same `.pele-node[data-id]` set PeleDiagram binds
  clicks to in the browser, or why pele cannot draw it. pele renders to an
  SVG string in Node, so verify needs no browser.
*/

export interface DiagramError {
  /** pele's error code, e.g. "syntax" or "unsupported-diagram". */
  code: string
  /** What pele says, with the source line it stopped at when it names one. */
  message: string
}

/** The types of the diagrams a packet's walkthrough.json draws, for a build to bundle their renderers. One that does not parse names none: loading it says why. */
export function diagramTypes(walkthrough: string): DiagramType[] {
  try {
    const { sections } = JSON.parse(walkthrough) as { sections: { blocks: { kind: string; source: string }[] }[] }
    return sections.flatMap(({ blocks }) => blocks.filter(({ kind }) => kind === "diagram").flatMap(({ source }) => detectType(source) ?? []))
  } catch {
    return []
  }
}

const NODE_TAG = /<[a-z]+\b[^>]*\bclass="([^"]*)"[^>]*>/g

export function diagramNodeIds(source: string): Set<string> | DiagramError {
  let svg: string
  try {
    svg = render(source).svg
  } catch (error) {
    const { code = "render", line = 0, column = 0, message = String(error) } = error as { code?: string; line?: number; column?: number; message?: string }
    // pele's message opens with "Parse error on line N:" and ends with what it expected.
    const expected = message.trim().split("\n").at(-1) ?? message
    const at = line > 0 ? `line ${line}${column > 0 ? `, column ${column}` : ""}: ${JSON.stringify(source.split("\n")[line - 1]?.trim() ?? "")}; ` : ""
    return { code, message: `${at}${expected}` }
  }
  const ids = new Set<string>()
  for (const [tag, classes] of svg.matchAll(NODE_TAG)) {
    if (!classes!.split(/\s+/).includes("pele-node")) continue
    const id = /\bdata-id="([^"]*)"/.exec(tag)?.[1]
    if (id) ids.add(id)
  }
  return ids
}
