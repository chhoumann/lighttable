-- 006_enforce_lifecycle_and_webhook_index.sql
-- Enforces lifecycle_state invariants, adds query indexes, and removes
-- the superseded status column from journal_entries.

ALTER TABLE journal_entries
  ALTER COLUMN lifecycle_state SET DEFAULT 'posted',
  ALTER COLUMN lifecycle_state SET NOT NULL;

ALTER TABLE journal_entries
  ADD CONSTRAINT chk_journal_entries_lifecycle CHECK (
    lifecycle_state IN ('posted', 'reversed', 'reversal')
  );

ALTER TABLE journal_entries
  DROP CONSTRAINT chk_journal_entries_status;

ALTER TABLE journal_entries
  DROP COLUMN status;

CREATE INDEX idx_journal_entries_lifecycle_posted
  ON journal_entries (lifecycle_state, posted_at DESC);

CREATE INDEX idx_reversals_client_created
  ON journal_reversals (requested_by_client_id, created_at DESC);
