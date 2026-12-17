import { createHash } from "node:crypto"
import { existsSync, readFileSync } from "node:fs"
import path from "node:path"
import { matchesCommit } from "../kit/code/anchors"
import { PACKET_DATA_FILES } from "../kit/packet"
import { narrativeRefs } from "../kit/narrative/inline"
import { comparisonFacts, parseComparison, revisionCommit, schemaOf, type ComparisonDocument } from "../projections/comparison"
import { mapArchitectureComparisonToGraph, mapDatabaseComparisonToErd } from "../projections/mappers"
import type { ArchitectureGraph, ArchitectureNode, DatabaseSchemaDiff, ProjectionProof, ProjectionEnforce, ReviewMeta } from "../types/review"
import { filled, list, type Report } from "./check"
import { narrativeOf, storedProjections, type ReviewData } from "./gates"

/*
  The gates for projection proofs, which cite a githubnext/projections
  comparison that `lighttable extract` stripped into projections/<id>.json.
  A proof states nothing the file does not: its digest, schema, comparator,
  release, change counts and rules verdict are recomputed from the file, and
  the file's revisions must be the packet's pinned base and head. A stored
  file whose structural rules failed must reach the reader as a judgment
  call (a decision that defends the exception) or an open question (one that
  asks about it), either of which cites it. A `projection:<id>` citation or a drawing's `sourceProjection`
  also cites a stored file, whose revisions must be pinned the same way, and
  a stored file nothing cites fails. Where the packet also draws the same structure, the drawing
  and the extraction must agree on what changed: every table (or component)
  the extraction changes is drawn with that status, and nothing drawn as
  changed is missing from the extraction. A packet with no projection proof
  and no projections/ folder never reaches these gates.
*/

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

/** Every stored comparison a citation or a drawing names by id, with where it does. A proof is checked on its own. */
function projectionRefs(review: ReviewData): { where: string; id: string; drawing?: true }[] {
  const out: { where: string; id: string; drawing?: true }[] = narrativeRefs(narrativeOf(review)).flatMap(({ where, ref }) => (ref.kind === "projection" ? [{ where, id: ref.id }] : []))
  for (const [file, drawing] of [
    [PACKET_DATA_FILES.architecture, review.architecture],
    [PACKET_DATA_FILES.databaseSchema, review.databaseSchema],
  ] as const) {
    if (drawing?.sourceProjection !== undefined) out.push({ where: `${file} sourceProjection`, id: String(drawing.sourceProjection), drawing: true })
  }
  return out
}

/** The stored comparisons a judgment decision or an open question puts before the reader, by proof or by ref. */
function judgedProjections(review: ReviewData): Set<string> {
  const judged = new Set<string>()
  const cite = (refs: readonly { kind: string; id?: string }[] | undefined) => {
    for (const ref of refs ?? []) if (ref.kind === "projection" && ref.id) judged.add(ref.id)
  }
  for (const decision of list(review.decisions?.decisions)) if (decision.kind === "judgment") cite(narrativeRefs({ decisions: [decision] }).map(({ ref }) => ref))
  for (const question of list(review.core.openQuestions)) {
    if (question.proof?.kind === "projection") judged.add(question.proof.id)
    cite(narrativeRefs({ openQuestions: [question] }).map(({ ref }) => ref))
  }
  return judged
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
  const refs = projectionRefs(review)
  if (cited.length === 0 && refs.length === 0 && stored.length === 0) return null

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
  for (const { where, id, drawing } of refs) {
    // checkViewRef fails a citation of a file that is not stored; a drawing's source fails here.
    if (!stored.includes(id)) {
      if (drawing) r.fail(`${where} is "${id}", but projections/${id}.json does not exist; run lighttable extract`)
      continue
    }
    if (docs.has(id)) continue
    const file = `projections/${id}.json`
    const doc = loadComparison(r, review.packetDir, where, file)
    docs.set(id, doc)
    if (doc) checkPinned(r, where, file, doc, meta)
  }
  const citedIds = new Set([...cited.map((question) => question.proof.id), ...refs.map((ref) => ref.id)])
  for (const id of stored) r.require(citedIds.has(id), `nothing cites projections/${id}.json; cite it as [label](projection:${id}) or from an open question's projection proof, or delete it`)
  const judged = judgedProjections(review)
  for (const [id, doc] of docs) {
    const enforce = doc && comparisonFacts(doc).enforce
    if (enforce?.status !== "fail") continue
    r.require(judged.has(id), `projections/${id}.json records failing structural rules (${enforce.summary ?? "projections enforce failed"}); cite it from a judgment decision that defends the exception or an open question that asks about it`)
  }

  const agreements: string[] = []
  for (const [id, doc] of docs) {
    if (!doc) continue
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
