import { validateBalancedLines, validateCurrency } from '../../core/bookkeeping.js';
import { LedgerError } from '../../core/errors.js';

export function createJournalRepo(ctx, eventLogRepo) {
  function postJournalEntry(input) {
    const state = ctx.getState();
    const client = state.clients.get(input.createdByClientId);
    if (!client || client.status !== 'active') {
      throw new LedgerError('UNKNOWN_CLIENT', `Active API client ${input.createdByClientId} not found`);
    }
    if (typeof input.reference !== 'string' || input.reference.trim().length < 2) {
      throw new LedgerError('INVALID_REFERENCE', 'Entry reference is required');
    }
    const reference = input.reference.trim();
    if (state.entryRefIndex.has(reference)) {
      throw new LedgerError('DUPLICATE_REFERENCE', `Entry reference ${reference} already exists`);
    }
    if (typeof input.description !== 'string' || input.description.trim().length === 0) {
      throw new LedgerError('INVALID_DESCRIPTION', 'Entry description is required');
    }
    const currency = validateCurrency(input.currency);
    const { lines, totalCents } = validateBalancedLines(input.lines);

    for (const line of lines) {
      const account = state.accounts.get(line.accountId);
      if (!account) {
        throw new LedgerError('ACCOUNT_NOT_FOUND', `Account ${line.accountId} does not exist`);
      }
      if (account.currency !== currency) {
        throw new LedgerError(
          'CURRENCY_MISMATCH',
          `Account ${account.code} currency ${account.currency} does not match entry ${currency}`
        );
      }
      if (account.status !== 'active') {
        throw new LedgerError(
          'ACCOUNT_INACTIVE',
          `Account ${account.code} is ${account.status} and cannot accept postings`
        );
      }
    }

    return ctx.transaction(() => {
      const txState = ctx.getState();
      const id = input.id ?? ctx.nextId('je');
      const entry = {
        id,
        reference,
        description: input.description.trim(),
        currency,
        status: 'posted',
        postedAt: input.postedAt ?? ctx.now(),
        createdByClientId: client.id,
      };
      const persistedLines = lines.map((line) => ({
        entryId: id,
        lineNo: line.lineNo,
        accountId: line.accountId,
        direction: line.direction,
        amountCents: line.amountCents,
        memo: line.memo,
      }));
      txState.entries.set(id, entry);
      txState.entryRefIndex.set(reference, id);
      txState.linesByEntry.set(id, persistedLines);

      const outboxEvent = eventLogRepo.enqueueOutboxEvent({
        eventType: 'journal.entry.posted',
        aggregateType: 'journal_entry',
        aggregateId: id,
        payload: {
          entryId: id,
          reference,
          currency,
          totalCents,
          lineCount: persistedLines.length,
        },
        createdAt: entry.postedAt,
      });

      return {
        entry: structuredClone(entry),
        lines: structuredClone(persistedLines),
        outboxEvent,
      };
    });
  }

  function findEntryById(id) {
    const state = ctx.getState();
    const entry = state.entries.get(id);
    if (!entry) return null;
    return {
      ...structuredClone(entry),
      lines: structuredClone(state.linesByEntry.get(id) ?? []),
    };
  }

  function listEntries(filters = {}) {
    const state = ctx.getState();
    const limit = filters.limit ?? 50;
    const entries = Array.from(state.entries.values())
      .sort((a, b) => b.postedAt.localeCompare(a.postedAt) || b.id.localeCompare(a.id))
      .slice(0, limit);
    return entries.map((entry) => ({
      ...structuredClone(entry),
      lines: structuredClone(state.linesByEntry.get(entry.id) ?? []),
    }));
  }

  function listAllLines() {
    const all = [];
    for (const lines of ctx.getState().linesByEntry.values()) {
      for (const line of lines) all.push(structuredClone(line));
    }
    return all;
  }

  return {
    postJournalEntry,
    findEntryById,
    listEntries,
    listAllLines,
  };
}
