import { createAccountRepo } from './repositories/accountRepo.js';
import { createEventLogRepo } from './repositories/eventLogRepo.js';
import { createJournalRepo } from './repositories/journalRepo.js';

export function createLedgerStore(options = {}) {
  const now = options.now ?? (() => new Date().toISOString());
  let seq = 1000;
  let state = {
    clients: new Map(),
    accounts: new Map(),
    accountCodeIndex: new Map(),
    entries: new Map(),
    entryRefIndex: new Map(),
    linesByEntry: new Map(),
    outbox: [],
    auditLogs: [],
  };

  let store;
  const ctx = {
    now,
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

  const accounts = createAccountRepo(ctx);
  const eventLogs = createEventLogRepo(ctx);
  const journals = createJournalRepo(ctx, eventLogs);

  store = {
    transaction: ctx.transaction,
    ...accounts,
    ...journals,
    ...eventLogs,
  };

  return store;
}
