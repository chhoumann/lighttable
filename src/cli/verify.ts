import { spawnSync } from "node:child_process"
import { createHash } from "node:crypto"
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs"
import path from "node:path"
import {
  ANNOTATION_KINDS,
  AUDIT_STATUSES,
  CHANGE_STATUSES,
  ERD_CARDINALITIES,
  MIGRATION_OPERATION_KINDS,
  RESERVED_ROUTE_IDS,
  RISK_RATINGS,
  ROLLBACK_DOORS,
  ROLLOUT_SECTION_KINDS,
  SIGN_OFF_STATUSES,
  SPECIMEN_VIEW_KINDS,
  STRUCTURAL_TAGS,
  TRANSITION_KINDS,
  VERDICT_STATUSES,
} from "../types/vocab"
import { excerptLines } from "../kit/code/anchors"
import { countOf } from "../kit/count"
import { UsageError, type ParsedArgs } from "./args"
import { classifyGitRange } from "./classify"
import { requirePackets, reviewsDir, type Packet } from "./reviews"

/*
  Checks review packets, whatever repo they review.

  Without a target repo it checks structure: the data/*.json files parse, ids
  are unique, closed vocabularies hold (the same lists the app parses with),
  every cross reference resolves, file counts agree across review-core.json,
  architecture-diff.json and the refactor file tree, screenshots exist and
  match their digests, code notes stay sparse, and no text in the packet
  holds a credential or a real email address, or an em dash outside a
  verbatim hunk, which keeps whatever the target repo's source holds. A
  database-schema.json must name real tables, columns, relations, migrations
  and hunks wherever it points, and a migration's tables and each table's
  migrations must agree. With --target-repo it also resolves every
  <sha>:<path>:<start>-<end> anchor, compares every verbatim hunk byte for
  byte, and recounts the pinned diff, all through read-only git commands,
  and it fails if the target repo's HEAD or `git status --short` moved.
*/

/** Packet JSON is unchecked input. This file is where it gets checked, so it walks it as `any`. */
type Data = any

const DATA_FILES = ["review-core.json", "architecture-diff.json", "data-specimens.json", "implications-risk.json", "journey-graph.json", "database-schema.json"] as const
const TEXT_EXTENSIONS = new Set([".json", ".md", ".ts", ".tsx", ".mts", ".js", ".mjs", ".jsx", ".css", ".html", ".txt", ".svg"])
const ANCHOR = /^([0-9a-f]{7,40}):([^:\n]+):([1-9]\d*)(?:-([1-9]\d*))?$/
const EMAIL = /[\w.+-]+@(?!\dx\.)[a-z\d][a-z\d.-]*\.[a-z]{2,}/gi
const FICTIONAL_EMAIL = /@(?:[\w-]+\.)*(?:example|test|invalid|localhost)$|@example\.(?:com|org|net)$|@users\.noreply\.github\.com$/i
const CREDENTIAL =
  /-----BEGIN [A-Z ]*PRIVATE KEY-----|\b(?:gh[pousr]_[a-z\d]{20,}|github_pat_[a-z\d_]{25,}|sk-(?:proj-|ant-)?[a-z\d_-]{24,}|xox[baprs]-[a-z\d-]{20,}|AKIA[A-Z\d]{16}|AIza[\w-]{35})\b|\beyJ[\w-]{10,}\.eyJ[\w-]{10,}\.[\w-]{10,}/i
const EM_DASH = String.fromCharCode(0x2014)
/** A JSON string literal. In valid JSON only strings hold quotes, so a scan from the start matches each literal whole. */
const JSON_STRING = /"(?:[^"\\]|\\.)*"/g
/** A note that only restates its line, e.g. "Returns the value". */
const FILLER_NOTE = /^(allocate|declare|initialize|define|assign|return|end|close|start|import|call|set|get)s?\b/i
/** At most one note per this many verbatim lines; more reads as line-by-line narration. */
const LINES_PER_NOTE = 3
/** Notes on more consecutive lines than this narrate the code instead of pointing at what matters. */
const MAX_NOTE_RUN = 3
const COUNT_KEYS = ["fileCount", "additions", "deletions"] as const

/** Collects one packet's failures and prints each check group's line as it finishes. */
class Report {
  failures: string[] = []
  #reported = 0

  fail(message: string): void {
    this.failures.push(message)
  }

  require(condition: unknown, message: string): void {
    if (!condition) this.fail(message)
  }

  /** PASS, or FAIL with how many of the failures listed at the end are this group's. */
  pass(message: string): void {
    const own = this.failures.length - this.#reported
    this.#reported = this.failures.length
    console.log(own ? `FAIL ${message} (${countOf(own, "problem")}, listed below)` : `PASS ${message}`)
  }

  oneOf(allowed: readonly string[], value: unknown, where: string): void {
    this.require(typeof value === "string" && allowed.includes(value), `${where}: "${value}" is not one of ${allowed.join(", ")}`)
  }

  index(items: unknown, name: string): Map<string, Data> {
    const byId = new Map<string, Data>()
    for (const [i, item] of list(items).entries()) {
      if (typeof item?.id !== "string" || !item.id) this.fail(`${name}[${i}] has no id`)
      else if (byId.has(item.id)) this.fail(`${name} id "${item.id}" appears twice`)
      else byId.set(item.id, item)
    }
    return byId
  }

  refs(ids: unknown, target: Map<string, Data>, where: string): void {
    for (const id of list(ids)) this.require(target.has(id), `${where} points at "${id}", which does not exist`)
  }
}

