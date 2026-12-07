import { createApp } from './src/app.js';
import { seedLedgerStore } from './src/storage/seed.js';
// A webhook send that never returns stands in for the process dying after the reversal commits.
const app = createApp({ webhookTransport: () => new Promise(() => {}) });
seedLedgerStore(app.store);
app.reversalService.reverseEntry({ clientId: 'cli_treasury_01', entryId: 'je_1004', idempotencyKey: 'idem-rev-je1004-01', reasonCode: 'duplicate_posting' });
await new Promise((resolve) => setTimeout(resolve, 50));
const [reversal] = app.store.listReversals();
console.log(`committed ${reversal.id} with webhook ${reversal.webhookStatus}`);
console.log(`the retry sweep picks up: ${JSON.stringify(app.store.listDeferredReversals().map((r) => r.id))}`);
process.exit(0);
