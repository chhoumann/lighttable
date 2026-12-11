import type {
  ArchitectureGraph,
  Brief,
  BriefExample,
  CodeHunk,
  ConceptPillar,
  DatabaseSchemaDiff,
  DataSpecimenItem,
  FileTreeNode,
  Finding,
  JourneyGraph,
  KindStyle,
  ModelCheck,
  OwnerContext,
  Proof,
  QaState,
  Receipt,
  ReviewDefinition,
  ReviewMeta,
  SpecimenView,
  StructuralBreakdown,
  StructuralData,
  StructuralFile,
  StructuralTag,
  SubsystemEntry,
  Tradeoff,
  ViewRef,
  VisualSlot,
  WalkthroughBlock,
  WalkthroughSection,
} from "../types/review"
import {
  ANNOTATION_KINDS,
  BRIEF_EXAMPLE_KINDS,
  CHANGE_STATUSES,
  CI_CONCLUSIONS,
  ENFORCE_STATUSES,
  ERD_CARDINALITIES,
  FINDING_SEVERITIES,
  MIGRATION_OPERATION_KINDS,
  MODEL_CHECK_KINDS,
  PROOF_KINDS,
  RECOMMENDATIONS,
  RISK_RATINGS,
  ROLLBACK_DOORS,
  SPECIMEN_VIEW_KINDS,
  STRUCTURAL_TAGS,
  TABLE_ROW_CHANGES,
  TRADEOFF_KINDS,
  TRANSITION_KINDS,
  VERDICT_STATUSES,
  VIEW_REF_KINDS,
  WALKTHROUGH_BLOCK_KINDS,
  WALKTHROUGH_KINDS,
} from "../types/vocab.ts"
import { parseRef } from "./narrative/inline.ts"
import { annotateFileTree, hunkStructure } from "./structural.ts"

/*
  The packet boundary. A review packet is a folder <reviews dir>/<slug>/ whose
  data/*.json files hold every fact (PACKET_DATA_FILES). lighttable loads them
  itself, through fromDataPack, which parses the closed vocabularies so a typo
  in a status fails loudly at load instead of rendering an uncolored dot. A
  packet needs an index.tsx only for what only code can say: its visuals,
  qaStates, kinds and feedbackEndpoint, as `packet = definePacket({ ... })`.
  An index.tsx that exports `review = defineReview({ ...fromDataPack(...) })`
  loads the data itself instead, and verify fails one that leaves a file out.
  Whether a finding's proof holds is `lighttable verify`'s job, not the app's.
  defineReview also fails a walkthrough visual whose slot the packet does not
  register, since the brief could not render it.
*/

/** A type as a JSON import infers it: closed vocabularies widen to string. */
type Loose<T> = T extends string ? string : T extends readonly (infer U)[] ? Loose<U>[] : T extends object ? { [K in keyof T]: Loose<T[K]> } : T

/** What a packet's index.tsx exports. The app sets `id` to the packet's folder name. */
export type ReviewPacket = Omit<ReviewDefinition, "id"> & { id?: string }

/** What a packet's index.tsx adds to the data lighttable loads from data/: what only code can express. */
export interface PacketOptions {
  /** Interactive components the walkthrough places with { kind: "visual", slot }, by slot id. */
  visuals?: VisualSlot[]
  /** Interactive states lighttable qa reaches and captures. */
  qaStates?: QaState[]
  /** Names and colors for this PR's own file tree `kind` strings, over the kit's defaults. */
  kinds?: Record<string, KindStyle>
  /** An HTTP endpoint to POST exported reviewer feedback to. */
  feedbackEndpoint?: string
}

/** What `export const packet = definePacket({ ... })` in index.tsx declares; lighttable loads data/ itself. */
export function definePacket(options: PacketOptions): PacketOptions {
  return options
}

