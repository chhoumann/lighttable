import { createHash } from "node:crypto"
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs"
import path from "node:path"
import type { ArchitectureGraph, ArchitectureNode, ChangeStatus, DatabaseSchemaDiff, FileTreeNode, JourneyGraph, PacketTraceFlow, ReviewMeta, StructuralData, SubsystemEntry } from "../types/review"
import { parsePacket, type PacketData } from "../schema/packet"
import { isObject } from "../schema/runtime"
import { REF_GRAMMAR, tokenize } from "../kit/narrative/inline"
import { excerptLines, isCommitSha, matchesCommit, parseAnchor, shortSha, tryParseAnchor, type ParsedAnchor } from "../kit/code/anchors"
import { envelope, failed, locate, readLines } from "../kit/code/lines"
import { countOf } from "../kit/count"
import { assembleReview, PACKET_DATA_FILES } from "../kit/packet"
import { flowPictures } from "../kit/architecture/flow"
import { foundationIds } from "../kit/architecture/graph"
import { UsageError, type ParsedArgs } from "./args"
import { diffAgainstGit, diffCounts, diffFiles, git, numstat, sameRepoState, snapshotRepoState } from "../git.ts"
import { isPlaceholderSha, REPO_PLACEHOLDER } from "./init"
import { filled, list, Report, strings } from "./check"
import { CREDENTIAL, EMAIL, emDashAt, FICTIONAL_EMAIL } from "../privacy"
import { structuralData } from "./classify"
import { classifyGitRange } from "./semJiff"
import {
  buildIndex,
  type Index,
  checkBrief,
  checkBudget,
  checkScope,
  checkCited,
  checkClaims,
  checkAnchorIds,
  checkProse,
  checkReceipts,
  checkRefs,
  checkSchemaShown,
  checkTraces,
  formatCited,
  isSlug,
  staticWitnesses,
  type ReviewData,
} from "./gates"
import { checkNarrative, checkWalkthrough, formatWalkthroughSpend, plain } from "./narrative"
import { checkDependencies } from "./dependencies"
import { checkProjections } from "./projectionGates"
import { dataFile, requirePackets, reviewsDir, type Packet } from "./reviews"

/*
  Checks review packets, whatever repo they review.

  Without a target repo it checks the review and its structure. The review
  (src/cli/gates.ts and src/cli/narrative.ts): a plain-words change brief
  with one real example, open questions whose proofs hold, decisions that
  each cite what shows them, receipts and trace excerpts that match their
  files, prose that states what is true, one unfolded Brief page inside its time
  budget, a walkthrough whose blocks, citations, visuals, inline maps and
  model checks hold together, no specimen, screen,
  visual or map that nothing shows, and of the code hunks, runs and trace
  excerpts the evidence drawer lists, at least one of each kind cited. The
  structure: the data/*.json files parse with the app's own strict parser
  (an unknown field fails), ids are unique, every cross reference resolves,
  file counts agree across review-core.json and file-tree.json, screens
  exist and match their digests, code notes stay sparse, and no text in the
  packet holds a credential, a real email address outside receipts/ (run
  logs and probe snapshots), or an em dash outside verbatim source or
  output. A projection proof must match the stripped comparison it cites,
  and agree with the schema or map the packet draws
  (src/cli/projectionGates.ts). A database-schema.json must name real
  tables, columns, relations, migrations and hunks wherever it points, and a
  migration's tables and each table's migrations must agree. With
  --target-repo it also resolves every <sha>:<path>:<start>-<end> anchor,
  compares every verbatim hunk and static-witness quote with git, recounts
  the pinned diff, and requires the schema in the reading flow when the
  diff changes migrations, all through read-only git commands, and it fails
  if the target repo's HEAD or `git status --short` moved.
*/

const TEXT_EXTENSIONS = new Set([".json", ".jsonl", ".md", ".ts", ".tsx", ".mts", ".js", ".mjs", ".cjs", ".jsx", ".css", ".html", ".txt", ".svg", ".sh", ".py", ".log"])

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

interface Ids extends Pick<Index, "hunks" | "screens" | "specimens" | "flows"> {
  subsystems: Map<string, SubsystemEntry>
  nodes: Map<string, ArchitectureNode>
}

