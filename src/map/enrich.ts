import { readFileSync } from "node:fs"
import { homedir } from "node:os"
import { textProblems } from "../privacy.ts"
import { parseMapEnrichment } from "../schema/map.ts"
import type { AnnotatedEdge, AnnotatedFlow, AnnotatedNode, ConceptDef, ConceptualProjection, MapEnrichment, MapProjection, MapView, ModuleExplainer, ProjectionAnnotations, RepoGroup } from "../types/map.ts"
import type { Workspace } from "./adapter.ts"
import { analyzeProjection, type Partition, type ProjectionInput } from "./analyze.ts"
import { dirOf, within, type FolderPartition } from "./extract.ts"

/*
  The concepts and notes an agent writes in an enrichment file, held against
  Layer 1. The file only names things; each name is checked against the
  code, and every one that does not hold fails at once. A concept claims real
  files, so no file sits in two concepts and every file none claims is
  listed. Against a base, a concept can also claim files only the base has.
  The concepts go through analyzeProjection exactly as the folders do, so
  every edge, count, cycle and check comes from the imports, and an edge note
  or a flow step can only point at a module edge the imports already make.
  The file's text rides beside the numbers and changes none.
*/

/** Every way an enrichment file does not hold up, all at once, so one pass of edits can fix them. */
export class EnrichmentError extends Error {
  readonly problems: string[]
  constructor(problems: string[]) {
    super(problems.map((problem) => `  - ${problem}`).join("\n"))
    this.problems = problems
  }
}

/** Absolute folders a machine keeps homes, system files, temp files, mounts, volumes and checkouts in. */
const LOCAL_ROOTS = "Users|home|root|opt|srv|mnt|media|data|etc|var|private|tmp|Volumes|usr|nix|run|workspaces?|builds"
/** A path segment, with the brackets and parentheses route folders such as [id] and (dashboard) use. */
const SEGMENT = String.raw`[\w.@+\-[\]()]+`
/** A file extension: a dot and up to ten letters and digits, at least one a letter, so a version such as v1.2 is none. */
const EXTENSION = String.raw`\.(?=[A-Za-z\d]*[A-Za-z])[A-Za-z\d]{1,10}`
/** Punctuation that ends a sentence or a clause after a path, as in "Reads /repo/config/build.json." */
const CLOSING = String.raw`[.,;:!?)]+`
/**
 * A path that says where a file was written, which a built map would show whoever it is shared with: an absolute
 * path under one of those folders; any other absolute path to a file, a root-level one such as /config.json too,
 * or one in quotes, which may hold spaces, each also at the end of a sentence; a home-relative path, a drive or a
 * file URL. A path inside a URL, a repo-relative path such as src/cli/map.ts and a web route with no extension,
 * such as /map or /api/v1.2/users, name no file on a machine, and pass.
 */
const LOCAL_PATH = new RegExp(
  // A closing ] or ) ends a route folder in a relative path such as src/routes/[id]/page.ts, so neither starts an absolute one.
  String.raw`(?:^|[^\w.:/\-\])])(?:/(?:${LOCAL_ROOTS})/|/${SEGMENT}(?:/${SEGMENT})*${EXTENSION}(?=$|[^\w/.-]|${CLOSING}(?:\s|$))|~/|[A-Za-z]:[\\/])|(["'\`])/(?!/)[^"'\`\n]+${EXTENSION}(?:${CLOSING})?\1|file://`,
)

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

/** Why a `files` entry that names no file exactly cannot be a glob over them, or undefined when it can. Brackets are plain characters, as in a route folder such as src/routes/[id]. */
function patternProblem(pattern: string): string | undefined {
  if (pattern.startsWith("/") || pattern.startsWith("./") || pattern.includes("\\") || pattern.split("/").includes("..")) return `"${pattern}" is not a repo-relative POSIX path, such as src/cli/main.ts`
  if (/[?{}!]/.test(pattern)) return `"${pattern}" uses glob syntax beyond * and **`
  return undefined
}

/** The commit a map compares with: its files and packages, and the folder modules the files sat in. */
export interface Baseline {
  files: readonly { path: string }[]
  workspaces: readonly Workspace[]
  partition: Partition
}

