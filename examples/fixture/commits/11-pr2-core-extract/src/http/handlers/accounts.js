import { AUDIT_ACTIONS } from '../../audit/auditLog.js';
import { computeAccountBalanceCents } from '../../core/bookkeeping.js';
import { LedgerError } from '../../core/errors.js';
import { readJsonBody, sendJson } from '../json.js';
import { sendNotFound } from '../responseHelpers.js';

export function createAccountHandlers({ store, auditLog }) {
  function list(_req, res) {
    const accounts = store.listAccounts();
    const lines = store.listAllLines();
    const enriched = accounts.map((account) => ({
      ...account,
      balanceCents: computeAccountBalanceCents(account, lines),
    }));
    sendJson(res, 200, { accounts: enriched });
  }

  function getById(_req, res, { params }) {
    const account = store.findAccountById(params.id);
    if (!account) {
      sendNotFound(res, 'account', params.id);
      return;
    }
    const balanceCents = computeAccountBalanceCents(account, store.listAllLines());
    sendJson(res, 200, { account: { ...account, balanceCents } });
  }

  async function create(req, res) {
    const clientId = req.headers['x-client-id'];
    const client = clientId ? store.findClientById(String(clientId)) : null;
    if (!client || client.status !== 'active') {
      throw new LedgerError('UNKNOWN_CLIENT', 'Valid X-Client-Id header is required');
    }
    if (client.role === 'readonly') {
      throw new LedgerError('FORBIDDEN', 'Readonly clients cannot create accounts');
    }

    const body = await readJsonBody(req);
    const account = store.createAccount(body);
    auditLog.record({
      actorClientId: client.id,
      action: AUDIT_ACTIONS.ACCOUNT_CREATED,
      resourceType: 'account',
      resourceId: account.id,
      metadata: { code: account.code, accountType: account.accountType },
    });
    sendJson(res, 201, { account });
  }

  return { list, getById, create };
}