/** data/structural.json classifies the pinned range, with the closed vocabularies and line ranges the loader reads. */
function checkStructural(r: Report, structural: StructuralData, meta: ReviewMeta): number {
  const at = `data/${PACKET_DATA_FILES.structural}`
  if (structural.base !== meta.base || structural.head !== meta.head) {
    r.fail(`${at} classifies ${shortSha(String(structural.base))}..${shortSha(String(structural.head))}, but meta pins ${shortSha(String(meta.base))}..${shortSha(String(meta.head))}; rerun lighttable classify --write`)
  }
  const files = list(structural.files)
  for (const [i, file] of files.entries()) {
    const where = `${at} files[${i}]`
    r.require(filled(file?.path), `${where} has no path`)
    for (const [j, span] of list(file?.spans).entries()) {
      const end = span?.endLine ?? span?.startLine
      r.require(Number.isInteger(span?.startLine) && span.startLine >= 1 && Number.isInteger(end) && end >= span.startLine, `${where}.spans[${j}] must have a valid startLine..endLine`)
    }
  }
  return files.length
}

/* Structure */

function checkCore(r: Report, core: PacketData["core"]): void {
  const meta = core.meta
  r.require(typeof meta.repository === "string" && /^[\w.-]+\/[\w.-]+$/.test(meta.repository), "meta.repository must be owner/repo")
  r.require(meta.repository !== REPO_PLACEHOLDER, `meta.repository is still the ${REPO_PLACEHOLDER} placeholder lighttable init wrote; name the repository under review`)
  r.require(Number.isInteger(meta.pullRequest) && meta.pullRequest > 0, "meta.pullRequest must be a positive integer")
  for (const key of ["base", "head"] as const) {
    r.require(isCommitSha(meta[key]), `meta.${key} must be a commit SHA`)
    r.require(!isPlaceholderSha(meta[key]), `meta.${key} is still the zero placeholder lighttable init wrote`)
  }
  r.require(meta.pullRequestUrl === undefined || /^https:\/\/\S+$/.test(meta.pullRequestUrl), "meta.pullRequestUrl must be an https URL")
  if (meta.stackContext) {
    const stack = meta.stackContext
    r.require(Number.isInteger(stack.total) && stack.total >= 1 && Number.isInteger(stack.position) && stack.position >= 1 && stack.position <= stack.total, "meta.stackContext.position must be within 1..total")
  }
  for (const [i, subsystem] of list(core.subsystems).entries()) {
    r.require(filled(subsystem.label) && filled(subsystem.summary), `subsystems[${i}] needs a label and a one-sentence summary`)
  }
  for (const [i, hunk] of list(core.hunks).entries()) {
    const anchor = tryParseAnchor(hunk.anchor)
    if (!anchor) {
      r.fail(`hunks[${i}].anchor must be <sha>:<path>:<start>-<end>`)
      continue
    }
    const read = readLines(hunk)
    if (failed(read)) {
      r.fail(`hunk ${hunk.id}: ${read.error}`)
      continue
    }
    if (!read.diff) continue
    // A diff's anchor names exactly the new lines it shows, at head, or the old lines of a pure deletion, at base.
    const { side, start, end } = envelope(read)
    r.require(start === anchor.start && end === anchor.end, `hunk ${hunk.id}: its anchor names lines ${anchor.start}-${anchor.end}, but the diff shows ${side} lines ${start}-${end}`)
    const pin = side === "new" ? "head" : "base"
    r.require(matchesCommit(anchor.sha, meta[pin]), `hunk ${hunk.id}: a diff that shows ${side} lines is anchored at meta.${pin}, not ${shortSha(anchor.sha)}`)
  }
}

/**
 * A trace flow: a plain title and two or more labeled steps over nodes the map has. A step that names where it comes
 * from arrives along a real edge from a node an earlier step reached; one that does not, such as a worker's late reply, needs none. The whole walk exists
 * after the change or before it, so the map can show every step of it in one picture.
 */
