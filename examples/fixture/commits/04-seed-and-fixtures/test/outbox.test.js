import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { createAuditLog } from '../src/audit/auditLog.js';
import { createOutboxDispatcher } from '../src/outbox/dispatcher.js';
import { createLedgerStore } from '../src/storage/ledgerStore.js';
import { seedLedgerStore } from '../src/storage/seed.js';

describe('outbox and audit', () => {
  it('publishes all pending outbox events and stamps publishedAt', async () => {
    const store = createLedgerStore({ now: () => '2026-10-06T15:00:00.000Z' });
    seedLedgerStore(store);

    const delivered = [];
    const dispatcher = createOutboxDispatcher(store, {
      now: () => '2026-10-06T15:05:00.000Z',
      publish: async (evt) => {
        delivered.push(evt.aggregateId);
      },
    });

    const result = await dispatcher.flushPending();
    assert.equal(result.published, 5);
    assert.equal(result.failed, 0);
    assert.deepEqual(delivered, ['je_1001', 'je_1002', 'je_1003', 'je_1004', 'je_1005']);
    assert.equal(store.listOutboxEvents({ status: 'pending' }).length, 0);
    assert.equal(store.listOutboxEvents({ status: 'published' }).length, 5);
  });

  it('marks an outbox event as failed when publishing throws', async () => {
    const store = createLedgerStore();
    seedLedgerStore(store);

    const dispatcher = createOutboxDispatcher(store, {
      publish: async (evt) => {
        if (evt.aggregateId === 'je_1003') {
          throw new Error('broker unavailable');
        }
      },
    });

    const result = await dispatcher.flushPending();
    assert.equal(result.published, 4);
    assert.equal(result.failed, 1);
    assert.equal(store.listOutboxEvents({ status: 'failed' })[0].aggregateId, 'je_1003');
  });

  it('filters audit log entries by resource', () => {
    const store = createLedgerStore();
    seedLedgerStore(store);
    const audit = createAuditLog(store);

    const entryLogs = audit.list({ resourceType: 'journal_entry', resourceId: 'je_1004' });
    assert.equal(entryLogs.length, 1);
    assert.equal(entryLogs[0].action, 'entry.posted');
  });
});