/** Checks what the type system cannot, then returns the packet unchanged. */
export function defineReview(review: ReviewPacket): ReviewPacket {
  const slots = new Set(review.visuals?.map((visual) => visual.id))
  for (const section of review.walkthrough ?? []) {
    for (const block of section.blocks ?? []) {
      if (block.kind === "visual" && !slots.has(block.slot)) {
        throw new Error(`Review ${review.meta.repository}#${review.meta.pullRequest}: walkthrough section "${section.id}" shows visual "${block.slot}", which defineReview({ visuals }) does not register.`)
      }
    }
  }
  return review
}

function oneOf<const T extends readonly string[]>(allowed: T, value: string, where: string): T[number] {
  if (!allowed.includes(value)) throw new Error(`${where}: "${value}" is not one of ${allowed.join(", ")}.`)
  return value
}

/** A tagged union as TypeScript infers a mixed-kind JSON array: a string kind and every branch's fields optional. */
type LooseAny<T> = { kind: string } & { [K in T extends unknown ? Exclude<keyof T, "kind"> : never]?: unknown }

export interface PackCore {
  meta: Loose<ReviewMeta>
  ownerContext?: OwnerContext
  brief: Omit<Brief, "example"> & { example: LooseAny<BriefExample> }
  findings: (Omit<Loose<Finding>, "proof" | "see"> & { proof: LooseAny<Proof>; see?: LooseAny<ViewRef>[] })[]
  unchecked?: string[]
  history?: string
  subsystems: Loose<SubsystemEntry>[]
  hunks?: Loose<CodeHunk>[]
}

/** A SpecimenView as TypeScript infers a mixed-kind JSON array (every branch's fields optional). */
export interface LooseSpecimenView {
  kind: string
  before?: unknown
  after?: unknown
  beforeLabel?: string
  afterLabel?: string
  request?: unknown
  response?: unknown
  table?: string
  columns?: string[]
  rows?: { change: string; cells: Record<string, unknown>; changedColumns?: string[] }[]
  value?: unknown
  label?: string
}

export type LooseSpecimenItem = Omit<Loose<DataSpecimenItem>, "scenarios"> & {
  scenarios: (Omit<Loose<DataSpecimenItem["scenarios"][number]>, "view"> & { view: LooseSpecimenView })[]
}

type LooseRef = LooseAny<ViewRef>

/** data/walkthrough.json as TypeScript infers it: kinds widen to string, and every block kind's fields are optional. */
export interface PackWalkthrough {
  sections: (Omit<WalkthroughSection, "kind" | "blocks" | "checks" | "tradeoffs"> & {
    kind: string
    blocks?: { kind: string; view?: LooseSpecimenView; [field: string]: unknown }[]
    checks?: (Omit<ModelCheck, "kind" | "evidence"> & { kind: string; evidence?: LooseRef[] })[]
    tradeoffs?: (Omit<Tradeoff, "kind" | "evidence"> & { kind: string; evidence?: LooseRef[] })[]
  })[]
  conceptMap?: ConceptPillar[]
}

/** A packet's data/ folder. Only review-core.json is required. */
export interface DataPack {
  core: PackCore
  /** receipts.json: what `lighttable prove` ran. */
  receipts?: { receipts: Loose<Receipt>[] }
  architecture?: Loose<ArchitectureGraph>
  /** file-tree.json: the changed files as a tree, for a refactor that moves them. */
  fileTree?: Loose<FileTreeNode>
  /** data-specimens.json when its specimens are already in DataSpecimenItem shape. */
  specimens?: { specimens: LooseSpecimenItem[] }
  /** journey-graph.json. Its screens' images come from the packet's screens/ folder. */
  journeys?: Loose<Omit<JourneyGraph, "assets">>
  /** database-schema.json, for a PR that changes a database. */
  databaseSchema?: Loose<DatabaseSchemaDiff>
  /** walkthrough.json: the walkthrough sections and the concept map. */
  walkthrough?: PackWalkthrough
  /** structural.json: what `lighttable classify --write` derived from the pinned range. */
  structural?: Loose<StructuralData>
}

