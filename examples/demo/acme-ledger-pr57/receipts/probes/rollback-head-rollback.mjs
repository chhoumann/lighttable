import { createApp } from './src/app.js';
import { seedLedgerStore } from './src/storage/seed.js';
const app = createApp();
seedLedgerStore(app.store);
const before = app.store.listEntries().length;
try {
  app.store.transaction(() => {
    app.store.postJournalEntry({ reference: 'ROLLBACK-1', description: 'Rollback probe', currency: 'USD', createdByClientId: 'cli_treasury_01', lines: [{ accountId: 'acct_1010', direction: 'debit', amountCents: 100 }, { accountId: 'acct_1020', direction: 'credit', amountCents: 100 }] });
    console.log(`inside the transaction: ${app.store.listEntries().length - before} new entry`);
    throw new Error('fail after the write');
  });
} catch (err) {
  console.log(`transaction threw: ${err.message}`);
}
console.log(`after the rollback: ${app.store.listEntries().length - before} new entries`);
