import { readFileSync } from "node:fs"
import { homedir } from "node:os"
import { textProblems } from "../privacy.ts"
import { parseMapEnrichment } from "../schema/map.ts"
import type { AnnotatedEdge, AnnotatedFlow, AnnotatedNode, ConceptDef, ConceptualProjection, MapEnrichment, MapProjection, MapView, ModuleExplainer, ProjectionAnnotations, RepoGroup } from "../types/map.ts"
import { analyzeProjection, type Partition, type ProjectionInput } from "./analyze.ts"

/*
  The concepts and notes an agent writes in an enrichment file, held against
  Layer 1. The file only names things; each name is checked against the
  code, and every one that does not hold fails at once. A concept claims real
  files, so no file sits in two concepts and every file none claims is
  listed. The concepts go through analyzeProjection exactly as the folders
  do, so every edge, count, cycle and check comes from the imports, and an
  edge note or a flow step can only point at a module edge the imports
  already make. The file's text rides beside the numbers and changes none.
*/

/** Every way an enrichment file does not hold up, all at once, so one pass of edits can fix them. */
export class EnrichmentError extends Error {
  readonly problems: string[]
  constructor(problems: string[]) {
    super(problems.map((problem) => `  - ${problem}`).join("\n"))
    this.problems = problems
  }
}

/** A path that says where a file was written: under a home, a temp or volume folder, or a drive. A built map goes to whoever it is shared with. */
const LOCAL_PATH = /(?:^|[^\w.-])(?:\/(?:Users|home|root|private|tmp|var\/folders|Volumes|mnt)\/|~\/|[A-Za-z]:[\\/])|file:\/\//

/** Each string in `value` that breaks the rules a packet's text keeps, or names a local path, at its JSON path. */
function privacyProblems(value: unknown, at: string, local: readonly string[]): string[] {
  if (typeof value === "string") {
    const problems = textProblems(value).map((problem) => `${at} ${problem.replace(/^line 1 /, "")}`)
    if (LOCAL_PATH.test(value) || local.some((dir) => value.includes(dir))) problems.push(`${at} names a local path; keep paths relative to the repo`)
    return problems
  }
  if (Array.isArray(value)) return value.flatMap((item, i) => privacyProblems(item, `${at}[${i}]`, local))
  if (value && typeof value === "object") return Object.entries(value).flatMap(([key, item]) => privacyProblems(item, at ? `${at}.${key}` : key, local))
  return []
}

/** The enrichment in `raw`, checked field by field and for privacy, or an EnrichmentError naming every problem. `root` is the mapped folder, which no text may name. */
export function parseEnrichment(raw: unknown, root: string): MapEnrichment {
  const problems: string[] = []
  const parsed = parseMapEnrichment(raw, (problem) => problems.push(problem))
  problems.push(...privacyProblems(raw, "", [root, homedir()].filter((dir) => dir.length > 1)))
  if (!parsed || problems.length) throw new EnrichmentError(problems)
  return parsed
}

/** Reads an enrichment file as JSON and parses it. */
export function loadEnrichment(file: string, root: string): MapEnrichment {
  let raw: unknown
  try {
    raw = JSON.parse(readFileSync(file, "utf8"))
  } catch (error) {
    throw new EnrichmentError([error instanceof SyntaxError ? `it is not JSON: ${error.message}` : String(error)])
  }
  return parseEnrichment(raw, root)
}

/* Concepts */

const pair = (source: string, target: string) => JSON.stringify([source, target])
const quoted = (ids: Iterable<string>) => [...ids].map((id) => `"${id}"`).join(", ")

/** `*` within one folder, `**` across any number of them. */
const globRegExp = (glob: string) =>
  new RegExp(`^${glob.split(/(\*\*\/|\*\*|\*)/).map((part) => (part === "**/" ? "(?:.*/)?" : part === "**" ? ".*" : part === "*" ? "[^/]*" : part.replace(/[.+?^${}()|[\]\\]/g, "\\$&"))).join("")}$`)

/** Why a `files` entry cannot name source files, or undefined when it can. */
function patternProblem(pattern: string): string | undefined {
  if (pattern.startsWith("/") || pattern.startsWith("./") || pattern.includes("\\") || pattern.split("/").includes("..")) return `"${pattern}" is not a repo-relative POSIX path, such as src/cli/main.ts`
  if (/[?[\]{}!]/.test(pattern)) return `"${pattern}" uses glob syntax beyond * and **`
  return undefined
}