const list = (value: unknown): Data[] => (Array.isArray(value) ? value : [])
const isCount = (value: unknown) => Number.isInteger(value) && (value as number) >= 0

function* strings(value: unknown, at = ""): Generator<[string, string]> {
  if (typeof value === "string") yield [at, value]
  else if (Array.isArray(value)) for (const [i, item] of value.entries()) yield* strings(item, `${at}[${i}]`)
  else if (value && typeof value === "object") for (const [key, item] of Object.entries(value)) yield* strings(item, at ? `${at}.${key}` : key)
}

function walkFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const file = path.join(dir, name)
    return statSync(file).isDirectory() ? walkFiles(file) : [file]
  })
}

interface Ids {
  subsystems: Map<string, Data>
  decisions: Map<string, Data>
  hunks: Map<string, Data>
  nodes: Map<string, Data>
  specimens: Map<string, Data>
  screens: Map<string, Data>
}

function checkStructuralTags(r: Report, tags: unknown, where: string): void {
  if (tags === undefined) return
  r.require(Array.isArray(tags), `${where} must be an array`)
  for (const [i, tag] of list(tags).entries()) r.oneOf(STRUCTURAL_TAGS, tag, `${where}[${i}]`)
}

function checkStructuralBreakdown(r: Report, breakdown: Data, where: string): void {
  if (breakdown === undefined) return
  r.require(Boolean(breakdown && typeof breakdown === "object" && !Array.isArray(breakdown)), `${where} must be an object`)
  if (!breakdown || typeof breakdown !== "object" || Array.isArray(breakdown)) return
  for (const key of ["mechanicalLines", "behavioralLines"]) r.require(isCount(breakdown[key]), `${where}.${key} must be a count`)
  if (breakdown.mechanicalRatio !== undefined) {
    r.require(typeof breakdown.mechanicalRatio === "number" && breakdown.mechanicalRatio >= 0 && breakdown.mechanicalRatio <= 1, `${where}.mechanicalRatio must be within 0..1`)
  }
  for (const key of ["supportedFiles", "unsupportedFiles"]) {
    if (breakdown[key] !== undefined) r.require(isCount(breakdown[key]), `${where}.${key} must be a count`)
  }
  if (breakdown.tagCounts !== undefined) {
    r.require(Boolean(breakdown.tagCounts && typeof breakdown.tagCounts === "object" && !Array.isArray(breakdown.tagCounts)), `${where}.tagCounts must be an object`)
    if (breakdown.tagCounts && typeof breakdown.tagCounts === "object" && !Array.isArray(breakdown.tagCounts)) {
      for (const [tag, count] of Object.entries(breakdown.tagCounts)) {
        r.oneOf(STRUCTURAL_TAGS, tag, `${where}.tagCounts.${tag}`)
        r.require(isCount(count), `${where}.tagCounts.${tag} must be a count`)
      }
    }
  }
}

/* Structure */

