import type { ComponentType, ReactNode } from "react"
import type {
  ANNOTATION_KINDS,
  AUDIT_STATUSES,
  CHANGE_STATUSES,
  CORE_PAGE_IDS,
  ERD_CARDINALITIES,
  MIGRATION_OPERATION_KINDS,
  REVIEWER_NOTE_KINDS,
  RISK_RATINGS,
  ROLLBACK_DOORS,
  SIGN_OFF_STATUSES,
  STRUCTURAL_TAGS,
  TABLE_ROW_CHANGES,
  TONES,
  TRANSITION_KINDS,
  VERDICT_STATUSES,
} from "./vocab"

/*
  The review data model. Field names follow a packet's data/*.json files
  (reviews/<slug>/data/), so fromDataPack maps them with no per-review code.
  Everything a page renders comes from here; a packet adds bespoke pages and
  components on top. Every collection is optional unless a page cannot exist
  without it, and a page or tab whose data is absent drops out of the app.
*/

/** `"<sha>:<path>:<start>-<end>"`, e.g. `"a1b2c3d4e:src/server/routes.ts:13-54"`. */
export type CodeAnchor = string

export type ChangeStatus = (typeof CHANGE_STATUSES)[number]

/** The five status colors every kit part shares. */
export type ToneName = (typeof TONES)[number]

/** Structural diff tag produced by @plannotator/sem-jiff or authored on a file or hunk. */
export type StructuralTag = (typeof STRUCTURAL_TAGS)[number]

export interface StructuralBreakdown {
  /** Changed lines classified as mechanical motion (moved, renamed, extracted, inlined, reformatted). */
  mechanicalLines: number
  /** Changed lines that alter or introduce behavior (edited, added, deleted, movedWithEdit, or plain-diff fallback). */
  behavioralLines: number
  /** Fraction of classified changed lines that are mechanical (0..1). */
  mechanicalRatio?: number
  /** Changed files analyzed with a tree-sitter grammar. */
  supportedFiles?: number
  /** Changed files whose language fell back to a plain diff. */
  unsupportedFiles?: number
  /** Per-tag counts across operations or files. */
  tagCounts?: Partial<Record<StructuralTag, number>>
}

/** Mechanical or boilerplate files explicitly accounted for outside the core subsystem walkthroughs. */
export interface SafeToSkimItem {
  label: string
  count?: number
  reason: string
  paths?: string[]
}

export type ReviewerNoteKind = (typeof REVIEWER_NOTE_KINDS)[number]

export interface ReviewerNote {
  id: string
  targetKey: string
  kind: ReviewerNoteKind
  label: string
  subsystemId?: string
  file?: string
  line?: number
  itemId?: string
  anchor?: CodeAnchor
  /** Relative route inside the review, e.g. "subsystem/orders" or "architecture/database/orders". */
  routePath?: string
  text: string
  createdAt: string
  updatedAt: string
}

export interface CiCheckEntry {
  name: string
  status: string
  url?: string
}

export interface ReviewCiSummary {
  runId?: number
  jobsPassed: number
  jobsFailed: number
  previewRunId?: number
  previewJobsSkipped?: number
  observedAt?: string
  checks?: CiCheckEntry[]
}

/** A condition the merge or rollout depends on, e.g. "drain old writers before resuming edits". */
export interface OperationalRule {
  id: string
  /** Short reference shown beside the rule, e.g. `N01`. Give one only when prose cites the rule by it. */
  code?: string
  title: string
  summary: string
  verification?: string
  anchors?: CodeAnchor[]
}

/** Where this PR sits in a stack of dependent PRs. */
export interface StackContext {
  stackName?: string
  /** 1-based position of this PR in the stack. */
  position: number
  total: number
  items: StackItem[]
}

export interface StackItem {
  prNumber: number
  title: string
  role?: string
  url?: string
}

export interface ReviewMeta {
  repository: string
  pullRequest: number
  title: string
  base: string
  head: string
  baseShort?: string
  headShort?: string
  fileCount: number
  additions: number
  deletions: number
  pullRequestUrl?: string
  ci?: ReviewCiSummary
  verdict?: ReviewVerdict
  stackContext?: StackContext
  /** Optional PR-wide mechanical vs behavioral diff breakdown from @plannotator/sem-jiff. */
  structuralSummary?: StructuralBreakdown
}

