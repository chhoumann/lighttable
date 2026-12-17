import type {
  ANNOTATION_KINDS,
  ARCHITECTURE_TABS,
  CHANGE_STATUSES,
  CI_CONCLUSIONS,
  ENFORCE_STATUSES,
  ERD_CARDINALITIES,
  FINDING_SEVERITIES,
  MIGRATION_OPERATION_KINDS,
  MODEL_CHECK_KINDS,
  RECOMMENDATIONS,
  REVIEWER_NOTE_KINDS,
  RISK_RATINGS,
  ROLLBACK_DOORS,
  STRUCTURAL_TAGS,
  TABLE_ROW_CHANGES,
  TONES,
  TRADEOFF_KINDS,
  TRANSITION_KINDS,
  VERDICT_STATUSES,
  WALKTHROUGH_KINDS,
} from "./vocab.js"

/*
  The review data model. Field names follow a packet's data/*.json files
  (reviews/<slug>/data/), so fromDataPack maps them with no per-review code.
  A review is a brief, a walkthrough that teaches the change, and a list of
  proven findings. Maps, screens, data examples and visuals exist only as
  views the brief's example, the walkthrough or a finding cites, and
  `lighttable verify` fails one that nothing cites.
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

/** One changed file in data/structural.json, as `lighttable classify` saw it. */
export interface StructuralFile {
  path: string
  /** The path at base, when the file moved. */
  oldPath: string | null
  /** git's status letter, e.g. "M", "A", "D" or "R100". */
  status: string
  /** The sem-jiff grammar it was parsed with, or null for a plain-diff fallback. */
  language: string | null
  supported: boolean
  additions: number
  deletions: number
  mechanicalLines: number
  behavioralLines: number
  tags: StructuralTag[]
  /** Line ranges on the new side (the old side for a deleted file). A hunk's spans are clamped from these when the review loads. */
  spans: CodeStructuralSpan[]
}

/**
 * data/structural.json: what `lighttable classify --write` derived from the pinned range, and the only place
 * structural tags, spans and breakdowns live. Never written by hand; rerun classify instead.
 */
export interface StructuralData {
  /** The range it classified. `lighttable verify` fails when it is not meta.base..meta.head. */
  base: string
  head: string
  summary: StructuralBreakdown
  /** Sorted by path, so a rerun over the same range writes the same bytes. */
  files: StructuralFile[]
}

export type ReviewerNoteKind = (typeof REVIEWER_NOTE_KINDS)[number]

export interface ReviewerNote {
  id: string
  targetKey: string
  kind: ReviewerNoteKind
  label: string
  /** The finding a note is about, when it is about one. */
  findingId?: string
  file?: string
  line?: number
  itemId?: string
  anchor?: CodeAnchor
  /** Relative route inside the review, e.g. "finding/webhook-key" or "architecture/database/orders". */
  routePath?: string
  text: string
  createdAt: string
  updatedAt: string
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
  fileCount: number
  additions: number
  deletions: number
  pullRequestUrl?: string
  verdict: ReviewVerdict
  stackContext?: StackContext
  /** The PR-wide mechanical vs behavioral breakdown, loaded from data/structural.json. */
  structuralSummary?: StructuralBreakdown
}

export type VerdictStatus = (typeof VERDICT_STATUSES)[number]

export interface ReviewVerdict {
  status: VerdictStatus
  /** One or two short plain sentences that name the smallest action, e.g. "Fix the two webhook guards, then ship." */
  title: string
}

/** How the owning team ships, read before any finding is kept. A finding that the deploy or audience model rules out is not a finding. */
export interface OwnerContext {
  /** How and when the change reaches users, e.g. "Night deploys, rolling across two servers". */
  deploy: string
  /** Who can reach it, e.g. "Behind the reversals flag, internal finance clients only". */
  audience: string
  /** Standing engineering rules, e.g. "No limits without a measured reason". */
  rules?: string[]
}

