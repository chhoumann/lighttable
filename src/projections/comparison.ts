/*
  The one owner of the githubnext/projections JSON contract lighttable reads.
  A `projections.comparison` v0 document holds two whole extractions (before
  and after) and a change list keyed by item id. lighttable never runs
  Projections: it parses a saved document, strips it to the changed items and
  the context Projections names for them (for a system map, also the
  unchanged system one hop around them), and stores that. Everything here is
  pure and browser-safe, so the CLI, verify, the mappers and the evidence
  drawer all read one parsed shape.
*/

export const COMPARISON_FORMAT = "projections.comparison"
export const EXTRACTION_FORMAT = "projections.extraction"
/** The only format version lighttable has tested. Projections changes its v0 formats weekly, so anything else is refused, not guessed at. */
export const FORMAT_VERSION = 0

export type ItemStatus = "added" | "removed" | "modified" | "unchanged"
export type Side = "before" | "after"

export interface Evidence {
  kind?: string
  source?: string
  location?: { line?: number }
}

/** An entity, or a relationship when it has `from` and `to`. */
export interface Item {
  id: string
  kind: string
  label?: string
  from?: string
  to?: string
  data?: Record<string, unknown>
  evidence?: Evidence[]
  confidence?: string
  previousIds?: string[]
}

export interface Extraction {
  protocolVersion: number
  /** e.g. `database/v0`, `architecture/v0`, `graph/v0`, `api/v0`. */
  schema: string
  presence?: string
  metadata?: Record<string, unknown>
  entities: Item[]
  relationships: Item[]
}

export interface Revision {
  kind?: string
  ref?: string
  commit?: string
  dirty?: boolean
}

export interface ExtractionDocument {
  format: typeof EXTRACTION_FORMAT
  version: typeof FORMAT_VERSION
  digest?: string
  projection: { id: string; title?: string; renderer?: string }
  provenance: { toolchain?: { projections?: string }; revision?: Revision; limitations?: string[]; [key: string]: unknown }
  extraction: Extraction
}

export interface Change {
  id: string
  collection: "entities" | "relationships"
  status: ItemStatus
  correspondence: string
  before: string[]
  after: string[]
  context?: { before: string[]; after: string[]; rules?: string[] }
  summary?: string
}

export interface Step {
  kind?: "remove" | "restructure" | "add"
  changes: string[]
  summary?: string
}

/** One structural rule `projections enforce` judged, named `<projection>/<rule>`. An advisory rule that is violated warns. */
export interface EnforceRule {
  id: string
  status: "pass" | "fail" | "warn"
  /** What the rule requires, when the output says. */
  message?: string
}

export interface EnforceResult {
  status: "pass" | "fail"
  /** Rules the run judged, when the output says. */
  rulesChecked?: number
  violations?: number
  warnings?: number
  /** Rule ids that failed. */
  failedRules?: string[]
  /** Every rule the output names, in its order. */
  rules?: EnforceRule[]
  summary?: string
}

/** What lighttable adds when it strips a comparison, so a reader can see what was dropped. */
export interface StrippedFacts {
  /** The byte size and sha256 of the document `lighttable extract` read. */
  source: { bytes: number; sha256: string }
  /** Per side, per kept entity: how many items it points at were dropped, keyed `<relationship kind>:<target kind>`, e.g. `contains:column`. */
  hidden: Record<Side, Record<string, Record<string, number>>>
  enforce?: EnforceResult
}

export interface ComparisonDocument {
  format: typeof COMPARISON_FORMAT
  version: typeof FORMAT_VERSION
  before: ExtractionDocument
  after: ExtractionDocument
  comparator: { id: string; digest?: string }
  notices?: string[]
  comparison: {
    protocolVersion: number
    steps: Step[]
    changes: Change[]
    order?: unknown
    reverseSteps?: Step[]
    variation?: unknown
    metadata?: Record<string, unknown>
  }
  /** Present on a document `lighttable extract` stripped. */
  lighttable?: StrippedFacts
}

export class ProjectionsFormatError extends Error {}

const STATUSES: readonly string[] = ["added", "removed", "modified", "unchanged"]
const isObject = (value: unknown): value is Record<string, any> => Boolean(value) && typeof value === "object" && !Array.isArray(value)
const isText = (value: unknown): value is string => typeof value === "string" && value.length > 0
const isIds = (value: unknown): value is string[] => Array.isArray(value) && value.every(isText)

function fail(message: string): never {
  throw new ProjectionsFormatError(message)
}

/** The format and version line every refusal leads with, so the reader sees what they gave before what is wrong with it. */
function envelope(json: unknown): { format: unknown; version: unknown } {
  if (!isObject(json)) fail("Not a Projections document: expected a JSON object with format and version.")
  return { format: json.format, version: json.version }
}