function checkCore(r: Report, core: Data, ids: Ids): void {
  const meta = core.meta ?? {}
  r.require(typeof meta.repository === "string" && /^[\w.-]+\/[\w.-]+$/.test(meta.repository), "meta.repository must be owner/repo")
  r.require(Number.isInteger(meta.pullRequest) && meta.pullRequest > 0, "meta.pullRequest must be a positive integer")
  for (const key of ["base", "head"]) {
    r.require(typeof meta[key] === "string" && /^[0-9a-f]{7,40}$/.test(meta[key]), `meta.${key} must be a commit SHA`)
    r.require(!/^0+$/.test(meta[key] ?? ""), `meta.${key} is still the zero placeholder lighttable init wrote`)
  }
  for (const key of COUNT_KEYS) r.require(isCount(meta[key]), `meta.${key} must be a count`)
  checkStructuralBreakdown(r, meta.structuralSummary, "meta.structuralSummary")
  if (meta.verdict) {
    r.oneOf(VERDICT_STATUSES, meta.verdict.status, "meta.verdict.status")
    r.require(meta.verdict.title && meta.verdict.summary, "meta.verdict needs a title and a summary")
    r.index(meta.verdict.conditions, "meta.verdict.conditions")
  }
  if (meta.stackContext) {
    const stack = meta.stackContext
    r.require(Array.isArray(stack.items) && stack.items.length === stack.total, "meta.stackContext.items must list all `total` PRs")
    r.require(Number.isInteger(stack.position) && stack.position >= 1 && stack.position <= stack.total, "meta.stackContext.position must be within 1..total")
    r.require(list(stack.items)[stack.position - 1]?.prNumber === meta.pullRequest, "meta.stackContext.position must point at this PR")
  }
  for (const [i, subsystem] of list(core.subsystems).entries()) {
    r.require(typeof subsystem.label === "string" && subsystem.label, `subsystems[${i}] needs a label`)
    for (const key of COUNT_KEYS) r.require(isCount(subsystem[key]), `subsystems[${i}].${key} must be a count`)
    if (subsystem.uncertainty !== undefined) r.oneOf(RISK_RATINGS, subsystem.uncertainty, `subsystems[${i}].uncertainty`)
    if (subsystem.confidenceNote !== undefined) r.require(typeof subsystem.confidenceNote === "string" && subsystem.confidenceNote.trim().length > 0, `subsystems[${i}].confidenceNote must be non-empty`)
  }
  if (core.safeToSkim !== undefined) {
    r.require(Array.isArray(core.safeToSkim), "safeToSkim must be an array")
    for (const [i, item] of list(core.safeToSkim).entries()) {
      r.require(typeof item?.label === "string" && item.label.trim().length > 0, `safeToSkim[${i}].label must be non-empty`)
      r.require(typeof item?.reason === "string" && item.reason.trim().length > 0, `safeToSkim[${i}].reason must be non-empty`)
      if (item?.count !== undefined) r.require(isCount(item.count), `safeToSkim[${i}].count must be a count`)
      if (item?.paths !== undefined) {
        r.require(Array.isArray(item.paths) && item.paths.every((p: unknown) => typeof p === "string" && p.length > 0), `safeToSkim[${i}].paths must list file paths`)
      }
    }
  }
  for (const [i, decision] of list(core.decisions).entries()) {
    r.oneOf(AUDIT_STATUSES, decision.auditStatus, `decisions[${i}].auditStatus`)
    if (decision.subsystemId) r.refs([decision.subsystemId], ids.subsystems, `decisions[${i}].subsystemId`)
  }
  for (const [i, hunk] of list(core.hunks).entries()) {
    const anchorMatch = ANCHOR.exec(hunk.anchor ?? "")
    r.require(Boolean(anchorMatch), `hunks[${i}].anchor must be <sha>:<path>:<start>-<end>`)
    r.require((typeof hunk.code === "string") !== (typeof hunk.diff === "string"), `hunks[${i}] needs exactly one of code or diff`)
    if (hunk.subsystemId) r.refs([hunk.subsystemId], ids.subsystems, `hunks[${i}].subsystemId`)
    for (const [j, note] of list(hunk.annotations).entries()) r.oneOf(ANNOTATION_KINDS, note.kind, `hunks[${i}].annotations[${j}].kind`)
    checkStructuralTags(r, hunk.structuralTags, `hunks[${i}].structuralTags`)
    if (hunk.structuralSpans !== undefined) {
      r.require(Array.isArray(hunk.structuralSpans), `hunks[${i}].structuralSpans must be an array`)
      const start = anchorMatch ? Number(anchorMatch[3]) : 1
      const end = anchorMatch ? Number(anchorMatch[4] ?? anchorMatch[3]) : Infinity
      for (const [j, span] of list(hunk.structuralSpans).entries()) {
        const where = `hunks[${i}].structuralSpans[${j}]`
        r.oneOf(STRUCTURAL_TAGS, span?.tag, `${where}.tag`)
        const startLine = span?.startLine
        const endLine = span?.endLine ?? startLine
        r.require(Number.isInteger(startLine) && startLine >= 1 && Number.isInteger(endLine) && endLine >= startLine, `${where} must have valid startLine..endLine`)
        if (typeof hunk.code === "string" && anchorMatch && Number.isInteger(startLine) && Number.isInteger(endLine)) {
          r.require(startLine >= start && endLine <= end, `${where} (${startLine}-${endLine}) is outside ${start}-${end}`)
        }
      }
    }
  }
  const proof = core.proof ?? {}
  for (const key of ["provenByExecution", "independentAudit", "notTestedLiveYet", "openFollowUps", "signOffChecklist"]) r.index(proof[key], `proof.${key}`)
  for (const [i, item] of list(proof.signOffChecklist).entries()) r.oneOf(SIGN_OFF_STATUSES, item.status, `proof.signOffChecklist[${i}].status`)
  for (const [i, section] of list(proof.rolloutSections).entries()) r.oneOf(ROLLOUT_SECTION_KINDS, section.kind, `proof.rolloutSections[${i}].kind`)
}

function checkArchitecture(r: Report, architecture: Data, ids: Ids): void {
  const layers = r.index(architecture.layers, "architecture.layers")
  for (const [i, node] of list(architecture.nodes).entries()) {
    r.oneOf(CHANGE_STATUSES, node.status, `architecture.nodes[${i}].status`)
    r.refs([node.layer], layers, `architecture.nodes[${i}].layer`)
    if (node.subsystemId) r.refs([node.subsystemId], ids.subsystems, `architecture.nodes[${i}].subsystemId`)
  }
  for (const [i, edge] of list(architecture.edges).entries()) {
    r.oneOf(CHANGE_STATUSES, edge.status, `architecture.edges[${i}].status`)
    r.refs([edge.source, edge.target], ids.nodes, `architecture.edges[${i}]`)
    if (edge.specimenId) r.refs([edge.specimenId], ids.specimens, `architecture.edges[${i}].specimenId`)
  }
}

function checkSpecimens(r: Report, specimens: Data, ids: Ids): void {
  for (const [i, specimen] of list(specimens.specimens).entries()) {
    if (specimen.subsystemId) r.refs([specimen.subsystemId], ids.subsystems, `specimens[${i}].subsystemId`)
    for (const [j, scenario] of list(specimen.scenarios).entries()) {
      if (scenario?.view) r.oneOf(SPECIMEN_VIEW_KINDS, scenario.view.kind, `specimens[${i}].scenarios[${j}].view.kind`)
    }
  }
}