export type VerdictStatus = (typeof VERDICT_STATUSES)[number]

export interface ReviewVerdict {
  status: VerdictStatus
  title: string
  summary: string
  /** Rules the verdict holds only under. */
  conditions?: OperationalRule[]
}

export interface ConceptItemData {
  title: string
  meta?: string
  body: string
}

export interface ConceptGroupData {
  title: string
  lead?: string
  items: ConceptItemData[]
}

export interface ConceptWalkthroughData {
  title: string
  lead?: string
  steps: ConceptItemData[]
}

export interface ConceptPrimerData {
  eyebrow?: string
  title: string
  defaultOpen?: boolean
  intro: string | string[]
  goldenRule?: { label?: string; text: string }
  groups?: ConceptGroupData[]
  walkthrough?: ConceptWalkthroughData
}

export interface ExplainerRefData {
  label: string
  hunkId?: string
  line?: number
  anchors?: CodeAnchor[]
}

export interface ExplainerSectionData {
  id?: string
  title: string
  symbol?: string
  body: string | string[]
  points?: { label?: string; detail: string }[]
  refs?: ExplainerRefData[]
}

export interface ExplainerEdgeCaseData {
  condition: string
  outcome: string | string[]
  tone?: ToneName
  refs?: ExplainerRefData[]
}

export interface SubsystemExplainerData {
  shift?: {
    before: string | string[]
    after: string | string[]
    beforeLabel?: string
    afterLabel?: string
  }
  doesNotTouch?: {
    title?: string
    summary: string | string[]
    paths?: string[]
  }
  primer?: ConceptPrimerData
  sections?: ExplainerSectionData[]
  edgeCases?: ExplainerEdgeCaseData[]
}

export interface SubsystemEntry {
  id: string
  label: string
  /** One or two sentences: what this subsystem does after the PR. */
  summary?: string
  fileCount: number
  additions: number
  deletions: number
  /** Authoring uncertainty or review priority: "high" surfaces first when uncertainty triage is active. */
  uncertainty?: RiskRating
  /** Short note explaining where human scrutiny matters most in this subsystem. */
  confidenceNote?: string
  /** Optional structured walkthrough rendered at the top of the subsystem page. */
  explainer?: SubsystemExplainerData
  architectureNodeIds?: string[]
  specimenIds?: string[]
  decisionIds?: string[]
  hunkIds?: string[]
  screenIds?: string[]
}

/* Architecture */

export interface ArchitectureLayer {
  id: string
  label: string
  /** Top edge of the layer band in canvas units. Auto-laid-out when absent. */
  y?: number
}

export interface ArchitectureNode {
  id: string
  label: string
  subtitle?: string
  layer: string
  status: ChangeStatus
  subsystemId?: string | null
  fileCount?: number
  additions?: number
  deletions?: number
  beforeSummary?: string | null
  afterSummary?: string | null
  /** What data crosses this boundary. */
  dataCrossing?: string
  anchors?: CodeAnchor[]
  position?: { x: number; y: number }
}

export interface ArchitectureEdge {
  id: string
  source: string
  target: string
  label: string
  status: ChangeStatus
  beforeNote?: string | null
  afterNote?: string | null
  specimenId?: string
}

export interface ArchitectureGraph {
  layers: ArchitectureLayer[]
  nodes: ArchitectureNode[]
  edges: ArchitectureEdge[]
  layout?: { nodeWidth: number; nodeHeight: number }
  /** The PR's file and line counts as this map counts them. `lighttable verify` fails when they differ from meta. */
  totals?: { fileCount: number; additions: number; deletions: number }
}

/* User journeys */

export interface JourneyPinRegion {
  x: number
  y: number
  w: number
  h: number
}

/**
 * Coordinates are percentages of the screenshot, from its top left. With a
 * `region`, `x`/`y` is where the marker sits (clear of the text) and `target`
 * the point it is about; without one, `x`/`y` is the point itself.
 */
export interface JourneyPin {
  id: string
  x: number
  y: number
  label: string
  explanation: string
  region?: JourneyPinRegion
  target?: { x: number; y: number }
}

