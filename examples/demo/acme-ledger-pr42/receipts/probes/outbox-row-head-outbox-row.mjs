import { createApp } from './src/app.js';
import { seedLedgerStore } from './src/storage/seed.js';
// A webhook send that never returns stands in for the process dying after the reversal commits.
const app = createApp({ webhookTransport: () => new Promise(() => {}) });
seedLedgerStore(app.store);
app.reversalService.reverseEntry({ clientId: 'cli_treasury_01', entryId: 'je_1004', idempotencyKey: 'idem-rev-je1004-01', reasonCode: 'duplicate_posting' });
await new Promise((resolve) => setTimeout(resolve, 50));
const [event] = app.store.listOutboxEvents().filter((e) => e.eventType === 'journal.entry.reversed');
console.log(`outbox row: ${event.eventType} for ${event.aggregateId}, status ${event.status}`);
const flushed = await app.outboxDispatcher.flushPending();
const [reversal] = app.store.listReversals();
const ours = flushed.events.find((e) => e.aggregateId === reversal.id);
console.log(`outbox flush marked that row ${ours.status}; ${reversal.id} webhook is still ${reversal.webhookStatus}`);
process.exit(0);
