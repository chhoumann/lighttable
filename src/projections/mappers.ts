import type { ArchitectureEdge, ArchitectureGraph, ArchitectureNode, ChangeStatus, DatabaseSchemaDiff, ErdColumn, ErdIndex, ErdRelation, ErdTable } from "../types/review"
import { countOf } from "../kit/count.ts"
import {
  changeRows,
  compatibilityCounts,
  describeFieldChange,
  evidenceOf,
  fieldDiff,
  indexItems,
  revisionCommit,
  schemaOf,
  showValue,
  type ChangeRow,
  type ComparisonDocument,
  type Item,
  type Side,
} from "./comparison.ts"

/*
  Three per-schema mappers from a (stripped) comparison to the structures
  lighttable already draws. Each is pure: the same document maps to the same
  structure, so `lighttable extract --write-db` and `lighttable verify` agree
  on what was extracted. Each maps only what the document holds, which after
  stripping is what changed plus the context Projections named for it, and
  for a system map the unchanged system one hop around it.
*/

/** A kept item, from the side that still has it: after, or before for a removal. */
interface Kept {
  item: Item
  side: Side
}

/** Every kept item by id, and the status its change gives it. Items no change names are context, so unchanged. */
function keptItems(doc: ComparisonDocument) {
  const all = new Map<string, Kept>()
  for (const side of ["before", "after"] as const) {
    for (const item of [...doc[side].extraction.entities, ...doc[side].extraction.relationships]) all.set(item.id, { item, side })
  }
  const status = new Map<string, ChangeStatus>()
  for (const change of doc.comparison.changes) for (const id of [...change.before, ...change.after]) status.set(id, change.status)
  return { all, status, items: indexItems(doc) }
}