export interface JourneyScreen {
  id: string
  journeyId: string
  title: string
  actor?: string
  route?: string | null
  scenario?: string | null
  caption: string
  assetFile: string
  /** sha256 of the file in screens/, hex. `lighttable verify` fails when the file does not match. */
  assetSha256?: string
  asset2xFile?: string | null
  asset2xSha256?: string
  provenance?: string
  sourceComponents?: string[]
  subsystemIds?: string[]
  pins: JourneyPin[]
}

export type TransitionKind = (typeof TRANSITION_KINDS)[number]

export interface JourneyTransition {
  id: string
  source: string
  /** A screen id or an endpoint id. */
  target: string
  kind: TransitionKind
  label: string
}

/** Where a journey leaves the captured screens, e.g. "The window closes". */
export interface JourneyEndpoint {
  id: string
  journeyId: string
  label: string
}

export interface Journey {
  id: string
  title: string
  actors?: string[]
  summary?: string
  screenIds: string[]
}

/** The canvas lays screens out itself, in reading order, wrapped to the width it has. */
export interface JourneyGraph {
  /** Screenshot URLs keyed by `assetFile` name. The app fills it from the packet's screens/ folder. */
  assets?: Record<string, string>
  journeys: Journey[]
  screens: JourneyScreen[]
  transitions: JourneyTransition[]
  endpoints?: JourneyEndpoint[]
  provenance?: Record<string, string>
}

/* Data specimens */

export type Json = string | number | boolean | null | Json[] | { [key: string]: Json }

export interface HttpMessage {
  /** e.g. `"POST /api/orders"` or `"HTTP/1.1 400 Bad Request"`. */
  line: string
  headers?: Record<string, string>
  body?: Json
}

export type TableRowChange = (typeof TABLE_ROW_CHANGES)[number]

export interface TableRow {
  change: TableRowChange
  cells: Record<string, Json>
  /** For updated rows: the columns whose value changed. */
  changedColumns?: string[]
}

export type SpecimenView =
  | { kind: "compare"; before: Json; after: Json; beforeLabel?: string; afterLabel?: string }
  | { kind: "http"; request: HttpMessage; response: HttpMessage }
  | { kind: "table"; table: string; columns: string[]; rows: TableRow[] }
  | { kind: "json"; value: Json; label?: string }

export interface SpecimenScenario {
  id: string
  label: string
  view: SpecimenView
  note?: string
}

/** A plain-English reading of one field. `path` uses dots and [index], e.g. `after.rows[0].status`. */
export interface SpecimenTakeaway {
  path: string
  text: string
}

export interface DataSpecimenItem {
  id: string
  title: string
  summary?: string
  subsystemId?: string
  provenance?: string
  anchors?: CodeAnchor[]
  scenarios: SpecimenScenario[]
  takeaways?: SpecimenTakeaway[]
}

/* Decisions */

export type AuditStatus = (typeof AUDIT_STATUSES)[number]

export interface DecisionEntry {
  id: string
  title: string
  subsystemId: string
  whatShips: string
  statedRationale: string
  alternativesExplored?: string
  auditStatus: AuditStatus
  auditNote?: string
  /** Where the decision was made, e.g. `{ kind: "design doc", references: ["DESIGN.md section 2"] }`. */
  origin?: { kind: string; references?: string[] }
  anchors?: CodeAnchor[]
}

/* Code */

export type AnnotationKind = (typeof ANNOTATION_KINDS)[number]

export interface CodeAnnotation {
  /** File line number on the new side (old side for a removed line in a diff). */
  line: number
  kind: AnnotationKind
  text: string
}

export interface CodeStructuralSpan {
  /** 1-based inclusive start line (new side, or old side for removed lines). */
  startLine: number
  /** 1-based inclusive end line (defaults to startLine). */
  endLine?: number
  tag: StructuralTag
  detail?: string
}

interface CodeHunkBase {
  id: string
  title: string
  subsystemId?: string
  /** Where the code lives. Its start line numbers an excerpt. */
  anchor: CodeAnchor
  /** highlight.js language name. Inferred from the anchor's file extension when absent. */
  language?: string
  annotations?: CodeAnnotation[]
  /** Optional hunk-level structural diff tags, e.g. ["moved"] or ["extracted", "edited"]. */
  structuralTags?: StructuralTag[]
  /** Optional line-range structural diff tags rendered inline without shifting row height. */
  structuralSpans?: CodeStructuralSpan[]
}

