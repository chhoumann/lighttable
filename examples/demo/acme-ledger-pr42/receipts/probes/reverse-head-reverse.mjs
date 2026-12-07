import { createApp } from './src/app.js';
import { seedLedgerStore } from './src/storage/seed.js';
const app = createApp({ webhookTransport: async () => ({ ok: true, status: 200 }) });
seedLedgerStore(app.store);
const show = (id) => { const e = app.store.findEntryById(id); console.log(`${id} ${e.reference} ${e.lifecycleState}`); for (const l of e.lines) console.log(`  line ${l.lineNo} ${l.direction} ${l.accountId} ${(l.amountCents / 100).toFixed(2)}`); };
console.log('before'); show('je_1004');
const r = await app.reversalService.reverseEntry({ clientId: 'cli_treasury_01', entryId: 'je_1004', idempotencyKey: 'idem-rev-je1004-01', reasonCode: 'duplicate_posting' });
console.log('after'); show('je_1004'); show(r.reversalEntry.id);
