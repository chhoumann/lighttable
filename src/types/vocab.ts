/*
  The closed vocabularies of the review data model. The app's types derive
  from these lists, and `lighttable verify` compiles this same file in to
  check packet JSON, so it must stay free of imports and runtime code.
*/

export const PROOF_KINDS = ["executed", "static-witness", "ci-check", "doc-citation", "projection"] as const
export const CI_CONCLUSIONS = ["success", "failure"] as const
export const ENFORCE_STATUSES = ["pass", "fail"] as const
export const VIEW_REF_KINDS = ["hunk", "specimen", "screen", "receipt", "view", "projection", "trace", "primer", "decision"] as const
export const ARCHITECTURE_TABS = ["system", "file-tree", "database"] as const
export const BRIEF_EXAMPLE_KINDS = ["story", "specimen", "screens", "receipts"] as const
export const CHANGE_STATUSES = ["unchanged", "modified", "added", "removed"] as const
export const TRANSITION_KINDS = ["next", "branch", "error", "recovery", "exit"] as const
export const ANNOTATION_KINDS = ["contract", "security", "invariant", "boundary", "risk", "note"] as const
export const RISK_RATINGS = ["low", "medium", "high"] as const
export const SPECIMEN_VIEW_KINDS = ["compare", "http", "table", "json"] as const
export const TABLE_ROW_CHANGES = ["inserted", "updated", "removed", "unchanged"] as const
export const TONES = ["good", "warn", "bad", "info", "unchanged"] as const
export const ERD_CARDINALITIES = ["1:1", "1:N", "N:1", "N:M"] as const
export const MIGRATION_OPERATION_KINDS = [
  "create-table",
  "alter-table",
  "add-column",
  "drop-column",
  "add-index",
  "alter-fk",
  "create-trigger",
  "backfill-data",
  "other",
] as const
export const ROLLBACK_DOORS = ["two-way", "partial", "one-way"] as const
export const STRUCTURAL_TAGS = ["moved", "renamed", "extracted", "inlined", "reformatted", "edited"] as const
/** A screen or walkthrough media file: a still image or a short recording. */
export const MEDIA_KINDS = ["image", "video"] as const

/** A choice the implementation made: one a human should weigh, or a safe routine call listed for completeness. */
export const DECISION_KINDS = ["judgment", "routine"] as const
export const WALKTHROUGH_BLOCK_KINDS = ["prose", "callout", "specimen", "payload", "table", "visual", "diagram", "system-map", "schema", "journey", "media", "codepath"] as const
/** What a codepath step shows beside its code: a screen or recording from journey-graph.json, or one recorded payload. */
export const CODEPATH_STEP_KINDS = ["screen", "payload"] as const
/** Which side of a diff a line number counts on. */
export const LINE_SIDES = ["old", "new"] as const
/** What an inline schema block shows: the diagram, the migrations, or both. */
export const SCHEMA_BLOCK_MODES = ["erd", "migrations", "both"] as const
export const MODEL_CHECK_KINDS = ["predict", "spot-flaw", "devils-advocate"] as const

/* lighttable map */

/** How one file references another: an import or `require()`, a lazy `import()`, a `new Worker()` or `new SharedWorker()` on its URL, an `export ... from`, or a type import (`import type`, `export type`, an `import('...')` type) that never runs. */
export const IMPORT_KINDS = ["static", "dynamic", "worker", "reexport", "type"] as const
/** A coupling hotspot's reading: a stable shared module, a god-module candidate, or only many lines. */
export const MODULE_ROLES = ["foundation", "god-module", "coupled"] as const
/** The projections a map can draw: concepts an enrichment file defines, or the folder modules lighttable groups by itself. */
export const MAP_VIEWS = ["conceptual", "folders"] as const