/** A hunk is either a verbatim excerpt (`code`) or a unified diff (`diff`, starting at an `@@` header). */
export type CodeHunk = CodeHunkBase & ({ code: string; diff?: never } | { diff: string; code?: never })

/* Proof */

export interface ExecutionProof {
  id: string
  /** Short reference shown on the receipt, e.g. `T01`. Risk items cite proof items by `id`. */
  code?: string
  where: string
  result: string
  observed_output?: string
  executed_head?: string
  anchors?: CodeAnchor[]
}

export interface AuditFinding {
  id: string
  /** Short reference shown on the finding, e.g. `R01`. */
  code?: string
  title: string
  summary: string
  verification?: string
  next_step?: string
  anchors?: CodeAnchor[]
}

export interface ProofSummary {
  provenByExecution?: ExecutionProof[]
  independentAudit?: AuditFinding[]
  notTestedLiveYet?: AuditFinding[]
  /** Rollout tables, rules and notes, in page order, e.g. a lock-impact table and deploy rules. */
  rolloutSections?: RolloutSection[]
  openFollowUps?: AuditFinding[]
  signOffChecklist?: { id: string; completion: string; status: (typeof SIGN_OFF_STATUSES)[number] }[]
}

/** A table cell: plain text, or text with a mono eyebrow above and a quieter detail line below. */
export type RolloutCell = string | { text: string; eyebrow?: string; detail?: string; mono?: boolean }

export type RolloutSection =
  | {
      kind: "table"
      id: string
      title: string
      aside?: string
      columns: { id: string; label: string }[]
      rows: { id: string; cells: Record<string, RolloutCell> }[]
      /** Code behind the whole table, opened from one link under it. */
      anchors?: CodeAnchor[]
      anchorsLabel?: string
    }
  | { kind: "rules"; id: string; title: string; aside?: string; rules: OperationalRule[] }
  | { kind: "notes"; id: string; title: string; aside?: string; notes: string[] }

/* Implications & merge risk (five-dimension framework) */

export type RiskRating = (typeof RISK_RATINGS)[number]

export interface RiskItem {
  id: string
  title: string
  detail: string
  anchors?: CodeAnchor[]
  relationship?: string
  classification?: string
  /** Ids of the proof items (receipts, audit findings, live gaps) this item rests on. Each links to its place on the proof page. */
  receiptIds?: string[]
  /** Link to the run behind this item, e.g. a CI job. */
  sourceUrl?: string
  executionHead?: string
  captureManifest?: string
  status?: string
}

export interface PrDescriptionComparison {
  url?: string
  title: string
  base?: string
  head?: string
  matchesPinnedRange?: boolean
  observedAt?: string
  bodySha256?: string
  headings?: string[]
  comparisonScope?: string
}

export interface AlignmentDimension {
  rating: RiskRating
  verdict: string
  anchors?: CodeAnchor[]
  prDescription?: PrDescriptionComparison
  matchesDescription: RiskItem[]
  omissionsOrGaps: RiskItem[]
  unrelatedOrDriveByChanges: RiskItem[]
  documentedAssumptions: RiskItem[]
}

export interface ImpactDimension {
  rating: RiskRating
  verdict: string
  anchors?: CodeAnchor[]
  sensitivePaths: RiskItem[]
  isolatedViews: RiskItem[]
}

export interface VerificationDimension {
  rating: RiskRating
  verdict: string
  anchors?: CodeAnchor[]
  /** One group per way the change was checked, e.g. "HTTP endpoint tests". A group whose items all have a `not-` status reads as a gap. */
  methods: VerificationMethod[]
}

export interface VerificationMethod {
  id: string
  label: string
  items: RiskItem[]
}

export interface IncidentRecoveryStep {
  id: string
  sequence: number
  title: string
  detail: string
  anchors?: CodeAnchor[]
}

export interface RollbackCostDimension {
  rating: RiskRating
  verdict: string
  anchors?: CodeAnchor[]
  areas: RiskItem[]
  incidentRecoveryPlaybook: IncidentRecoveryStep[]
}

export interface ErrorDetectionDimension {
  rating: RiskRating
  verdict: string
  anchors?: CodeAnchor[]
  loudlyObserved: RiskItem[]
  silentOrBlindSpots: RiskItem[]
}