function checkFlow(r: Report, architecture: ArchitectureGraph, flow: PacketTraceFlow, ids: Ids): void {
  const at = `architecture flow ${flow.id}`
  r.require(isSlug(flow.id), `${at}: an id is lowercase letters, digits and dashes`)
  r.require(filled(flow.title) && plain(flow.title), `${at} needs a plain title`)
  r.require(flow.summary === undefined || filled(flow.summary), `${at} has an empty summary`)
  r.require(flow.steps.length >= 2, `${at} has ${countOf(flow.steps.length, "step")}; a flow walks at least two`)
  /** What the walk needs that only the head has, and only the base. */
  const needs = { added: new Set<string>(), removed: new Set<string>() }
  const need = (name: string, statuses: readonly ChangeStatus[]) => {
    for (const only of ["added", "removed"] as const) if (statuses.every((status) => status === only)) needs[only].add(name)
  }
  let whole = true
  const seen = new Set<string>()
  for (const [i, { nodeId, fromNodeId, label, data }] of flow.steps.entries()) {
    const where = `${at} step ${i + 1}`
    r.require(filled(label), `${where} has no label`)
    r.require(data === undefined || filled(data), `${where} has empty data`)
    const visited = [["nodeId", nodeId] as const, ...(fromNodeId === undefined ? [] : [["fromNodeId", fromNodeId] as const])]
    const unknown = visited.filter(([, id]) => !ids.nodes.has(id))
    for (const [key, id] of unknown) r.fail(`${where} ${key} "${id}" is no node of the system map`)
    whole &&= unknown.length === 0
    if (fromNodeId !== undefined && !unknown.length) r.require(seen.has(fromNodeId), `${where} comes from ${fromNodeId}, which no earlier step reaches; add a step for it first, or drop fromNodeId`)
    seen.add(nodeId)
    if (unknown.length) continue
    for (const [, id] of visited) need(`node ${id}`, [ids.nodes.get(id)!.status])
    if (fromNodeId === undefined) continue
    const edges = architecture.edges.filter((edge) => edge.source === fromNodeId && edge.target === nodeId)
    if (edges.length) need(`edge ${fromNodeId} -> ${nodeId}`, edges.map((edge) => edge.status))
    else {
      const reverse = architecture.edges.some((edge) => edge.source === nodeId && edge.target === fromNodeId) ? `; ${nodeId} depends on ${fromNodeId}, the other way` : ""
      r.fail(`${where} comes from ${fromNodeId}, but no edge runs ${fromNodeId} -> ${nodeId}${reverse}. Name a real edge, or drop fromNodeId`)
      whole = false
    }
  }
  if (whole && !flowPictures(architecture, flow).length) {
    r.fail(`${at} needs ${[...needs.added].join(", ")}, which the change adds, and ${[...needs.removed].join(", ")}, which it removes, so neither Before nor After holds the whole walk; split it into a flow for each`)
  }
}

function checkArchitecture(r: Report, architecture: ArchitectureGraph, ids: Ids): void {
  const layers = r.index(architecture.layers, "architecture.layers")
  for (const [i, node] of list(architecture.nodes).entries()) {
    r.refs([node.layer], layers, `architecture.nodes[${i}].layer`)
    r.require([...(node.owns === undefined ? [] : [node.owns]), ...list(node.invariants), ...list(node.keyTypes)].every(filled), `architecture node ${node.id} has an empty owns, invariant or key type`)
    if (node.hunkIds === undefined) continue
    const at = `architecture node ${node.id} hunkIds`
    r.refs(node.hunkIds, ids.hunks, at)
    r.require(node.status !== "unchanged", `architecture node ${node.id} is unchanged, so it has no changes to open; drop its hunkIds`)
    checkScope(r, node.hunkIds, at, ids.hunks)
  }
  for (const [i, edge] of list(architecture.edges).entries()) {
    r.refs([edge.source, edge.target], ids.nodes, `architecture.edges[${i}]`)
    if (edge.specimenId) r.refs([edge.specimenId], ids.specimens, `architecture.edges[${i}].specimenId`)
    r.require(edge.dataFlow === undefined || filled(edge.dataFlow), `architecture edge ${edge.id} has an empty dataFlow`)
  }
  for (const flow of ids.flows.values()) checkFlow(r, architecture, flow, ids)
  // The Foundation Bar draws no lines, so a folded module that depended on one left on the map would hide that dependency. Only an author's foundation: true can.
  const folded = foundationIds(list(architecture.nodes), list(architecture.edges))
  for (const edge of list(architecture.edges)) {
    if (!folded.has(edge.source) || folded.has(edge.target) || edge.source === edge.target) continue
    r.fail(`architecture node ${edge.source} folds into the Foundation Bar but depends on ${edge.target}, which stays on the map; set its foundation to false, or fold ${edge.target} too`)
  }
}

