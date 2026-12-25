import { createHash } from "node:crypto"
import { existsSync, readFileSync } from "node:fs"
import path from "node:path"
import { matchesCommit } from "../kit/code/anchors"
import { PACKET_DATA_FILES } from "../kit/packet"
import { comparisonFacts, parseComparison, revisionCommit, schemaOf, type ComparisonDocument } from "../projections/comparison"
import { mapArchitectureComparisonToGraph, mapDatabaseComparisonToErd } from "../projections/mappers"
import type { ArchitectureGraph, ArchitectureNode, DatabaseSchemaDiff, ProjectionProof, ProjectionEnforce, ReviewMeta } from "../types/review"
import { filled, list, type Report } from "./check"
import { storedProjections, type ReviewData } from "./gates"

// Every stored comparison must match the pinned revisions. A proof also pins
// the digest, counts and rules verdict. Compare drawings with the extracted changes.
const ID = /^[a-z0-9][a-z0-9._-]*$/i
const SHA256 = /^[0-9a-f]{64}$/
const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b)
const sameName = (a: unknown, b: unknown) => typeof a === "string" && typeof b === "string" && a.toLowerCase() === b.toLowerCase()

export interface ProjectionSummary {
  proofs: number
  files: number
  /** One line per structure an extraction was checked against, e.g. "database-schema.json agrees with ledger-schema". */
  agreements: string[]
}

/** A stored comparison, parsed, or null after failing why. A proof also pins its digest. */
function loadComparison(r: Report, packetDir: string, at: string, file: string, sha256?: string): ComparisonDocument | null {
  const full = path.join(packetDir, file)
  if (!existsSync(full)) {
    r.fail(`${at}: ${file} does not exist; run lighttable extract`)
    return null
  }
  const bytes = readFileSync(full)
  if (sha256 !== undefined) r.require(createHash("sha256").update(bytes).digest("hex") === sha256, `${at}: ${file} does not match its sha256`)
  let doc: ComparisonDocument
  try {
    doc = parseComparison(JSON.parse(bytes.toString("utf8")))
  } catch (error) {
    r.fail(`${at}: ${file}: ${(error as Error).message}`)
    return null
  }
  if (!doc.lighttable) {
    r.fail(`${at}: ${file} is a whole comparison; store it with lighttable extract, which strips it`)
    return null
  }
  return doc
}

/** The file compared the pinned base with the pinned head. */
function checkPinned(r: Report, at: string, file: string, doc: ComparisonDocument, meta: ReviewMeta): void {
  for (const [side, pin] of [
    ["before", meta.base],
    ["after", meta.head],
  ] as const) {
    const commit = revisionCommit(doc, side)
    if (commit) r.require(matchesCommit(commit, pin), `${at}: ${file} extracted ${side === "before" ? "base" : "head"} at ${commit.slice(0, 12)}, not the pinned ${side === "before" ? "meta.base" : "meta.head"}`)
  }
}

/** The proof says what the file says. */
function checkProof(r: Report, at: string, proof: ProjectionProof, doc: ComparisonDocument): void {
  const actual = comparisonFacts(doc)
  for (const key of ["projectionId", "schema", "comparator", "toolchain", "counts"] as const) {
    // toolchain and counts are optional; a proof that states one states what the file says.
    if (proof[key] === undefined) continue
    r.require(same(proof[key], actual[key]), `${at}: ${key} is ${JSON.stringify(proof[key])}, but ${proof.file} says ${JSON.stringify(actual[key])}`)
  }
  if (actual.enforce) {
    const verdict = (result: ProjectionEnforce | undefined) => ({ status: result?.status, rulesChecked: result?.rulesChecked, violations: result?.violations })
    r.require(same(verdict(proof.enforce), verdict(actual.enforce)), `${at}: enforce is ${JSON.stringify(proof.enforce ?? null)}, but ${proof.file} recorded ${JSON.stringify(verdict(actual.enforce))}`)
  } else r.require(proof.enforce === undefined, `${at} states an enforce result, but ${proof.file} recorded none; pass --enforce to lighttable extract`)
}

/** The authored database schema and the extraction agree on which tables changed and how. */
function checkDatabaseAgreement(r: Report, id: string, doc: ComparisonDocument, schema: DatabaseSchemaDiff): void {
  const extracted = mapDatabaseComparisonToErd(doc).tables.filter((table) => table.status !== "unchanged")
  const authored = schema.tables
  for (const table of extracted) {
    const drawn = authored.find((item) => sameName(item.name, table.name) || sameName(item.id, table.name))
    if (!drawn) r.fail(`projection ${id} ${table.status === "added" ? "adds" : table.status === "removed" ? "removes" : "changes"} table ${table.name}, but ${PACKET_DATA_FILES.databaseSchema} does not show it`)
    else r.require(drawn.status === table.status, `${PACKET_DATA_FILES.databaseSchema} marks table ${table.name} ${drawn.status}, but projection ${id} extracted it ${table.status}`)
  }
  for (const table of authored) {
    if (table.status === "unchanged") continue
    const found = extracted.some((item) => sameName(item.name, table.name) || sameName(item.name, table.id))
    r.require(found, `${PACKET_DATA_FILES.databaseSchema} marks table ${table.name} ${table.status}, but projection ${id} does not change it`)
  }
}

