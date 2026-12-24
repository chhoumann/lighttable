import type {
  ANNOTATION_KINDS,
  ARCHITECTURE_TABS,
  CHANGE_STATUSES,
  CODEPATH_STEP_KINDS,
  CI_CONCLUSIONS,
  DECISION_KINDS,
  ENFORCE_STATUSES,
  ERD_CARDINALITIES,
  LINE_SIDES,
  MEDIA_KINDS,
  MIGRATION_OPERATION_KINDS,
  MODEL_CHECK_KINDS,
  RISK_RATINGS,
  ROLLBACK_DOORS,
  SCHEMA_BLOCK_MODES,
  STRUCTURAL_TAGS,
  TABLE_ROW_CHANGES,
  TONES,
  TRANSITION_KINDS,
} from "./vocab.js"
import type { FeedbackTransport } from "./feedback.js"

/*
  The review data model. Field names follow a packet's data/*.json files
  (reviews/<slug>/data/), and src/schema/packet.ts parses exactly these
  shapes; test/types/parity.ts fails the typecheck when the two drift.
  A review is a change brief a reader with no context can judge from, the
  concepts they need first, a walkthrough that teaches the change, and the
  decisions it made. Maps, screens, data examples, traces and visuals exist
  only as views something cites, and `lighttable verify` fails one that
  nothing cites.
*/

/** `"<sha>:<path>:<start>-<end>"`, e.g. `"a1b2c3d4e:src/server/routes.ts:13-54"`. */
export type CodeAnchor = string

export type ChangeStatus = (typeof CHANGE_STATUSES)[number]

/** The five status colors every kit part shares. */
export type ToneName = (typeof TONES)[number]

export type MediaKind = (typeof MEDIA_KINDS)[number]

/** Structural diff tag produced by @plannotator/sem-jiff. */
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

/** Where this PR sits in a stack of dependent PRs. */
export interface StackContext {
  stackName?: string
  /** 1-based position of this PR in the stack. */
  position: number
  total: number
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
  /** Links the PR number in the review's header. */
  pullRequestUrl?: string
  stackContext?: StackContext
  /** The PR-wide mechanical vs behavioral breakdown, loaded from data/structural.json. */
  structuralSummary?: StructuralBreakdown
}

/**
 * One real before and after, shown on the brief. A pure refactor shows the same output from base and head. A story
 * tells one concrete case in plain words, for a change whose real data or output would mean nothing to a reader who
 * has not met the concepts yet, e.g. a backend change with no screens.
 */
export type BriefExample =
  | {
      kind: "story"
      title?: string
      /** Introduce one concrete case in a sentence. Let it add to the brief without repeating it. */
      setup: string
      /** What happened to them before the change. */
      before: string
      /** What happens to them now. */
      after: string
      /** The code, runs, data or trace that show the story is real. */
      evidence?: ViewRef[]
    }
  | { kind: "specimen"; specimenId: string; scenarioId?: string }
  | { kind: "screens"; beforeScreenId: string; afterScreenId: string }
  | { kind: "receipts"; baseReceiptId: string; headReceiptId: string }

/** Give a newcomer the change and the call in plain words, without code symbols. Aim for one sentence per field. */
export interface Brief {
  /** What the product does, then which part changes. Use two sentences if needed. */
  touches: string
  /** What was broken or missing for users. */
  before: string
  /** What users can do now. */
  after: string
  example: BriefExample
  /** The call the reader needs to make. */
  judgment: string
}

/*
  Rich text. Every prose string of the walkthrough, primers, decisions and
  open questions may hold `code` in backticks and `[label](<ref>)` for an
  inline citation, where <ref> is `hunk:<id>[#<line>]`, `receipt:<id>`,
  `specimen:<id>`, `screen:<id>`, `projection:<id>`, `trace:<id>`,
  `primer:<id>`, `decision:<id>` or `view:<tab>[/<id>]`.
*/

export type ArchitectureTab = (typeof ARCHITECTURE_TABS)[number]

/** Something a citation opens: a page (a map, a screen), a card on the brief, or the evidence drawer. */
export type ViewRef = (
  | { kind: "hunk"; id: string; line?: number }
  | { kind: "specimen"; id: string }
  | { kind: "screen"; id: string }
  | { kind: "receipt"; id: string }
  | { kind: "view"; view: ArchitectureTab; id?: string }
  /** A stored comparison, `projections/<id>.json`. */
  | { kind: "projection"; id: string }
  /** A verified excerpt of a working trace, `traces/<id>.<ext>`. */
  | { kind: "trace"; id: string }
  | { kind: "primer"; id: string }
  | { kind: "decision"; id: string }
) & {
  /** The link's text, over the one the kit derives. */
  label?: string
}

