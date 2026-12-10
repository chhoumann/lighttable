import { createHash } from "node:crypto"
import { existsSync, readdirSync, readFileSync } from "node:fs"
import path from "node:path"
import { changeCounts, parseComparison, revisionCommit, schemaOf, toolchainOf, type ComparisonDocument } from "../projections/comparison"
import { mapArchitectureComparisonToGraph, mapDatabaseComparisonToErd } from "../projections/mappers"
import { ENFORCE_STATUSES } from "../types/vocab"
import { filled, list, type Data, type Report } from "./check"
import type { ReviewData } from "./gates"

/*
  The gates for projection proofs, which cite a githubnext/projections
  comparison that `lighttable extract` stripped into projections/<id>.json.
  A proof states nothing the file does not: its digest, schema, comparator,
  release, change counts and rules verdict are recomputed from the file, and
  the file's revisions must be the packet's pinned base and head. A failing
  rules verdict cannot sit on an approved packet unless a concern or blocker
  carries it. Where the packet also draws the same structure, the drawing
  and the extraction must agree on what changed: every table (or component)
  the extraction changes is drawn with that status, and nothing drawn as
  changed is missing from the extraction. A packet with no projection proof
  and no projections/ folder never reaches these gates.
*/

const ID = /^[a-z0-9][a-z0-9._-]*$/i
const SHA256 = /^[0-9a-f]{64}$/
const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b)
const sameName = (a: unknown, b: unknown) => typeof a === "string" && typeof b === "string" && a.toLowerCase() === b.toLowerCase()
/** Whether a revision a comparison recorded is the pinned one, either written in full or abbreviated. */
const pinned = (commit: string, pin: unknown) => typeof pin === "string" && pin.length >= 7 && (commit.startsWith(pin) || pin.startsWith(commit))

export interface ProjectionSummary {
  proofs: number
  files: number
  /** One line per structure an extraction was checked against, e.g. "database-schema.json agrees with ledger-schema". */
  agreements: string[]
}

/** The stored comparison a proof cites, parsed, or null after failing why. */
function loadComparison(r: Report, packetDir: string, at: string, proof: Data): ComparisonDocument | null {
  const file = path.join(packetDir, proof.file)
  if (!existsSync(file)) {
    r.fail(`${at}: ${proof.file} does not exist; run lighttable extract`)
    return null
  }
  const bytes = readFileSync(file)
  r.require(createHash("sha256").update(bytes).digest("hex") === proof.sha256, `${at}: ${proof.file} does not match its sha256`)
  let doc: ComparisonDocument
  try {
    doc = parseComparison(JSON.parse(bytes.toString("utf8")))
  } catch (error) {
    r.fail(`${at}: ${proof.file}: ${(error as Error).message}`)
    return null
  }
  if (!doc.lighttable) {
    r.fail(`${at}: ${proof.file} is a whole comparison; store it with lighttable extract, which strips it`)
    return null
  }
  return doc
}

/** The proof says what the file says, and the file compared the pinned base with the pinned head. */
function checkProof(r: Report, at: string, proof: Data, doc: ComparisonDocument, meta: Data): void {
  const recorded = doc.lighttable!.enforce
  const facts: [string, unknown, unknown][] = [
    ["projectionId", proof.projectionId, doc.after.projection.id],
    ["schema", proof.schema, schemaOf(doc)],
    ["comparator", proof.comparator, doc.comparator.id],
    ["toolchain", proof.toolchain, toolchainOf(doc)],
    ["counts", proof.counts, changeCounts(doc)],
  ]
  for (const [key, stated, actual] of facts) {
    // toolchain and counts are optional; a proof that states one states what the file says.
    if (stated === undefined) continue
    r.require(same(stated, actual), `${at}: ${key} is ${JSON.stringify(stated)}, but ${proof.file} says ${JSON.stringify(actual)}`)
  }
  if (recorded) {
    const verdict = (result: Data) => ({ status: result?.status, rulesChecked: result?.rulesChecked, violations: result?.violations })
    r.require(same(verdict(proof.enforce), verdict(recorded)), `${at}: enforce is ${JSON.stringify(proof.enforce ?? null)}, but ${proof.file} recorded ${JSON.stringify(verdict(recorded))}`)
  } else r.require(proof.enforce === undefined, `${at} states an enforce result, but ${proof.file} recorded none; pass --enforce to lighttable extract`)
  for (const [side, pin] of [
    ["before", meta.base],
    ["after", meta.head],
  ] as const) {
    const commit = revisionCommit(doc, side)
    if (commit) r.require(pinned(commit, pin), `${at}: ${proof.file} extracted ${side === "before" ? "base" : "head"} at ${commit.slice(0, 12)}, not the pinned ${side === "before" ? "meta.base" : "meta.head"}`)
  }
}

