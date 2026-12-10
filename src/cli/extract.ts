import { createHash } from "node:crypto"
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs"
import path from "node:path"
import { changeCounts, parseComparison, ProjectionsFormatError, schemaOf, stripComparison, toolchainOf, type ComparisonDocument } from "../projections/comparison"
import { parseEnforce } from "../projections/enforce"
import { mapArchitectureComparisonToGraph, mapDatabaseComparisonToErd, mapperFor } from "../projections/mappers"
import type { ArchitectureGraph, DatabaseSchemaDiff, ProjectionProof } from "../types/review"
import { UsageError, type ParsedArgs } from "./args"
import { reviewsDir, selectPackets } from "./reviews"

/*
  `lighttable extract` imports what githubnext/projections extracted. It
  reads a saved `projections.comparison` v0 document, which lighttable never
  makes itself, strips it to the changed items and their context, and stores
  that as <slug>/projections/<id>.json for a projection proof to cite. With
  --enforce it records what `projections enforce` said about the head; with
  --write-db or --write-map it maps the comparison into the packet's
  database schema or system map. A mapped file keeps everything its author
  wrote: the extraction owns which tables, columns, nodes and edges exist and
  their status, and the author owns the rest.
*/

const ID = /^[a-z0-9][a-z0-9._-]*$/i
const sha256 = (bytes: Buffer | string) => createHash("sha256").update(bytes).digest("hex")
const kb = (bytes: number) => (bytes < 1024 ? `${bytes} B` : `${(bytes / 1024).toFixed(1)} KB`)

/** `authored` with every `mapped` item it lacks appended, and each item it has given the mapped status. */
function mergeStatus<T extends { status: string }>(authored: T[] | undefined, mapped: T[], key: (item: T) => string, merge: (authored: T, mapped: T) => T = (a, m) => ({ ...a, status: m.status })): T[] {
  const byKey = new Map(mapped.map((item) => [key(item), item]))
  const kept = (authored ?? []).map((item) => {
    const match = byKey.get(key(item))
    byKey.delete(key(item))
    return match ? merge(item, match) : item
  })
  return [...kept, ...byKey.values()]
}

function mergeDatabase(authored: DatabaseSchemaDiff | null, mapped: DatabaseSchemaDiff): DatabaseSchemaDiff {
  if (!authored) return mapped
  // A table keeps its authored id; mapped relations follow it by table name.
  const idByName = new Map(authored.tables.map((table) => [table.name, table.id]))
  const nameById = new Map([...mapped.tables, ...authored.tables].map((table) => [table.id, table.name]))
  const tables = mapped.tables.map((table) => ({ ...table, id: idByName.get(table.name) ?? table.id }))
  const relations = mapped.relations.map((relation) => ({ ...relation, fromTable: idByName.get(nameById.get(relation.fromTable)!) ?? relation.fromTable, toTable: idByName.get(nameById.get(relation.toTable)!) ?? relation.toTable }))
  const relationKey = (relation: DatabaseSchemaDiff["relations"][number]) => `${relation.fromTable}.${relation.fromColumn}>${relation.toTable}.${relation.toColumn}`
  return {
    ...authored,
    tables: mergeStatus(authored.tables, tables, (table) => table.name, (a, m) => ({
      ...a,
      status: m.status,
      columns: mergeStatus(a.columns, m.columns, (column) => column.name),
      indexes: m.indexes || a.indexes ? mergeStatus(a.indexes, m.indexes ?? [], (index) => index.name) : undefined,
    })),
    relations: mergeStatus(authored.relations, relations, relationKey),
    sourceProjection: mapped.sourceProjection,
  }
}

function mergeArchitecture(authored: ArchitectureGraph | null, mapped: ArchitectureGraph): ArchitectureGraph {
  if (!authored) return mapped
  // A node the author drew under another id still matches by its label.
  const authoredId = new Map(mapped.nodes.map((node) => [node.id, authored.nodes.find((item) => item.id === node.id || item.label === node.label)?.id ?? node.id]))
  const nodes = mapped.nodes.map((node) => ({ ...node, id: authoredId.get(node.id)! }))
  const edges = mapped.edges.map((edge) => ({ ...edge, source: authoredId.get(edge.source)!, target: authoredId.get(edge.target)! }))
  const merged = mergeStatus(authored.nodes, nodes, (node) => node.id)
  const layers = [...authored.layers, ...mapped.layers.filter((layer) => !authored.layers.some((item) => item.id === layer.id) && merged.some((node) => node.layer === layer.id))]
  return { ...authored, layers, nodes: merged, edges: mergeStatus(authored.edges, edges, (edge) => `${edge.source}>${edge.target}:${edge.label}`), sourceProjection: mapped.sourceProjection }
}

const readJsonFile = <T>(file: string): T | null => (existsSync(file) ? (JSON.parse(readFileSync(file, "utf8")) as T) : null)
const writeJsonFile = (file: string, value: unknown) => writeFileSync(file, `${JSON.stringify(value, null, 2)}\n`)

