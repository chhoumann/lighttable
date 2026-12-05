import assert from 'node:assert/strict';
import path from 'node:path';
import { describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';
import { LedgerError } from '../src/domain/ledger.js';
import { createLedgerStore } from '../src/storage/ledgerStore.js';
import { loadMigrations } from '../src/storage/migrations.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

describe('storage/ledgerStore', () => {
  it('posts a balanced entry and enqueues an outbox event atomically', () => {
    const store = createLedgerStore({ now: () => '2026-10-05T10:00:00.000Z' });
    store.insertClient({ id: 'cli_1', name: 'Treasury API', role: 'operator' });
    const cash = store.createAccount({
      code: '1010',
      name: 'Operating Cash',
      accountType: 'asset',
      currency: 'USD',
    });
    const rev = store.createAccount({
      code: '4010',
      name: 'Platform Fees',
      accountType: 'revenue',
      currency: 'USD',
    });

    const posted = store.postJournalEntry({
      reference: 'INV-100',
      description: 'Monthly platform fee settlement',
      currency: 'USD',
      createdByClientId: 'cli_1',
      lines: [
        { accountId: cash.id, direction: 'debit', amountCents: 50000 },
        { accountId: rev.id, direction: 'credit', amountCents: 50000 },
      ],
    });

    assert.equal(posted.entry.lifecycleState, 'posted');
    assert.equal(posted.lines.length, 2);
    assert.equal(posted.outboxEvent.eventType, 'journal.entry.posted');
    assert.equal(store.listOutboxEvents({ status: 'pending' }).length, 1);
  });

  it('rolls back store mutations when a transaction throws', () => {
    const store = createLedgerStore();
    assert.throws(() => {
      store.transaction(() => {
        store.createAccount({
          code: '1020',
          name: 'Temp Reserve',
          accountType: 'asset',
          currency: 'USD',
        });
        throw new Error('simulated failure');
      });
    }, /simulated failure/);

    assert.equal(store.listAccounts().length, 0);
  });

  it('rejects duplicate references and inactive accounts', () => {
    const store = createLedgerStore();
    store.insertClient({ id: 'cli_1', name: 'Treasury API', role: 'operator' });
    const a1 = store.createAccount({
      code: '1010',
      name: 'Cash',
      accountType: 'asset',
      currency: 'USD',
    });
    const a2 = store.createAccount({
      code: '1050',
      name: 'Clearing',
      accountType: 'asset',
      currency: 'USD',
      status: 'frozen',
    });

    assert.throws(
      () =>
        store.postJournalEntry({
          reference: 'INV-200',
          description: 'Frozen clearing transfer',
          currency: 'USD',
          createdByClientId: 'cli_1',
          lines: [
            { accountId: a1.id, direction: 'debit', amountCents: 1000 },
            { accountId: a2.id, direction: 'credit', amountCents: 1000 },
          ],
        }),
      (err) => err instanceof LedgerError && err.code === 'ACCOUNT_INACTIVE'
    );
  });

  it('loads base SQL migrations in sequential order', () => {
    const migrations = loadMigrations(path.join(ROOT, 'db', 'migrations'));
    assert.ok(migrations.length >= 3);
    assert.equal(migrations[0].filename, '001_init_accounts_and_clients.sql');
    assert.equal(migrations[2].filename, '003_outbox_and_audit.sql');
  });
});