function checkImplications(r: Report, implications: Data, receipts: Set<string>): void {
  const dimensions = ["alignment", "impact", "verification", "rollbackCost", "errorDetection"]
  const present = dimensions.filter((key) => implications[key])
  r.require(present.length === 0 || present.length === dimensions.length, `implications-risk.json has ${present.join(", ")} but needs all five dimensions or none`)
  for (const key of present) r.oneOf(RISK_RATINGS, implications[key].rating, `${key}.rating`)
  for (const [at, value] of strings(implications)) {
    if (/receiptIds\[\d+\]$/.test(at)) r.require(receipts.has(value), `${at} points at "${value}", which no proof item has`)
  }
  for (const [i, flow] of list(implications.uiComponentFlow).entries()) {
    const nodes = r.index(flow.nodes, `uiComponentFlow[${i}].nodes`)
    r.refs([flow.entryNodeId], nodes, `uiComponentFlow[${i}].entryNodeId`)
    for (const [j, edge] of list(flow.edges).entries()) r.refs([edge.source, edge.target], nodes, `uiComponentFlow[${i}].edges[${j}]`)
  }
  for (const [i, pipeline] of list(implications.backendSideEffectPaths).entries()) {
    const steps = r.index(pipeline.steps, `backendSideEffectPaths[${i}].steps`)
    for (const [j, exit] of list(pipeline.failureExits).entries()) r.refs([exit.afterStepId], steps, `backendSideEffectPaths[${i}].failureExits[${j}].afterStepId`)
  }
  if (implications.refactorFileTree) checkFileTree(r, implications.refactorFileTree)
}

/** Each directory's totals equal its direct files plus its subdirectories (whether leaves are nested in children or only summarized in directCounts). */
function checkFileTree(r: Report, node: Data, at = "refactorFileTree"): void {
  for (const key of COUNT_KEYS) r.require(isCount(node[key]), `${at}.${key} must be a count`)
  checkStructuralTags(r, node.structuralTags, `${at}.structuralTags`)
  checkStructuralBreakdown(r, node.structuralBreakdown, `${at}.structuralBreakdown`)
  if (node.semJiffSupported !== undefined) r.require(typeof node.semJiffSupported === "boolean", `${at}.semJiffSupported must be a boolean`)
  const children = list(node.children)
  if (children.length && node.directCounts) {
    const leafChildren = children.filter((child) => typeof child.status === "string")
    for (const key of COUNT_KEYS) {
      if (leafChildren.length > 0) {
        const directSum = leafChildren.reduce((total, child) => total + child[key], 0)
        r.require(directSum === node.directCounts[key], `${at} (${node.path}) directCounts.${key} is ${node.directCounts[key]}, but its direct file children add up to ${directSum}`)
        const totalSum = children.reduce((total, child) => total + child[key], 0)
        r.require(totalSum === node[key], `${at} (${node.path}) ${key} is ${node[key]}, but its children add up to ${totalSum}`)
      } else {
        const sum = node.directCounts[key] + children.reduce((total, child) => total + child[key], 0)
        r.require(sum === node[key], `${at} (${node.path}) ${key} is ${node[key]}, but its direct files and children add up to ${sum}`)
      }
    }
  }
  children.forEach((child, i) => checkFileTree(r, child, `${at}.children[${i}]`))
}

function checkJourneys(r: Report, journeys: Data, ids: Ids, packetDir: string): number {
  const endpoints = r.index(journeys.endpoints, "journeys.endpoints")
  for (const [i, journey] of list(journeys.journeys).entries()) r.refs(journey.screenIds, ids.screens, `journeys[${i}].screenIds`)
  for (const [i, transition] of list(journeys.transitions).entries()) {
    r.oneOf(TRANSITION_KINDS, transition.kind, `journeys.transitions[${i}].kind`)
    r.refs([transition.source], ids.screens, `journeys.transitions[${i}].source`)
    r.require(ids.screens.has(transition.target) || endpoints.has(transition.target), `journeys.transitions[${i}].target "${transition.target}" is neither a screen nor an endpoint`)
  }
  let files = 0
  for (const screen of ids.screens.values()) {
    r.refs(screen.subsystemIds, ids.subsystems, `screen ${screen.id}.subsystemIds`)
    for (const [file, digest] of [
      [screen.assetFile, screen.assetSha256],
      [screen.asset2xFile, screen.asset2xSha256],
    ]) {
      if (!file) continue
      const asset = path.join(packetDir, "screens", file)
      if (!existsSync(asset)) {
        r.fail(`screen ${screen.id}: screens/${file} does not exist`)
        continue
      }
      files++
      if (digest) r.require(createHash("sha256").update(readFileSync(asset)).digest("hex") === digest, `screens/${file} does not match its sha256`)
    }
  }
  return files
}

