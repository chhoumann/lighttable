import { validateAccountInput } from '../../core/bookkeeping.js';
import { LedgerError } from '../../core/errors.js';

export function createAccountRepo(ctx) {
  function insertClient(client) {
    const state = ctx.getState();
    if (state.clients.has(client.id)) {
      throw new LedgerError('DUPLICATE_CLIENT', `Client ${client.id} already exists`);
    }
    const record = {
      id: client.id,
      name: client.name,
      role: client.role,
      status: client.status ?? 'active',
      webhookUrl: client.webhookUrl ?? null,
      createdAt: client.createdAt ?? ctx.now(),
    };
    state.clients.set(record.id, record);
    return structuredClone(record);
  }

  function findClientById(id) {
    const client = ctx.getState().clients.get(id);
    return client ? structuredClone(client) : null;
  }

  function listClients() {
    return Array.from(ctx.getState().clients.values(), (c) => structuredClone(c));
  }

  function createAccount(input) {
    const state = ctx.getState();
    const validated = validateAccountInput(input);
    if (state.accountCodeIndex.has(validated.code)) {
      throw new LedgerError('DUPLICATE_ACCOUNT_CODE', `Account code ${validated.code} already exists`);
    }
    const id = input.id ?? ctx.nextId('acct');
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
      createdAt: input.createdAt ?? ctx.now(),
    };
    state.accounts.set(id, record);
    state.accountCodeIndex.set(record.code, id);
    return structuredClone(record);
  }

  function findAccountById(id) {
    const account = ctx.getState().accounts.get(id);
    return account ? structuredClone(account) : null;
  }

  function listAccounts() {
    return Array.from(ctx.getState().accounts.values())
      .sort((a, b) => a.code.localeCompare(b.code))
      .map((a) => structuredClone(a));
  }

  return {
    insertClient,
    findClientById,
    listClients,
    createAccount,
    findAccountById,
    listAccounts,
  };
}
