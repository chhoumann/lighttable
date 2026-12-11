/*
  The closed vocabularies of the review data model. The app's types derive
  from these lists, and `lighttable verify` compiles this same file in to
  check packet JSON, so it must stay free of imports and runtime code.
*/

export const VERDICT_STATUSES = ["APPROVE", "HOLD", "BLOCK"] as const
export const FINDING_SEVERITIES = ["blocker", "concern", "confirmed"] as const
export const RECOMMENDATIONS = ["fix-now", "known-limit", "drop"] as const
export const PROOF_KINDS = ["executed", "static-witness", "ci-check", "doc-citation", "projection"] as const
export const CI_CONCLUSIONS = ["success", "failure"] as const
export const ENFORCE_STATUSES = ["pass", "fail"] as const
export const VIEW_REF_KINDS = ["hunk", "specimen", "screen", "receipt", "view", "primer", "route", "projection"] as const
export const ARCHITECTURE_TABS = ["system", "ui-flow", "side-effects", "file-tree", "database"] as const
export const BRIEF_EXAMPLE_KINDS = ["specimen", "screens", "receipts"] as const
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
export const REVIEWER_NOTE_KINDS = [
  "code-line",
  "finding",
  "specimen",
  "architecture-node",
  "architecture-edge",
  "schema-table",
  "schema-relation",
  "schema-migration",
] as const

/** The walkthrough: ordered sections of narrative under the brief's first screen. */
export const WALKTHROUGH_KINDS = ["first-principles", "what-changed", "tradeoffs", "rollout", "custom"] as const
export const WALKTHROUGH_BLOCK_KINDS = ["prose", "analogy", "callout", "specimen", "payload", "table", "visual"] as const
export const TRADEOFF_KINDS = ["shortcut", "nonstandard-better", "unverified"] as const
export const MODEL_CHECK_KINDS = ["predict", "spot-flaw", "devils-advocate"] as const

export const CORE_PAGE_IDS = ["brief", "architecture", "journeys"] as const
/** First segments a review's own routes use, so an extra route id may not take one. */
export const RESERVED_ROUTE_IDS = [...CORE_PAGE_IDS, "finding", "primer"] as const