/** Tables, foreign keys and migrations: every reference resolves, and the same fact stated from both sides agrees. */
function checkDatabaseSchema(r: Report, schema: Data, ids: Ids) {
  const at = (where: string) => `database-schema.json ${where}`
  r.require(typeof schema.engine === "string" && schema.engine.trim().length > 0, at("needs an engine"))
  r.require(typeof schema.summary === "string" && schema.summary.trim().length > 0, at("needs a summary"))
  const tables = r.index(schema.tables, "database-schema.json tables")
  const relations = r.index(schema.relations, "database-schema.json relations")
  const migrations = r.index(schema.migrations, "database-schema.json migrations")
  // A route points at a table, relation or migration by id alone.
  for (const [id] of relations) r.require(!tables.has(id), at(`id "${id}" names both a table and a relation`))
  for (const [id] of migrations) r.require(!tables.has(id) && !relations.has(id), at(`id "${id}" names a migration and a table or relation`))
  const columns = new Map([...tables].map(([id, table]) => [id, new Set(list(table.columns).map((column) => column.name))]))
  const hunk = (value: unknown, where: string) => value === undefined || r.require(ids.hunks.has(value as string), at(`${where}.hunkId points at "${value}", which no hunk has`))
  const anchors = (values: unknown, where: string) => list(values).forEach((anchor, i) => r.require(ANCHOR.test(anchor), at(`${where}.anchors[${i}] must be <sha>:<path>:<start>-<end>`)))

  for (const [i, table] of list(schema.tables).entries()) {
    const where = `tables[${i}] (${table.id})`
    r.oneOf(CHANGE_STATUSES, table.status, at(`${where}.status`))
    const names = list(table.columns).map((column) => column.name)
    r.require(names.length > 0, at(`${where} has no columns`))
    r.require(new Set(names).size === names.length, at(`${where} lists a column twice`))
    for (const [j, column] of list(table.columns).entries()) {
      r.oneOf(CHANGE_STATUSES, column.status, at(`${where}.columns[${j}].status`))
      r.require(typeof column.type === "string" && column.type.length > 0, at(`${where}.columns[${j}] needs a type`))
    }
    for (const [j, idx] of list(table.indexes).entries()) {
      r.oneOf(CHANGE_STATUSES, idx.status, at(`${where}.indexes[${j}].status`))
      for (const name of list(idx.columns)) r.require(columns.get(table.id)?.has(name), at(`${where}.indexes[${j}] covers "${name}", which the table has no column for`))
    }
    for (const [j, trigger] of list(table.triggers).entries()) {
      r.oneOf(CHANGE_STATUSES, trigger.status, at(`${where}.triggers[${j}].status`))
      anchors(trigger.anchors, `${where}.triggers[${j}]`)
    }
    r.refs(table.touchedByMigrations, migrations, at(`${where}.touchedByMigrations`))
    hunk(table.hunkId, where)
    anchors(table.anchors, where)
  }

  for (const [i, relation] of list(schema.relations).entries()) {
    const where = `relations[${i}] (${relation.id})`
    r.oneOf(CHANGE_STATUSES, relation.status, at(`${where}.status`))
    r.oneOf(ERD_CARDINALITIES, relation.cardinality, at(`${where}.cardinality`))
    for (const [table, column] of [
      [relation.fromTable, relation.fromColumn],
      [relation.toTable, relation.toColumn],
    ]) {
      if (!tables.has(table)) r.fail(at(`${where} points at table "${table}", which does not exist`))
      else {
        const parts = String(column ?? "")
          .split(",")
          .map((part) => part.trim())
          .filter(Boolean)
        r.require(parts.length > 0, at(`${where} has no column on ${table}`))
        for (const part of parts) r.require(columns.get(table)?.has(part), at(`${where} points at ${table}.${part}, which is not a column`))
      }
    }
    r.refs(relation.touchedByMigrations, migrations, at(`${where}.touchedByMigrations`))
  }

  const orders = list(schema.migrations).map((migration) => migration.order)
  r.require(
    [...orders].sort((a, b) => a - b).every((order, i) => order === i + 1),
    at(`migration orders are ${orders.join(", ")}, but must run 1..${orders.length} with no gap or repeat`),
  )
  for (const [i, migration] of list(schema.migrations).entries()) {
    const where = `migrations[${i}] (${migration.id})`
    r.require(typeof migration.path === "string" && migration.path.length > 0, at(`${where} needs the migration file's path`))
    r.oneOf(RISK_RATINGS, migration.lockRisk, at(`${where}.lockRisk`))
    r.oneOf(ROLLBACK_DOORS, migration.rollback?.door, at(`${where}.rollback.door`))
    for (const [j, operation] of list(migration.operations).entries()) r.oneOf(MIGRATION_OPERATION_KINDS, operation.kind, at(`${where}.operations[${j}].kind`))
    r.refs(migration.touchedTables, tables, at(`${where}.touchedTables`))
    r.refs(migration.touchedRelations, relations, at(`${where}.touchedRelations`))
    hunk(migration.hunkId, where)
    anchors(migration.anchors, where)
    for (const id of list(migration.touchedTables)) {
      r.require(!tables.has(id) || list(tables.get(id).touchedByMigrations).includes(migration.id), at(`${where} touches table ${id}, but that table's touchedByMigrations leaves it out`))
    }
    for (const id of list(migration.touchedRelations)) {
      const relation = relations.get(id)
      r.require(!relation?.touchedByMigrations || relation.touchedByMigrations.includes(migration.id), at(`${where} touches relation ${id}, but that relation's touchedByMigrations leaves it out`))
    }
  }
  for (const [id, table] of tables) {
    for (const migrationId of list(table.touchedByMigrations)) {
      const migration = migrations.get(migrationId)
      r.require(!migration || list(migration.touchedTables).includes(id), at(`table ${id} lists migration ${migrationId}, whose touchedTables leaves it out`))
    }
  }
  for (const [id, relation] of relations) {
    for (const migrationId of list(relation.touchedByMigrations)) {
      const migration = migrations.get(migrationId)
      r.require(!migration?.touchedRelations || migration.touchedRelations.includes(id), at(`relation ${id} lists migration ${migrationId}, whose touchedRelations leaves it out`))
    }
  }
  return {
    tables: tables.size,
    relations: relations.size,
    migrations: migrations.size,
    triggers: list(schema.tables).reduce((sum, table) => sum + list(table.triggers).length, 0),
  }
}