/** Each directory's totals equal its direct files plus its subdirectories (whether leaves are nested in children or only summarized in directCounts). */
function checkFileTree(r: Report, node: FileTreeNode, at = "root"): void {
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

function checkJourneys(r: Report, journeys: JourneyGraph, ids: Ids, packetDir: string): number {
  const endpoints = r.index(journeys.endpoints, "journeys.endpoints")
  for (const [i, journey] of list(journeys.journeys).entries()) r.refs(journey.screenIds, ids.screens, `journeys[${i}].screenIds`)
  for (const [i, transition] of list(journeys.transitions).entries()) {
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
function checkDatabaseSchema(r: Report, schema: DatabaseSchemaDiff, ids: Ids) {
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
  const hunk = (value: string | undefined, where: string) => value === undefined || r.require(ids.hunks.has(value), at(`${where}.hunkId points at "${value}", which no hunk has`))
  const anchors = (values: string[] | undefined, where: string) => list(values).forEach((anchor, i) => r.require(tryParseAnchor(anchor), at(`${where}.anchors[${i}] must be <sha>:<path>:<start>-<end>`)))

  for (const [i, table] of list(schema.tables).entries()) {
    const where = `tables[${i}] (${table.id})`
    const names = list(table.columns).map((column) => column.name)
    r.require(names.length > 0, at(`${where} has no columns`))
    r.require(new Set(names).size === names.length, at(`${where} lists a column twice`))
    for (const [j, column] of list(table.columns).entries()) {
      r.require(typeof column.type === "string" && column.type.length > 0, at(`${where}.columns[${j}] needs a type`))
    }
    for (const [j, idx] of list(table.indexes).entries()) {
      for (const name of list(idx.columns)) r.require(columns.get(table.id)?.has(name), at(`${where}.indexes[${j}] covers "${name}", which the table has no column for`))
    }
    for (const [j, trigger] of list(table.triggers).entries()) {
      anchors(trigger.anchors, `${where}.triggers[${j}]`)
    }
    r.refs(table.touchedByMigrations, migrations, at(`${where}.touchedByMigrations`))
    hunk(table.hunkId, where)
    anchors(table.anchors, where)
  }

  for (const [i, relation] of list(schema.relations).entries()) {
    const where = `relations[${i}] (${relation.id})`
    for (const [table, column] of [
      [relation.fromTable, relation.fromColumn],
      [relation.toTable, relation.toColumn],
    ] as const) {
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
    r.refs(migration.touchedTables, tables, at(`${where}.touchedTables`))
    r.refs(migration.touchedRelations, relations, at(`${where}.touchedRelations`))
    hunk(migration.hunkId, where)
    anchors(migration.anchors, where)
    for (const id of list(migration.touchedTables)) {
      r.require(!tables.has(id) || list(tables.get(id)?.touchedByMigrations).includes(migration.id), at(`${where} touches table ${id}, but that table's touchedByMigrations leaves it out`))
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
function checkCounts(r: Report, core: PacketData["core"], fileTree?: FileTreeNode): string[] {
  const meta = core.meta
  const sources: [string, Partial<Pick<ReviewMeta, (typeof COUNT_KEYS)[number]>>][] = []
  const subsystems = list(core.subsystems)
  if (subsystems.length) {
    sources.push(["subsystems", Object.fromEntries(COUNT_KEYS.map((key) => [key, subsystems.reduce((sum, s) => sum + (s[key] ?? 0), 0)]))])
  }
  if (fileTree) sources.push([PACKET_DATA_FILES.fileTree, fileTree])
  for (const [name, counts] of sources) {
    for (const key of COUNT_KEYS) r.require(counts[key] === meta[key], `${name} ${key} is ${counts[key]}, but ${PACKET_DATA_FILES.core} meta says ${meta[key]}`)
  }
  return sources.map(([name]) => name)
}

/** Markup a note renders as literal text. */
const MARKUP = /<\/?[a-z][^>]*>/i

/**
 * Sparse, specific notes, each on lines its hunk shows, and no two starting on one row, so no card hides another. A
 * diff's allowance counts the source rows it shows and a run of notes counts within one section, so lines a diff
 * leaves out cannot make room for more notes. A note that links a trace, run or decision names one that exists, in
 * plain words, and its trace's excerpt is in the trace file exactly once, so the drawer marks the words it means.
 */
function checkAnnotations(r: Report, review: ReviewData, index: Index): number {
  let notes = 0
  const traceText = new Map<string, string | null>()
  const occurrences = (id: string) => {
    const trace = index.traces.get(id)!
    if (!traceText.has(id)) {
      const file = path.join(review.packetDir, trace.file)
      traceText.set(id, existsSync(file) ? readFileSync(file, "utf8") : null)
    }
    const text = traceText.get(id)
    return typeof text !== "string" || !trace.excerpt ? null : text.split(trace.excerpt).length - 1
  }
  for (const hunk of list(review.core.hunks)) {
    const read = tryParseAnchor(hunk.anchor) ? readLines(hunk) : null
    if (!read || failed(read)) continue
    const annotations = list(hunk.annotations)
    notes += annotations.length
    const rowCount = read.lines.filter((line) => line.kind !== "header").length
    if (annotations.length > Math.max(2, Math.ceil(rowCount / LINES_PER_NOTE))) r.fail(`hunk ${hunk.id}: ${annotations.length} notes on ${rowCount} lines reads as line-by-line narration`)
    const starts = new Map<number, number>()
    for (const note of annotations) {
      const at = `hunk ${hunk.id}: note on line ${note.line}`
      const found = locate(read, { start: note.line, end: note.endLine ?? note.line, side: note.side })
      if (failed(found)) r.fail(`${at}: ${found.error}`)
      else if (starts.has(found.rows[0]!)) r.fail(`hunk ${hunk.id}: two notes start on line ${note.line}; one card would hide the other`)
      else starts.set(found.rows[0]!, note.line)
      r.require(typeof note.text === "string" && note.text.trim().length >= 12, `${at} is too short to say anything`)
      r.require(!FILLER_NOTE.test(note.text ?? ""), `${at} restates the code ("${String(note.text).slice(0, 40)}")`)
      if (note.traceId !== undefined) {
        if (!index.traces.has(note.traceId)) r.fail(`${at} links trace "${note.traceId}", which does not exist`)
        else {
          const count = occurrences(note.traceId)
          if (count !== null && count !== 1) r.fail(`${at} links trace ${note.traceId}, whose excerpt is in its file ${count} times; quote a longer slice that appears once`)
        }
      }
      if (note.receiptId !== undefined) r.require(index.receipts.has(note.receiptId), `${at} links receipt "${note.receiptId}", which does not exist`)
      if (note.decisionId !== undefined) r.require(index.decisions.has(note.decisionId), `${at} links decision "${note.decisionId}", which does not exist`)
      if (note.traceId || note.receiptId || note.decisionId) {
        const tokens = tokenize(note.text ?? "")
        r.require(tokens.every((token) => token.kind === "text") && !MARKUP.test(note.text ?? ""), `${at} links evidence, so it reads as plain words: no code span, citation or markup`)
      }
    }
    const rows = [...starts.keys()].sort((a, b) => a - b)
    let run = 1
    for (let i = 1; i < rows.length; i++) {
      const [row, prev] = [rows[i]!, rows[i - 1]!]
      run = row === prev + 1 && read.lines[row]!.section === read.lines[prev]!.section ? run + 1 : 1
      if (run > MAX_NOTE_RUN) {
        r.fail(`hunk ${hunk.id}: notes on ${run} consecutive lines around line ${starts.get(row)}`)
        break
      }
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
  if (kind === "text") return emDashAt(text)
  for (const match of text.matchAll(JSON_STRING)) {
    const value: string = JSON.parse(match[0])
    if (emDashAt(value) >= 0 && !verbatim.has(value)) return match.index
  }
  return -1
}

function checkPrivacy(r: Report, packetDir: string, verbatim: ReadonlySet<string>): number {
  let scanned = 0
  for (const file of walkFiles(packetDir)) {
    const name = path.relative(packetDir, file)
    // A trace excerpt is text whatever its extension, and is scanned like any authored file: it ships to every reader.
    if (!TEXT_EXTENSIONS.has(path.extname(file)) && name.split(path.sep)[0] !== "traces") continue
    scanned++
    const text = readFileSync(file, "utf8")
    const lineOf = (offset: number) => text.slice(0, offset).split("\n").length
    const extension = path.extname(file)
    const top = name.split(path.sep)[0]
    // A run log and a stripped Projections comparison are verbatim tool output, which keeps its own em dashes. A trace excerpt is not: its author vetted it for readers.
    const verbatimFile = (top === "receipts" && extension === ".log") || top === "projections"
    const dash = authoredEmDash(text, verbatimFile ? "log" : extension === ".json" && isJson(text) ? "json" : "text", verbatim)
    if (dash >= 0) r.fail(`${name}:${lineOf(dash)} holds an em dash; use a plain dash`)
    const credential = CREDENTIAL.exec(text)
    if (credential) r.fail(`${name}:${lineOf(credential.index)} looks like a credential`)
    // receipts/ holds only what commands printed and the probes they ran, which keep the addresses their fixtures use.
    if (top === "receipts") continue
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
 * What index.tsx adds, read from its source: a packet without one is its data alone, and one with one must export
 * `packet = definePacket(...)`. Returns the visual slots index.tsx registers.
 */
function checkEntry(r: Report, packet: Packet): { visuals: string[] } {
  if (!packet.entry) return { visuals: [] }
  const source = readFileSync(packet.entry, "utf8")
  r.require(
    /\bexport\s+const\s+packet\s*=\s*definePacket\(/.test(source),
    "index.tsx must export `packet = definePacket({ visuals, qaStates, kinds })`, and lighttable loads data/ itself; delete index.tsx if the packet needs none of those",
  )
  return { visuals: entryIds(source, "visuals") }
}

/* Provenance against the target repo */

const shown = (line: string | undefined) => (line === undefined ? "no line" : JSON.stringify(line))

/** Where `have` first differs from git's `expected` lines, numbered from `start`, or null when every line matches. */
function firstDifference(have: readonly string[], expected: readonly string[], start: number): string | null {
  for (let i = 0; i < Math.max(have.length, expected.length); i++) {
    if (have[i] !== expected[i]) return `at line ${start + i}: git has ${shown(expected[i])}, the hunk has ${shown(have[i])}`
  }
  return null
}

/** Each group of checks prints its own line as it finishes, so a failure counts against the check that found it. */
type RawPack = Partial<Record<keyof typeof PACKET_DATA_FILES, unknown>>

async function checkProvenance(r: Report, repo: string, review: ReviewData, index: Index, source: RawPack, runSemJiff: boolean, base?: string): Promise<void> {
  const { core } = review
  const before = snapshotRepoState(repo)
  if (!before.head) {
    r.fail(`${repo} is not a git repository`)
    r.pass(`target repo ${repo}`)
    return
  }

  const meta = core.meta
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
    checkSchemaShown(r, review, index, changed.split("\0").filter(Boolean))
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
  // Include anchors in packet-specific fields that the renderer does not use.
  for (const json of [source.core, source.architecture, source.specimens, source.fileTree, source.journeys, source.databaseSchema, source.walkthrough, source.primers, source.decisions]) {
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

  const files = list(core.hunks).some((hunk) => typeof hunk.diff === "string") ? diffFiles(repo, meta.base, meta.head) : []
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
      difference = files === null ? `git diff ${meta.base}..${meta.head} failed in ${repo}` : diffAgainstGit(repo, meta, { anchor: hunk.anchor, diff: hunk.diff }, files, blobLines)
      if (difference) r.fail(`hunk ${hunk.id}: ${difference}`)
    }
    if (!difference) verbatim++
  }
  r.pass(`${countOf(anchors.size, "unique anchor")} resolved across ${countOf(blobs.size, "blob")}, ${countOf(verbatim, "hunk")} verbatim`)

  const witnesses = staticWitnesses(core)
  for (const witness of witnesses) {
    const { sha, path: file, start, end } = parseAnchor(witness.anchor)
    const lines = blobLines(sha, file)
    if (lines) r.require(lines.slice(start - 1, end).join("\n").includes(witness.quote), `open question ${witness.id}: quote is not at ${witness.anchor}`)
  }
  r.pass(`${countOf(witnesses.length, "static-witness quote")} found verbatim at ${witnesses.length === 1 ? "its anchor" : "their anchors"}`)

  if (runSemJiff && typeof meta.base === "string" && typeof meta.head === "string") {
    try {
      const classified = await classifyGitRange(repo, meta.base, meta.head)
      const stored = source.structural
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

  checkDependencies(r, review, repo, base)
  const after = snapshotRepoState(repo)
  r.require(sameRepoState(before, after), `the target repo's HEAD or git status changed during the check`)
  r.pass(`target repo HEAD and git status --short unchanged (${after.head}, ${countOf((after.status ?? "").split("\n").filter(Boolean).length, "status row")})`)
}

function readJson(r: Report, file: string, name: string): unknown {
  try {
    return JSON.parse(readFileSync(file, "utf8"))
  } catch (error) {
    r.fail(`${name} does not parse: ${(error as Error).message}`)
    return undefined
  }
}

/** The loader uses JSON paths. CLI diagnostics name authored items by id. */
function schemaMessage(message: string, pack: RawPack): string {
  if (message === "core must be an object") return "review-core.json must hold an object"
  if (message === "brief must be an object") return "brief is missing; write brief.touches, brief.before, brief.after, brief.example and brief.judgment"
  if (message === "subsystems must be an array") return "the app cannot load this packet: subsystems must be an array to map the changed files"
  const item = (parent: unknown, key: string, i: string): Record<string, unknown> => {
    const list = isObject(parent) && parent[key]
    const value = Array.isArray(list) && list[Number(i)]
    return isObject(value) ? value : {}
  }
  return message
    .replace(/^structural\./, "data/structural.json ")
    .replace(/^openQuestions\[(\d+)\]\.see\[(\d+)\]\.kind/, (_, i, j) => `open question ${item(pack.core, "openQuestions", i).id} see[${j}]`)
    .replace(/^walkthrough\.sections\[(\d+)\](?:\.checks\[(\d+)\])?/, (_, i, j) => {
      const section = item(pack.walkthrough, "sections", i)
      const where = `walkthrough section ${section.id ?? i}`
      return j === undefined ? where : `${where} check ${item(section, "checks", j).id ?? j}`
    })
    .replace(/^decisions\[(\d+)\]\.options\[(\d+)\]/, (_, i, j) => {
      const decision = item(pack.decisions, "decisions", i)
      return `decision ${decision.id ?? i} option ${item(decision, "options", j).id ?? j}`
    })
    .replace(/^(primers|decisions)\[(\d+)\]/, (_, part, i) => `${part === "primers" ? "primer" : "decision"} ${item(pack[part as "primers" | "decisions"], part, i).id ?? i}`)
    .replace(/^(walkthrough section [^. ]+)\.(kind|blocks)/, "$1 $2")
    .replace(/\.(prompt|reveal) must be a string$/, " has no $1")
    .replace(/(\.nodeLinks\..+): (.*) is not a ref\.$/, `$1 is $2, which is not a ref; write ${REF_GRAMMAR}`)
}

/** Verifies one packet, printing a line per check group and its failures last. Returns the failure count. */
async function verifyPacket(packet: Packet, targetRepo: string | undefined, runSemJiff: boolean, base?: string): Promise<number> {
  const r = new Report()
  const present = new Set<string>()
  const pack: RawPack = {}
  for (const key of Object.keys(PACKET_DATA_FILES) as (keyof typeof PACKET_DATA_FILES)[]) {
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
  for (const name of readdirSync(path.join(packet.dir, "data"))) {
    r.require(Object.values(PACKET_DATA_FILES).includes(name as never), `data/${name} is not a packet file; lighttable reads ${Object.values(PACKET_DATA_FILES).join(", ")}`)
  }
  const data = parsePacket(pack, (message) => {
    // Invalid JSON already has its own file and syntax diagnostic.
    if (pack.core !== undefined || !message.startsWith("core ")) r.fail(schemaMessage(message, pack))
  })
  if (!data || Object.values(pack).includes(undefined)) {
    for (const message of r.failures) console.log(`FAIL ${message}`)
    return r.failures.length
  }
  const { core, architecture, fileTree, journeys, databaseSchema, structural } = data
  const screensDir = path.join(packet.dir, "screens")
  const review: ReviewData = { ...data, packetDir: packet.dir, screenFiles: new Set(existsSync(screensDir) ? readdirSync(screensDir) : []), ...checkEntry(r, packet) }
  const index = buildIndex(r, review)
  const ids: Ids = {
    subsystems: r.index(core.subsystems, "subsystems"),
    hunks: index.hunks,
    nodes: r.index(architecture?.nodes, "architecture.nodes"),
    specimens: index.specimens,
    screens: index.screens,
    flows: index.flows,
  }
  r.index(architecture?.edges, "architecture.edges")
  r.pass(`${countOf(present.size, "data file")} (${[...present].join(", ")})${packet.entry ? "" : ", loaded with no index.tsx"}`)

  if (structural) r.pass(`structural diff: data/${PACKET_DATA_FILES.structural} classifies the pinned range, ${countOf(checkStructural(r, structural, core.meta), "file")}`)
  // The schema line below counts these, so they run after the optional structural line.
  checkCore(r, core)
  if (architecture) checkArchitecture(r, architecture, ids)
  if (fileTree) checkFileTree(r, fileTree)
  const screenFiles = journeys ? checkJourneys(r, journeys, ids, packet.dir) : 0
  r.pass(
    `schema, ids and cross references: ${countOf(ids.subsystems.size, "subsystem")}, ${countOf(ids.hunks.size, "hunk")}, ${countOf(ids.nodes.size, "architecture node")}, ${countOf(ids.specimens.size, "specimen")}, ${countOf(ids.screens.size, "screen")} (${countOf(screenFiles, "media file")})`,
  )
  if (databaseSchema) {
    const schema = checkDatabaseSchema(r, databaseSchema, ids)
    r.pass(`database schema: ${countOf(schema.tables, "table")}, ${countOf(schema.relations, "relation")}, ${countOf(schema.migrations, "migration")}, ${countOf(schema.triggers, "trigger")} cross-referenced`)
  }
  checkReceipts(r, review, index)
  const traces = checkTraces(r, review, index)
  r.pass(`${countOf(index.receipts.size, "receipt")} matching ${index.receipts.size === 1 ? "its log" : "their logs"}, ${countOf(traces, "trace excerpt")} matching ${traces === 1 ? "its file" : "their files"}`)
  checkBrief(r, review, index)
  checkClaims(r, review, index)
  checkAnchorIds(r, review)
  checkRefs(r, review, index)
  const judgments = [...index.decisions.values()].filter((decision) => decision.kind === "judgment").length
  r.pass(
    `brief, ${countOf(index.primers.size, "primer")}, ${countOf(judgments, "judgment call")}, ${countOf(index.decisions.size - judgments, "routine call")} and ${countOf(index.questions.size, "open question")}, every ref resolving`,
  )
  const projections = checkProjections(r, review)
  if (projections) {
    r.pass(`${countOf(projections.proofs, "projection proof")} and ${countOf(projections.files, "stored comparison")} in projections/ match their digests, pinned revisions, counts and rules verdict`)
    for (const line of projections.agreements) r.pass(line)
  }
  checkProse(r, review)
  const checks = checkNarrative(r, review)
  r.pass(`plain prose: no hedge, code symbol, filler, boilerplate, internal code or process tally; ${countOf(checks, "model check")} with one right answer`)
  r.pass(checkBudget(r, review, index))
  const walk = checkWalkthrough(r, review, index)
  if (walk) r.pass(formatWalkthroughSpend(walk))
  r.pass(formatCited(checkCited(r, review, index)))
  const counted = checkCounts(r, core, fileTree)
  r.pass(`${countOf(core.meta.fileCount, "file")}, +${core.meta.additions} / -${core.meta.deletions} agree across ${PACKET_DATA_FILES.core} meta${counted.length ? `, ${counted.join(", ")}` : ""}`)
  r.pass(`${countOf(checkAnnotations(r, review, index), "code note")} across ${countOf(ids.hunks.size, "hunk")} stay sparse and specific`)
  const verbatim = new Set<string>(
    [
      ...list(core.hunks).flatMap((hunk) => [hunk.code, hunk.diff]),
      ...list(core.openQuestions).map((question) => (question.proof && "quote" in question.proof ? question.proof.quote : undefined)),
      ...[...index.receipts.values()].map((receipt) => receipt.excerpt),
    ].filter((text) => typeof text === "string"),
  )
  r.pass(`privacy scan of ${countOf(checkPrivacy(r, packet.dir, verbatim), "text file")}: no em dash, credential or real email`)

  if (targetRepo) await checkProvenance(r, targetRepo, review, index, pack, runSemJiff, base)
  else checkDependencies(r, review, process.cwd(), base)
  if (r.failures.length === 0) {
    assembleReview(data)
    r.pass("the app loads data/ as lighttable dev, build and qa will")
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
    const failures = await verifyPacket(packet, targetRepo, runSemJiff, args.get("base"))
    console.log(failures ? `verify ${packet.slug}: ${countOf(failures, "failure")}` : `verify ${packet.slug}: PASS`)
    if (failures) failed++
  }
  if (packets.length > 1) console.log(`\n${failed ? `${failed} of ${packets.length} packets failed` : `All ${packets.length} packets pass`}`)
  return failed ? 1 : 0
}