function parseItems(items: unknown, where: string, relationships: boolean): Item[] {
  if (!Array.isArray(items)) fail(`${where} must be an array.`)
  return items.map((item, i) => {
    if (!isObject(item) || !isText(item.id) || !isText(item.kind)) fail(`${where}[${i}] needs a string id and kind.`)
    if (relationships && (!isText(item.from) || !isText(item.to))) fail(`${where}[${i}] (${item.id}) needs from and to.`)
    return item as Item
  })
}

function parseExtractionDocument(json: unknown, where: string): ExtractionDocument {
  const { format, version } = envelope(json)
  const doc = json as Record<string, any>
  if (format !== EXTRACTION_FORMAT || version !== FORMAT_VERSION) fail(`${where} is ${String(format)} version ${String(version)}; lighttable reads ${EXTRACTION_FORMAT} version ${FORMAT_VERSION}.`)
  if (!isObject(doc.projection) || !isText(doc.projection.id)) fail(`${where}.projection.id is missing.`)
  if (!isObject(doc.provenance)) fail(`${where}.provenance is missing.`)
  const extraction = doc.extraction
  if (!isObject(extraction) || !isText(extraction.schema)) fail(`${where}.extraction.schema is missing.`)
  parseItems(extraction.entities, `${where}.extraction.entities`, false)
  parseItems(extraction.relationships, `${where}.extraction.relationships`, true)
  return doc as ExtractionDocument
}

/**
 * Parses a `projections.comparison` v0 document, whole or stripped. Throws
 * ProjectionsFormatError naming what is wrong, and refuses any other format
 * or version: a single-revision `projections.extraction` names the command
 * that makes a comparison from it.
 */
export function parseComparison(json: unknown): ComparisonDocument {
  const { format, version } = envelope(json)
  if (format === EXTRACTION_FORMAT) {
    fail(`This is a single-revision ${EXTRACTION_FORMAT}, not a comparison. Compare two revisions first: projections compare <base>..<head> -p <id> --output comparison.json.`)
  }
  if (format !== COMPARISON_FORMAT) fail(`Unknown format ${JSON.stringify(format)}; lighttable reads ${COMPARISON_FORMAT} version ${FORMAT_VERSION}.`)
  if (version !== FORMAT_VERSION) {
    fail(`${COMPARISON_FORMAT} version ${JSON.stringify(version)} is not supported; lighttable reads version ${FORMAT_VERSION}. Use the Projections release that wrote version ${FORMAT_VERSION}, or update lighttable.`)
  }
  const doc = json as Record<string, any>
  const before = parseExtractionDocument(doc.before, "before")
  const after = parseExtractionDocument(doc.after, "after")
  if (before.extraction.schema !== after.extraction.schema) fail(`before is ${before.extraction.schema} but after is ${after.extraction.schema}; a comparison compares one schema.`)
  if (!isObject(doc.comparator) || !isText(doc.comparator.id)) fail("comparator.id is missing.")
  const comparison = doc.comparison
  if (!isObject(comparison)) fail("comparison is missing.")
  if (!Array.isArray(comparison.steps)) fail("comparison.steps must be an array.")
  if (!Array.isArray(comparison.changes)) fail("comparison.changes must be an array.")
  comparison.changes.forEach((change: unknown, i: number) => {
    const at = `comparison.changes[${i}]`
    if (!isObject(change) || !isText(change.id)) fail(`${at} needs an id.`)
    if (change.collection !== "entities" && change.collection !== "relationships") fail(`${at} (${change.id}) has collection ${JSON.stringify(change.collection)}.`)
    if (!STATUSES.includes(change.status)) fail(`${at} (${change.id}) has status ${JSON.stringify(change.status)}.`)
    if (!isIds(change.before) || !isIds(change.after)) fail(`${at} (${change.id}) needs before and after id lists.`)
    if (change.context !== undefined && (!isObject(change.context) || !isIds(change.context.before) || !isIds(change.context.after))) fail(`${at} (${change.id}) has a malformed context.`)
  })
  return doc as ComparisonDocument
}

/* Reading a parsed document */

export interface ItemIndex {
  before: Map<string, Item>
  after: Map<string, Item>
}

export function indexItems(doc: ComparisonDocument): ItemIndex {
  const index = (side: Side) => new Map([...doc[side].extraction.entities, ...doc[side].extraction.relationships].map((item) => [item.id, item]))
  return { before: index("before"), after: index("after") }
}

/** The schema both revisions were extracted in, e.g. `database/v0`. */
export const schemaOf = (doc: ComparisonDocument): string => doc.after.extraction.schema

