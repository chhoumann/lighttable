import type {
  AlignmentDimension,
  ArchitectureGraph,
  CodeHunk,
  CodeStructuralSpan,
  DatabaseSchemaDiff,
  DataSpecimenItem,
  DecisionEntry,
  ErrorDetectionDimension,
  FileTreeNode,
  ImpactDimension,
  ImplicationsAssessment,
  JourneyGraph,
  OperationalRule,
  ProofSummary,
  ReviewDefinition,
  ReviewMeta,
  RollbackCostDimension,
  RolloutSection,
  SafeToSkimItem,
  SpecimenView,
  StructuralBreakdown,
  StructuralTag,
  SubsystemEntry,
} from "../types/review"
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
  TABLE_ROW_CHANGES,
  TONES,
  TRANSITION_KINDS,
  VERDICT_STATUSES,
} from "../types/vocab"

/*
  The packet boundary. A review packet is a folder <reviews dir>/<slug>/
  whose index.tsx exports `review = defineReview(...)`. Its data/*.json files
  come in through fromDataPack, which parses the closed vocabularies so a typo
  in a status fails loudly at load instead of rendering an uncolored dot.
*/

/** A type as a JSON import infers it: closed vocabularies widen to string. */
type Loose<T> = T extends string ? string : T extends readonly (infer U)[] ? Loose<U>[] : T extends object ? { [K in keyof T]: Loose<T[K]> } : T

/** What a packet's index.tsx exports. The app sets `id` to the packet's folder name. */
export type ReviewPacket = Omit<ReviewDefinition, "id"> & { id?: string }

/** Checks what the type system cannot, then returns the packet unchanged. */
export function defineReview(review: ReviewPacket): ReviewPacket {
  for (const extra of review.extraRoutes ?? []) {
    if ((RESERVED_ROUTE_IDS as readonly string[]).includes(extra.id)) {
      throw new Error(`Review ${review.meta.repository}#${review.meta.pullRequest}: extra route "${extra.id}" takes a name the core pages use.`)
    }
  }
  return review
}

function oneOf<const T extends readonly string[]>(allowed: T, value: string, where: string): T[number] {
  if (!allowed.includes(value)) throw new Error(`${where}: "${value}" is not one of ${allowed.join(", ")}.`)
  return value
}

export interface PackCore {
  meta: Loose<Omit<ReviewMeta, "verdict">> & {
    verdict?: Loose<Omit<NonNullable<ReviewMeta["verdict"]>, "conditions">> & { conditions?: OperationalRule[] }
  }
  subsystems: Loose<SubsystemEntry>[]
  safeToSkim?: Loose<SafeToSkimItem>[]
  decisions?: Loose<DecisionEntry>[]
  hunks?: Loose<CodeHunk>[]
  proof?: Loose<ProofSummary>
}