/** Counts that must agree wherever the packet states them. */
function checkCounts(r: Report, core: Data, architecture: Data, implications: Data): string[] {
  const meta = core.meta ?? {}
  const sources: [string, Data][] = []
  const subsystems = list(core.subsystems)
  if (subsystems.length) {
    sources.push(["subsystems", Object.fromEntries(COUNT_KEYS.map((key) => [key, subsystems.reduce((sum, s) => sum + (s[key] ?? 0), 0)]))])
  }
  if (architecture?.totals) sources.push(["architecture-diff.json totals", architecture.totals])
  if (implications?.refactorFileTree) sources.push(["refactorFileTree", implications.refactorFileTree])
  for (const [name, counts] of sources) {
    for (const key of COUNT_KEYS) r.require(counts[key] === meta[key], `${name} ${key} is ${counts[key]}, but review-core.json meta says ${meta[key]}`)
  }
  return sources.map(([name]) => name)
}

/** Sparse, specific notes: inside the excerpt, not one per line, never a restatement of the line. */
function checkAnnotations(r: Report, hunks: Data[]): number {
  let notes = 0
  for (const hunk of hunks) {
    const match = ANCHOR.exec(hunk.anchor ?? "")
    if (!match) continue
    const start = Number(match[3])
    const end = Number(match[4] ?? match[3])
    const annotations = list(hunk.annotations)
    notes += annotations.length
    const lines = end - start + 1
    if (annotations.length > Math.max(2, Math.ceil(lines / LINES_PER_NOTE))) r.fail(`hunk ${hunk.id}: ${annotations.length} notes on ${lines} lines reads as line-by-line narration`)
    const noted = [...new Set(annotations.map((note) => note.line))].sort((a, b) => a - b)
    let run = 1
    for (let i = 1; i < noted.length; i++) {
      run = noted[i] === noted[i - 1] + 1 ? run + 1 : 1
      if (run > MAX_NOTE_RUN) {
        r.fail(`hunk ${hunk.id}: notes on ${run} consecutive lines around line ${noted[i]}`)
        break
      }
    }
    for (const note of annotations) {
      if (typeof hunk.code === "string") r.require(note.line >= start && note.line <= end, `hunk ${hunk.id}: note on line ${note.line} is outside ${start}-${end}`)
      r.require(typeof note.text === "string" && note.text.trim().length >= 12, `hunk ${hunk.id}: note on line ${note.line} is too short to say anything`)
      r.require(!FILLER_NOTE.test(note.text ?? ""), `hunk ${hunk.id}: note on line ${note.line} restates the code ("${String(note.text).slice(0, 40)}")`)
    }
  }
  return notes
}

const isJson = (text: string) => {
  try {
    JSON.parse(text)
    return true
  } catch {
    return false
  }
}

/**
 * The offset of the first em dash the packet's author wrote, or -1. Valid
 * JSON is read string by string, so an escaped em dash counts too, and a
 * verbatim excerpt of the target repo (a hunk's code or diff) is skipped,
 * since it must keep the repo's own em dashes to match git byte for byte.
 */
function authoredEmDash(text: string, json: boolean, verbatim: ReadonlySet<string>): number {
  if (!json) return text.indexOf(EM_DASH)
  for (const match of text.matchAll(JSON_STRING)) {
    const value: string = JSON.parse(match[0])
    if (value.includes(EM_DASH) && !verbatim.has(value)) return match.index
  }
  return -1
}

function checkPrivacy(r: Report, packetDir: string, verbatim: ReadonlySet<string>): number {
  let scanned = 0
  for (const file of walkFiles(packetDir)) {
    if (!TEXT_EXTENSIONS.has(path.extname(file))) continue
    scanned++
    const name = path.relative(packetDir, file)
    const text = readFileSync(file, "utf8")
    const lineOf = (offset: number) => text.slice(0, offset).split("\n").length
    const dash = authoredEmDash(text, path.extname(file) === ".json" && isJson(text), verbatim)
    if (dash >= 0) r.fail(`${name}:${lineOf(dash)} holds an em dash; use a plain dash`)
    const credential = CREDENTIAL.exec(text)
    if (credential) r.fail(`${name}:${lineOf(credential.index)} looks like a credential`)
    for (const match of text.matchAll(EMAIL)) {
      if (!FICTIONAL_EMAIL.test(match[0])) r.fail(`${name}:${lineOf(match.index)} holds a real-looking email address (...${match[0].slice(match[0].indexOf("@"))})`)
    }
  }
  return scanned
}

function checkEntry(r: Report, packet: Packet): void {
  const source = readFileSync(packet.entry, "utf8")
  r.require(/export const review = defineReview\(/.test(source), `${packet.slug}/index.tsx must export \`review = defineReview(...)\``)
  for (const match of source.matchAll(/extraRoutes[\s\S]*?id:\s*"([^"]+)"/g)) {
    r.require(!(RESERVED_ROUTE_IDS as readonly string[]).includes(match[1]!), `extra route "${match[1]}" takes a name the core pages use`)
  }
}

/* Provenance against the target repo */

function git(repo: string, args: string[]): string | null {
  const result = spawnSync("git", ["-C", repo, "--no-optional-locks", ...args], { maxBuffer: 256 * 1024 * 1024, encoding: "utf8" })
  return result.status === 0 ? result.stdout : null
}

/** Where `have` first differs from git's `expected` lines, numbered from `start`, or null when every line matches. */
function firstDifference(have: readonly string[], expected: readonly string[], start: number): string | null {
  const shown = (line: string | undefined) => (line === undefined ? "no line" : JSON.stringify(line))
  for (let i = 0; i < Math.max(have.length, expected.length); i++) {
    if (have[i] !== expected[i]) return `at line ${start + i}: git has ${shown(expected[i])}, the hunk has ${shown(have[i])}`
  }
  return null
}