/** Changes that change something: an `unchanged` change only carries volatile variation. */
export const realChanges = (doc: ComparisonDocument): Change[] => doc.comparison.changes.filter((change) => change.status !== "unchanged")

export interface ChangeCounts {
  added: number
  removed: number
  modified: number
  /** From the comparator's compatibility metadata, when it writes one. */
  breaking?: number
}

/** Compatibility counts a comparator wrote, e.g. the api compatibility comparator's `{breaking, additive, compatible}`. */
export function compatibilityCounts(doc: ComparisonDocument): Record<string, number> | undefined {
  const counts = (doc.comparison.metadata as { compatibility?: { counts?: unknown } } | undefined)?.compatibility?.counts
  if (!isObject(counts)) return undefined
  const numbers = Object.entries(counts).filter((entry): entry is [string, number] => Number.isInteger(entry[1]))
  return numbers.length ? Object.fromEntries(numbers) : undefined
}

/** How many items were added, removed and modified, counted over entities and relationships alike. */
export function changeCounts(doc: ComparisonDocument): ChangeCounts {
  const counts: ChangeCounts = { added: 0, removed: 0, modified: 0 }
  for (const change of realChanges(doc)) counts[change.status as "added" | "removed" | "modified"]++
  const breaking = compatibilityCounts(doc)?.breaking
  if (breaking !== undefined) counts.breaking = breaking
  return counts
}

/** The commit each side was extracted at, when Projections extracted a commit rather than a working tree or a supplied file. */
export function revisionCommit(doc: ComparisonDocument, side: Side): string | undefined {
  const revision = doc[side].provenance.revision
  return revision?.kind === "commit" && isText(revision.commit) ? revision.commit : undefined
}

export const toolchainOf = (doc: ComparisonDocument): string | undefined => doc.after.provenance.toolchain?.projections ?? doc.before.provenance.toolchain?.projections

/** What a projection proof states about a stored comparison, read from the comparison itself. */
export interface ComparisonFacts {
  projectionId: string
  schema: string
  comparator: string
  toolchain?: string
  counts: ChangeCounts
  enforce?: Pick<EnforceResult, "status" | "rulesChecked" | "violations" | "summary">
}

export function comparisonFacts(doc: ComparisonDocument): ComparisonFacts {
  const toolchain = toolchainOf(doc)
  const enforce = doc.lighttable?.enforce
  return {
    projectionId: doc.after.projection.id,
    schema: schemaOf(doc),
    comparator: doc.comparator.id,
    ...(toolchain ? { toolchain } : {}),
    counts: changeCounts(doc),
    ...(enforce
      ? {
          enforce: {
            status: enforce.status,
            ...(enforce.rulesChecked !== undefined ? { rulesChecked: enforce.rulesChecked } : {}),
            ...(enforce.violations !== undefined ? { violations: enforce.violations } : {}),
            ...(enforce.summary ? { summary: enforce.summary } : {}),
          },
        }
      : {}),
  }
}

/* Field diffs */

export interface FieldChange {
  /** Dotted path under `data`, e.g. `nullable` or `contract.type.text`. */
  path: string
  before: unknown
  after: unknown
}

const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b)

/**
 * The fields that differ between two `data` objects, sorted by path. Objects
 * are walked key by key; arrays and scalars compare whole, so a reordered
 * list reads as one change. Projections marks an item `modified` without
 * saying which field moved, so this is how a reader finds out.
 */
export function fieldDiff(before: unknown, after: unknown, at = ""): FieldChange[] {
  if (isObject(before) && isObject(after)) {
    return [...new Set([...Object.keys(before), ...Object.keys(after)])]
      .sort()
      .flatMap((key) => fieldDiff(before[key], after[key], at ? `${at}.${key}` : key))
  }
  return same(before, after) ? [] : [{ path: at, before, after }]
}

/** A value as one short line: strings bare, absent as "none", the rest as JSON. */
export function showValue(value: unknown): string {
  if (value === undefined || value === null) return "none"
  if (typeof value === "string") return value
  return JSON.stringify(value)
}

export const describeFieldChange = (change: FieldChange): string => `${change.path}: ${showValue(change.before)} to ${showValue(change.after)}`

/* Change rows: one readable line per change, for every schema */

export interface ChangeRow {
  id: string
  status: Exclude<ItemStatus, "unchanged">
  collection: Change["collection"]
  kind: string
  label: string
  /** The comparator's own words, when it writes them. */
  summary?: string
  /** For a modified item: each field that changed. */
  fields: FieldChange[]
  /** `path:line` of the first evidence, on the side that still has the item. */
  evidence?: string
}