/** One real before and after, shown on the brief. A pure refactor shows the same output from base and head. */
export type BriefExample =
  | { kind: "specimen"; specimenId: string; scenarioId?: string }
  | { kind: "screens"; beforeScreenId: string; afterScreenId: string }
  | { kind: "receipts"; baseReceiptId: string; headReceiptId: string }

/** The landing page, in plain words for a reader with no context. No code symbols. */
export interface Brief {
  /** What the product or area does. */
  context: string
  /** What a user or operator saw before this change. */
  problem: string
  /** What they see now. */
  change: string
  example: BriefExample
}

/*
  The walkthrough: the change explained from first principles, right under
  the brief's first screen. Every string in it is rich text: `code` in
  backticks, and `[label](<ref>)` for an inline citation, where <ref> is
  `hunk:<id>[#<line>]`, `receipt:<id>`, `specimen:<id>`, `screen:<id>`,
  `projection:<id>` or `view:<tab>[/<id>]`.
*/

export type WalkthroughKind = (typeof WALKTHROUGH_KINDS)[number]

/** A Mermaid node id as the diagram's source writes it, e.g. "A" in `A[Client] --> B[API]`. */
export type DiagramNodeId = string

/** One block of a walkthrough section. */
export type WalkthroughBlock =
  /** A paragraph. */
  | { kind: "prose"; text: string }
  /** An everyday comparison for a concept, given where the concept first appears. */
  | { kind: "analogy"; title?: string; text: string }
  /** A definition or a "how it works" aside. */
  | { kind: "callout"; title: string; text: string }
  /** A data example from data-specimens.json. */
  | { kind: "specimen"; specimenId: string; scenarioId?: string; caption?: string }
  /** A concrete wire request, stored row or before and after, written inline. */
  | { kind: "payload"; title: string; view: SpecimenView; caption?: string }
  /** A comparison table. Every row has one cell per column. */
  | { kind: "table"; columns: string[]; rows: string[][]; caption?: string }
  /** A packet's own interactive component, registered in `defineReview({ visuals })` under `slot`. */
  | { kind: "visual"; slot: string; caption: string; /** The height in CSS pixels it settles at, reserved so the page does not jump while it mounts. */ heightHint?: number }
  /**
   * A Mermaid diagram (flowchart, sequence, state, class or ER) that pele draws inline. Each node `nodeLinks` names
   * opens what its ref cites, as an inline citation does; in walkthrough.json a ref is a string like "hunk:api#12".
   */
  | { kind: "diagram"; source: string; title?: string; caption?: string; nodeLinks?: Record<DiagramNodeId, ViewRef> }

export type TradeoffKind = (typeof TRADEOFF_KINDS)[number]

interface TradeoffBase {
  id: string
  title: string
  whatWeDid: string
  /** What standard practice does (a shortcut), why this choice is better (nonstandard-better), or what remains unknown (unverified). */
  standardOrWhy: string
  impact: string
  evidence?: ViewRef[]
}

/** A shortcut the PR takes, a nonstandard choice it defends, or an assumption nobody has verified, which names the check that would settle it. */
export type Tradeoff = TradeoffBase &
  (
    | { kind: "unverified"; /** The concrete next check. */ howToVerify: string }
    | { kind: Exclude<TradeoffKind, "unverified">; /** A check that would confirm it, if there is one. */ howToVerify?: string }
  )

export type ModelCheckKind = (typeof MODEL_CHECK_KINDS)[number]

export interface ModelCheckChoice {
  id: string
  label: string
  /** Exactly one choice of a check is correct. */
  correct?: boolean
  /** Why this answer is right or wrong, shown when it is picked. */
  feedback?: string
}

/** A skippable "check your model" card after a walkthrough section: predict an outcome, spot a flaw, or argue the other side. */
export interface ModelCheck {
  id: string
  kind: ModelCheckKind
  title?: string
  /** A concrete scenario and question, in two or three sentences. */
  prompt: string
  choices?: ModelCheckChoice[]
  /** What actually happens, and why. */
  reveal: string
  evidence?: ViewRef[]
}

