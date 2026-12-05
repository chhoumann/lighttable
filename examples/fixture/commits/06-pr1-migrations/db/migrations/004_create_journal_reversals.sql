-- 004_create_journal_reversals.sql
-- Introduces journal_reversals, links reversed entries, and tightens
-- entry_lines foreign-key deletion semantics to RESTRICT.

CREATE TABLE journal_reversals (
  id TEXT PRIMARY KEY,
  original_entry_id TEXT NOT NULL,
  reversal_entry_id TEXT NOT NULL,
  idempotency_key TEXT NOT NULL,
  reason_code TEXT NOT NULL,
  reason_note TEXT NOT NULL DEFAULT '',
  requested_by_client_id TEXT NOT NULL,
  request_fingerprint TEXT NOT NULL,
  webhook_status TEXT NOT NULL DEFAULT 'pending',
  created_at TEXT NOT NULL,
  CONSTRAINT uq_reversals_original_entry UNIQUE (original_entry_id),
  CONSTRAINT uq_reversals_reversal_entry UNIQUE (reversal_entry_id),
  CONSTRAINT uq_reversals_client_idempotency UNIQUE (requested_by_client_id, idempotency_key),
  CONSTRAINT chk_reversals_reason_code CHECK (
    reason_code IN (
      'duplicate_posting',
      'wrong_account',
      'customer_refund',
      'settlement_failed',
      'manual_adjustment'
    )
  ),
  CONSTRAINT chk_reversals_webhook_status CHECK (
    webhook_status IN ('pending', 'delivered', 'deferred', 'skipped')
  ),
  CONSTRAINT fk_reversals_original_entry
    FOREIGN KEY (original_entry_id) REFERENCES journal_entries (id) ON DELETE RESTRICT,
  CONSTRAINT fk_reversals_reversal_entry
    FOREIGN KEY (reversal_entry_id) REFERENCES journal_entries (id) ON DELETE RESTRICT,
  CONSTRAINT fk_reversals_client
    FOREIGN KEY (requested_by_client_id) REFERENCES api_clients (id) ON DELETE RESTRICT
);

ALTER TABLE journal_entries
  ADD COLUMN reversed_by_entry_id TEXT REFERENCES journal_entries (id) ON DELETE SET NULL;

ALTER TABLE journal_entries
  ADD COLUMN lifecycle_state TEXT;

ALTER TABLE entry_lines
  DROP CONSTRAINT fk_entry_lines_entry;

ALTER TABLE entry_lines
  ADD CONSTRAINT fk_entry_lines_entry
    FOREIGN KEY (entry_id) REFERENCES journal_entries (id) ON DELETE RESTRICT;