/** Each DataPack part and the file under data/ that holds it. The CLI loads, watches and verifies exactly these. */
export const PACKET_DATA_FILES = {
  core: "review-core.json",
  receipts: "receipts.json",
  walkthrough: "walkthrough.json",
  specimens: "data-specimens.json",
  architecture: "architecture-diff.json",
  databaseSchema: "database-schema.json",
  journeys: "journey-graph.json",
  fileTree: "file-tree.json",
  structural: "structural.json",
} as const satisfies Record<keyof DataPack, string>

function parseView(view: LooseSpecimenView, where: string): SpecimenView {
  const kind = oneOf(SPECIMEN_VIEW_KINDS, view.kind, `${where}.kind`)
  if (kind === "table" && Array.isArray(view.rows)) {
    return { ...view, kind, rows: view.rows.map((row, i) => ({ ...row, change: oneOf(TABLE_ROW_CHANGES, row.change, `${where}.rows[${i}].change`) })) } as SpecimenView
  }
  return { ...view, kind } as SpecimenView
}

/** A packet's data/database-schema.json, with its closed vocabularies parsed. */
export function parseDatabaseSchema(schema: Loose<DatabaseSchemaDiff>): DatabaseSchemaDiff {
  const status = (value: string, where: string) => oneOf(CHANGE_STATUSES, value, `databaseSchema.${where}.status`)
  return {
    ...schema,
    tables: schema.tables.map((table, i) => ({
      ...table,
      status: status(table.status, `tables[${i}]`),
      columns: table.columns.map((column, j) => ({ ...column, status: status(column.status, `tables[${i}].columns[${j}]`) })),
      indexes: table.indexes?.map((index, j) => ({ ...index, status: status(index.status, `tables[${i}].indexes[${j}]`) })),
      triggers: table.triggers?.map((trigger, j) => ({ ...trigger, status: status(trigger.status, `tables[${i}].triggers[${j}]`) })),
    })),
    relations: schema.relations.map((relation, i) => ({
      ...relation,
      status: status(relation.status, `relations[${i}]`),
      cardinality: oneOf(ERD_CARDINALITIES, relation.cardinality, `databaseSchema.relations[${i}].cardinality`),
    })),
    migrations: schema.migrations.map((migration, i) => ({
      ...migration,
      operations: migration.operations.map((operation, j) => ({
        ...operation,
        kind: oneOf(MIGRATION_OPERATION_KINDS, operation.kind, `databaseSchema.migrations[${i}].operations[${j}].kind`),
      })),
      lockRisk: oneOf(RISK_RATINGS, migration.lockRisk, `databaseSchema.migrations[${i}].lockRisk`),
      rollback: { ...migration.rollback, door: oneOf(ROLLBACK_DOORS, migration.rollback.door, `databaseSchema.migrations[${i}].rollback.door`) },
    })),
  }
}

function parseStructuralTags(tags: readonly string[] | undefined, where: string): StructuralTag[] | undefined {
  return tags?.map((tag, i) => oneOf(STRUCTURAL_TAGS, tag, `${where}[${i}]`))
}

function parseStructuralBreakdown(breakdown: Loose<StructuralBreakdown> | undefined, where: string): StructuralBreakdown | undefined {
  if (!breakdown) return undefined
  const tagCounts: Partial<Record<StructuralTag, number>> | undefined = breakdown.tagCounts
    ? Object.fromEntries(
        Object.entries(breakdown.tagCounts).map(([key, count]) => [oneOf(STRUCTURAL_TAGS, key, `${where}.tagCounts.${key}`), count]),
      )
    : undefined
  return { ...breakdown, tagCounts }
}