export async function extract(args: ParsedArgs): Promise<number> {
  const slug = args.get("review")
  if (!slug) throw new UsageError("lighttable extract needs --review <slug>.")
  const from = args.get("from")
  if (!from) throw new UsageError("lighttable extract needs --from <comparison.json>, the document projections compare --output wrote.")
  if (args.has("write-db") && args.has("write-map")) throw new UsageError("--write-db and --write-map map different schemas; pass one.")
  const [packet] = selectPackets(reviewsDir(args), slug)
  if (!existsSync(from)) throw new UsageError(`--from ${from} does not exist.`)

  const bytes = readFileSync(from)
  let doc: ComparisonDocument
  try {
    doc = parseComparison(JSON.parse(bytes.toString("utf8")))
  } catch (error) {
    if (!(error instanceof ProjectionsFormatError || error instanceof SyntaxError)) throw error
    console.error(`${from}: ${error.message}`)
    return 1
  }
  if (doc.lighttable) {
    console.error(`${from} is a comparison lighttable already stripped. Pass the document projections compare wrote.`)
    return 1
  }
  const id = args.get("id") ?? doc.after.projection.id
  if (!ID.test(id)) throw new UsageError(`--id "${id}" must be letters, digits, dots, dashes or underscores, starting with a letter or digit.`)
  const enforceFile = args.get("enforce")
  if (enforceFile !== undefined && !existsSync(enforceFile)) throw new UsageError(`--enforce ${enforceFile} does not exist.`)
  const mapper = mapperFor(doc)
  const schema = schemaOf(doc)
  if (args.has("write-db") && mapper !== "database") throw new UsageError(`--write-db maps database/v0; this comparison is ${schema}.`)
  if (args.has("write-map") && mapper !== "architecture") throw new UsageError(`--write-map maps architecture/v0 or graph/v0; this comparison is ${schema}.`)

  const stripped = stripComparison(doc, { bytes: bytes.length, sha256: sha256(bytes) })
  if (enforceFile !== undefined) {
    try {
      stripped.lighttable!.enforce = parseEnforce(readFileSync(enforceFile, "utf8"))
    } catch (error) {
      console.error(`${enforceFile}: ${(error as Error).message}`)
      return 1
    }
  }
  const file = `projections/${id}.json`
  // Compact: the file is machine output a proof pins by digest, and every byte ships to the reader.
  const text = `${JSON.stringify(stripped)}\n`
  mkdirSync(path.join(packet!.dir, "projections"), { recursive: true })
  writeFileSync(path.join(packet!.dir, file), text)

  const counts = changeCounts(stripped)
  const enforce = stripped.lighttable!.enforce
  const toolchain = toolchainOf(stripped)
  const proof: ProjectionProof = {
    kind: "projection",
    id,
    projectionId: stripped.after.projection.id,
    schema,
    comparator: stripped.comparator.id,
    file,
    sha256: sha256(text),
    ...(toolchain ? { toolchain } : {}),
    counts,
    ...(enforce ? { enforce: { status: enforce.status, ...(enforce.rulesChecked !== undefined ? { rulesChecked: enforce.rulesChecked } : {}), ...(enforce.violations !== undefined ? { violations: enforce.violations } : {}), ...(enforce.summary ? { summary: enforce.summary } : {}) } } : {}),
  }

  const written: string[] = []
  const dataDir = path.join(packet!.dir, "data")
  if (args.has("write-db")) {
    const target = path.join(dataDir, "database-schema.json")
    writeJsonFile(target, mergeDatabase(readJsonFile<DatabaseSchemaDiff>(target), { ...mapDatabaseComparisonToErd(stripped), sourceProjection: id }))
    written.push("data/database-schema.json")
  }
  if (args.has("write-map")) {
    const target = path.join(dataDir, "architecture-diff.json")
    writeJsonFile(target, mergeArchitecture(readJsonFile<ArchitectureGraph>(target), { ...mapArchitectureComparisonToGraph(stripped), sourceProjection: id }))
    written.push("data/architecture-diff.json")
  }

  const total = stripped.comparison.changes.filter((change) => change.status !== "unchanged").length
  console.log(
    [
      `Extracted ${stripped.after.projection.title ?? proof.projectionId} (${schema}, comparator ${proof.comparator}${toolchain ? `, projections ${toolchain}` : ""}) into ${slug}/${file}`,
      `  ${kb(bytes.length)} -> ${kb(Buffer.byteLength(text))}: ${total} changes kept (${counts.added} added, ${counts.removed} removed, ${counts.modified} modified${counts.breaking !== undefined ? `, ${counts.breaking} breaking` : ""})`,
      `  sha256 ${proof.sha256}`,
      ...(enforce ? [`  enforce: ${enforce.status}${enforce.summary ? `, ${enforce.summary}` : ""}`] : []),
      ...written.map((name) => `  wrote ${slug}/${name} (sourceProjection "${id}")`),
      "",
      "Cite it from a finding in data/review-core.json:",
      `"proof": ${JSON.stringify(proof, null, 2)}`,
    ].join("\n"),
  )
  return 0
}
