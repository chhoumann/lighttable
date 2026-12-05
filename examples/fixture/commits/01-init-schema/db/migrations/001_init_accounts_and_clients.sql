-- 001_init_accounts_and_clients.sql
-- Base identity table for service callers and the chart of accounts.

CREATE TABLE api_clients (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  role TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'active',
  webhook_url TEXT,
  created_at TEXT NOT NULL,
  CONSTRAINT chk_api_clients_role CHECK (role IN ('admin', 'operator', 'readonly')),
  CONSTRAINT chk_api_clients_status CHECK (status IN ('active', 'disabled'))
);

CREATE TABLE accounts (
  id TEXT PRIMARY KEY,
  code TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  account_type TEXT NOT NULL,
  currency TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'active',
  created_at TEXT NOT NULL,
  CONSTRAINT chk_accounts_type CHECK (
    account_type IN ('asset', 'liability', 'equity', 'revenue', 'expense')
  ),
  CONSTRAINT chk_accounts_currency CHECK (LENGTH(currency) = 3),
  CONSTRAINT chk_accounts_status CHECK (status IN ('active', 'frozen', 'closed'))
);

CREATE INDEX idx_accounts_type_status ON accounts (account_type, status);