/** Each group of checks prints its own line as it finishes, so a failure counts against the check that found it. */
async function checkProvenance(r: Report, repo: string, core: Data, data: Data[], runSemJiff: boolean): Promise<void> {
  const state = () => [git(repo, ["rev-parse", "HEAD"])?.trim(), git(repo, ["status", "--short"])] as const
  const before = state()
  if (!before[0]) {
    r.fail(`${repo} is not a git repository`)
    r.pass(`target repo ${repo}`)
    return
  }

  const meta = core.meta ?? {}
  const numstat = git(repo, ["diff", "--numstat", "--find-renames=50%", "--diff-algorithm=myers", meta.base, meta.head])
  if (numstat === null) r.fail(`git diff ${meta.base}..${meta.head} failed in ${repo}`)
  else {
    const rows = numstat
      .split("\n")
      .filter(Boolean)
      .map((row) => row.split("\t"))
    const counted = { fileCount: rows.length, additions: 0, deletions: 0 }
    for (const [add, del] of rows) {
      counted.additions += add === "-" ? 0 : Number(add)
      counted.deletions += del === "-" ? 0 : Number(del)
    }
    for (const key of COUNT_KEYS) r.require(counted[key] === meta[key], `pinned diff ${key} is ${counted[key]}, but review-core.json says ${meta[key]}`)
  }
  r.pass(`pinned diff ${String(meta.base).slice(0, 9)}..${String(meta.head).slice(0, 9)} recounted in ${repo}`)

  const blobs = new Map<string, string[] | null>()
  const blobLines = (sha: string, file: string) => {
    const key = `${sha}:${file}`
    if (!blobs.has(key)) {
      const text = git(repo, ["show", key])
      blobs.set(key, text === null ? null : text.replace(/\n$/, "").split("\n"))
    }
    return blobs.get(key) ?? null
  }

  const anchors = new Set<string>()
  for (const json of data) for (const [, value] of strings(json)) if (ANCHOR.test(value)) anchors.add(value)
  for (const anchor of anchors) {
    const [, sha, file, start, end = start] = ANCHOR.exec(anchor)!
    const lines = blobLines(sha!, file!)
    if (!lines) r.fail(`anchor ${anchor}: ${sha}:${file} does not exist in the target repo`)
    else r.require(Number(start) <= Number(end) && Number(end) <= lines.length, `anchor ${anchor}: the file has ${lines.length} lines`)
  }

  let verbatim = 0
  for (const hunk of list(core.hunks)) {
    const match = ANCHOR.exec(hunk.anchor ?? "")
    if (!match) continue
    const [, sha, file, startText, endText = startText] = match
    const [start, end] = [Number(startText), Number(endText)]
    const lines = blobLines(sha!, file!)
    if (!lines) continue
    let difference: string | null = null
    if (typeof hunk.code === "string") {
      difference = firstDifference(excerptLines(hunk.code, { start, end }), lines.slice(start - 1, end), start)
      if (difference) r.fail(`hunk ${hunk.id} differs from ${sha}:${file}:${start}-${end} ${difference}`)
    } else if (typeof hunk.diff === "string") {
      const after = hunk.diff
        .replace(/\n$/, "")
        .split("\n")
        .filter((line: string) => !line.startsWith("@@") && !line.startsWith("-") && line !== "\\ No newline at end of file")
        .map((line: string) => line.slice(1))
      difference = firstDifference(after, lines.slice(start - 1, start - 1 + after.length), start)
      if (difference) r.fail(`hunk ${hunk.id}: the diff's new side differs from ${sha}:${file} ${difference}`)
    }
    if (!difference) verbatim++
  }
  r.pass(`${countOf(anchors.size, "unique anchor")} resolved across ${countOf(blobs.size, "blob")}, ${countOf(verbatim, "hunk")} verbatim`)

  if (runSemJiff && typeof meta.base === "string" && typeof meta.head === "string") {
    try {
      const classified = await classifyGitRange(repo, meta.base, meta.head)
      const pct = Math.round((classified.summary.mechanicalRatio ?? 0) * 100)
      r.pass(
        `structural diff (sem-jiff): ${pct}% mechanical (${countOf(classified.summary.mechanicalLines, "skim line")} vs ${countOf(classified.summary.behavioralLines, "behavioral line")}, ${countOf(classified.summary.supportedFiles ?? 0, "grammar-parsed file")}, ${countOf(classified.summary.unsupportedFiles ?? 0, "plain-diff fallback")})`,
      )
    } catch (error) {
      r.fail(`sem-jiff classification failed: ${(error as Error).message}`)
      r.pass("structural diff (sem-jiff)")
    }
  }

  const after = state()
  r.require(before[0] === after[0] && before[1] === after[1], `the target repo's HEAD or git status changed during the check`)
  r.pass(`target repo HEAD and git status --short unchanged (${after[0]}, ${countOf((after[1] ?? "").split("\n").filter(Boolean).length, "status row")})`)
}

function readJson(r: Report, file: string, name: string): Data {
  try {
    return JSON.parse(readFileSync(file, "utf8"))
  } catch (error) {
    r.fail(`${name} does not parse: ${(error as Error).message}`)
    return null
  }
}

