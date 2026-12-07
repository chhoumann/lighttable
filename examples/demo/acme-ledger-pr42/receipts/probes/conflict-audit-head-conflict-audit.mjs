import { createApp } from './src/app.js';
import { seedLedgerStore } from './src/storage/seed.js';
const app = createApp({ webhookTransport: async () => ({ ok: true, status: 200 }) });
seedLedgerStore(app.store);
const call = { clientId: 'cli_treasury_01', entryId: 'je_1004', idempotencyKey: 'idem-rev-je1004-01', reasonCode: 'duplicate_posting' };
await app.reversalService.reverseEntry(call);
const before = app.store.listAuditLogs().length;
try { await app.reversalService.reverseEntry({ ...call, reasonCode: 'wrong_account' }); } catch (err) { console.log(`same key, different reason: ${err.code}`); }
console.log(`audit rows added by the rejected request: ${app.store.listAuditLogs().length - before}`);
