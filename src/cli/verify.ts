import { createHash } from "node:crypto"
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs"
import path from "node:path"
import {
  ANNOTATION_KINDS,
  CHANGE_STATUSES,
  ERD_CARDINALITIES,
  MIGRATION_OPERATION_KINDS,
  RISK_RATINGS,
  ROLLBACK_DOORS,
  STRUCTURAL_TAGS,
  TRANSITION_KINDS,
} from "../types/vocab"
import { excerptLines, isCommitSha, parseAnchor, shortSha, tryParseAnchor, type ParsedAnchor } from "../kit/code/anchors"
import { countOf } from "../kit/count"
import { fromDataPack, PACKET_DATA_FILES, type DataPack } from "../kit/packet"
import { UsageError, type ParsedArgs } from "./args"
import { diffCounts, git, numstat, sameRepoState, snapshotRepoState } from "./git"
import { isPlaceholderSha, REPO_PLACEHOLDER } from "./init"
import { filled, isCount, list, Report, strings, type Data } from "./check"
import { structuralData } from "./classify"
import { classifyGitRange } from "./semJiff"
import {
  buildIndex,
  type Index,
  checkBrief,
  checkBudget,
  checkCited,
  checkFindings,
  checkProse,
  checkReceipts,
  checkSchemaShown,
  checkSpecimenView,
  formatSpend,
  staticWitnesses,
  type ReviewData,
} from "./gates"
import { checkProjections } from "./projectionGates"
import { dataFile, EXPLICIT_ENTRY, requirePackets, reviewsDir, type Packet } from "./reviews"
import { checkWalkthrough, formatWalkthroughSpend } from "./walkthrough"

/*
  Checks review packets, whatever repo they review.

  Without a target repo it checks the review and its structure. The review:
  a plain-words brief with one real example, findings that each rest on a
  proof and earn their severity, receipts that match their logs and probe
  snapshots, a verdict the findings support, prose that states what is
  true, a reading path inside its time budget, a walkthrough whose sections, citations, visuals,
  tradeoffs, model checks and concept map hold together inside its pacing
  caps (src/cli/walkthrough.ts), and no view, hunk, specimen, screen,
  receipt or visual that nothing cites
  (src/cli/gates.ts). The
  structure: the data/*.json files parse, ids are unique, closed
  vocabularies hold (the same lists the app parses with), every cross
  reference resolves, file counts agree across review-core.json,
  architecture-diff.json and file-tree.json, screenshots exist and
  match their digests, code notes stay sparse, and no text in the packet
  holds a credential, a real email address outside receipts/ (run logs
  and probe snapshots), or an em dash outside verbatim source or output.
  A projection proof must match the stripped comparison it cites, and
  agree with the schema or map the packet draws (src/cli/projectionGates.ts).
  A database-schema.json must name real tables, columns, relations,
  migrations and hunks wherever it points, and a
  migration's tables and each table's migrations must agree. With
  --target-repo it also resolves every <sha>:<path>:<start>-<end> anchor,
  compares every verbatim hunk and static-witness quote with git, recounts
  the pinned diff, and requires the schema view when the diff changes
  migrations, all through read-only git commands, and it fails if the
  target repo's HEAD or `git status --short` moved.
*/

const TEXT_EXTENSIONS = new Set([".json", ".md", ".ts", ".tsx", ".mts", ".js", ".mjs", ".cjs", ".jsx", ".css", ".html", ".txt", ".svg", ".sh", ".py", ".log"])
/** An address outside a URL's userinfo: `https://user:pass@api.example.com` names a host, not a person. */
const EMAIL = /(?<!:\/\/[^\s/@]*)[\w.+-]+@(?!\dx\.)[a-z\d][a-z\d.-]*\.[a-z]{2,}/gi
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

function walkFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const file = path.join(dir, name)
    return statSync(file).isDirectory() ? walkFiles(file) : [file]
  })
}