/** The authored file tree. Its structure comes from structural.json, never from the tree itself. */
function authoredTree({ structuralTags: _tags, structuralBreakdown: _breakdown, semJiffSupported: _supported, ...node }: Loose<FileTreeNode>): FileTreeNode {
  return { ...node, children: node.children.map(authoredTree) }
}

/** structural.json's files by path, with their closed vocabularies parsed. */
function parseStructural(structural: Loose<StructuralData>): { summary: StructuralBreakdown; files: Map<string, StructuralFile> } {
  const files = structural.files.map((file, i): StructuralFile => ({
    ...file,
    tags: parseStructuralTags(file.tags, `structural.files[${i}].tags`) ?? [],
    spans: file.spans.map((span, j) => ({ ...span, tag: oneOf(STRUCTURAL_TAGS, span.tag, `structural.files[${i}].spans[${j}].tag`) })),
  }))
  return { summary: parseStructuralBreakdown(structural.summary, "structural.summary")!, files: new Map(files.map((file) => [file.path, file])) }
}

function parseFinding(finding: PackCore["findings"][number], i: number): Finding {
  const where = `findings[${i}]`
  return {
    ...finding,
    severity: oneOf(FINDING_SEVERITIES, finding.severity, `${where}.severity`),
    recommendation: finding.recommendation === undefined ? undefined : oneOf(RECOMMENDATIONS, finding.recommendation, `${where}.recommendation`),
    proof: parseProof(finding.proof, `${where}.proof`),
    see: finding.see?.map((ref, j) => {
      oneOf(VIEW_REF_KINDS, ref.kind, `${where}.see[${j}].kind`)
      return ref as ViewRef
    }),
  }
}

function parseRefs(refs: LooseRef[] | undefined, where: string): ViewRef[] | undefined {
  return refs?.map((ref, i) => {
    oneOf(VIEW_REF_KINDS, ref.kind, `${where}[${i}].kind`)
    return ref as ViewRef
  })
}

/** A diagram's `nodeLinks`, each value a ref string as inline citations write it. */
function parseNodeLinks(links: unknown, where: string): Record<string, ViewRef> {
  if (!links || typeof links !== "object" || Array.isArray(links)) throw new Error(`${where} must map a node id to a ref, e.g. { "B": "hunk:api-handler#12" }.`)
  return Object.fromEntries(
    Object.entries(links).map(([id, raw]) => {
      const ref = typeof raw === "string" ? parseRef(raw) : null
      if (!ref) throw new Error(`${where}.${id}: ${JSON.stringify(raw)} is not a ref.`)
      return [id, ref]
    }),
  )
}

function parseSection(section: PackWalkthrough["sections"][number], i: number): WalkthroughSection {
  const where = `walkthrough.sections[${i}]`
  return {
    ...section,
    kind: oneOf(WALKTHROUGH_KINDS, section.kind, `${where}.kind`),
    blocks: section.blocks?.map((block, j) => {
      const at = `${where}.blocks[${j}]`
      const kind = oneOf(WALKTHROUGH_BLOCK_KINDS, block.kind, `${at}.kind`)
      if (kind === "payload" && block.view) return { ...block, kind, view: parseView(block.view, `${at}.view`) } as WalkthroughBlock
      if (kind === "diagram" && block.nodeLinks !== undefined) return { ...block, kind, nodeLinks: parseNodeLinks(block.nodeLinks, `${at}.nodeLinks`) } as WalkthroughBlock
      return { ...block, kind } as WalkthroughBlock
    }),
    checks: section.checks?.map((check, j) => ({
      ...check,
      kind: oneOf(MODEL_CHECK_KINDS, check.kind, `${where}.checks[${j}].kind`),
      evidence: parseRefs(check.evidence, `${where}.checks[${j}].evidence`),
    })),
    tradeoffs: section.tradeoffs?.map((tradeoff, j) => ({
      ...tradeoff,
      kind: oneOf(TRADEOFF_KINDS, tradeoff.kind, `${where}.tradeoffs[${j}].kind`),
      evidence: parseRefs(tradeoff.evidence, `${where}.tradeoffs[${j}].evidence`),
    })),
  } as WalkthroughSection
}