interface WalkthroughSectionBase {
  id: string
  title: string
  /** One or two plain sentences that orient the reader. */
  lead?: string
  blocks?: WalkthroughBlock[]
  /** Model checks shown after the section's blocks. */
  checks?: ModelCheck[]
}

/** One section of the walkthrough. Only a tradeoffs section holds tradeoffs, and it must hold one. */
export type WalkthroughSection = WalkthroughSectionBase &
  ({ kind: Exclude<WalkthroughKind, "tradeoffs">; tradeoffs?: never } | { kind: "tradeoffs"; tradeoffs: Tradeoff[] })

/** One mental-model pillar of the PR, for the "Quiz me on this PR" export. */
export interface ConceptPillar {
  id: string
  name: string
  summary: string
  /** The walkthrough section that teaches it. */
  sectionId?: string
}

/** A packet's interactive component that a walkthrough `visual` block renders inline. */
export interface VisualSlot<Component = unknown> {
  id: string
  component: Component
}

export type FindingSeverity = (typeof FINDING_SEVERITIES)[number]
export type Recommendation = (typeof RECOMMENDATIONS)[number]
export type CiConclusion = (typeof CI_CONCLUSIONS)[number]
export type EnforceStatus = (typeof ENFORCE_STATUSES)[number]

/** What `projections enforce` said about the head's structural rules, as `lighttable extract --enforce` read it. */
export interface ProjectionEnforce {
  status: EnforceStatus
  rulesChecked?: number
  violations?: number
  summary?: string
}

/**
 * A githubnext/projections comparison of base and head, stripped by
 * `lighttable extract` into `projections/<id>.json`. Every field is what the
 * file says; `lighttable verify` recomputes each one from it.
 */
export interface ProjectionProof {
  kind: "projection"
  /** The stored comparison's id; its file is `projections/<id>.json`. */
  id: string
  /** The Projections projection it came from, e.g. "prisma-schema". */
  projectionId: string
  /** The extraction schema, e.g. "database/v0". */
  schema: string
  /** The comparator, e.g. "default". */
  comparator: string
  file: string
  /** sha256 of the stored file, hex. */
  sha256: string
  /** The projections release that wrote it, e.g. "0.4.0". */
  toolchain?: string
  counts?: { added: number; removed: number; modified: number; breaking?: number }
  enforce?: ProjectionEnforce
}

/** What shows a finding is true. Only `executed` ran anything; a static witness may only say what the code says; a projection is what Projections extracted. */
export type Proof =
  | { kind: "executed"; receiptId: string }
  | { kind: "static-witness"; anchor: CodeAnchor; quote: string }
  | { kind: "ci-check"; name: string; url: string; conclusion: CiConclusion; headSha: string }
  | { kind: "doc-citation"; url: string; quote: string; title?: string }
  | ProjectionProof

/** A deeper view a finding points at. Every view a packet holds needs at least one of these, or the brief's example. */
export type ViewRef = (
  | { kind: "hunk"; id: string; line?: number }
  | { kind: "specimen"; id: string }
  | { kind: "screen"; id: string }
  | { kind: "receipt"; id: string }
  | { kind: "view"; view: ArchitectureTab; id?: string }
  /** A stored comparison, `projections/<id>.json`. */
  | { kind: "projection"; id: string }
) & {
  /** The link's text, over the one the kit derives. */
  label?: string
}

/** Who a blocker hurts, how, and how often, each in one sentence. */
export interface FindingImpact {
  whoIsHurt: string
  how: string
  likelihood: string
}

interface FindingBase {
  /** A stable slug; reviewed marks and notes key on it. */
  id: string
  /** Plain words, no code symbols, at most 90 characters. */
  title: string
  /** What is true, in the present tense. Symbols are fine here. */
  claim: string
  /** What to change. */
  ask?: string
  /** The strongest argument against the finding that the skeptic pass tried, and why it did not hold. */
  disproveNote?: string
  proof: Proof
  see?: ViewRef[]
}