/** A route-safe id: lowercase letters, digits and dashes. Unique within `used`. */
function slugger() {
  const used = new Set<string>()
  return (text: string) => {
    const base =
      text
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, "-")
        .replace(/^-+|-+$/g, "") || "item"
    let slug = base
    for (let n = 2; used.has(slug); n++) slug = `${base}-${n}`
    used.add(slug)
    return slug
  }
}

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`
const isText = (value: unknown): value is string => typeof value === "string" && value.length > 0

/** The before and after field diff of a modified item, or none. */
function modifiedFields(id: string, kept: ReturnType<typeof keptItems>) {
  const before = kept.items.before.get(id)
  const after = kept.items.after.get(id)
  return before && after ? fieldDiff(before.data ?? {}, after.data ?? {}) : []
}

/* database/v0 */

const TABLE_KINDS = new Set(["table", "view"])
const FK_KINDS = new Set(["foreign-key", "relation"])
const INDEX_TYPES = new Set(["index", "unique"])

/** A constraint's or key's columns, by label: listed in its data, or the columns its relationships point at. */
function constraintColumns(constraint: Item, all: Map<string, Kept>, relationships: Item[]): string[] {
  const data = constraint.data ?? {}
  if (Array.isArray(data.columns) && data.columns.every(isText)) return data.columns
  if (Array.isArray(data.fields)) return data.fields.map((field) => (field as { name?: unknown })?.name).filter(isText)
  return relationships
    .filter((relationship) => relationship.from === constraint.id && all.get(relationship.to!)?.item.kind === "column")
    .map((relationship) => all.get(relationship.to!)!.item.label ?? relationship.to!)
}

function columnType(data: Record<string, unknown> | undefined): string {
  const type = data?.databaseType ?? data?.type
  return isText(type) ? type : "unknown"
}

function showDefault(value: unknown): string | undefined {
  if (value === null || value === undefined) return undefined
  if (typeof value === "object" && isText((value as { name?: unknown }).name)) {
    const { name, args } = value as { name: string; args?: unknown[] }
    return `${name}(${(args ?? []).map(showValue).join(", ")})`
  }
  return showValue(value)
}

/**
 * `database/v0` to the ERD lighttable draws: tables (and views) with their
 * kept columns, key and index rows, and foreign keys, each with the status
 * its change gives it. A modified column names what changed (its type as
 * `beforeType`, the rest in its note). A table holds only the columns the
 * comparison kept, and its summary counts the unchanged ones it does not
 * show. Migrations are the author's: the extraction reads the schema, not
 * the files that move it, so the list starts empty.
 */
export function mapDatabaseComparisonToErd(doc: ComparisonDocument): DatabaseSchemaDiff {
  const kept = keptItems(doc)
  const { all, status } = kept
  const statusOf = (id: string): ChangeStatus => status.get(id) ?? "unchanged"
  const relationships = [...all.values()].filter(({ item }) => isText(item.from)).map(({ item }) => item)
  const kindOf = (id: string | undefined) => (id ? all.get(id)?.item.kind : undefined)

  // An item's table: the table a relationship points from at it, or the table id its data names.
  const parent = new Map<string, string>()
  for (const relationship of relationships) if (TABLE_KINDS.has(kindOf(relationship.from) ?? "")) parent.set(relationship.to!, relationship.from!)
  for (const { item } of all.values()) {
    const table = item.data?.table
    if (!parent.has(item.id) && isText(table) && TABLE_KINDS.has(kindOf(table) ?? "")) parent.set(item.id, table)
  }

  const tableKept = [...all.values()].filter(({ item }) => TABLE_KINDS.has(item.kind))
  const tableItems = tableKept.map(({ item }) => item)
  const slug = slugger()
  const tableId = new Map(tableItems.map((table) => [table.id, slug(table.label ?? table.id)]))
  const children = (tableItemId: string) => [...all.values()].filter(({ item }) => parent.get(item.id) === tableItemId && !isText(item.from))

  // Foreign key constraints by `<table item id>|<columns>`, to name a relation and read its delete rule.
  const fkConstraints = new Map<string, { item: Item; table: string; columns: string[] }>()
  const keyColumns = new Map<string, Set<string>>()
  /** Every column a kept constraint, key or index names, per table, so the table can list it even when the column itself was not kept. */
  const namedColumns = new Map<string, Set<string>>()
  const add = (map: Map<string, Set<string>>, table: string, names: string[]) => names.forEach((name) => (map.get(table) ?? map.set(table, new Set()).get(table)!).add(name))
  for (const { item } of all.values()) {
    const table = parent.get(item.id)
    if (!table || item.kind === "column" || TABLE_KINDS.has(item.kind) || isText(item.from)) continue
    const type = isText(item.data?.type) ? item.data.type : item.kind
    const columns = constraintColumns(item, all, relationships)
    add(namedColumns, table, columns)
    if (type === "foreign-key") fkConstraints.set(`${table}|${columns.join(",")}`, { item, table, columns })
    if (type === "primary-key") add(keyColumns, table, columns)
  }

  const relations: ErdRelation[] = []
  const changedFromTable = new Set<string>()
  const relationSlug = slugger()
  /** A foreign key from `fromTable` to `toTable`; its constraint, when known, names it, gives its delete rule, and marks it modified when only the constraint changed. */
  function pushRelation(fromTable: string, fromColumns: string[], toTable: string, toColumns: string[], own: ChangeStatus, constraint: Item | undefined, fallbackName: unknown) {
    const relationStatus: ChangeStatus = own === "unchanged" && constraint && statusOf(constraint.id) !== "unchanged" ? statusOf(constraint.id) : own
    if (relationStatus !== "unchanged") changedFromTable.add(fromTable)
    const onDelete = (side: Side) => {
      const value = constraint ? kept.items[side].get(constraint.id)?.data?.onDelete : undefined
      return isText(value) ? value : undefined
    }
    const name = constraint?.data?.databaseName ?? fallbackName
    relations.push({
      id: relationSlug(`fk-${tableId.get(fromTable)}-${fromColumns.join("-")}`),
      fromTable: tableId.get(fromTable)!,
      fromColumn: fromColumns.join(", "),
      toTable: tableId.get(toTable)!,
      toColumn: toColumns.join(", "),
      cardinality: "N:1",
      status: relationStatus,
      ...(isText(name) ? { constraintName: name } : {}),
      ...(onDelete("before") && relationStatus !== "added" ? { onDeleteBefore: onDelete("before") } : {}),
      ...(onDelete("after") && relationStatus !== "removed" ? { onDeleteAfter: onDelete("after") } : {}),
    })
  }
  for (const relationship of relationships) {
    if (!FK_KINDS.has(relationship.kind)) continue
    const columnEnds = kindOf(relationship.from) === "column" && kindOf(relationship.to) === "column"
    const fromTable = columnEnds ? parent.get(relationship.from!) : relationship.from!
    const toTable = columnEnds ? parent.get(relationship.to!) : relationship.to!
    if (!fromTable || !toTable || !tableId.has(fromTable) || !tableId.has(toTable)) continue
    const data = relationship.data ?? {}
    const fromColumns = columnEnds ? [all.get(relationship.from!)!.item.label ?? relationship.from!] : (Array.isArray(data.columns) ? data.columns : []).filter(isText)
    const toColumns = columnEnds ? [all.get(relationship.to!)!.item.label ?? relationship.to!] : (Array.isArray(data.principalColumns) ? data.principalColumns : []).filter(isText)
    if (!fromColumns.length || !toColumns.length) continue
    const constraint = fkConstraints.get(`${fromTable}|${fromColumns.join(",")}`)
    if (constraint) fkConstraints.delete(`${fromTable}|${fromColumns.join(",")}`)
    pushRelation(fromTable, fromColumns, toTable, toColumns, statusOf(relationship.id), constraint?.item, data.name)
  }
  // A foreign key whose column-to-column relationship the comparison did not keep, such as one whose delete rule alone changed, reads its target from its constraint.
  const tableByLabel = new Map(tableItems.map((table) => [table.label, table.id]))
  for (const { item, table, columns } of fkConstraints.values()) {
    // Prisma names the target by table id; other extractors by its name.
    const named = item.data?.target
    const target = isText(named) ? (tableId.has(named) ? named : tableByLabel.get(named)) : undefined
    const references = [item.data?.references, item.data?.principalColumns].find((value) => Array.isArray(value) && value.every(isText)) as string[] | undefined
    if (target && references?.length && columns.length) pushRelation(table, columns, target, references, "unchanged", item, undefined)
  }

  const tables: ErdTable[] = []
  for (const { item: table, side } of tableKept) {
    const id = table.id
    const inside = children(id)
    const columnItems = inside.filter(({ item }) => item.kind === "column")
    const keys = keyColumns.get(id) ?? new Set<string>()
    const fkColumns = new Set(relations.filter((relation) => relation.fromTable === tableId.get(id)).flatMap((relation) => relation.fromColumn.split(", ")))
    const columns: ErdColumn[] = columnItems.map(({ item }) => {
      const columnStatus = statusOf(item.id)
      const fields = columnStatus === "modified" ? modifiedFields(item.id, kept) : []
      const typeChange = fields.find((field) => field.path === "databaseType" || field.path === "type")
      const rest = fields.filter((field) => field.path !== "databaseType" && field.path !== "type")
      const defaultValue = showDefault(item.data?.default)
      const references = relations.find((relation) => relation.fromTable === tableId.get(id) && relation.fromColumn === item.label)
      return {
        name: item.label ?? item.id,
        type: columnType(item.data),
        ...(typeof item.data?.nullable === "boolean" ? { nullable: item.data.nullable } : {}),
        ...(defaultValue ? { defaultValue } : {}),
        ...(item.data?.primaryKey === true || keys.has(item.label ?? "") ? { isPrimaryKey: true } : {}),
        ...(fkColumns.has(item.label ?? "") ? { isForeignKey: true, ...(references ? { references: `${references.toTable}.${references.toColumn}` } : {}) } : {}),
        status: columnStatus,
        ...(typeChange ? { beforeType: columnType(kept.items.before.get(item.id)?.data) } : {}),
        ...(rest.length ? { note: rest.map(describeFieldChange).join("; ") } : {}),
      }
    })
    const indexes: ErdIndex[] = inside
      .filter(({ item }) => item.kind !== "column" && INDEX_TYPES.has(isText(item.data?.type) ? item.data.type : item.kind))
      .map(({ item }) => {
        const indexStatus = statusOf(item.id)
        const fields = indexStatus === "modified" ? modifiedFields(item.id, kept) : []
        const name = item.data?.databaseName ?? item.data?.name
        return {
          name: isText(name) ? name : (item.label ?? item.id),
          columns: constraintColumns(item, all, relationships),
          ...((item.data?.type === "unique" || item.data?.unique === true || item.data?.indexType === "unique") ? { unique: true } : {}),
          status: indexStatus,
          ...(fields.length ? { note: fields.map(describeFieldChange).join("; ") } : {}),
        }
      })
    // A constraint, key, index or foreign key may name a column the comparison did not keep; the table still lists it, unchanged.
    const shown = new Set(columns.map((column) => column.name))
    let placeholders = 0
    for (const name of [...(namedColumns.get(id) ?? []), ...fkColumns, ...relations.filter((relation) => relation.toTable === tableId.get(id)).flatMap((relation) => relation.toColumn.split(", "))]) {
      if (shown.has(name)) continue
      shown.add(name)
      placeholders++
      const references = relations.find((relation) => relation.fromTable === tableId.get(id) && relation.fromColumn === name)
      columns.push({
        name,
        type: "unknown",
        ...(keys.has(name) ? { isPrimaryKey: true } : {}),
        ...(references ? { isForeignKey: true, references: `${references.toTable}.${references.toColumn}` } : {}),
        status: "unchanged",
        note: "Unchanged; the comparison does not carry its type.",
      })
    }
    if (columns.length === 0) continue

    const own = statusOf(id)
    const changedInside = inside.filter(({ item }) => statusOf(item.id) !== "unchanged")
    const tableStatus: ChangeStatus = own !== "unchanged" ? own : changedInside.length || changedFromTable.has(id) ? "modified" : "unchanged"
    const tally = new Map<string, number>()
    for (const { item } of changedInside) {
      const key = `${item.kind === "column" ? "column" : "constraint"}|${statusOf(item.id)}`
      tally.set(key, (tally.get(key) ?? 0) + 1)
    }
    const parts = [...tally].map(([key, n]) => {
      const [kind, change] = key.split("|") as [string, string]
      return `${plural(n, kind)} ${change}`
    })
    const hidden = doc.lighttable?.hidden[side]?.[id] ?? {}
    const hiddenColumns = Math.max(0, Object.entries(hidden).filter(([key]) => key.endsWith(":column")).reduce((sum, [, n]) => sum + n, 0) - placeholders)
    const hiddenOther = Object.values(hidden).reduce((sum, n) => sum + n, 0) - hiddenColumns
    const summary =
      tableStatus === "added" ? "Added." : tableStatus === "removed" ? "Removed." : parts.length ? `${parts.join(", ")}.` : tableStatus === "modified" ? "A foreign key changed." : "Unchanged; shown for its foreign keys."
    const notShown = [hiddenColumns ? `${plural(hiddenColumns, "unchanged column")}` : "", hiddenOther ? `${plural(hiddenOther, "unchanged constraint")}` : ""].filter(Boolean)
    tables.push({
      id: tableId.get(id)!,
      name: table.label ?? id,
      status: tableStatus,
      summary: notShown.length ? `${summary} ${notShown.join(" and ")} not shown.` : summary,
      columns,
      ...(indexes.length ? { indexes } : {}),
      touchedByMigrations: [],
    })
  }

  const shownTables = new Set(tables.map((table) => table.id))
  const keptRelations = relations.filter((relation) => shownTables.has(relation.fromTable) && shownTables.has(relation.toTable))
  const changed = tables.filter((table) => table.status !== "unchanged")
  const provider = tableItems.map((table) => table.data?.provider).find(isText) ?? doc.after.extraction.metadata?.framework
  return {
    engine: isText(provider) ? provider : (doc.after.projection.title ?? doc.after.projection.id),
    summary: `${plural(changed.length, "table")} changed: ${(["added", "modified", "removed"] as const).map((s) => `${changed.filter((table) => table.status === s).length} ${s}`).join(", ")}.`,
    tables,
    relations: keptRelations,
    migrations: [],
  }
}

/* architecture/v0 and graph/v0 */

/**
 * More leaves than this, of one kind and status on one node, fold into one
 * count node. The map lays a layer out in a row at 448 canvas units per node
 * (src/kit/ArchitectureMap.tsx), so eight leaves already span 3,600 units;
 * past that, a fan-out of alike leaves tells the reader nothing a count does
 * not, and it pushes the rest of the map out of the frame.
 */
export const FOLD_LEAVES_OVER = 8

/** A kind's plural for a count label: "routes", "api-roots", "classes". */
const pluralOf = (kind: string) => (/(s|x|z|ch|sh)$/.test(kind) ? `${kind}es` : `${kind}s`)

/** A code anchor for an item's first evidence with a line, at the commit its side was extracted from. */
function anchorFor(item: Item, commit: string | undefined): string | undefined {
  const evidence = item.evidence?.find((entry) => isText(entry.source) && Number.isInteger(entry.location?.line))
  return commit && evidence ? `${commit}:${evidence.source}:${evidence.location!.line}` : undefined
}

/**
 * `architecture/v0` or `graph/v0` to the system map: entities as nodes laid
 * out in one layer per kind, relationships as edges, each with its status. A
 * node's subtitle is its `file:line` evidence by file name alone, which fits
 * a map card, and it carries a code anchor with the whole repo path when its
 * side was extracted from a commit. A modified node lists what
 * changed as its before and after summaries. The unchanged neighbors the
 * strip kept map as unchanged nodes, the context ArchitectureMap mutes. When
 * one node gains, loses or neighbors more than FOLD_LEAVES_OVER leaves of one
 * kind and status, they fold into one node that counts them.
 */
export function mapArchitectureComparisonToGraph(doc: ComparisonDocument): ArchitectureGraph {
  const kept = keptItems(doc)
  const { all, status } = kept
  const statusOf = (id: string): ChangeStatus => status.get(id) ?? "unchanged"
  const commits = { before: revisionCommit(doc, "before"), after: revisionCommit(doc, "after") }
  const slug = slugger()
  const nodeId = new Map<string, string>()
  const nodes: ArchitectureNode[] = []
  for (const { item, side } of all.values()) {
    if (isText(item.from)) continue
    const id = slug(item.id)
    nodeId.set(item.id, id)
    const nodeStatus = statusOf(item.id)
    const fields = nodeStatus === "modified" ? modifiedFields(item.id, kept) : []
    const anchor = anchorFor(item, commits[side])
    const where = evidenceOf(item)
    nodes.push({
      id,
      label: item.label ?? item.id,
      ...(where ? { subtitle: where.slice(where.lastIndexOf("/") + 1) } : {}),
      layer: item.kind,
      status: nodeStatus,
      ...(fields.length ? { beforeSummary: fields.map((field) => `${field.path}: ${showValue(field.before)}`).join("; "), afterSummary: fields.map((field) => `${field.path}: ${showValue(field.after)}`).join("; ") } : {}),
      ...(anchor ? { anchors: [anchor] } : {}),
    })
  }
  const edgeSlug = slugger()
  let edges: ArchitectureEdge[] = [...all.values()]
    .filter(({ item }) => isText(item.from) && nodeId.has(item.from!) && nodeId.has(item.to!))
    .map(({ item }) => ({ id: edgeSlug(item.id), source: nodeId.get(item.from!)!, target: nodeId.get(item.to!)!, label: item.kind, status: statusOf(item.id) }))

  // Fold: leaves (one edge in all) grouped by their neighbor, the edge's direction and kind, and their own kind and status.
  const degree = new Map<string, number>()
  for (const edge of edges) for (const end of [edge.source, edge.target]) degree.set(end, (degree.get(end) ?? 0) + 1)
  const byId = new Map(nodes.map((node) => [node.id, node]))
  const groups = new Map<string, { hub: string; leafIsTarget: boolean; edge: ArchitectureEdge; leaves: ArchitectureNode[] }>()
  for (const edge of edges) {
    for (const [leaf, hub, leafIsTarget] of [
      [edge.target, edge.source, true],
      [edge.source, edge.target, false],
    ] as const) {
      const node = byId.get(leaf)!
      if (degree.get(leaf) !== 1 || degree.get(hub) === 1) continue
      const key = [hub, leafIsTarget, edge.label, node.layer, node.status].join("|")
      const group = groups.get(key) ?? { hub, leafIsTarget, edge, leaves: [] }
      group.leaves.push(node)
      groups.set(key, group)
    }
  }
  const folded = new Set<string>()
  for (const group of groups.values()) {
    if (group.leaves.length <= FOLD_LEAVES_OVER) continue
    const sample = group.leaves[0]!
    const id = slug(`${group.hub}-${sample.layer}-${sample.status}`)
    for (const leaf of group.leaves) folded.add(leaf.id)
    nodes.push({ id, label: `${countOf(group.leaves.length, sample.layer, pluralOf(sample.layer))} ${sample.status}`, subtitle: group.leaves.map((leaf) => leaf.label).sort().slice(0, 3).join(", ") + ", ...", layer: sample.layer, status: sample.status })
    edges.push({ id: edgeSlug(`${id}-edge`), source: group.leafIsTarget ? group.hub : id, target: group.leafIsTarget ? id : group.hub, label: group.edge.label, status: group.edge.status })
  }
  edges = edges.filter((edge) => !folded.has(edge.source) && !folded.has(edge.target))
  const shownNodes = nodes.filter((node) => !folded.has(node.id))
  const layers = [...new Set(shownNodes.map((node) => node.layer))].map((layer) => ({ id: layer, label: layer.replace(/[-_]/g, " ").replace(/^./, (c) => c.toUpperCase()) }))
  return { layers, nodes: shownNodes, edges }
}

/* api/v0 */

export interface ApiChangeRow extends ChangeRow {
  /** The compatibility comparator's verdict on this change, e.g. `breaking`. */
  level?: string
  signatureBefore?: string
  signatureAfter?: string
}

export interface ApiCompatibilityTable {
  /** The comparator's own counts, e.g. `{breaking: 6, additive: 9, compatible: 1}`, when it writes them. */
  counts?: Record<string, number>
  /** Every changed declaration, breaking first, then in the comparator's order. The file keeps them all; a view caps what it renders. */
  rows: ApiChangeRow[]
}

const LEVELS = ["breaking", "additive", "compatible", "unknown"]

/**
 * `api/v0` to a compatibility table: the counts the compatibility comparator
 * wrote, and one row per changed declaration with its signature before and
 * after and the comparator's summary. Without that comparator there is no
 * verdict, only added, removed and modified.
 */
export function mapApiComparisonToTable(doc: ComparisonDocument): ApiCompatibilityTable {
  const items = indexItems(doc)
  const signature = (side: Side, id: string) => {
    const value = items[side].get(id)?.data?.signature
    return isText(value) ? value : undefined
  }
  // The comparator writes each change's level by change id; a comparator that only writes summaries leads them with it ("Breaking: ...").
  const verdicts = (doc.comparison.metadata as { compatibility?: { changes?: Record<string, { level?: unknown }> } } | undefined)?.compatibility?.changes ?? {}
  const changes = new Map(doc.comparison.changes.map((change) => [change.id, change]))
  const rows = changeRows(doc).map((row): ApiChangeRow => {
    const written = verdicts[row.id]?.level
    const level = typeof written === "string" ? written : /^(\w+):/.exec(row.summary ?? "")?.[1]?.toLowerCase()
    const change = changes.get(row.id)!
    const before = change.before.length === 1 ? signature("before", change.before[0]!) : undefined
    const after = change.after.length === 1 ? signature("after", change.after[0]!) : undefined
    return { ...row, ...(level && LEVELS.includes(level) ? { level } : {}), ...(before ? { signatureBefore: before } : {}), ...(after ? { signatureAfter: after } : {}) }
  })
  const rank = (row: ApiChangeRow) => (row.level === undefined ? LEVELS.length : LEVELS.indexOf(row.level))
  const counts = compatibilityCounts(doc)
  return { ...(counts ? { counts } : {}), rows: rows.map((row, i) => ({ row, i })).sort((a, b) => rank(a.row) - rank(b.row) || a.i - b.i).map(({ row }) => row) }
}

/** Which mapper reads a schema, so the CLI and verify pick the same one. */
export function mapperFor(doc: ComparisonDocument): "database" | "architecture" | "api" | undefined {
  const schema = schemaOf(doc)
  if (schema === "database/v0") return "database"
  if (schema === "architecture/v0" || schema === "graph/v0") return "architecture"
  if (schema === "api/v0") return "api"
  return undefined
}
