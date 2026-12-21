import * as vocab from "../types/vocab.ts"
import { architecture } from "./packet.ts"
import { array, bool, invalid, nullableText, object, oneOf, optional, text, type Infer, type Issue, type Schema } from "./runtime.ts"

/*
  The one parser of a whole-repo map, the shape `lighttable map --json`
  prints and the map app loads. test/types/parity.ts checks it against
  src/types/map.ts.
*/

const strings = array(text)
const count: Schema<number> = (v, p, issue) => (typeof v === "number" && Number.isInteger(v) && v >= 0 ? v : invalid(issue, p + " must be a count"))
const share: Schema<number> = (v, p, issue) => (typeof v === "number" && v >= 0 && v <= 1 ? v : invalid(issue, p + " must be within 0..1"))
const kind = oneOf(vocab.IMPORT_KINDS)
const cycle = object({ modules: strings, edges: strings, breakEdges: strings })

const repoMap = object({
  meta: object({
    name: text, branch: nullableText, head: nullableText, date: nullableText, dirty: bool, adapters: strings,
    sourceRoot: text, excludedFiles: count, unresolvedImports: count, maxModules: count,
  }),
  files: array(object({ path: text, loc: count, exports: strings, moduleId: text, group: text })),
  fileEdges: array(object({ sourceFile: text, targetFile: text, kind, symbols: strings })),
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
})
export type ParsedRepoMap = Infer<typeof repoMap>

/** A map's JSON, or undefined with every problem reported at its path. */
export function parseRepoMap(value: unknown, issue: Issue): ParsedRepoMap | undefined {
  return repoMap(value, "", issue)
}
