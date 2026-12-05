import assert from 'node:assert/strict';
import path from 'node:path';
import { describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';
import { loadMigrations } from '../src/storage/migrations.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

describe('db/migrations', () => {
  it('loads all six forward migrations in strict sequential order', () => {
    const migrations = loadMigrations(path.join(ROOT, 'db', 'migrations'));
    assert.equal(migrations.length, 6);
    assert.deepEqual(
      migrations.map((m) => m.filename),
      [
        '001_init_accounts_and_clients.sql',
        '002_journal_entries_and_lines.sql',
        '003_outbox_and_audit.sql',
        '004_create_journal_reversals.sql',
        '005_backfill_entry_lifecycle_state.sql',
        '006_enforce_lifecycle_and_webhook_index.sql',
      ]
    );
  });

  it('defines reversal uniqueness and entry_lines RESTRICT rule in migration 004', () => {
    const migrations = loadMigrations(path.join(ROOT, 'db', 'migrations'));
    const m4 = migrations[3].sql;
    assert.match(m4, /UNIQUE \(original_entry_id\)/);
    assert.match(m4, /UNIQUE \(requested_by_client_id, idempotency_key\)/);
    assert.match(m4, /REFERENCES journal_entries \(id\) ON DELETE RESTRICT/);
  });

  it('backfills lifecycle_state before enforcing NOT NULL in migration 006', () => {
    const migrations = loadMigrations(path.join(ROOT, 'db', 'migrations'));
    assert.match(migrations[4].sql, /UPDATE journal_entries/);
    assert.match(migrations[5].sql, /SET NOT NULL/);
    assert.match(migrations[5].sql, /idx_journal_entries_lifecycle_posted/);
  });
});