export interface ImplicationsAssessment {
  frameworkUrl?: string
  alignment: AlignmentDimension
  impact: ImpactDimension
  verification: VerificationDimension
  rollbackCost: RollbackCostDimension
  errorDetection: ErrorDetectionDimension
}

/* Change-type maps: UI component state flows, backend request side-effects, structural file tree */

export interface UiFlowNode {
  id: string
  kind: string
  symbol: string
  summary: string
  anchors?: CodeAnchor[]
}

export interface UiFlowEdge {
  id: string
  source: string
  target: string
  kind: string
  label: string
  anchors?: CodeAnchor[]
}

export interface UiComponentFlow {
  id: string
  title: string
  entryNodeId: string
  nodes: UiFlowNode[]
  edges: UiFlowEdge[]
}

export interface BackendPathStep {
  id: string
  sequence: number
  kind: string
  summary: string
  anchors?: CodeAnchor[]
}

export interface BackendFailureExit {
  id: string
  afterStepId: string
  condition: string
  outcome: string
  anchors?: CodeAnchor[]
}

export interface BackendSideEffectPath {
  id: string
  title: string
  entrypoint: string
  steps: BackendPathStep[]
  failureExits: BackendFailureExit[]
}

export interface FileTreeDirectCounts {
  fileCount: number
  additions: number
  deletions: number
}

export interface FileTreeNode {
  path: string
  kind: string
  summary: string
  fileCount: number
  additions: number
  deletions: number
  /** Present on leaf file entries (e.g. "A", "M", "D", "R100") when a tree lists individual files. */
  status?: string
  oldPath?: string | null
  directCounts?: FileTreeDirectCounts
  /** Optional structural diff classifications for this file or directory. */
  structuralTags?: StructuralTag[]
  /** Optional mechanical vs behavioral line breakdown for this subtree or file. */
  structuralBreakdown?: StructuralBreakdown
  /** False when the file's language has no sem-jiff grammar and fell back to a plain diff. */
  semJiffSupported?: boolean
  children: FileTreeNode[]
}

/* Database schema: tables and foreign keys before and after, and the migrations between them */

export type ErdCardinality = (typeof ERD_CARDINALITIES)[number]
export type MigrationOperationKind = (typeof MIGRATION_OPERATION_KINDS)[number]
export type RollbackDoor = (typeof ROLLBACK_DOORS)[number]

/**
 * Any engine or ORM: the packet states what each table looks like and how
 * each migration moves it. Table, relation and migration ids share one
 * namespace, so a route can point at any of them.
 */
export interface DatabaseSchemaDiff {
  /** e.g. "PostgreSQL 16", "SQLite", "MySQL 8 via Prisma". */
  engine: string
  summary: string
  tables: ErdTable[]
  relations: ErdRelation[]
  migrations: SchemaMigrationStep[]
}

export interface ErdTable {
  id: string
  name: string
  /** Tables in one group sit together, e.g. "billing". */
  group?: string
  status: ChangeStatus
  summary: string
  beforeSummary?: string
  afterSummary?: string
  columns: ErdColumn[]
  indexes?: ErdIndex[]
  triggers?: ErdTrigger[]
  /** Ids of the migrations that change this table. */
  touchedByMigrations: string[]
  hunkId?: string
  anchors?: CodeAnchor[]
  /** A layout hint: tables sharing an `x` form one column, ordered by `y`. Used only when every table has one. */
  position?: { x: number; y: number }
}

export interface ErdColumn {
  name: string
  /** The type after the PR, as the engine spells it, e.g. "timestamptz". */
  type: string
  nullable?: boolean
  defaultValue?: string
  isPrimaryKey?: boolean
  isForeignKey?: boolean
  /** e.g. "customers.id". */
  references?: string
  status: ChangeStatus
  /** For a modified column whose type changed. */
  beforeType?: string
  note?: string
}

export interface ErdIndex {
  name: string
  columns: string[]
  unique?: boolean
  status: ChangeStatus
  note?: string
}

export interface ErdTrigger {
  name: string
  /** e.g. "AFTER INSERT". */
  timing: string
  status: ChangeStatus
  summary: string
  anchors?: CodeAnchor[]
}