export type ModelCheckKind = (typeof MODEL_CHECK_KINDS)[number]

export interface ModelCheckChoice {
  id: string
  label: string
  /** Exactly one choice of a check is correct. */
  correct?: boolean
  /** Why this answer is right or wrong, shown when it is picked. */
  feedback?: string
}

/** A skippable "check your model" card: predict an outcome, spot a flaw, or argue the other side. */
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

/** A short story that makes a concept concrete: who is involved, then what happens, step by step. */
export interface PrimerScenario {
  setup: string
  steps: string[]
}

/** Teach one key concept as a crisp zero-context TLDR right before How it works. Give one concrete case as a scenario or example, without retelling it. */
export interface ConceptPrimer {
  id: string
  title: string
  /** The concept in one plain sentence. */
  summary: string
  /** How it works, in one short paragraph. */
  explanation: string
  scenario?: PrimerScenario
  example?: SpecimenView
  /** Why this matters to the call, in one sentence. */
  whyItMatters: string
  evidence?: ViewRef[]
  checks?: ModelCheck[]
}

export type DecisionKind = (typeof DECISION_KINDS)[number]

/** One way a judgment call could go, side by side with the others, for the reviewer to pick. */
export interface DecisionOption {
  id: string
  label: string
  /** One sentence on what distinguishes this option. */
  summary: string
  /** The option the author would pick. At most one per decision. */
  recommended?: boolean
  pros?: string[]
  cons?: string[]
  /** A screenshot or recording of the option, a file in the packet's screens/ folder. */
  media?: { src: string; alt: string; mediaKind?: MediaKind }
  /** A specimen that shows the option's data. */
  specimenId?: string
}

/** Ground the choice in evidence. Give each field one sentence and a distinct job. */
export interface DecisionItem {
  id: string
  title: string
  kind: DecisionKind
  /** Frame the tradeoff without restating the choice. */
  summary: string
  /** The situation that forced the choice. */
  scenario?: string
  /** What the change does. */
  choice: string
  /** Other paths, only when there are no options. */
  alternatives?: string[]
  /** Advice for the reader. Omit when an option is marked recommended. */
  recommendation?: string
  why: string
  impact?: string
  /** At least one ref: the code, a run, or a trace excerpt that shows the choice. */
  evidence: ViewRef[]
  checks?: ModelCheck[]
  /** The ways a judgment call could go, for the reviewer to pick between. */
  options?: DecisionOption[]
}

/**
 * A small excerpt of a working trace (an agent session, a chat log, a design discussion), stored verbatim as
 * `traces/<id>.<ext>` by `lighttable trace`. lighttable never parses its format; it pins the file by digest and
 * checks that `excerpt` appears in it.
 */
export interface TraceExcerpt {
  id: string
  title: string
  /** Where it came from, in words, e.g. "Implementation session log". */
  sourceLabel?: string
  /** When the excerpt was written, as an ISO 8601 timestamp. */
  timestamp?: string
  /** The packet-relative file, `traces/<id>.<ext>`. */
  file: string
  sha256: string
  /** Verbatim text from the file, highlighted when the excerpt opens. */
  excerpt: string
}

export type SchemaBlockMode = (typeof SCHEMA_BLOCK_MODES)[number]

/** A Mermaid node id as the diagram's source writes it, e.g. "A" in `A[Client] --> B[API]`. */
export type DiagramNodeId = string

export type LineSide = (typeof LINE_SIDES)[number]

/** File lines `start` through `end`, inclusive, of one hunk. A diff counts on the new side unless `side` says old; an excerpt names no side. */
export interface CodeRange {
  start: number
  end: number
  side?: LineSide
}

export type CodepathStepKind = (typeof CODEPATH_STEP_KINDS)[number]

/** One stop of a codepath: what the reader sees or the system recorded, beside the lines that produce it. */
export type CodepathStep = {
  /** A slug, unique in its block. */
  id: string
  label: string
  hunkId: string
  /** The lines to show and mark; the whole hunk when absent. */
  lineRange?: CodeRange
} & (
  /** A screen or recording from journey-graph.json; a recording's steps may each mark a moment, from 0 ms up. */
  | { kind: "screen"; screenId: string; atMs?: number; receiptId?: string }
  /** One scenario of a data specimen, and the run that recorded it. */
  | { kind: "payload"; specimenId: string; scenarioId: string; receiptId: string }
)