interface Ids {
  subsystems: Map<string, Data>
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

/** A field lighttable derives from data/structural.json, which an authored file must not hold. */
function derived(r: Report, value: unknown, where: string, file: string): void {
  r.require(value === undefined, `${file} ${where} is derived; delete it there, and run lighttable classify --write, which keeps it in data/${PACKET_DATA_FILES.structural}`)
}

/** data/structural.json classifies the pinned range, with the closed vocabularies and line ranges the loader reads. */
function checkStructural(r: Report, structural: Data, meta: Data): number {
  const at = `data/${PACKET_DATA_FILES.structural}`
  if (structural.base !== meta.base || structural.head !== meta.head) {
    r.fail(`${at} classifies ${shortSha(String(structural.base))}..${shortSha(String(structural.head))}, but meta pins ${shortSha(String(meta.base))}..${shortSha(String(meta.head))}; rerun lighttable classify --write`)
  }
  checkStructuralBreakdown(r, structural.summary ?? null, `${at} summary`)
  const files = list(structural.files)
  r.require(Array.isArray(structural.files), `${at} files must be an array; rerun lighttable classify --write`)
  for (const [i, file] of files.entries()) {
    const where = `${at} files[${i}]`
    r.require(filled(file?.path), `${where} has no path`)
    checkStructuralTags(r, file?.tags ?? null, `${where}.tags`)
    for (const [j, span] of list(file?.spans).entries()) {
      r.oneOf(STRUCTURAL_TAGS, span?.tag, `${where}.spans[${j}].tag`)
      const end = span?.endLine ?? span?.startLine
      r.require(Number.isInteger(span?.startLine) && span.startLine >= 1 && Number.isInteger(end) && end >= span.startLine, `${where}.spans[${j}] must have a valid startLine..endLine`)
    }
  }
  return files.length
}

/* Structure */

function checkCore(r: Report, core: Data): void {
  const meta = core.meta ?? {}
  r.require(core.primers === undefined, `${PACKET_DATA_FILES.core} holds primers, which lighttable 0.4 removed; teach each concept in data/${PACKET_DATA_FILES.walkthrough} with an analogy or callout block where it first appears`)
  r.require(typeof meta.repository === "string" && /^[\w.-]+\/[\w.-]+$/.test(meta.repository), "meta.repository must be owner/repo")
  r.require(meta.repository !== REPO_PLACEHOLDER, `meta.repository is still the ${REPO_PLACEHOLDER} placeholder lighttable init wrote; name the repository under review`)
  r.require(Number.isInteger(meta.pullRequest) && meta.pullRequest > 0, "meta.pullRequest must be a positive integer")
  for (const key of ["base", "head"]) {
    r.require(isCommitSha(meta[key]), `meta.${key} must be a commit SHA`)
    r.require(!isPlaceholderSha(meta[key]), `meta.${key} is still the zero placeholder lighttable init wrote`)
  }
  for (const key of COUNT_KEYS) r.require(isCount(meta[key]), `meta.${key} must be a count`)
  derived(r, meta.structuralSummary, "meta.structuralSummary", PACKET_DATA_FILES.core)
  if (meta.stackContext) {
    const stack = meta.stackContext
    r.require(Array.isArray(stack.items) && stack.items.length === stack.total, "meta.stackContext.items must list all `total` PRs")
    r.require(Number.isInteger(stack.position) && stack.position >= 1 && stack.position <= stack.total, "meta.stackContext.position must be within 1..total")
    r.require(list(stack.items)[stack.position - 1]?.prNumber === meta.pullRequest, "meta.stackContext.position must point at this PR")
  }
  for (const [i, subsystem] of list(core.subsystems).entries()) {
    r.require(filled(subsystem.label) && filled(subsystem.summary), `subsystems[${i}] needs a label and a one-sentence summary`)
    for (const key of COUNT_KEYS) r.require(isCount(subsystem[key]), `subsystems[${i}].${key} must be a count`)
    if (subsystem.skim !== undefined) r.require(typeof subsystem.skim === "boolean", `subsystems[${i}].skim must be a boolean`)
    checkStructuralBreakdown(r, subsystem.structuralBreakdown, `subsystems[${i}].structuralBreakdown`)
  }
  for (const [i, hunk] of list(core.hunks).entries()) {
    r.require(tryParseAnchor(hunk.anchor), `hunks[${i}].anchor must be <sha>:<path>:<start>-<end>`)
    r.require((typeof hunk.code === "string") !== (typeof hunk.diff === "string"), `hunks[${i}] needs exactly one of code or diff`)
    for (const [j, note] of list(hunk.annotations).entries()) r.oneOf(ANNOTATION_KINDS, note.kind, `hunks[${i}].annotations[${j}].kind`)
    for (const key of ["structuralTags", "structuralSpans"]) derived(r, hunk[key], `hunks[${i}].${key}`, PACKET_DATA_FILES.core)
  }
}

function checkArchitecture(r: Report, architecture: Data, ids: Ids): void {
  const layers = r.index(architecture.layers, "architecture.layers")
  for (const [i, node] of list(architecture.nodes).entries()) {
    r.oneOf(CHANGE_STATUSES, node.status, `architecture.nodes[${i}].status`)
    r.refs([node.layer], layers, `architecture.nodes[${i}].layer`)
  }
  for (const [i, edge] of list(architecture.edges).entries()) {
    r.oneOf(CHANGE_STATUSES, edge.status, `architecture.edges[${i}].status`)
    r.refs([edge.source, edge.target], ids.nodes, `architecture.edges[${i}]`)
    if (edge.specimenId) r.refs([edge.specimenId], ids.specimens, `architecture.edges[${i}].specimenId`)
  }
}

function checkSpecimens(r: Report, specimens: Data): void {
  for (const [i, specimen] of list(specimens.specimens).entries()) {
    for (const [j, scenario] of list(specimen.scenarios).entries()) {
      checkSpecimenView(r, scenario?.view, `specimens[${i}].scenarios[${j}].view`)
    }
  }
}

/** Each directory's totals equal its direct files plus its subdirectories (whether leaves are nested in children or only summarized in directCounts). */
function checkFileTree(r: Report, node: Data, at = "root"): void {
  for (const key of COUNT_KEYS) r.require(isCount(node[key]), `${PACKET_DATA_FILES.fileTree} ${at}.${key} must be a count`)
  for (const key of ["structuralTags", "structuralBreakdown", "semJiffSupported"]) derived(r, node[key], `${at}.${key}`, PACKET_DATA_FILES.fileTree)
  const children = list(node.children)
  if (children.length && node.directCounts) {
    const leafChildren = children.filter((child) => typeof child.status === "string")
    for (const key of COUNT_KEYS) {
      if (leafChildren.length > 0) {
        const directSum = leafChildren.reduce((total, child) => total + child[key], 0)
        r.require(directSum === node.directCounts[key], `${PACKET_DATA_FILES.fileTree} ${at} (${node.path}) directCounts.${key} is ${node.directCounts[key]}, but its direct file children add up to ${directSum}`)
        const totalSum = children.reduce((total, child) => total + child[key], 0)
        r.require(totalSum === node[key], `${PACKET_DATA_FILES.fileTree} ${at} (${node.path}) ${key} is ${node[key]}, but its children add up to ${totalSum}`)
      } else {
        const sum = node.directCounts[key] + children.reduce((total, child) => total + child[key], 0)
        r.require(sum === node[key], `${PACKET_DATA_FILES.fileTree} ${at} (${node.path}) ${key} is ${node[key]}, but its direct files and children add up to ${sum}`)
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
  const at = (where: string) => `${PACKET_DATA_FILES.databaseSchema} ${where}`
  r.require(typeof schema.engine === "string" && schema.engine.trim().length > 0, at("needs an engine"))
  r.require(typeof schema.summary === "string" && schema.summary.trim().length > 0, at("needs a summary"))
  const tables = r.index(schema.tables, at("tables"))
  const relations = r.index(schema.relations, at("relations"))
  const migrations = r.index(schema.migrations, at("migrations"))
  // A route points at a table, relation or migration by id alone.
  for (const [id] of relations) r.require(!tables.has(id), at(`id "${id}" names both a table and a relation`))
  for (const [id] of migrations) r.require(!tables.has(id) && !relations.has(id), at(`id "${id}" names a migration and a table or relation`))
  const columns = new Map([...tables].map(([id, table]) => [id, new Set(list(table.columns).map((column) => column.name))]))
  const hunk = (value: unknown, where: string) => value === undefined || r.require(ids.hunks.has(value as string), at(`${where}.hunkId points at "${value}", which no hunk has`))
  const anchors = (values: unknown, where: string) => list(values).forEach((anchor, i) => r.require(tryParseAnchor(anchor), at(`${where}.anchors[${i}] must be <sha>:<path>:<start>-<end>`)))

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
function checkCounts(r: Report, core: Data, architecture: Data, fileTree: Data): string[] {
  const meta = core.meta ?? {}
  const sources: [string, Data][] = []
  const subsystems = list(core.subsystems)
  if (subsystems.length) {
    sources.push(["subsystems", Object.fromEntries(COUNT_KEYS.map((key) => [key, subsystems.reduce((sum, s) => sum + (s[key] ?? 0), 0)]))])
  }
  if (architecture?.totals) sources.push([`${PACKET_DATA_FILES.architecture} totals`, architecture.totals])
  if (fileTree) sources.push([PACKET_DATA_FILES.fileTree, fileTree])
  for (const [name, counts] of sources) {
    for (const key of COUNT_KEYS) r.require(counts[key] === meta[key], `${name} ${key} is ${counts[key]}, but ${PACKET_DATA_FILES.core} meta says ${meta[key]}`)
  }
  return sources.map(([name]) => name)
}

/** Sparse, specific notes: inside the excerpt, not one per line, never a restatement of the line. */
function checkAnnotations(r: Report, hunks: Data[]): number {
  let notes = 0
  for (const hunk of hunks) {
    const match = tryParseAnchor(hunk.anchor)
    if (!match) continue
    const { start, end } = match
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
 * JSON is read string by string, so an escaped em dash counts too. Verbatim
 * text from the target repo (a hunk's code or diff, a static witness's
 * quote) or from a command (a receipt's log and excerpt) is skipped, since
 * it must keep its own em dashes to match byte for byte.
 */
function authoredEmDash(text: string, kind: "json" | "log" | "text", verbatim: ReadonlySet<string>): number {
  if (kind === "log") return -1
  if (kind === "text") return text.indexOf(EM_DASH)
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
    const extension = path.extname(file)
    // A run log and a stripped Projections comparison are verbatim tool output, which keeps its own em dashes.
    const verbatimFile = extension === ".log" || name.split(path.sep)[0] === "projections"
    const dash = authoredEmDash(text, verbatimFile ? "log" : extension === ".json" && isJson(text) ? "json" : "text", verbatim)
    if (dash >= 0) r.fail(`${name}:${lineOf(dash)} holds an em dash; use a plain dash`)
    const credential = CREDENTIAL.exec(text)
    if (credential) r.fail(`${name}:${lineOf(credential.index)} looks like a credential`)
    // receipts/ holds only what commands printed and the probes they ran, which keep the addresses their fixtures use.
    if (name.split(path.sep)[0] === "receipts") continue
    for (const match of text.matchAll(EMAIL)) {
      if (!FICTIONAL_EMAIL.test(match[0])) r.fail(`${name}:${lineOf(match.index)} holds a real-looking email address (...${match[0].slice(match[0].indexOf("@"))})`)
    }
  }
  return scanned
}

/** The `id: "..."` values in the array literal after `key:` in index.tsx, e.g. `visuals: [{ id: "lab", ... }]`. */
function entryIds(source: string, key: string): string[] {
  const at = source.indexOf(`${key}:`)
  const start = at === -1 ? -1 : source.indexOf("[", at)
  if (start === -1) return []
  let depth = 0
  let end = start
  for (; end < source.length; end++) {
    if (source[end] === "[") depth++
    else if (source[end] === "]" && --depth === 0) break
  }
  return [...source.slice(start, end).matchAll(/\bid:\s*"([^"]+)"/g)].map((match) => match[1]!)
}

/**
 * What index.tsx adds, read from its source: a packet without one is its data alone. One that exports
 * `packet = definePacket(...)` lets lighttable load data/. One that exports `review = defineReview(...)` loads data
 * itself, so it must import every data file the packet holds, or the built review never shows that file while the
 * checks below, which read data/ from disk, pass it. Returns the visual slots index.tsx registers.
 */
function checkEntry(r: Report, packet: Packet, present: ReadonlySet<string>): { visuals: string[] } {
  if (!packet.entry) return { visuals: [] }
  const source = readFileSync(packet.entry, "utf8")
  const explicit = EXPLICIT_ENTRY.test(source)
  r.require(
    explicit || /\bexport\s+const\s+packet\s*=\s*definePacket\(/.test(source),
    "index.tsx must export `packet = definePacket({ visuals, qaStates, kinds, feedbackEndpoint })`, and lighttable loads data/ itself; delete index.tsx if the packet needs none of those",
  )
  r.require(!/\bextraRoutes\s*:/.test(source), "index.tsx passes extraRoutes, which lighttable 0.4 removed; register each page as a visual in `visuals` and place it with a walkthrough block { kind: \"visual\", slot, caption }")
  if (explicit) {
    for (const [key, file] of Object.entries(PACKET_DATA_FILES)) {
      if (present.has(file) && !source.includes(`"./data/${file}"`) && !source.includes(`'./data/${file}'`)) {
        r.fail(`data/${file} exists but index.tsx does not import it, so the built review never shows it; pass it to fromDataPack as ${key}, or switch index.tsx to definePacket and let lighttable load data/ itself`)
      }
    }
  }
  return { visuals: entryIds(source, "visuals") }
}

/* Provenance against the target repo */

/** Where `have` first differs from git's `expected` lines, numbered from `start`, or null when every line matches. */
function firstDifference(have: readonly string[], expected: readonly string[], start: number): string | null {
  const shown = (line: string | undefined) => (line === undefined ? "no line" : JSON.stringify(line))
  for (let i = 0; i < Math.max(have.length, expected.length); i++) {
    if (have[i] !== expected[i]) return `at line ${start + i}: git has ${shown(expected[i])}, the hunk has ${shown(have[i])}`
  }
  return null
}

/** Each group of checks prints its own line as it finishes, so a failure counts against the check that found it. */
async function checkProvenance(r: Report, repo: string, review: ReviewData, index: Index, findings: Map<string, Data>, data: Data[], runSemJiff: boolean): Promise<void> {
  const { core } = review
  const before = snapshotRepoState(repo)
  if (!before.head) {
    r.fail(`${repo} is not a git repository`)
    r.pass(`target repo ${repo}`)
    return
  }

  const meta = core.meta ?? {}
  const rows = numstat(repo, meta.base, meta.head)
  if (rows === null) r.fail(`git diff ${meta.base}..${meta.head} failed in ${repo}`)
  else {
    const counted = diffCounts(rows)
    const wrong = COUNT_KEYS.filter((key) => counted[key] !== meta[key])
    if (wrong.length) {
      r.fail(
        `pinned diff ${wrong.map((key) => `${key} is ${counted[key]}`).join(", ")}, but ${PACKET_DATA_FILES.core} says ${wrong.map((key) => meta[key]).join(", ")}; lighttable init --target-repo writes these counts, or copy them: fileCount ${counted.fileCount}, additions ${counted.additions}, deletions ${counted.deletions}`,
      )
    }
  }
  r.pass(`pinned diff ${shortSha(String(meta.base))}..${shortSha(String(meta.head))} recounted in ${repo}`)

  const changed = git(repo, ["diff", "--name-only", "-z", "--no-renames", meta.base, meta.head])
  if (changed !== null) {
    checkSchemaShown(r, index, findings, changed.split("\0").filter(Boolean))
    r.pass("stored data: a diff that changes migrations or a schema shows the database view")
  }

  const blobs = new Map<string, string[] | null>()
  const blobLines = (sha: string, file: string) => {
    const key = `${sha}:${file}`
    if (!blobs.has(key)) {
      const text = git(repo, ["show", key])
      blobs.set(key, text === null ? null : text.replace(/\n$/, "").split("\n"))
    }
    return blobs.get(key) ?? null
  }

  const anchors = new Map<string, ParsedAnchor>()
  for (const json of data) {
    for (const [, value] of strings(json)) {
      const anchor = tryParseAnchor(value)
      if (anchor) anchors.set(value, anchor)
    }
  }
  for (const [anchor, { sha, path: file, end }] of anchors) {
    const lines = blobLines(sha, file)
    if (!lines) r.fail(`anchor ${anchor}: ${sha}:${file} does not exist in the target repo`)
    else r.require(end <= lines.length, `anchor ${anchor}: the file has ${lines.length} lines`)
  }

  let verbatim = 0
  for (const hunk of list(core.hunks)) {
    const match = tryParseAnchor(hunk.anchor)
    if (!match) continue
    const { sha, path: file, start, end } = match
    const lines = blobLines(sha, file)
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

  const witnesses = staticWitnesses(core)
  for (const witness of witnesses) {
    const { sha, path: file, start, end } = parseAnchor(witness.anchor)
    const lines = blobLines(sha, file)
    if (lines) r.require(lines.slice(start - 1, end).join("\n").includes(witness.quote), `finding ${witness.id}: quote is not at ${witness.anchor}`)
  }
  r.pass(`${countOf(witnesses.length, "static-witness quote")} found verbatim at ${witnesses.length === 1 ? "its anchor" : "their anchors"}`)

  if (runSemJiff && typeof meta.base === "string" && typeof meta.head === "string") {
    try {
      const classified = await classifyGitRange(repo, meta.base, meta.head)
      const stored = review.structural
      if (stored) r.require(JSON.stringify(stored) === JSON.stringify(structuralData(classified)), `data/${PACKET_DATA_FILES.structural} differs from what sem-jiff finds in the pinned range now; rerun lighttable classify --write`)
      const pct = Math.round((classified.summary.mechanicalRatio ?? 0) * 100)
      r.pass(
        `structural diff (sem-jiff): ${pct}% mechanical (${countOf(classified.summary.mechanicalLines, "skim line")} vs ${countOf(classified.summary.behavioralLines, "behavioral line")}, ${countOf(classified.summary.supportedFiles ?? 0, "grammar-parsed file")}, ${countOf(classified.summary.unsupportedFiles ?? 0, "plain-diff fallback")})`,
      )
    } catch (error) {
      r.fail(`sem-jiff classification failed: ${(error as Error).message}`)
      r.pass("structural diff (sem-jiff)")
    }
  }

  const after = snapshotRepoState(repo)
  r.require(sameRepoState(before, after), `the target repo's HEAD or git status changed during the check`)
  r.pass(`target repo HEAD and git status --short unchanged (${after.head}, ${countOf((after.status ?? "").split("\n").filter(Boolean).length, "status row")})`)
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
  r.require(
    !existsSync(path.join(dataDir, "implications-risk.json")),
    `data/implications-risk.json is a file lighttable 0.4 removed; move refactorFileTree into data/${PACKET_DATA_FILES.fileTree}, and draw each UI flow or request path as a walkthrough block { kind: "diagram", source, nodeLinks }`,
  )
  const present = new Set<string>()
  const pack: Partial<Record<keyof DataPack, Data>> = {}
  for (const key of Object.keys(PACKET_DATA_FILES) as (keyof DataPack)[]) {
    const file = dataFile(packet, key)
    if (!existsSync(file)) continue
    const name = PACKET_DATA_FILES[key]
    present.add(name)
    pack[key] = readJson(r, file, `${packet.slug}/data/${name}`)
  }
  if (!present.has(PACKET_DATA_FILES.core)) {
    console.log(`FAIL ${packet.slug}/data/${PACKET_DATA_FILES.core} is missing`)
    return 1
  }
  const { core, receipts, architecture, specimens, fileTree, journeys, databaseSchema, walkthrough, structural } = pack
  if (!core) {
    if (r.failures.length === 0) r.fail(`${PACKET_DATA_FILES.core} must hold an object`)
    for (const message of r.failures) console.log(`FAIL ${message}`)
    return r.failures.length
  }

  const review: ReviewData = { packetDir: packet.dir, core, receipts: list(receipts?.receipts), architecture, specimens, fileTree, journeys, databaseSchema, walkthrough, structural, ...checkEntry(r, packet, present) }
  const index = buildIndex(r, review)
  const ids: Ids = {
    subsystems: r.index(core.subsystems, "subsystems"),
    hunks: index.hunks,
    nodes: r.index(architecture?.nodes, "architecture.nodes"),
    specimens: index.specimens,
    screens: index.screens,
  }
  r.index(architecture?.edges, "architecture.edges")
  r.pass(`${countOf(present.size, "data file")} (${[...present].join(", ")})${packet.entry ? "" : ", loaded with no index.tsx"}`)

  checkCore(r, core)
  if (structural) r.pass(`structural diff: data/${PACKET_DATA_FILES.structural} classifies the pinned range, ${countOf(checkStructural(r, structural, core.meta ?? {}), "file")}`)
  if (architecture) checkArchitecture(r, architecture, ids)
  if (specimens) checkSpecimens(r, specimens)
  if (fileTree) checkFileTree(r, fileTree)
  const screenFiles = journeys ? checkJourneys(r, journeys, ids, packet.dir) : 0
  r.pass(
    `schema, ids and cross references: ${countOf(ids.subsystems.size, "subsystem")}, ${countOf(ids.hunks.size, "hunk")}, ${countOf(ids.nodes.size, "architecture node")}, ${countOf(ids.specimens.size, "specimen")}, ${countOf(ids.screens.size, "screen")} (${countOf(screenFiles, "image file")})`,
  )
  if (databaseSchema) {
    const schema = checkDatabaseSchema(r, databaseSchema, ids)
    r.pass(`database schema: ${countOf(schema.tables, "table")}, ${countOf(schema.relations, "relation")}, ${countOf(schema.migrations, "migration")}, ${countOf(schema.triggers, "trigger")} cross-referenced`)
  }
  checkReceipts(r, review, index)
  checkBrief(r, review, index)
  const findings = checkFindings(r, review, index)
  const proofs = (kind: string) => [...findings.values()].filter((finding) => finding.proof?.kind === kind).length
  r.pass(
    `brief, verdict and ${countOf(findings.size, "finding")}: ${proofs("executed")} ran, ${proofs("static-witness")} read in code, ${proofs("ci-check")} from CI, ${proofs("doc-citation")} from docs${proofs("projection") ? `, ${proofs("projection")} extracted by Projections` : ""}, ${countOf(index.receipts.size, "receipt")} matching ${index.receipts.size === 1 ? "its log" : "their logs"}`,
  )
  const projections = checkProjections(r, review, findings)
  if (projections) {
    r.pass(`${countOf(projections.proofs, "projection proof")} and ${countOf(projections.files, "stored comparison")} in projections/ match their digests, pinned revisions, counts and rules verdict`)
    for (const line of projections.agreements) r.pass(line)
  }
  checkProse(r, review, findings)
  r.pass("plain prose: no hedge, code symbol, filler, internal code or process tally on the reading path")
  r.pass(formatSpend(checkBudget(r, review, findings)))
  const walk = checkWalkthrough(r, review, index)
  if (walk) r.pass(formatWalkthroughSpend(walk))
  r.pass(
    `${countOf(checkCited(r, review, index, findings), "view, hunk, specimen, screen, receipt and visual", "views, hunks, specimens, screens, receipts and visuals")} cited by the brief, the walkthrough or a finding`,
  )
  const counted = checkCounts(r, core, architecture, fileTree)
  r.pass(`${countOf(Number(core.meta?.fileCount), "file")}, +${core.meta?.additions} / -${core.meta?.deletions} agree across ${PACKET_DATA_FILES.core} meta${counted.length ? `, ${counted.join(", ")}` : ""}`)
  r.pass(`${countOf(checkAnnotations(r, list(core.hunks)), "code note")} across ${countOf(ids.hunks.size, "hunk")} stay sparse and specific`)
  const verbatim = new Set<string>(
    [...list(core.hunks).flatMap((hunk) => [hunk.code, hunk.diff]), ...list(core.findings).map((finding) => finding?.proof?.quote), ...[...index.receipts.values()].map((receipt) => receipt.excerpt)].filter(
      (text) => typeof text === "string",
    ),
  )
  r.pass(`privacy scan of ${countOf(checkPrivacy(r, packet.dir, verbatim), "text file")}: no em dash, credential or real email`)

  if (targetRepo) await checkProvenance(r, targetRepo, review, index, findings, [core, architecture, specimens, fileTree, journeys, databaseSchema, walkthrough].filter(Boolean), runSemJiff)
  if (r.failures.length === 0) {
    try {
      fromDataPack(pack as DataPack)
      r.pass("the app loads data/ as lighttable dev, build and qa will")
    } catch (error) {
      r.fail(`the app cannot load this packet: ${(error as Error).message}`)
    }
  }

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
