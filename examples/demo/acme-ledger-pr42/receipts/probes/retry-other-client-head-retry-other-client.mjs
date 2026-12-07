import { createApp } from './src/app.js';
import { seedLedgerStore } from './src/storage/seed.js';
const sent = [];
const app = createApp({ webhookTransport: async (url) => { sent.push(url); return { ok: true, status: 200 }; } });
seedLedgerStore(app.store);
const first = await app.reversalService.reverseEntry({ clientId: 'cli_treasury_01', entryId: 'je_1004', idempotencyKey: 'idem-rev-je1004-01', reasonCode: 'duplicate_posting' });
console.log(`cli_treasury_01 reversed je_1004 as ${first.reversal.id}; webhook ${first.reversal.webhookStatus}`);
const retry = await app.reversalService.retryWebhook({ clientId: 'cli_admin_01', reversalId: first.reversal.id });
console.log(`cli_admin_01 retried ${first.reversal.id}: webhook ${retry.webhookDelivery.status}; deliveries to the owner: ${sent.length}`);
