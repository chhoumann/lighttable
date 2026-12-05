-- 003_outbox_and_audit.sql
-- Transactional event outbox and compliance audit log.

CREATE TABLE outbox_events (
  id TEXT PRIMARY KEY,
  event_type TEXT NOT NULL,
  aggregate_type TEXT NOT NULL,
  aggregate_id TEXT NOT NULL,
  payload_json TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending',
  created_at TEXT NOT NULL,
  published_at TEXT,
  CONSTRAINT chk_outbox_status CHECK (status IN ('pending', 'published', 'failed'))
);

CREATE INDEX idx_outbox_status_created ON outbox_events (status, created_at ASC);

CREATE TABLE audit_logs (
  id TEXT PRIMARY KEY,
  actor_client_id TEXT,
  action TEXT NOT NULL,
  resource_type TEXT NOT NULL,
  resource_id TEXT NOT NULL,
  metadata_json TEXT NOT NULL,
  created_at TEXT NOT NULL,
  CONSTRAINT fk_audit_logs_actor
    FOREIGN KEY (actor_client_id) REFERENCES api_clients (id) ON DELETE SET NULL
);

CREATE INDEX idx_audit_resource ON audit_logs (resource_type, resource_id, created_at DESC);