/** A foreign key from `fromTable.fromColumn` to `toTable.toColumn`. */
export interface ErdRelation {
  id: string
  fromTable: string
  fromColumn: string
  toTable: string
  toColumn: string
  /** Rows of `fromTable` to rows of `toTable`; an ordinary foreign key is "N:1". */
  cardinality: ErdCardinality
  status: ChangeStatus
  /** The ON DELETE rule, e.g. "CASCADE" or "SET NULL". */
  onDeleteBefore?: string
  onDeleteAfter?: string
  constraintName?: string
  label?: string
  touchedByMigrations?: string[]
  note?: string
}

export interface SchemaMigrationStep {
  id: string
  /** 1-based position in the order the migrations run. */
  order: number
  title: string
  /** The migration file, e.g. "db/migrate/20260301_add_payments.rb". */
  path: string
  summary: string
  touchedTables: string[]
  touchedRelations?: string[]
  operations: { kind: MigrationOperationKind; target: string; detail: string }[]
  /** The strongest lock it takes, in the engine's words. */
  lockLevel: string
  lockRisk: RiskRating
  /** A data rewrite, with one real row before and after. */
  backfill?: {
    summary: string
    beforeRow?: Record<string, unknown>
    afterRow?: Record<string, unknown>
  }
  rollback: { door: RollbackDoor; note: string }
  /** The migration's own source, opened by "Inspect". */
  hunkId?: string
  anchors?: CodeAnchor[]
}

/* The review */

export type CorePageId = (typeof CORE_PAGE_IDS)[number]

export type ArchitectureTab = "system" | "ui-flow" | "side-effects" | "file-tree" | "database"

/** How the kit names and colors a `kind` string from a flow node or edge, a pipeline step, or a file tree entry. */
export interface KindStyle {
  label: string
  tone?: ToneName
}

/**
 * A packet's own interactive state for `lighttable qa` to capture,
 * e.g. a playground after two steps. Runs after the page settles.
 */
export interface QaState {
  id: string
  /** The page inside this review, e.g. `"subsystem/<id>"`. Empty for the overview. */
  route: string
  steps?: ({ click: string } | { scrollTo: string } | { fill: string; value: string })[]
  /** A selector that must match once the steps ran. */
  expect?: string
}

/** A PR-specific page. It gets a rail entry under the core pages and its own route, `#/r/<review>/<id>`. */
export interface ExtraRoute {
  id: string
  label: string
  icon?: ComponentType<{ size?: number }>
  component: ComponentType
  /** Words the command palette matches besides the label. */
  keywords?: string[]
}

export interface ReviewDefinition {
  /** The packet's folder name in the reviews dir. */
  id: string
  meta: ReviewMeta
  subsystems: SubsystemEntry[]
  /** Optional bucket of mechanical or boilerplate files safe to skim outside the main subsystem chapters. */
  safeToSkim?: SafeToSkimItem[]
  implications?: ImplicationsAssessment
  architecture?: ArchitectureGraph
  uiComponentFlows?: UiComponentFlow[]
  backendSideEffectPaths?: BackendSideEffectPath[]
  fileTree?: FileTreeNode
  /** Adds the Architecture page's "Database & schema" tab. */
  databaseSchema?: DatabaseSchemaDiff
  journeys?: JourneyGraph
  specimens?: DataSpecimenItem[]
  decisions?: DecisionEntry[]
  hunks?: CodeHunk[]
  proof?: ProofSummary
  /** Replace a core page with your own component, which can still use every kit part. */
  pages?: Partial<Record<CorePageId, ComponentType>>
  /** Extra prose rendered at the top of a subsystem page (measured at 66ch), keyed by subsystem id. */
  subsystemIntros?: Record<string, ReactNode>
  /** Structured SubsystemExplainer walkthroughs rendered at the top of a subsystem page, keyed by subsystem id. */
  subsystemExplainers?: Record<string, ReactNode>
  /** Full-width bespoke interactive components rendered on a subsystem page, keyed by subsystem id. */
  subsystemPlaygrounds?: Record<string, ReactNode>
  extraRoutes?: ExtraRoute[]
  /** Names and colors for this PR's own `kind` strings, over the kit's defaults. */
  kinds?: Record<string, KindStyle>
  /** Optional HTTP endpoint URL to POST exported reviewer feedback JSON to. */
  feedbackEndpoint?: string
  qaStates?: QaState[]
}