/** A UI journey or a backend sequence, stepped or scrubbed, with each step's code beside it. */
export interface CodepathBlock {
  kind: "codepath"
  title: string
  steps: CodepathStep[]
}

/** One block of a walkthrough section. */
export type WalkthroughBlock =
  /** A paragraph. */
  | { kind: "prose"; text: string }
  /** A definition or a "how it works" aside. */
  | { kind: "callout"; title: string; text: string }
  /** A data example from data-specimens.json. */
  | { kind: "specimen"; specimenId: string; scenarioId?: string; caption?: string }
  /** A concrete wire request, stored row or before and after, written inline. */
  | { kind: "payload"; title: string; view: SpecimenView; caption?: string }
  /** A comparison table. Every row has one cell per column. */
  | { kind: "table"; columns: string[]; rows: string[][]; caption?: string }
  /** A packet's own interactive component, registered in `definePacket({ visuals })` under `slot`. */
  | { kind: "visual"; slot: string; caption: string; /** The height in CSS pixels it settles at, reserved so the page does not jump while it mounts. */ heightHint?: number }
  /**
   * A Mermaid diagram (flowchart, sequence, state, class or ER) that pele draws inline. Each node `nodeLinks` names
   * opens what its ref cites, as an inline citation does; in walkthrough.json a ref is a string like "hunk:api#12".
   */
  | {
      kind: "diagram"
      source: string
      title?: string
      caption?: string
      nodeLinks?: Record<DiagramNodeId, ViewRef>
      /** Nodes that open their own changes, line by line: the diff hunks behind each, in reading order. A node is in nodeLinks or here, not both. */
      nodeHunks?: Record<DiagramNodeId, string[]>
    }
  /** The system map from architecture-diff.json, inline. `focus` names the nodes to keep lit, and `flow` the trace flow it opens at its first step. */
  | { kind: "system-map"; title?: string; caption?: string; focus?: string[]; flow?: string; height?: number }
  /** The database schema from database-schema.json, inline. `focus` names the tables, relations or migrations to keep lit. */
  | { kind: "schema"; title?: string; caption?: string; focus?: string[]; mode?: SchemaBlockMode; height?: number }
  /** One journey from journey-graph.json, inline, opened at `screenId` when given. */
  | { kind: "journey"; title?: string; caption?: string; journeyId: string; screenId?: string; height?: number }
  /** A screen from journey-graph.json, or an image or recording in screens/ named by `src`. */
  | { kind: "media"; title?: string; caption?: string; screenId?: string; src?: string; alt: string; mediaKind?: MediaKind }
  | CodepathBlock

/** Show one part of the mechanism. Add only what earlier sections and the visuals leave unexplained. */
export interface WalkthroughSection {
  id: string
  title: string
  /** Orient the reader in one sentence. */
  lead?: string
  blocks: WalkthroughBlock[]
  /** Model checks shown after the section's blocks. */
  checks?: ModelCheck[]
}

/** A packet's interactive component that a walkthrough `visual` block renders inline. */
export interface VisualSlot<Component = unknown> {
  id: string
  component: Component
}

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

/** What shows a claim is true. Only `executed` ran anything; a static witness may only say what the code says; a projection is what Projections extracted. */
export type Proof =
  | { kind: "executed"; receiptId: string }
  | { kind: "static-witness"; anchor: CodeAnchor; quote: string }
  | { kind: "ci-check"; name: string; url: string; conclusion: CiConclusion; headSha: string }
  | { kind: "doc-citation"; url: string; quote: string; title?: string }
  | ProjectionProof

/** Raise one unsettled point without repeating a decision. */
export interface OpenQuestion {
  /** A stable slug. */
  id: string
  /** Plain words, no code symbols, at most 90 characters. */
  title: string
  /** State the relevant fact in one sentence. Symbols are fine here. */
  summary: string
  /** Ask what the reader should decide or check, once. */
  question?: string
  proof?: Proof
  see?: ViewRef[]
}

