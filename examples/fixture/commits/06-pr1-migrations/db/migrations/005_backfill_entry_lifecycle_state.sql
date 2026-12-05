-- 005_backfill_entry_lifecycle_state.sql
-- Populates lifecycle_state on existing journal_entries rows prior to
-- enforcing NOT NULL and CHECK constraints in migration 006.

UPDATE journal_entries
SET lifecycle_state = CASE
  WHEN reversed_by_entry_id IS NOT NULL THEN 'reversed'
  ELSE 'posted'
END
WHERE lifecycle_state IS NULL;