export function evidenceOf(item: Item | undefined): string | undefined {
  const first = item?.evidence?.find((evidence) => isText(evidence.source))
  if (!first) return undefined
  return first.location?.line ? `${first.source}:${first.location.line}` : first.source
}

/** Every real change, in the comparator's step order, with its item's kind, label, summary and field diff. */
export function changeRows(doc: ComparisonDocument): ChangeRow[] {
  const items = indexItems(doc)
  const order = new Map(doc.comparison.steps.flatMap((step) => step.changes).map((id, i) => [id, i]))
  return realChanges(doc)
    .map((change, i) => ({ change, rank: order.get(change.id) ?? order.size + i }))
    .sort((a, b) => a.rank - b.rank)
    .map(({ change }): ChangeRow => {
      const before = change.before.length === 1 ? items.before.get(change.before[0]!) : undefined
      const after = change.after.length === 1 ? items.after.get(change.after[0]!) : undefined
      const shown = after ?? before
      return {
        id: change.id,
        status: change.status as ChangeRow["status"],
        collection: change.collection,
        kind: shown?.kind ?? change.collection,
        label: shown?.label ?? change.id,
        summary: change.summary,
        fields: change.status === "modified" && before && after ? fieldDiff(before.data ?? {}, after.data ?? {}) : [],
        evidence: evidenceOf(shown),
      }
    })
}

/* Stripping */

/** Every item id a change names, per side: its own ids and its context. */
export function referencedIds(doc: ComparisonDocument): Record<Side, Set<string>> {
  const ids = { before: new Set<string>(), after: new Set<string>() }
  for (const change of doc.comparison.changes) {
    for (const side of ["before", "after"] as const) {
      for (const id of change[side]) ids[side].add(id)
      for (const id of change.context?.[side] ?? []) ids[side].add(id)
    }
  }
  return ids
}

/** Schemas lighttable draws as a system map; their strip keeps the unchanged system around the change. */
const MAP_SCHEMAS = new Set(["architecture/v0", "graph/v0"])

/**
 * What a strip keeps: every item a change or its context names and, for a
 * system map, each entity one relationship away from those and every
 * relationship between kept entities. That is the system around the change
 * (its callers, callees and container) without a second hop, which would be
 * context of context; the map then folds a fan-out of alike leaves.
 */
function keptIds(doc: ComparisonDocument): Record<Side, Set<string>> {
  const keep = referencedIds(doc)
  if (!MAP_SCHEMAS.has(schemaOf(doc))) return keep
  for (const side of ["before", "after"] as const) {
    const { entities, relationships } = doc[side].extraction
    const named = new Set(entities.filter((entity) => keep[side].has(entity.id)).map((entity) => entity.id))
    for (const relationship of relationships) {
      if (named.has(relationship.from!)) keep[side].add(relationship.to!)
      if (named.has(relationship.to!)) keep[side].add(relationship.from!)
    }
    for (const relationship of relationships) if (keep[side].has(relationship.from!) && keep[side].has(relationship.to!)) keep[side].add(relationship.id)
  }
  return keep
}

/**
 * The document cut down to what its changes name: the steps, changes and
 * comparator metadata whole, and from each extraction only the items a
 * change or its context references. Each kept entity records how many of
 * the items it points at were dropped, so a view can say "30 unchanged
 * columns" without carrying them. Projections' own context already holds a
 * changed item's container and a changed relationship's endpoints; a system
 * map also keeps the unchanged system one hop around them (keptIds).
 */
export function stripComparison(doc: ComparisonDocument, source: StrippedFacts["source"]): ComparisonDocument {
  const keep = keptIds(doc)
  const hidden: StrippedFacts["hidden"] = { before: {}, after: {} }
  const side = (name: Side): ExtractionDocument => {
    const { extraction } = doc[name]
    const kinds = new Map(extraction.entities.map((entity) => [entity.id, entity.kind]))
    for (const relationship of extraction.relationships) {
      if (!keep[name].has(relationship.from!) || keep[name].has(relationship.to!) || keep[name].has(relationship.id)) continue
      const counts = (hidden[name][relationship.from!] ??= {})
      const key = `${relationship.kind}:${kinds.get(relationship.to!) ?? "item"}`
      counts[key] = (counts[key] ?? 0) + 1
    }
    return {
      ...doc[name],
      extraction: {
        ...extraction,
        entities: extraction.entities.filter((item) => keep[name].has(item.id)),
        relationships: extraction.relationships.filter((item) => keep[name].has(item.id)),
      },
    }
  }
  const { lighttable: _previous, ...rest } = doc
  return { ...rest, before: side("before"), after: side("after"), lighttable: { source, hidden } }
}
