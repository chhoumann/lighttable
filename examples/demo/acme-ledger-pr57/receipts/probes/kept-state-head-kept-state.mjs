import { createAccountRepo } from './src/storage/repositories/accountRepo.js';
import { createEventLogRepo } from './src/storage/repositories/eventLogRepo.js';
import { createJournalRepo } from './src/storage/repositories/journalRepo.js';
import { seedLedgerStore } from './src/storage/seed.js';

// The ctx that src/storage/unitOfWork.js builds, copied line for line, so the real repositories run against it.
let seq = 1000;
let state = { clients: new Map(), accounts: new Map(), accountCodeIndex: new Map(), entries: new Map(), entryRefIndex: new Map(), linesByEntry: new Map(), outbox: [], auditLogs: [] };
const ctx = {
  now: () => '2026-10-07T12:00:00.000Z',
  getState: () => state,
  nextId: (prefix) => {
    seq += 1;
    return `${prefix}_${seq}`;
  },
  transaction(fn) {
    const snapshot = structuredClone(state);
    const savedSeq = seq;
    try {
      return fn(store);
    } catch (err) {
      state = snapshot;
      seq = savedSeq;
      throw err;
    }
  },
};
const events = createEventLogRepo(ctx);
const journals = createJournalRepo(ctx, events);
const store = { transaction: ctx.transaction, ...createAccountRepo(ctx), ...journals, ...events };
seedLedgerStore(store);

// One more journal repository that keeps the state object it was created with, instead of asking ctx each call.
const kept = state;
const keptJournals = createJournalRepo({ ...ctx, getState: () => kept }, events);

const count = (repo) => repo.listEntries({ limit: 1000 }).length;
const before = { live: count(journals), kept: count(keptJournals) };
try {
  ctx.transaction(() => {
    keptJournals.postJournalEntry({ reference: 'ROLLBACK-1', description: 'Rollback probe', currency: 'USD', createdByClientId: 'cli_treasury_01', lines: [{ accountId: 'acct_1010', direction: 'debit', amountCents: 100 }, { accountId: 'acct_1020', direction: 'credit', amountCents: 100 }] });
    throw new Error('fail after the write');
  });
} catch (err) {
  console.log(`transaction threw: ${err.message}`);
}
console.log(`repository that asks ctx each call: ${count(journals) - before.live} new entries after the rollback`);
console.log(`repository that kept its state object: ${count(keptJournals) - before.kept} new entry after the rollback`);
