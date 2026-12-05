-- 002_journal_entries_and_lines.sql
-- Append-only double-entry journal header and line items.

CREATE TABLE journal_entries (
  id TEXT PRIMARY KEY,
  reference TEXT NOT NULL UNIQUE,
  description TEXT NOT NULL,
  currency TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'posted',
  posted_at TEXT NOT NULL,
  created_by_client_id TEXT NOT NULL,
  CONSTRAINT chk_journal_entries_currency CHECK (LENGTH(currency) = 3),
  CONSTRAINT chk_journal_entries_status CHECK (status IN ('posted')),
  CONSTRAINT fk_journal_entries_client
    FOREIGN KEY (created_by_client_id) REFERENCES api_clients (id) ON DELETE RESTRICT
);

CREATE TABLE entry_lines (
  entry_id TEXT NOT NULL,
  line_no INTEGER NOT NULL,
  account_id TEXT NOT NULL,
  direction TEXT NOT NULL,
  amount_cents INTEGER NOT NULL,
  memo TEXT NOT NULL DEFAULT '',
  PRIMARY KEY (entry_id, line_no),
  CONSTRAINT chk_entry_lines_line_no CHECK (line_no > 0),
  CONSTRAINT chk_entry_lines_direction CHECK (direction IN ('debit', 'credit')),
  CONSTRAINT chk_entry_lines_amount CHECK (amount_cents > 0),
  CONSTRAINT fk_entry_lines_entry
    FOREIGN KEY (entry_id) REFERENCES journal_entries (id) ON DELETE CASCADE,
  CONSTRAINT fk_entry_lines_account
    FOREIGN KEY (account_id) REFERENCES accounts (id) ON DELETE RESTRICT
);

CREATE INDEX idx_entry_lines_account_entry ON entry_lines (account_id, entry_id);
CREATE INDEX idx_journal_entries_posted_at ON journal_entries (posted_at DESC);
