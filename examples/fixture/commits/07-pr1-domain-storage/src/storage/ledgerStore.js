import {
  ACCOUNT_STATUSES,
  ENTRY_LIFECYCLE_STATES,
  LedgerError,
  validateAccountInput,
  validateBalancedLines,
  validateCurrency,
} from '../domain/ledger.js';
import { WEBHOOK_STATUSES } from '../domain/reversalRules.js';

function cloneState(state) {
  return structuredClone(state);
}

export function createLedgerStore(options = {}) {
  const now = options.now ?? (() => new Date().toISOString());
  let seq = 1000;
  const nextId = (prefix) => {
    seq += 1;
    return `${prefix}_${seq}`;
  };

  let state = {
    clients: new Map(),
    accounts: new Map(),
    accountCodeIndex: new Map(),
    entries: new Map(),
    entryRefIndex: new Map(),
    linesByEntry: new Map(),
    reversals: new Map(),
    reversalByOriginal: new Map(),
    reversalByClientKey: new Map(),
    outbox: [],
    auditLogs: [],
  };

  function transaction(fn) {
    const snapshot = cloneState(state);
    const savedSeq = seq;
    try {
      return fn(store);
    } catch (err) {
      state = snapshot;
      seq = savedSeq;
      throw err;
    }
  }

  function insertClient(client) {
    if (state.clients.has(client.id)) {
      throw new LedgerError('DUPLICATE_CLIENT', `Client ${client.id} already exists`);
    }
    const record = {
      id: client.id,
      name: client.name,
      role: client.role,
      status: client.status ?? 'active',
      webhookUrl: client.webhookUrl ?? null,
      createdAt: client.createdAt ?? now(),
    };
    state.clients.set(record.id, record);
    return structuredClone(record);
  }

  function findClientById(id) {
    const client = state.clients.get(id);
    return client ? structuredClone(client) : null;
  }

  function listClients() {
    return Array.from(state.clients.values(), (c) => structuredClone(c));
  }

  function createAccount(input) {
    const validated = validateAccountInput(input);
    if (state.accountCodeIndex.has(validated.code)) {
      throw new LedgerError('DUPLICATE_ACCOUNT_CODE', `Account code ${validated.code} already exists`);
    }
    const id = input.id ?? nextId('acct');
    if (state.accounts.has(id)) {
      throw new LedgerError('DUPLICATE_ACCOUNT_ID', `Account ${id} already exists`);
    }
    const record = {
      id,
      code: validated.code,
      name: validated.name,
      accountType: validated.accountType,
      currency: validated.currency,
      status: validated.status,
      createdAt: input.createdAt ?? now(),
    };
    state.accounts.set(id, record);
    state.accountCodeIndex.set(record.code, id);
    return structuredClone(record);
  }

  function setAccountStatus(id, status) {
    const account = state.accounts.get(id);
    if (!account) throw new LedgerError('ACCOUNT_NOT_FOUND', `Account ${id} does not exist`);
    if (!ACCOUNT_STATUSES.includes(status)) throw new LedgerError('INVALID_ACCOUNT_STATUS', `Unsupported status: ${status}`);
    account.status = status;
    return structuredClone(account);
  }

  function findAccountById(id) {
    const account = state.accounts.get(id);
    return account ? structuredClone(account) : null;
  }

  function listAccounts() {
    return Array.from(state.accounts.values())
      .sort((a, b) => a.code.localeCompare(b.code))
      .map((a) => structuredClone(a));
  }

  function postJournalEntry(input) {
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
    const lifecycleState = input.lifecycleState ?? 'posted';
    if (!ENTRY_LIFECYCLE_STATES.includes(lifecycleState)) {
      throw new LedgerError('INVALID_LIFECYCLE_STATE', `Unsupported lifecycleState: ${lifecycleState}`);
    }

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

    return transaction(() => {
      const id = input.id ?? nextId('je');
      const entry = {
        id,
        reference,
        description: input.description.trim(),
        currency,
        lifecycleState,
        reversedByEntryId: null,
        postedAt: input.postedAt ?? now(),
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
      state.entries.set(id, entry);
      state.entryRefIndex.set(reference, id);
      state.linesByEntry.set(id, persistedLines);

      const outboxEvent = input.skipOutbox
        ? null
        : enqueueOutboxEvent({
            eventType: 'journal.entry.posted',
            aggregateType: 'journal_entry',
            aggregateId: id,
            payload: { entryId: id, reference, currency, totalCents, lineCount: persistedLines.length },
            createdAt: entry.postedAt,
          });

      return {
        entry: structuredClone(entry),
        lines: structuredClone(persistedLines),
        outboxEvent,
      };
    });
  }

  function markEntryReversed(originalEntryId, reversalEntryId) {
    const entry = state.entries.get(originalEntryId);
    if (!entry) throw new LedgerError('ENTRY_NOT_FOUND', `Entry ${originalEntryId} does not exist`);
    entry.lifecycleState = 'reversed';
    entry.reversedByEntryId = reversalEntryId;
    return structuredClone(entry);
  }

  function findEntryById(id) {
    const entry = state.entries.get(id);
    if (!entry) return null;
    return {
      ...structuredClone(entry),
      lines: structuredClone(state.linesByEntry.get(id) ?? []),
    };
  }

  function listEntries(filters = {}) {
    const limit = filters.limit ?? 50;
    let items = Array.from(state.entries.values());
    if (filters.lifecycleState) items = items.filter((e) => e.lifecycleState === filters.lifecycleState);
    const entries = items
      .sort((a, b) => b.postedAt.localeCompare(a.postedAt) || b.id.localeCompare(a.id))
      .slice(0, limit);
    return entries.map((entry) => ({
      ...structuredClone(entry),
      lines: structuredClone(state.linesByEntry.get(entry.id) ?? []),
    }));
  }

  function listAllLines() {
    const all = [];
    for (const lines of state.linesByEntry.values()) {
      for (const line of lines) all.push(structuredClone(line));
    }
    return all;
  }

  function findReversalByClientKey(clientId, idempotencyKey) {
    const revId = state.reversalByClientKey.get(`${clientId}::${idempotencyKey}`);
    return revId ? structuredClone(state.reversals.get(revId)) : null;
  }

  function findReversalById(id) {
    const rev = state.reversals.get(id);
    return rev ? structuredClone(rev) : null;
  }

  function createReversalRecord(input) {
    if (state.reversalByOriginal.has(input.originalEntryId)) {
      throw new LedgerError('ALREADY_REVERSED', `Entry ${input.originalEntryId} is already reversed`);
    }
    const compositeKey = `${input.requestedByClientId}::${input.idempotencyKey}`;
    if (state.reversalByClientKey.has(compositeKey)) {
      throw new LedgerError('IDEMPOTENCY_CONFLICT', 'Idempotency key already bound to another request');
    }
    const id = input.id ?? nextId('rev');
    const record = {
      id,
      originalEntryId: input.originalEntryId,
      reversalEntryId: input.reversalEntryId,
      idempotencyKey: input.idempotencyKey,
      reasonCode: input.reasonCode,
      reasonNote: input.reasonNote ?? '',
      requestedByClientId: input.requestedByClientId,
      requestFingerprint: input.requestFingerprint,
      webhookStatus: input.webhookStatus ?? 'pending',
      createdAt: input.createdAt ?? now(),
    };
    state.reversals.set(id, record);
    state.reversalByOriginal.set(record.originalEntryId, id);
    state.reversalByClientKey.set(compositeKey, id);
    return structuredClone(record);
  }

  function updateReversalWebhookStatus(id, webhookStatus) {
    const record = state.reversals.get(id);
    if (!record) throw new LedgerError('REVERSAL_NOT_FOUND', `Reversal ${id} was not found`);
    if (!WEBHOOK_STATUSES.includes(webhookStatus)) {
      throw new LedgerError('INVALID_WEBHOOK_STATUS', `Unsupported webhook status: ${webhookStatus}`);
    }
    record.webhookStatus = webhookStatus;
    return structuredClone(record);
  }

  function listReversals(filters = {}) {
    let items = Array.from(state.reversals.values());
    if (filters.clientId) items = items.filter((r) => r.requestedByClientId === filters.clientId);
    if (filters.webhookStatus) items = items.filter((r) => r.webhookStatus === filters.webhookStatus);
    return items.sort((a, b) => b.createdAt.localeCompare(a.createdAt) || b.id.localeCompare(a.id)).map((r) => structuredClone(r));
  }

  function listDeferredReversals(limit = 50) {
    return Array.from(state.reversals.values())
      .filter((r) => r.webhookStatus === 'deferred')
      .sort((a, b) => a.createdAt.localeCompare(b.createdAt) || a.id.localeCompare(b.id))
      .slice(0, limit)
      .map((r) => structuredClone(r));
  }

  function enqueueOutboxEvent(input) {
    const event = {
      id: input.id ?? nextId('evt'),
      eventType: input.eventType,
      aggregateType: input.aggregateType,
      aggregateId: input.aggregateId,
      payload: structuredClone(input.payload),
      status: input.status ?? 'pending',
      createdAt: input.createdAt ?? now(),
      publishedAt: input.publishedAt ?? null,
    };
    state.outbox.push(event);
    return structuredClone(event);
  }

  function listOutboxEvents(filters = {}) {
    let items = state.outbox;
    if (filters.status) {
      items = items.filter((evt) => evt.status === filters.status);
    }
    return items
      .slice()
      .sort((a, b) => a.createdAt.localeCompare(b.createdAt) || a.id.localeCompare(b.id))
      .map((evt) => structuredClone(evt));
  }

  function updateOutboxStatus(id, status, publishedAt = null) {
    const found = state.outbox.find((evt) => evt.id === id);
    if (!found) {
      throw new LedgerError('OUTBOX_NOT_FOUND', `Outbox event ${id} not found`);
    }
    found.status = status;
    found.publishedAt = publishedAt;
    return structuredClone(found);
  }

  function appendAuditLog(input) {
    if (input.actorClientId !== null && input.actorClientId !== undefined) {
      if (!state.clients.has(input.actorClientId)) {
        throw new LedgerError('UNKNOWN_CLIENT', `Audit actor ${input.actorClientId} not found`);
      }
    }
    const record = {
      id: input.id ?? nextId('aud'),
      actorClientId: input.actorClientId ?? null,
      action: input.action,
      resourceType: input.resourceType,
      resourceId: input.resourceId,
      metadata: structuredClone(input.metadata ?? {}),
      createdAt: input.createdAt ?? now(),
    };
    state.auditLogs.push(record);
    return structuredClone(record);
  }

  function listAuditLogs(filters = {}) {
    let items = state.auditLogs;
    if (filters.resourceType) {
      items = items.filter((item) => item.resourceType === filters.resourceType);
    }
    if (filters.resourceId) {
      items = items.filter((item) => item.resourceId === filters.resourceId);
    }
    return items
      .slice()
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt) || b.id.localeCompare(a.id))
      .map((item) => structuredClone(item));
  }

  const store = {
    transaction,
    insertClient,
    findClientById,
    listClients,
    createAccount,
    setAccountStatus,
    findAccountById,
    listAccounts,
    postJournalEntry,
    markEntryReversed,
    findEntryById,
    listEntries,
    listAllLines,
    findReversalByClientKey,
    findReversalById,
    createReversalRecord,
    updateReversalWebhookStatus,
    listReversals,
    listDeferredReversals,
    enqueueOutboxEvent,
    listOutboxEvents,
    updateOutboxStatus,
    appendAuditLog,
    listAuditLogs,
  };

  return store;
}
