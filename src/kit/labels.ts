import type { ChangeStatus, MigrationOperationKind, ModelCheckKind, RiskRating, RollbackDoor, ToneName, TransitionKind } from "../types/review"

/*
  The words the kit gives each closed vocabulary. The page and
  `lighttable reader-text` both read them from here, so a cold reader audits
  the words the page shows.
*/

export const STATUS_LABEL: Record<ChangeStatus, string> = {
  added: "Added",
  modified: "Modified",
  unchanged: "Unchanged",
  removed: "Removed",
}

export const CHECK_LABEL: Record<ModelCheckKind, string> = {
  predict: "Predict",
  "spot-flaw": "Spot the flaw",
  "devils-advocate": "Devil's advocate",
}

export const TRANSITION_LABEL: Record<TransitionKind, string> = {
  next: "Next",
  branch: "Branch",
  error: "Refusal",
  recovery: "Recovery",
  exit: "Leaves",
}

export const OPERATION_LABEL: Record<MigrationOperationKind, string> = {
  "create-table": "Create table",
  "alter-table": "Alter table",
  "add-column": "Add column",
  "drop-column": "Drop column",
  "add-index": "Add index",
  "alter-fk": "Alter foreign key",
  "create-trigger": "Create trigger",
  "backfill-data": "Backfill",
  other: "Other",
}

export const RISK: Record<RiskRating, { tone: ToneName; label: string }> = {
  low: { tone: "good", label: "Low risk" },
  medium: { tone: "warn", label: "Medium risk" },
  high: { tone: "bad", label: "High risk" },
}

export const DOOR: Record<RollbackDoor, { tone: ToneName; label: string }> = {
  "two-way": { tone: "good", label: "Two-way" },
  partial: { tone: "warn", label: "Partial" },
  "one-way": { tone: "bad", label: "One-way" },
}