/**
 * A finding, by what its severity requires: a blocker states who it hurts and passes the production-engineer check,
 * and is fixed now; a concern says what to do about it and why; a confirmed finding holds, so it asks for nothing.
 */
export type Finding = FindingBase &
  (
    | {
        severity: "blocker"
        impact: FindingImpact
        /** Why a careful engineer shipping to production would change the code for this. */
        productionEngineerCheck: string
        recommendation: "fix-now"
        /** One line: why fix it now. */
        reason: string
      }
    | {
        severity: "concern"
        recommendation: Recommendation
        /** One line: why that recommendation. */
        reason: string
        impact?: never
        productionEngineerCheck?: never
      }
    | { severity: "confirmed"; recommendation?: never; reason?: never; impact?: never; productionEngineerCheck?: never }
  )

/** One command run by `lighttable prove` against an export of the pinned base or head. */
export interface Receipt {
  id: string
  /** What the run shows, in plain words, displayed instead of the command, e.g. "Two refunds of one order". */
  label?: string
  command: string
  /** What ran before the command to prepare the export, e.g. a dependency install. Not part of the log. */
  setup?: string
  /** Snapshots of the local files copied into the export, `receipts/probes/<id>-<name>`, so the receipt reruns without them. */
  probeFiles?: string[]
  /** Each snapshot's SHA-256, in probeFiles order, so verify catches a probe swapped after the run. Receipts from before 0.4 have none. */
  probeSha256?: string[]
  exitCode: number
  /** The full SHA it ran at: meta.base or meta.head. */
  sha: string
  /** Verbatim lines from the log, shown on the finding. */
  excerpt: string
  /** The packet-relative log file, `receipts/<id>.log`. */
  log: string
  logSha256: string
  durationMs: number
}

/** One row of the file accounting table: every changed file lands in exactly one area. */
export interface SubsystemEntry {
  id: string
  label: string
  /** One sentence: what changed here. */
  summary: string
  fileCount: number
  additions: number
  deletions: number
  /** Mechanical or boilerplate files a reader can skip. */
  skim?: boolean
  /** Mechanical vs behavioral lines from @plannotator/sem-jiff. */
  structuralBreakdown?: StructuralBreakdown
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
  /** The projection proof id `lighttable extract --write-map` mapped this graph from. */
  sourceProjection?: string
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
  /** Screenshot URLs keyed by `assetFile` name. A loaded review's come from the packet's screens/ folder. */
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
  provenance?: string
  anchors?: CodeAnchor[]
  scenarios: SpecimenScenario[]
  takeaways?: SpecimenTakeaway[]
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
  /** Where the code lives. Its start line numbers an excerpt. */
  anchor: CodeAnchor
  /** highlight.js language name. Inferred from the anchor's file extension when absent. */
  language?: string
  annotations?: CodeAnnotation[]
  /** Structural diff tags, e.g. ["moved"] or ["extracted", "edited"], loaded from data/structural.json. */
  structuralTags?: StructuralTag[]
  /** Line-range structural tags rendered inline without shifting row height, clamped from data/structural.json. */
  structuralSpans?: CodeStructuralSpan[]
}

/** A hunk is either a verbatim excerpt (`code`) or a unified diff (`diff`, starting at an `@@` header). */
export type CodeHunk = CodeHunkBase & ({ code: string; diff?: never } | { diff: string; code?: never })

/* The structural file tree */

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
  /** Structural tags for this file or directory, loaded from data/structural.json by path. */
  structuralTags?: StructuralTag[]
  /** Mechanical vs behavioral lines for this subtree or file, loaded from data/structural.json by path. */
  structuralBreakdown?: StructuralBreakdown
  /** False when the file's language has no sem-jiff grammar and fell back to a plain diff. Loaded from data/structural.json. */
  semJiffSupported?: boolean
  children: FileTreeNode[]
}

