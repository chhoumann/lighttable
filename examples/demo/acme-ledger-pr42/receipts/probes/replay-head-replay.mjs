import { createApp } from './src/app.js';
import { seedLedgerStore } from './src/storage/seed.js';
let sent = 0;
const app = createApp({ webhookTransport: async () => { sent++; return { ok: true, status: 200 }; } });
seedLedgerStore(app.store);
const call = { clientId: 'cli_treasury_01', entryId: 'je_1004', idempotencyKey: 'idem-rev-je1004-01', reasonCode: 'duplicate_posting' };
const first = await app.reversalService.reverseEntry(call);
const again = await app.reversalService.reverseEntry(call);
console.log(`first: ${first.reversal.id} replayed=${first.replayed}; second: ${again.reversal.id} replayed=${again.replayed}; webhooks sent: ${sent}; reversal entries: ${app.store.listEntries().filter((e) => e.lifecycleState === 'reversal').length}`);