/** Verifies one packet, printing a line per check group and its failures last. Returns the failure count. */
async function verifyPacket(packet: Packet, targetRepo: string | undefined, runSemJiff: boolean): Promise<number> {
  const r = new Report()
  const dataDir = path.join(packet.dir, "data")
  const present = DATA_FILES.filter((name) => existsSync(path.join(dataDir, name)))
  if (!present.includes("review-core.json")) {
    console.log(`FAIL ${packet.slug}/data/review-core.json is missing`)
    return 1
  }
  const [core, architecture, specimens, implications, journeys, databaseSchema] = DATA_FILES.map((name) =>
    present.includes(name) ? readJson(r, path.join(dataDir, name), `${packet.slug}/data/${name}`) : null,
  )
  if (!core) {
    for (const message of r.failures) console.log(`FAIL ${message}`)
    return r.failures.length
  }

  checkEntry(r, packet)
  const ids: Ids = {
    subsystems: r.index(core.subsystems, "subsystems"),
    decisions: r.index(core.decisions, "decisions"),
    hunks: r.index(core.hunks, "hunks"),
    nodes: r.index(architecture?.nodes, "architecture.nodes"),
    specimens: r.index(specimens?.specimens, "specimens"),
    screens: r.index(journeys?.screens, "journeys.screens"),
  }
  r.index(architecture?.edges, "architecture.edges")
  r.pass(`${countOf(present.length, "data file")} (${present.join(", ")})`)

  checkCore(r, core, ids)
  if (architecture) checkArchitecture(r, architecture, ids)
  if (specimens) checkSpecimens(r, specimens, ids)
  const proofItems = ["provenByExecution", "independentAudit", "notTestedLiveYet", "openFollowUps"].flatMap((key) => list(core.proof?.[key]))
  if (implications) checkImplications(r, implications, new Set(proofItems.map((item) => item.id)))
  for (const [subsystemId, subsystem] of ids.subsystems) {
    r.refs(subsystem.architectureNodeIds, ids.nodes, `subsystem ${subsystemId}.architectureNodeIds`)
    r.refs(subsystem.specimenIds, ids.specimens, `subsystem ${subsystemId}.specimenIds`)
    r.refs(subsystem.decisionIds, ids.decisions, `subsystem ${subsystemId}.decisionIds`)
    r.refs(subsystem.hunkIds, ids.hunks, `subsystem ${subsystemId}.hunkIds`)
    r.refs(subsystem.screenIds, ids.screens, `subsystem ${subsystemId}.screenIds`)
  }
  const screenFiles = journeys ? checkJourneys(r, journeys, ids, packet.dir) : 0
  r.pass(
    `schema, ids and cross references: ${countOf(ids.subsystems.size, "subsystem")}, ${countOf(ids.decisions.size, "decision")}, ${countOf(ids.hunks.size, "hunk")}, ${countOf(ids.nodes.size, "architecture node")}, ${countOf(ids.specimens.size, "specimen")}, ${countOf(ids.screens.size, "screen")} (${countOf(screenFiles, "image file")})`,
  )
  if (databaseSchema) {
    const schema = checkDatabaseSchema(r, databaseSchema, ids)
    r.pass(`database schema: ${countOf(schema.tables, "table")}, ${countOf(schema.relations, "relation")}, ${countOf(schema.migrations, "migration")}, ${countOf(schema.triggers, "trigger")} cross-referenced`)
  }
  const counted = checkCounts(r, core, architecture, implications)
  r.pass(`${countOf(Number(core.meta?.fileCount), "file")}, +${core.meta?.additions} / -${core.meta?.deletions} agree across review-core.json meta${counted.length ? `, ${counted.join(", ")}` : ""}`)
  r.pass(`${countOf(checkAnnotations(r, list(core.hunks)), "code note")} across ${countOf(ids.hunks.size, "hunk")} stay sparse and specific`)
  const verbatim = new Set<string>(list(core.hunks).flatMap((hunk) => [hunk.code, hunk.diff].filter((text) => typeof text === "string")))
  r.pass(`privacy scan of ${countOf(checkPrivacy(r, packet.dir, verbatim), "text file")}: no em dash, credential or real email`)

  if (targetRepo) await checkProvenance(r, targetRepo, core, [core, architecture, specimens, implications, journeys, databaseSchema].filter(Boolean), runSemJiff)
  for (const message of r.failures) console.log(`FAIL ${message}`)
  return r.failures.length
}

export async function verify(args: ParsedArgs): Promise<number> {
  const dir = reviewsDir(args)
  const target = args.get("target-repo")
  const runSemJiff = args.has("sem-jiff")
  if (runSemJiff && target === undefined) throw new UsageError("--sem-jiff requires --target-repo <path>.")
  const targetRepo = target === undefined ? undefined : path.resolve(target)
  if (targetRepo !== undefined && !existsSync(targetRepo)) throw new UsageError(`--target-repo ${targetRepo} does not exist.`)
  const packets = requirePackets(dir, args.get("review"))
  let failed = 0
  for (const packet of packets) {
    console.log(`\n${packet.slug}`)
    const failures = await verifyPacket(packet, targetRepo, runSemJiff)
    console.log(failures ? `verify ${packet.slug}: ${countOf(failures, "failure")}` : `verify ${packet.slug}: PASS`)
    if (failures) failed++
  }
  if (packets.length > 1) console.log(`\n${failed ? `${failed} of ${packets.length} packets failed` : `All ${packets.length} packets pass`}`)
  return failed ? 1 : 0
}