/** The authored system map and the extraction agree on which components changed and how. Folded leaf groups may be drawn or left out. */
function checkArchitectureAgreement(r: Report, id: string, doc: ComparisonDocument, architecture: ArchitectureGraph): void {
  const mapped = mapArchitectureComparisonToGraph(doc)
  const entityLabels = new Set([...doc.before.extraction.entities, ...doc.after.extraction.entities].map((entity) => (entity.label ?? entity.id).toLowerCase()))
  const extracted = mapped.nodes.filter((node) => node.status !== "unchanged")
  const authored = architecture.nodes
  const matches = (drawn: ArchitectureNode, node: { id: string; label: string }) => drawn.id === node.id || sameName(drawn.label, node.label)
  for (const node of extracted) {
    if (!entityLabels.has(node.label.toLowerCase())) continue
    const drawn = authored.find((item) => matches(item, node))
    if (!drawn) r.fail(`projection ${id} extracted component ${node.label} as ${node.status}, but ${PACKET_DATA_FILES.architecture} does not show it`)
    else r.require(drawn.status === node.status, `${PACKET_DATA_FILES.architecture} marks ${drawn.label} ${drawn.status}, but projection ${id} extracted it ${node.status}`)
  }
  for (const drawn of authored) {
    if (drawn.status === "unchanged") continue
    r.require(
      extracted.some((node) => matches(drawn, node)),
      `${PACKET_DATA_FILES.architecture} marks ${drawn.label} ${drawn.status}, but projection ${id} does not change it`,
    )
  }
}

export function checkProjections(r: Report, review: ReviewData): ProjectionSummary | null {
  const stored = storedProjections(review.packetDir)
  const cited = list(review.core.openQuestions).flatMap(({ id, proof }) => (proof?.kind === "projection" ? [{ id, proof }] : []))
  for (const [file, drawing] of [
    [PACKET_DATA_FILES.architecture, review.architecture],
    [PACKET_DATA_FILES.databaseSchema, review.databaseSchema],
  ] as const) {
    const id = drawing?.sourceProjection
    if (id !== undefined && !stored.includes(id)) r.fail(`${file} sourceProjection is "${id}", but projections/${id}.json does not exist; run lighttable extract`)
  }
  if (!cited.length && !stored.length) return null

  const meta = review.core.meta
  // Each stored file loads once, and one that fails to load fails once, whoever else cites it.
  const docs = new Map<string, ComparisonDocument | null>()
  for (const question of cited) {
    const proof = question.proof
    const at = `open question ${question.id}`
    const shapeOk =
      ID.test(proof.id) &&
      proof.file === `projections/${proof.id}.json` &&
      SHA256.test(proof.sha256) &&
      filled(proof.projectionId) &&
      filled(proof.schema) &&
      filled(proof.comparator)
    if (!shapeOk) {
      r.fail(`${at}: a projection proof needs an id, file projections/<id>.json, a sha256, projectionId, schema and comparator, and an enforce status of pass or fail`)
      continue
    }
    if (!docs.has(proof.id)) docs.set(proof.id, loadComparison(r, review.packetDir, at, proof.file, proof.sha256))
    const doc = docs.get(proof.id)
    if (!doc) continue
    checkProof(r, at, proof, doc)
    checkPinned(r, at, proof.file, doc, meta)
  }
  for (const id of stored) {
    if (docs.has(id)) continue
    const file = `projections/${id}.json`
    const doc = loadComparison(r, review.packetDir, "stored comparison", file)
    docs.set(id, doc)
    if (doc) checkPinned(r, "stored comparison", file, doc, meta)
  }

  const agreements: string[] = []
  for (const [id, doc] of docs) {
    if (!doc) continue
    const { enforce } = comparisonFacts(doc)
    if (enforce?.status === "fail") console.log(`WARN projections/${id}.json records failing structural rules (${enforce.summary ?? "projections enforce failed"})`)
    const schema = schemaOf(doc)
    if (schema === "database/v0" && review.databaseSchema) {
      checkDatabaseAgreement(r, id, doc, review.databaseSchema)
      agreements.push(`${PACKET_DATA_FILES.databaseSchema} agrees with the tables projection ${id} extracted`)
    }
    if (schema === "architecture/v0" && review.architecture) {
      checkArchitectureAgreement(r, id, doc, review.architecture)
      agreements.push(`${PACKET_DATA_FILES.architecture} agrees with the components projection ${id} extracted`)
    }
  }
  return { proofs: cited.length, files: stored.length, agreements }
}