function parseProof(proof: LooseAny<Proof>, where: string): Proof {
  const kind = oneOf(PROOF_KINDS, proof.kind, `${where}.kind`)
  if (kind === "ci-check") oneOf(CI_CONCLUSIONS, String(proof.conclusion), `${where}.conclusion`)
  if (kind === "projection" && proof.enforce !== undefined) oneOf(ENFORCE_STATUSES, String((proof.enforce as { status?: unknown }).status), `${where}.enforce.status`)
  return proof as Proof
}

/** The parts of a ReviewDefinition a packet's data/*.json files hold, parsed. */
export function fromDataPack(pack: DataPack): Omit<ReviewDefinition, "id"> {
  const { core, architecture, fileTree, specimens, journeys, databaseSchema, walkthrough } = pack
  const structural = pack.structural && parseStructural(pack.structural)
  const { verdict, structuralSummary: _summary, ...meta } = core.meta
  const review: Omit<ReviewDefinition, "id"> = {
    meta: {
      ...meta,
      structuralSummary: structural?.summary,
      verdict: { status: oneOf(VERDICT_STATUSES, verdict.status, "meta.verdict.status"), title: verdict.title },
    },
    ownerContext: core.ownerContext,
    brief: { ...core.brief, example: { ...core.brief.example, kind: oneOf(BRIEF_EXAMPLE_KINDS, core.brief.example.kind, "brief.example.kind") } as BriefExample },
    findings: core.findings.map(parseFinding),
    unchecked: core.unchecked,
    history: core.history,
    receipts: pack.receipts?.receipts,
    subsystems: core.subsystems.map((subsystem, i) => ({
      ...subsystem,
      structuralBreakdown: parseStructuralBreakdown(subsystem.structuralBreakdown, `subsystems[${i}].structuralBreakdown`),
    })),
    hunks: core.hunks?.map(({ structuralTags: _tags, structuralSpans: _spans, ...hunk }, i) => ({
      ...hunk,
      annotations: hunk.annotations?.map((note, j) => ({ ...note, kind: oneOf(ANNOTATION_KINDS, note.kind, `hunks[${i}].annotations[${j}].kind`) })),
      ...(structural && hunkStructure(hunk.anchor, structural.files)),
    })) as CodeHunk[] | undefined,
  }
  if (architecture) {
    review.architecture = {
      ...architecture,
      nodes: architecture.nodes.map((node, i) => ({ ...node, status: oneOf(CHANGE_STATUSES, node.status, `architecture.nodes[${i}].status`) })),
      edges: architecture.edges.map((edge, i) => ({ ...edge, status: oneOf(CHANGE_STATUSES, edge.status, `architecture.edges[${i}].status`) })),
    }
  }
  if (fileTree) review.fileTree = structural ? annotateFileTree(authoredTree(fileTree), structural.files) : authoredTree(fileTree)
  if (specimens) {
    review.specimens = specimens.specimens.map((specimen, i) => ({
      ...specimen,
      scenarios: specimen.scenarios.map((scenario, j) => ({ ...scenario, view: parseView(scenario.view, `specimens[${i}].scenarios[${j}].view`) })),
    })) as DataSpecimenItem[]
  }
  if (journeys) {
    review.journeys = {
      ...(journeys as Omit<JourneyGraph, "assets">),
      transitions: journeys.transitions.map((transition, i) => ({ ...transition, kind: oneOf(TRANSITION_KINDS, transition.kind, `journeys.transitions[${i}].kind`) })),
    }
  }
  if (databaseSchema) review.databaseSchema = parseDatabaseSchema(databaseSchema)
  if (walkthrough) {
    review.walkthrough = walkthrough.sections.map(parseSection)
    review.conceptMap = walkthrough.conceptMap
  }
  return review
}