/** The five dimensions come together or not at all; the change maps stand on their own. */
export interface PackImplications {
  frameworkUrl?: string
  alignment?: Loose<AlignmentDimension>
  impact?: Loose<ImpactDimension>
  verification?: Loose<ImplicationsAssessment["verification"]>
  rollbackCost?: Loose<RollbackCostDimension>
  errorDetection?: Loose<ErrorDetectionDimension>
  uiComponentFlow?: Loose<ReviewDefinition["uiComponentFlows"]>
  backendSideEffectPaths?: Loose<ReviewDefinition["backendSideEffectPaths"]>
  refactorFileTree?: Loose<ReviewDefinition["fileTree"]>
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

/** A packet's data/ folder. Only review-core.json is required. */
export interface DataPack {
  core: PackCore
  architecture?: Loose<ArchitectureGraph>
  implications?: PackImplications
  /** data-specimens.json when its specimens are already in DataSpecimenItem shape. */
  specimens?: { specimens: LooseSpecimenItem[] }
  /** journey-graph.json. Its screens' images come from the packet's screens/ folder. */
  journeys?: Loose<Omit<JourneyGraph, "assets">>
  /** database-schema.json, for a PR that changes a database. */
  databaseSchema?: Loose<DatabaseSchemaDiff>
}

function rating<T extends { rating: string }>(dimension: T, where: string) {
  return { ...dimension, rating: oneOf(RISK_RATINGS, dimension.rating, `${where}.rating`) }
}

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

function parseFileTree(node: Loose<FileTreeNode>, where = "refactorFileTree"): FileTreeNode {
  return {
    ...node,
    structuralTags: parseStructuralTags(node.structuralTags, `${where}.structuralTags`),
    structuralBreakdown: parseStructuralBreakdown(node.structuralBreakdown, `${where}.structuralBreakdown`),
    children: node.children.map((child, i) => parseFileTree(child, `${where}.children[${i}]`)),
  }
}

/** The parts of a ReviewDefinition a packet's data/*.json files hold, parsed. */
export function fromDataPack(pack: DataPack): Omit<ReviewDefinition, "id"> {
  const { core, architecture, implications, specimens, journeys, databaseSchema } = pack
  const { verdict, structuralSummary, ...meta } = core.meta
  const review: Omit<ReviewDefinition, "id"> = {
    meta: {
      ...meta,
      structuralSummary: parseStructuralBreakdown(structuralSummary, "meta.structuralSummary"),
      verdict: verdict && {
        status: oneOf(VERDICT_STATUSES, verdict.status, "meta.verdict.status"),
        title: verdict.title,
        summary: verdict.summary,
        conditions: verdict.conditions,
      },
    },
    subsystems: core.subsystems.map((subsystem, i) => ({
      ...subsystem,
      uncertainty: subsystem.uncertainty ? oneOf(RISK_RATINGS, subsystem.uncertainty, `subsystems[${i}].uncertainty`) : undefined,
      explainer: subsystem.explainer && {
        ...subsystem.explainer,
        edgeCases: subsystem.explainer.edgeCases?.map((edge, j) => ({
          ...edge,
          tone: edge.tone ? oneOf(TONES, edge.tone, `subsystems[${i}].explainer.edgeCases[${j}].tone`) : undefined,
        })),
      },
    })),
    safeToSkim: core.safeToSkim,
    decisions: core.decisions?.map((decision, i) => ({
      ...decision,
      auditStatus: oneOf(AUDIT_STATUSES, decision.auditStatus, `decisions[${i}].auditStatus`),
    })),
    hunks: core.hunks?.map((hunk, i) => ({
      ...hunk,
      annotations: hunk.annotations?.map((note, j) => ({ ...note, kind: oneOf(ANNOTATION_KINDS, note.kind, `hunks[${i}].annotations[${j}].kind`) })),
      structuralTags: parseStructuralTags(hunk.structuralTags, `hunks[${i}].structuralTags`),
      structuralSpans: hunk.structuralSpans?.map(
        (span, j): CodeStructuralSpan => ({
          ...span,
          tag: oneOf(STRUCTURAL_TAGS, span.tag, `hunks[${i}].structuralSpans[${j}].tag`),
        }),
      ),
    })) as CodeHunk[] | undefined,
    proof: core.proof && {
      ...core.proof,
      rolloutSections: core.proof.rolloutSections?.map(
        (section, i) => ({ ...section, kind: oneOf(ROLLOUT_SECTION_KINDS, section.kind, `proof.rolloutSections[${i}].kind`) }) as RolloutSection,
      ),
      signOffChecklist: core.proof.signOffChecklist?.map((item, i) => ({
        ...item,
        status: oneOf(SIGN_OFF_STATUSES, item.status, `proof.signOffChecklist[${i}].status`),
      })),
    },
  }
  if (architecture) {
    review.architecture = {
      ...architecture,
      nodes: architecture.nodes.map((node, i) => ({ ...node, status: oneOf(CHANGE_STATUSES, node.status, `architecture.nodes[${i}].status`) })),
      edges: architecture.edges.map((edge, i) => ({ ...edge, status: oneOf(CHANGE_STATUSES, edge.status, `architecture.edges[${i}].status`) })),
    }
  }
  if (implications) {
    const { alignment, impact, verification, rollbackCost, errorDetection } = implications
    if (alignment && impact && verification && rollbackCost && errorDetection) {
      review.implications = {
        frameworkUrl: implications.frameworkUrl,
        alignment: rating(alignment, "alignment"),
        impact: rating(impact, "impact"),
        verification: rating(verification, "verification"),
        rollbackCost: rating(rollbackCost, "rollbackCost"),
        errorDetection: rating(errorDetection, "errorDetection"),
      }
    }
    review.uiComponentFlows = implications.uiComponentFlow
    review.backendSideEffectPaths = implications.backendSideEffectPaths
    review.fileTree = implications.refactorFileTree ? parseFileTree(implications.refactorFileTree) : undefined
  }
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
  return review
}