/** The files in each of a partition's modules. */
function filesByModule(paths: readonly string[], { moduleOf }: Partition): Map<string, string[]> {
  const filesOf = new Map<string, string[]>()
  for (const path of paths) {
    const id = moduleOf.get(path)
    if (id !== undefined) filesOf.set(id, [...(filesOf.get(id) ?? []), path])
  }
  return filesOf
}

/** Whether `path` sits in the deepest folder that holds all of `files`. */
function spans(files: readonly string[], path: string): boolean {
  let dir = dirOf(files[0]!)
  while (!files.every((file) => within(file, dir))) dir = dirOf(dir)
  return within(path, dir)
}

/**
 * The head modules that took in a deleted file's old module: those its surviving files closest to the deleted one are
 * in now, when they span its folder. None when no file of the old module survives, however close another module is.
 */
function foldedInto(deleted: string, survivors: readonly string[], folders: Partition, filesOf: ReadonlyMap<string, readonly string[]>): string[] {
  let dir = dirOf(deleted)
  while (dir !== "." && !survivors.some((path) => within(path, dir))) dir = dirOf(dir)
  const homes = new Set(survivors.filter((path) => within(path, dir)).map((path) => folders.moduleOf.get(path)!))
  return [...homes].filter((id) => spans(filesOf.get(id)!, deleted))
}

/**
 * The concepts as a partition of the source files: which files each claims, every claim checked. `before` also has
 * the concepts left with no file at head. Both place the files deleted since `base`.
 */
function conceptPartition(input: ProjectionInput, folders: FolderPartition, concepts: readonly ConceptDef[], problems: string[], base?: Baseline): { head: Partition; before: Partition } {
  const paths = input.files.map((file) => file.path)
  const known = new Set(paths)
  const old = base?.files.map((file) => file.path) ?? []
  const deleted = old.filter((path) => !known.has(path))
  const gone = new Set(deleted)
  const filesOf = filesByModule(paths, folders)
  const oldFilesOf = base ? filesByModule(old, base.partition) : new Map<string, string[]>()
  const owner = new Map<string, string>()
  const shared = new Map<string, string[]>()
  const ids = new Map<string, number>()
  const labels = new Map<string, number>()
  const claim = (path: string, concept: string) => {
    const other = owner.get(path)
    if (other === undefined) owner.set(path, concept)
    else if (other !== concept) shared.set(pair(other, concept), [...(shared.get(pair(other, concept)) ?? []), gone.has(path) ? `${path} (deleted since the base)` : path])
  }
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
      if (known.has(pattern) || gone.has(pattern)) return claimed.add(pattern)
      const form = patternProblem(pattern)
      if (form) return problems.push(`${where}: ${form}`)
      if (!pattern.includes("*")) return problems.push(`${where}: "${pattern}" is no source file lighttable maps (it reads TypeScript and JavaScript, and leaves out tests, declarations and stories)`)
      const glob = globRegExp(pattern)
      const matched = [...paths, ...deleted].filter((path) => glob.test(path))
      if (!matched.length) problems.push(`${where}: "${pattern}" matches no source file`)
      for (const path of matched) claimed.add(path)
    })
    concept.modules?.forEach((id, j) => {
      // A module only the base has still names the files it held, wherever head groups the ones left.
      const files = filesOf.get(id) ?? oldFilesOf.get(id)
      if (files) for (const path of files) claimed.add(path)
      else problems.push(`${at}.modules[${j}]: "${id}" is no folder module; use one of ${quoted(new Set([...filesOf.keys(), ...oldFilesOf.keys()]))}`)
    })
    for (const path of claimed) claim(path, concept.id)
  })
  // A deleted file nothing claims yet goes to the module head's own grouping gives it. Where that could only be a `core`
  // module, it stays with its old module, or with the one that took in what is left of it.
  const groupOf = new Map(folders.modules.map((module) => [module.id, module.group]))
  // A package deleted whole was still one of its own, not part of the package around it. One with files left is whatever head makes of it.
  const goneWorkspaces = base?.workspaces.filter((item) => !paths.some((path) => within(path, item.dir))) ?? []
  for (const path of deleted) {
    if (owner.has(path)) continue
    const id = base!.partition.moduleOf.get(path)!
    const { group, module } = folders.place(path, goneWorkspaces)
    const near = filesOf.has(id) ? [id] : foldedInto(path, oldFilesOf.get(id)!.filter((file) => known.has(file)), folders, filesOf)
    const homes = module === undefined ? near.filter((home) => groupOf.get(home) === group) : [module]
    for (const concept of concepts) if (homes.length && homes.every((home) => concept.modules?.includes(home))) claim(path, concept.id)
  }
  for (const [key, files] of shared) {
    const [first, second] = JSON.parse(key) as [string, string]
    problems.push(`"${first}" and "${second}" both claim ${files.length === 1 ? "" : `${files.length} files: `}${files.join(", ")}; give each file to one concept`)
  }
  const partition = (defined: readonly ConceptDef[]): Partition => {
    const groups: RepoGroup[] = []
    for (const concept of defined) {
      const group = concept.group ?? concept.label
      if (!groups.some((item) => item.id === group)) groups.push({ id: group, label: group })
    }
    return {
      groups,
      modules: defined.map((concept) => ({ id: concept.id, label: concept.label, group: concept.group ?? concept.label, ...(concept.foundation === undefined ? {} : { foundation: concept.foundation }) })),
      moduleOf: owner,
    }
  }
  const alive = new Set(paths.map((path) => owner.get(path)))
  return { head: partition(concepts.filter((concept) => alive.has(concept.id))), before: partition(concepts) }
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