/** The authored database schema and the extraction agree on which tables changed and how. */
function checkDatabaseAgreement(r: Report, id: string, doc: ComparisonDocument, schema: Data): void {
  const extracted = mapDatabaseComparisonToErd(doc).tables.filter((table) => table.status !== "unchanged")
  const authored = list(schema.tables)
  for (const table of extracted) {
    const drawn = authored.find((item) => sameName(item.name, table.name) || sameName(item.id, table.name))
    if (!drawn) r.fail(`projection ${id} ${table.status === "added" ? "adds" : table.status === "removed" ? "removes" : "changes"} table ${table.name}, but database-schema.json does not show it`)
    else r.require(drawn.status === table.status, `database-schema.json marks table ${table.name} ${drawn.status}, but projection ${id} extracted it ${table.status}`)
  }
  for (const table of authored) {
    if (table.status === "unchanged") continue
    const found = extracted.some((item) => sameName(item.name, table.name) || sameName(item.name, table.id))
    r.require(found, `database-schema.json marks table ${table.name} ${table.status}, but projection ${id} does not change it`)
  }
}

/** The authored system map and the extraction agree on which components changed and how. Folded leaf groups may be drawn or left out. */
function checkArchitectureAgreement(r: Report, id: string, doc: ComparisonDocument, architecture: Data): void {
  const mapped = mapArchitectureComparisonToGraph(doc)
  const entityLabels = new Set([...doc.before.extraction.entities, ...doc.after.extraction.entities].map((entity) => (entity.label ?? entity.id).toLowerCase()))
  const extracted = mapped.nodes.filter((node) => node.status !== "unchanged")
  const authored = list(architecture.nodes)
  const matches = (drawn: Data, node: { id: string; label: string }) => drawn.id === node.id || sameName(drawn.label, node.label)
  for (const node of extracted) {
    if (!entityLabels.has(node.label.toLowerCase())) continue
    const drawn = authored.find((item) => matches(item, node))
    if (!drawn) r.fail(`projection ${id} extracted component ${node.label} as ${node.status}, but architecture-diff.json does not show it`)
    else r.require(drawn.status === node.status, `architecture-diff.json marks ${drawn.label} ${drawn.status}, but projection ${id} extracted it ${node.status}`)
  }
  for (const drawn of authored) {
    if (drawn.status === "unchanged") continue
    r.require(
      extracted.some((node) => matches(drawn, node)),
      `architecture-diff.json marks ${drawn.label} ${drawn.status}, but projection ${id} does not change it`,
    )
  }
}

export function checkProjections(r: Report, review: ReviewData, findings: Map<string, Data>): ProjectionSummary | null {
  const dir = path.join(review.packetDir, "projections")
  const files = existsSync(dir) ? readdirSync(dir).filter((name) => name.endsWith(".json")) : []
  const cited = [...findings.values()].filter((finding) => finding.proof?.kind === "projection")
  if (cited.length === 0 && files.length === 0) return null

  const meta = review.core.meta ?? {}
  const docs = new Map<string, ComparisonDocument>()
  for (const finding of cited) {
    const proof = finding.proof
    const at = `finding ${finding.id}`
    const shapeOk =
      typeof proof.id === "string" &&
      ID.test(proof.id) &&
      proof.file === `projections/${proof.id}.json` &&
      SHA256.test(proof.sha256 ?? "") &&
      filled(proof.projectionId) &&
      filled(proof.schema) &&
      filled(proof.comparator) &&
      (proof.enforce === undefined || (ENFORCE_STATUSES as readonly string[]).includes(proof.enforce?.status))
    if (!shapeOk) {
      r.fail(`${at}: a projection proof needs an id, file projections/<id>.json, a sha256, projectionId, schema and comparator, and an enforce status of pass or fail`)
      continue
    }
    const doc = docs.get(proof.id) ?? loadComparison(r, review.packetDir, at, proof)
    if (!doc) continue
    docs.set(proof.id, doc)
    checkProof(r, at, proof, doc, meta)
    if (proof.enforce?.status === "fail" && meta.verdict?.status === "APPROVE" && finding.severity === "confirmed") {
      r.fail(`verdict APPROVE, but finding ${finding.id}'s structural rules fail (${proof.enforce.summary ?? "projections enforce failed"}); make it a concern or blocker, or fix the violation`)
    }
  }
  for (const name of files) r.require(cited.some((finding) => finding.proof.file === `projections/${name}`), `nothing cites projections/${name}; cite it from a finding's projection proof, or delete it`)

  const agreements: string[] = []
  for (const [id, doc] of docs) {
    const schema = schemaOf(doc)
    if (schema === "database/v0" && review.databaseSchema) {
      checkDatabaseAgreement(r, id, doc, review.databaseSchema)
      agreements.push(`database-schema.json agrees with the tables projection ${id} extracted`)
    }
    if (schema === "architecture/v0" && review.architecture) {
      checkArchitectureAgreement(r, id, doc, review.architecture)
      agreements.push(`architecture-diff.json agrees with the components projection ${id} extracted`)
    }
  }
  return { proofs: cited.length, files: files.length, agreements }
}