/** The concepts as a partition of the source files: which files each claims, every claim checked. */
function conceptPartition(input: ProjectionInput, folders: Partition, concepts: readonly ConceptDef[], problems: string[]): Partition {
  const paths = input.files.map((file) => file.path)
  const known = new Set(paths)
  const filesOf = new Map<string, string[]>()
  for (const path of paths) {
    const id = folders.moduleOf.get(path)
    if (id !== undefined) filesOf.set(id, [...(filesOf.get(id) ?? []), path])
  }
  const owner = new Map<string, string>()
  const shared = new Map<string, string[]>()
  const ids = new Map<string, number>()
  const labels = new Map<string, number>()
  concepts.forEach((concept, i) => {
    const at = `concepts[${i}]`
    if (ids.has(concept.id)) problems.push(`${at}.id "${concept.id}" repeats concepts[${ids.get(concept.id)}]`)
    else ids.set(concept.id, i)
    if (labels.has(concept.label)) problems.push(`${at}.label "${concept.label}" repeats concepts[${labels.get(concept.label)}]`)
    else labels.set(concept.label, i)
    if (!concept.files?.length && !concept.modules?.length) problems.push(`${at} ("${concept.id}") claims no files; give it files, modules or both`)
    const claimed = new Set<string>()
    concept.files?.forEach((pattern, j) => {
      const where = `${at}.files[${j}]`
      const form = patternProblem(pattern)
      if (form) return problems.push(`${where}: ${form}`)
      if (!pattern.includes("*")) {
        if (known.has(pattern)) claimed.add(pattern)
        else problems.push(`${where}: "${pattern}" is no source file lighttable maps (it reads TypeScript and JavaScript, and leaves out tests, declarations and stories)`)
        return
      }
      const glob = globRegExp(pattern)
      const matched = paths.filter((path) => glob.test(path))
      if (!matched.length) problems.push(`${where}: "${pattern}" matches no source file`)
      for (const path of matched) claimed.add(path)
    })
    concept.modules?.forEach((id, j) => {
      const files = filesOf.get(id)
      if (files) for (const path of files) claimed.add(path)
      else problems.push(`${at}.modules[${j}]: "${id}" is no folder module; use one of ${quoted(filesOf.keys())}`)
    })
    for (const path of claimed) {
      const other = owner.get(path)
      if (other === undefined) owner.set(path, concept.id)
      else if (other !== concept.id) shared.set(pair(other, concept.id), [...(shared.get(pair(other, concept.id)) ?? []), path])
    }
  })
  for (const [key, files] of shared) {
    const [first, second] = JSON.parse(key) as [string, string]
    problems.push(`"${first}" and "${second}" both claim ${files.length === 1 ? "" : `${files.length} files: `}${files.join(", ")}; give each file to one concept`)
  }
  const groups: RepoGroup[] = []
  for (const concept of concepts) {
    const group = concept.group ?? concept.label
    if (!groups.some((item) => item.id === group)) groups.push({ id: group, label: group })
  }
  return {
    groups,
    modules: concepts.map((concept) => ({ id: concept.id, label: concept.label, group: concept.group ?? concept.label, ...(concept.foundation === undefined ? {} : { foundation: concept.foundation }) })),
    moduleOf: owner,
  }
}

/* Notes and flows */

const explained = (id: string, { summary, owns, invariants, keyTypes }: ModuleExplainer): AnnotatedNode => ({
  id,
  summary,
  ...(owns ? { owns } : {}),
  ...(invariants?.length ? { invariants } : {}),
  ...(keyTypes?.length ? { keyTypes } : {}),
})

/** One view's nodes and real module edges, to check names against. */
interface View {
  name: MapView
  nodes: Set<string>
  edges: Set<string>
}

const viewOf = (name: MapView, projection: Pick<MapProjection, "graph">): View => ({ name, nodes: new Set(projection.graph.nodes.map((node) => node.id)), edges: new Set(projection.graph.edges.map((edge) => edge.id)) })

/** Why `source -> target` is no edge of `view`, and so what `fails`, or undefined when the imports make it. */
function missingEdge(view: View, source: string, target: string, fails: string): string | undefined {
  if (view.edges.has(pair(source, target))) return undefined
  const reverse = view.edges.has(pair(target, source)) ? `; "${target}" imports "${source}", the other way` : ""
  return `nothing in "${source}" imports "${target}" in the ${view.name} view, so ${fails}${reverse}`
}

function unknownNode(view: View, at: string, id: string): string | undefined {
  return view.nodes.has(id) ? undefined : `${at}: "${id}" is no node of the ${view.name} view; use one of ${quoted([...view.nodes].sort())}`
}

export interface Grounded {
  /** The folder projection's notes, when the file has any for it. */
  annotations?: ProjectionAnnotations
  /** The concepts' projection, when the file defines concepts. */
  conceptual?: ConceptualProjection
}

/**
 * Projects `enrichment` onto the files and imports in `input`: its concepts
 * through analyzeProjection, its notes and flows onto the view each names.
 * Throws an EnrichmentError naming every claim the code does not back.
 */
