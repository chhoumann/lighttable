import { createApp } from './src/app.js';
import { seedLedgerStore } from './src/storage/seed.js';
const app = createApp({ webhookTransport: async () => ({ ok: true, status: 200 }) });
seedLedgerStore(app.store);
app.store.setAccountStatus('acct_1020', 'closed');
try { await app.reversalService.reverseEntry({ clientId: 'cli_treasury_01', entryId: 'je_1004', idempotencyKey: 'idem-rev-je1004-01', reasonCode: 'duplicate_posting' }); console.log('reversed'); } catch (err) { console.log(`${err.code}: ${err.message}`); }
console.log(`je_1004 is still ${app.store.findEntryById('je_1004').lifecycleState}`);