/** One command run by `lighttable prove` against an export of the pinned base or head. */
export interface Receipt {
  id: string
  /** What the run shows, in plain words, displayed instead of the command, e.g. "Two refunds of one order". */
  label?: string
  command: string
  /** What ran before the command to prepare the export, e.g. a dependency install. Not part of the log. */
  setup?: string
  /** Each --env the run passed, as given: `NAME=value` for a value set on the command line, `NAME` alone for one taken from the caller's shell, whose value is never kept. */
  env?: string[]
  /** Snapshots of the local files copied into the export, `receipts/probes/<id>-<name>`, so the receipt reruns without them. */
  probeFiles?: string[]
  /** Each snapshot's SHA-256, in probeFiles order, so verify catches a probe swapped after the run. */
  probeSha256?: string[]
  exitCode: number
  /** The full SHA it ran at: meta.base or meta.head. */
  sha: string
  /** Verbatim lines from the log, shown where the run is cited. */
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

/** What a module is responsible for, in words the reader keeps while following a flow through it. */
export interface ModuleFacts {
  /** The responsibility it owns. */
  owns?: string
  /** What stays true about it. */
  invariants?: string[]
  /** The exported types and functions a reader should know first. */
  keyTypes?: string[]
}

export interface ArchitectureNode extends ModuleFacts {
  /** Exact source paths when the node claims code dependencies. */
  files?: string[]
  id: string
  label: string
  subtitle?: string
  layer: string
  status: ChangeStatus
  fileCount?: number
  additions?: number
  deletions?: number
  /** Lines of code in the module at head (at base for a removed one). Sizes its sparkbar against the largest module. */
  loc?: number
  /**
   * `true` folds the node into the Foundation Bar under the map, `false`
   * keeps it on the map. Unset, a node folds when it depends only on folded
   * nodes and at least three modules, and a third of the others, depend on it.
   */
  foundation?: boolean
  beforeSummary?: string | null
  afterSummary?: string | null
  anchors?: CodeAnchor[]
  /** The diff hunks a click on the node opens, line by line, in reading order. */
  hunkIds?: string[]
  position?: { x: number; y: number }
}

/** The source depends on the target. */
export interface ArchitectureEdge {
  id: string
  source: string
  target: string
  label: string
  status: ChangeStatus
  /** Why the source depends on the target, in one sentence. */
  why?: string
  /** What crosses from source to target. */
  dataFlow?: string
  /** The exact symbols the source uses from the target. */
  symbols?: string[]
  /** How many of the source's files use the target. */
  fileCount?: number
  beforeNote?: string | null
  afterNote?: string | null
  specimenId?: string
}

/** One stop of a trace flow. */
export interface TraceFlowStep {
  nodeId: string
  /** The node the step comes from, which must have an edge to `nodeId`. Without it, the step lights the edge from the step before when there is one, and needs none. */
  fromNodeId?: string
  label: string
  /** What the step hands on. */
  data?: string
}

/**
 * An ordered walk through the system map, such as one request from start to finish. All its nodes and edges exist
 * together after the change or before it, and it opens in that picture: After when both hold it.
 */
export interface PacketTraceFlow {
  /** A lowercase slug, unique among the flows. */
  id: string
  title: string
  summary?: string
  /** Two or more. */
  steps: TraceFlowStep[]
}

export interface ArchitectureGraph {
  /** Claimed dependents in the pinned change set, including tests. */
  blastRadius?: { file: string; hop: number }[]
  layers: ArchitectureLayer[]
  nodes: ArchitectureNode[]
  edges: ArchitectureEdge[]
  /** Walks a reader steps through on the map. */
  flows?: PacketTraceFlow[]
  layout?: { nodeWidth: number; nodeHeight: number }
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
  caption: string
  /** An image (png, jpg, webp, avif, gif, svg) or a short recording (mp4, webm) in the packet's screens/ folder. */
  assetFile: string
  /** Inferred from assetFile's extension when absent. */
  mediaKind?: MediaKind
  /** sha256 of the file in screens/, hex. `lighttable verify` fails when the file does not match. */
  assetSha256?: string
  asset2xFile?: string | null
  asset2xSha256?: string
  provenance?: string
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
  /** The last line the note covers, inclusive, when it covers more than one. */
  endLine?: number
  /** A diff's side, when the line number counts on the old side, as a replacement's removed line does. */
  side?: LineSide
  kind: AnnotationKind
  /** Why the lines are as they are, in one or two plain sentences. */
  text: string
  /** The trace excerpt where the reason was said. */
  traceId?: string
  /** The run that shows it. */
  receiptId?: string
  /** The decision that weighed it. */
  decisionId?: string
}

export interface CodeStructuralSpan {
  /** 1-based inclusive start line (new side, or old side for removed lines). */
  startLine: number
  /** 1-based inclusive end line (defaults to startLine). */
  endLine?: number
  tag: StructuralTag
  detail?: string
}

export interface CodeHunkBase {
  id: string
  title: string
  /** Where the code lives. Its start line numbers an excerpt. */
  anchor: CodeAnchor
  /** highlight.js language name. Inferred from the anchor's file extension when absent. */
  language?: string
  annotations?: CodeAnnotation[]
}

/** A hunk as a packet writes it: either a verbatim excerpt (`code`) or a unified diff (`diff`, starting at an `@@` header). */
export type AuthoredCodeHunk = CodeHunkBase & ({ code: string; diff?: never } | { diff: string; code?: never })

/** A hunk as the app renders it, with its structure derived from data/structural.json. */
export type CodeHunk = AuthoredCodeHunk & {
  /** Structural diff tags, e.g. ["moved"] or ["extracted", "edited"]. */
  structuralTags?: StructuralTag[]
  /** Line-range structural tags rendered inline without shifting row height, clamped from the file's spans. */
  structuralSpans?: CodeStructuralSpan[]
}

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
    beforeRow?: Record<string, Json>
    afterRow?: Record<string, Json>
  }
  rollback: { door: RollbackDoor; note: string }
  /** The migration's own source, opened by "Inspect". */
  hunkId?: string
  anchors?: CodeAnchor[]
}