/* Database schema: tables and foreign keys before and after, and the migrations between them */

export type RiskRating = (typeof RISK_RATINGS)[number]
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
  /** The projection proof id `lighttable extract --write-db` mapped these tables from. */
  sourceProjection?: string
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

export type ArchitectureTab = (typeof ARCHITECTURE_TABS)[number]

/** How the kit names and colors a file tree entry's `kind` string. */
export interface KindStyle {
  label: string
  tone?: ToneName
}

/** A page inside a review, as qa and the router spell it: empty for the brief. */
export type PacketRoute =
  | ""
  | `finding/${string}`
  | "architecture"
  | `architecture/${ArchitectureTab}`
  | `architecture/${ArchitectureTab}/${string}`
  | "journeys"
  | `journeys/${string}/${string}`

/**
 * A packet's own interactive state for `lighttable qa` to capture,
 * e.g. a playground after two steps. Runs after the page settles.
 */
export interface QaState {
  id: string
  /** The page inside this review, e.g. `"finding/<id>"` or `"architecture/database"`. */
  route: PacketRoute
  steps?: ({ click: string } | { scrollTo: string } | { fill: string; value: string })[]
  /** A selector that must match once the steps ran. */
  expect?: string
}

/**
 * What a packet says: its data/*.json files as fromDataPack parses them, plus what its index.tsx adds. The fields
 * lighttable fills from the packet's folder are not here, so a packet cannot set one that loading would overwrite.
 */
export interface AuthoredReview<Component = unknown> {
  meta: ReviewMeta
  ownerContext?: OwnerContext
  brief: Brief
  /** The change explained, section by section, under the brief's first screen. */
  walkthrough?: WalkthroughSection[]
  /** Three to eight pillars of the PR's mental model, for "Quiz me on this PR". */
  conceptMap?: ConceptPillar[]
  findings: Finding[]
  /** Facts about what this review did not test, e.g. "Migrations were not run on a real database." */
  unchecked?: string[]
  /** Earlier review rounds and superseded approaches, in one short note. */
  history?: string
  subsystems: SubsystemEntry[]
  receipts?: Receipt[]
  architecture?: ArchitectureGraph
  fileTree?: FileTreeNode
  /** Adds the Architecture page's "Database & schema" tab. */
  databaseSchema?: DatabaseSchemaDiff
  /** The journeys, screens and transitions. Their screenshots come from the packet's screens/ folder. */
  journeys?: Omit<JourneyGraph, "assets">
  specimens?: DataSpecimenItem[]
  hunks?: CodeHunk[]
  /** Interactive components the walkthrough renders inline, by slot id. */
  visuals?: VisualSlot<Component>[]
  /** Names and colors for this PR's own file tree `kind` strings, over the kit's defaults. */
  kinds?: Record<string, KindStyle>
  /** Optional HTTP endpoint URL to POST exported reviewer feedback JSON to. */
  feedbackEndpoint?: string
  qaStates?: QaState[]
}

/** A review as the app renders it: what the packet authored, plus what lighttable reads from the packet's folder. */
export interface LoadedReview<Component = unknown> extends Omit<AuthoredReview<Component>, "journeys"> {
  /** The packet's folder name in the reviews dir. */
  id: string
  /** The journeys, with each screenshot's URL keyed by its `assetFile` name, from the packet's screens/ folder. */
  journeys?: JourneyGraph
  /** Log URLs keyed by receipt id, from the packet's receipts/ folder. */
  receiptLogs: Record<string, string>
  /** Loaders of each probe snapshot's text, keyed by its packet path, from the packet's receipts/probes/ folder. */
  probeSources: Record<string, () => Promise<string>>
  /** Stripped comparison URLs keyed by projection proof id, from the packet's projections/ folder. */
  projectionFiles: Record<string, string>
}