/**
 * A concept folded with foundation: true that imports one left on the map. The Foundation Bar draws no lines out of
 * a hub, so the map would hide that dependency and the matrix would list the hub after what it uses, which
 * lighttable verify refuses in a packet's system map too.
 */
function hubProblems(concepts: readonly ConceptDef[], projection: Pick<MapProjection, "graph">): string[] {
  const folded = new Set(projection.graph.nodes.filter((node) => node.foundation).map((node) => node.id))
  return concepts.flatMap((concept, i) => {
    if (concept.foundation !== true) return []
    const kept = projection.graph.edges.filter((edge) => edge.source === concept.id && !folded.has(edge.target)).map((edge) => edge.target)
    return kept.length ? [`concepts[${i}].foundation: "${concept.id}" imports ${quoted(kept)}, which ${kept.length === 1 ? "stays" : "stay"} on the map, and the Foundation Bar draws no lines out of a hub; fold ${kept.length === 1 ? "it" : "them"} too, or drop foundation`] : []
  })
}

export interface Grounded {
  /** The folder projection's notes, when the file has any for it. */
  annotations?: ProjectionAnnotations
  /** The concepts' projection, when the file defines concepts. */
  conceptual?: ConceptualProjection
  /** The concepts with the files deleted since the base, for markChanges. */
  before?: Partition
}

/**
 * Projects `enrichment` onto the files and imports in `input`: its concepts
 * through analyzeProjection, its notes and flows onto the view each names.
 * Throws an EnrichmentError naming every claim the code does not back. With a
 * `base`, a concept may claim files only that commit has; notes and flows
 * still describe head.
 */
export function groundEnrichment(input: ProjectionInput, folders: { partition: FolderPartition; projection: Pick<MapProjection, "graph"> }, enrichment: MapEnrichment, base?: Baseline): Grounded {
  const problems: string[] = []
  // An empty list defines no concepts, as an absent one does: the file only annotates the folders.
  const defined = enrichment.concepts?.length ? enrichment.concepts : undefined
  const concepts = defined && conceptPartition(input, folders.partition, defined, problems, base)
  // With a claim that failed, the concepts' edges are not the code's, so nothing is checked against them.
  const projection = concepts && !problems.length ? analyzeProjection(input, concepts.head) : undefined
  if (projection) problems.push(...hubProblems(defined!, projection))
  const views = new Map<MapView, View>([["folders", viewOf("folders", folders.projection)]])
  if (projection) views.set("conceptual", viewOf("conceptual", projection))
  const fallback: MapView = defined ? "conceptual" : "folders"
  /** The view an entry names, or undefined when it cannot be checked. */
  const viewAt = (at: string, name: MapView = fallback) => {
    if (name === "conceptual" && !defined) problems.push(`${at}.view is conceptual, but the file defines no concepts`)
    return views.get(name)
  }

  const notes = new Map<MapView, ProjectionAnnotations>([...views.keys()].map((name) => [name, { nodes: [], edges: [], flows: [] }]))
  if (projection) notes.get("conceptual")!.nodes.push(...defined!.map((concept) => explained(concept.id, concept)))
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
      before: concepts!.before,
    }),
  }
}