export function groundEnrichment(input: ProjectionInput, folders: { partition: Partition; projection: Pick<MapProjection, "graph"> }, enrichment: MapEnrichment): Grounded {
  const problems: string[] = []
  const concepts = enrichment.concepts && conceptPartition(input, folders.partition, enrichment.concepts, problems)
  // With a claim that failed, the concepts' edges are not the code's, so nothing is checked against them.
  const projection = concepts && !problems.length ? analyzeProjection(input, concepts) : undefined
  const views = new Map<MapView, View>([["folders", viewOf("folders", folders.projection)]])
  if (projection) views.set("conceptual", viewOf("conceptual", projection))
  const fallback: MapView = enrichment.concepts ? "conceptual" : "folders"
  /** The view an entry names, or undefined when it cannot be checked. */
  const viewAt = (at: string, name: MapView = fallback) => {
    if (name === "conceptual" && !enrichment.concepts) problems.push(`${at}.view is conceptual, but the file defines no concepts`)
    return views.get(name)
  }

  const notes = new Map<MapView, ProjectionAnnotations>([...views.keys()].map((name) => [name, { nodes: [], edges: [], flows: [] }]))
  if (projection) notes.get("conceptual")!.nodes.push(...enrichment.concepts!.map((concept) => explained(concept.id, concept)))
  for (const [id, explainer] of Object.entries(enrichment.modules ?? {})) {
    const problem = unknownNode(views.get("folders")!, `modules.${id}`, id)
    if (problem) problems.push(problem)
    else notes.get("folders")!.nodes.push(explained(id, explainer))
  }

  const annotated = new Map<string, string>()
  enrichment.edges?.forEach((note, i) => {
    const at = `edges[${i}]`
    const view = viewAt(at, note.view)
    if (!view) return
    const unknown = [unknownNode(view, `${at}.source`, note.source), unknownNode(view, `${at}.target`, note.target)].filter((problem) => problem !== undefined)
    if (unknown.length) return problems.push(...unknown)
    const missing = missingEdge(view, note.source, note.target, "there is no edge to annotate")
    if (missing) return problems.push(`${at}: ${missing}`)
    const key = `${view.name} ${pair(note.source, note.target)}`
    if (annotated.has(key)) return problems.push(`${at} annotates ${note.source} -> ${note.target} again, after ${annotated.get(key)}`)
    annotated.set(key, at)
    const edge: AnnotatedEdge = { edge: pair(note.source, note.target), why: note.why, ...(note.dataFlow ? { dataFlow: note.dataFlow } : {}) }
    notes.get(view.name)!.edges.push(edge)
  })

  const flowIds = new Map<string, string>()
  enrichment.flows?.forEach((flow, i) => {
    const at = `flows[${i}]`
    if (flowIds.has(flow.id)) problems.push(`${at}.id "${flow.id}" repeats ${flowIds.get(flow.id)}`)
    else flowIds.set(flow.id, at)
    if (flow.steps.length < 2) problems.push(`${at}.steps holds ${flow.steps.length === 1 ? "one step" : "no steps"}; a flow walks at least two`)
    const view = viewAt(at, flow.view)
    if (!view) return
    let valid = true
    const steps = flow.steps.map((step, j) => {
      const where = `${at}.steps[${j}]`
      const unknown = [unknownNode(view, `${where}.nodeId`, step.nodeId), step.fromNodeId === undefined ? undefined : unknownNode(view, `${where}.fromNodeId`, step.fromNodeId)].filter((problem) => problem !== undefined)
      problems.push(...unknown)
      valid &&= !unknown.length
      if (unknown.length) return undefined
      let edge: string | undefined
      if (step.fromNodeId !== undefined) {
        const missing = missingEdge(view, step.fromNodeId, step.nodeId, "the step cannot arrive from it")
        if (missing) {
          problems.push(`${where}: ${missing}`)
          valid = false
        } else edge = pair(step.fromNodeId, step.nodeId)
      } else if (j > 0 && view.edges.has(pair(flow.steps[j - 1]!.nodeId, step.nodeId))) edge = pair(flow.steps[j - 1]!.nodeId, step.nodeId)
      return { nodeId: step.nodeId, ...(edge ? { edge } : {}), label: step.label, ...(step.data ? { data: step.data } : {}) }
    })
    if (!valid) return
    const annotatedFlow: AnnotatedFlow = { id: flow.id, title: flow.title, ...(flow.summary ? { summary: flow.summary } : {}), steps: steps.filter((step) => step !== undefined) }
    notes.get(view.name)!.flows.push(annotatedFlow)
  })

  if (problems.length) throw new EnrichmentError(problems)
  const some = (name: MapView) => {
    const note = notes.get(name)
    return note && (note.nodes.length || note.edges.length || note.flows.length) ? { annotations: note } : {}
  }
  const loc = new Map(input.files.map((file) => [file.path, file.loc]))
  return {
    ...some("folders"),
    ...(projection && {
      conceptual: {
        ...(({ unmapped: _, ...rest }) => rest)(projection),
        unmappedFiles: projection.unmapped.map((path) => ({ path, loc: loc.get(path)!, moduleId: folders.partition.moduleOf.get(path)! })),
        ...some("conceptual"),
      },
    }),
  }
}
