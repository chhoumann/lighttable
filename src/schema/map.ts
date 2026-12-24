import * as vocab from "../types/vocab.ts"
import { architecture } from "./packet.ts"
import { array, bool, invalid, nullableText, object, oneOf, optional, record, text, type Infer, type Issue, type Schema } from "./runtime.ts"

/*
  The one parser of a whole-repo map, the shape `lighttable map --json`
  prints and the map app loads, and of the enrichment file
  `lighttable map --enrich` reads. test/types/parity.ts checks both against
  src/types/map.ts.
*/

const strings = array(text)
const count: Schema<number> = (v, p, issue) => (typeof v === "number" && Number.isInteger(v) && v >= 0 ? v : invalid(issue, p + " must be a count"))
const share: Schema<number> = (v, p, issue) => (typeof v === "number" && v >= 0 && v <= 1 ? v : invalid(issue, p + " must be within 0..1"))
const kind = oneOf(vocab.IMPORT_KINDS)
const cycle = object({ modules: strings, edges: strings, breakEdges: strings })

const explained = { summary: text, owns: optional(text), invariants: optional(strings), keyTypes: optional(strings) }
const annotations = object({
  nodes: array(object({ id: text, ...explained })),
  edges: array(object({ edge: text, why: text, dataFlow: optional(text) })),
  flows: array(object({ id: text, title: text, summary: optional(text), steps: array(object({ nodeId: text, edge: optional(text), label: text, data: optional(text) })) })),
})

const files = array(object({ path: text, loc: count, exports: strings, moduleId: text, group: text }))
/** A projection's fields after its files, which the folder projection follows with the file-level imports. */
const projection = {
  groups: array(object({ id: text, label: text })),
  modules: array(object({ id: text, label: text, group: text, fanIn: count, fanOut: count, entrypoint: bool })),
  graph: architecture,
  edgeDetails: array(object({ id: text, kinds: array(kind), typeOnly: bool })),
  matrix: object({ order: strings }),
  checks: object({
    cycles: object({ runtime: array(cycle), typeOnly: array(cycle) }),
    chain: array(strings),
    hotspots: array(object({ module: text, fanIn: count, fanOut: count, loc: count, locShare: share, instability: share, role: oneOf(vocab.MODULE_ROLES) })),
    orphans: object({ rules: strings, modules: strings }),
    redundant: array(object({ edge: text, via: strings })),
    indirections: array(object({ module: text, caller: text, callee: optional(text) })),
  }),
  annotations: optional(annotations),
}

const positive: Schema<number> = (v, p, issue) => typeof v === "number" && Number.isInteger(v) && v > 0 ? v : invalid(issue, p + " must be a positive integer")
const site = object({ line: positive, symbols: strings, localDefault: optional(text), exported: optional(text), reads: optional(array(object({ line: positive, symbol: text }))), via: optional(array(object({ file: text, line: positive }))) })
const edges = array(object({ sourceFile: text, targetFile: text, kind, symbols: strings, line: optional(positive), sites: optional(array(site)) }))
const dependents = array(object({ file: text, line: positive, hop: positive, target: text, side: oneOf(["base", "head"] as const) }))
const diff = object({
  base: text,
  files: array(object({ path: text, status: oneOf(vocab.CHANGE_STATUSES), symbols: strings })),
  addedEdges: edges, removedEdges: edges, dependents, affectedTests: dependents,
})

const repoMap = object({
  meta: object({
    name: text, branch: nullableText, head: nullableText, date: nullableText, dirty: bool, adapters: strings,
    sourceRoot: text, excludedFiles: count, unresolvedImports: count, maxModules: count,
  }),
  files,
  fileEdges: edges,
  forwardedEdges: optional(edges),
  dynamicBoundaries: optional(array(object({ file: text, line: positive, kind: oneOf(["import", "require", "worker", "namespace", "escape"] as const), expression: text }))),
  diff: optional(diff),
  ...projection,
  conceptual: optional(object({ files, ...projection, unmappedFiles: array(object({ path: text, loc: count, moduleId: text })) })),
})
export type ParsedRepoMap = Infer<typeof repoMap>

/** A map's JSON, or undefined with every problem reported at its path. */
export function parseRepoMap(value: unknown, issue: Issue): ParsedRepoMap | undefined {
  return repoMap(value, "", issue)
}

/* The enrichment file */

/**
 * A name is a few words: past 48 characters it reads as a description,
 * which belongs in a summary. A summary, a reason or a step is one sentence,
 * and 160 characters keeps it to about four lines of the 340px edge tip.
 */
const NAME_MAX = 48
const TEXT_MAX = 160

const bounded = (max: number): Schema<string> => (v, p, issue) => {
  if (typeof v !== "string") return invalid(issue, p + " must be a string")
  if (!v.trim()) return invalid(issue, p + " is empty")
  return v.length <= max ? v : invalid(issue, `${p} is ${v.length} characters; keep it within ${max}`)
}
const name = bounded(NAME_MAX)
const sentence = bounded(TEXT_MAX)
const slug: Schema<string> = (v, p, issue) => (typeof v === "string" && /^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(v) ? v : invalid(issue, `${p} must be a lowercase slug, such as "map-shell"`))
const given: Schema<string> = (v, p, issue) => (typeof v === "string" && v.trim() ? v : invalid(issue, p + " must be a non-empty string"))
const version: Schema<1> = (v, p, issue) => (v === 1 ? 1 : invalid(issue, `${p} must be 1`))
const view = oneOf(vocab.MAP_VIEWS)
const explainer = { summary: sentence, owns: optional(sentence), invariants: optional(array(sentence)), keyTypes: optional(array(name)) }

const enrichment = object({
  schemaVersion: version,
  concepts: optional(
    array(object({ id: slug, label: name, group: optional(name), ...explainer, foundation: optional(bool), files: optional(array(given)), modules: optional(array(given)) })),
  ),
  modules: optional(record(object(explainer))),
  edges: optional(array(object({ view: optional(view), source: given, target: given, why: sentence, dataFlow: optional(sentence) }))),
  flows: optional(
    array(object({ id: slug, title: name, view: optional(view), summary: optional(sentence), steps: array(object({ nodeId: given, fromNodeId: optional(given), label: sentence, data: optional(sentence) })) })),
  ),
})
export type ParsedMapEnrichment = Infer<typeof enrichment>

/** An enrichment file's JSON, or undefined with every problem reported at its path. */
export function parseMapEnrichment(value: unknown, issue: Issue): ParsedMapEnrichment | undefined {
  return enrichment(value, "", issue)
}