/* The review */

/** How the kit names and colors a file tree entry's `kind` string. */
export interface KindStyle {
  label: string
  tone?: ToneName
}

/** A page inside a review, as qa and the router spell it: empty for the brief. */
export type PacketRoute =
  | ""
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
  /** The page inside this review, e.g. `""` for the brief or `"architecture/database"`. */
  route: PacketRoute
  steps?: ({ click: string } | { scrollTo: string } | { fill: string; value: string })[]
  /** A selector that must match once the steps ran. */
  expect?: string
}

/**
 * What a packet says: its data/*.json files as lighttable parses them, plus what its index.tsx adds. The fields
 * lighttable fills from the packet's folder are not here, so a packet cannot set one that loading would overwrite.
 */
export interface AuthoredReview<Component = unknown> {
  meta: ReviewMeta
  brief: Brief
  /** Facts about what this review did not test, e.g. "Migrations were not run on a real database." */
  unchecked?: string[]
  subsystems: SubsystemEntry[]
  hunks?: CodeHunk[]
  openQuestions?: OpenQuestion[]
  primers?: ConceptPrimer[]
  decisions?: DecisionItem[]
  /** The change explained, section by section, outside in. */
  walkthrough?: WalkthroughSection[]
  receipts?: Receipt[]
  traces?: TraceExcerpt[]
  architecture?: ArchitectureGraph
  fileTree?: FileTreeNode
  /** Adds the Architecture page's "Database & schema" tab. */
  databaseSchema?: DatabaseSchemaDiff
  /** The journeys, screens and transitions. Their screenshots and recordings come from the packet's screens/ folder. */
  journeys?: Omit<JourneyGraph, "assets">
  specimens?: DataSpecimenItem[]
  /** Interactive components the walkthrough renders inline, by slot id. */
  visuals?: VisualSlot<Component>[]
  /** Names and colors for this PR's own file tree `kind` strings, over the kit's defaults. */
  kinds?: Record<string, KindStyle>
  qaStates?: QaState[]
  /** Where reviewer feedback goes when no host injects one. */
  feedbackTransport?: FeedbackTransport
}

/** A review as the app renders it: what the packet authored, plus what lighttable reads from the packet's folder. */
export interface LoadedReview<Component = unknown> extends Omit<AuthoredReview<Component>, "journeys"> {
  /** The packet's folder name in the reviews dir. */
  id: string
  /** The journeys, with each screen's URL keyed by its `assetFile` name, from the packet's screens/ folder. */
  journeys?: JourneyGraph
  /** Every file in the packet's screens/ folder by name, so a walkthrough `media` block can show one no journey lists. */
  screenFiles: Record<string, string>
  /** The width and height in px of each PNG in screens/, by file name, so a page reserves its place before it loads. */
  screenSizes?: Record<string, [width: number, height: number]>
  /** Log URLs keyed by receipt id, from the packet's receipts/ folder. */
  receiptLogs: Record<string, string>
  /** Loaders of each probe snapshot's text, keyed by its packet path, from the packet's receipts/probes/ folder. */
  probeSources: Record<string, () => Promise<string>>
  /** Stripped comparison URLs keyed by projection proof id, from the packet's projections/ folder. */
  projectionFiles: Record<string, string>
  /** Trace excerpt URLs keyed by packet path, `traces/<file>`, from the packet's traces/ folder. */
  traceFiles: Record<string, string>
}
