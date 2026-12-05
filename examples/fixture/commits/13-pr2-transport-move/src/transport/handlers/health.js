import { computeTrialBalance } from '../../core/bookkeeping.js';
import { sendJson } from '../httpJson.js';

export function createHealthHandlers({ store }) {
  function healthz(_req, res) {
    sendJson(res, 200, {
      ok: true,
      service: 'acme-ledger',
      accounts: store.listAccounts().length,
      entries: store.listEntries({ limit: 1000 }).length,
    });
  }

  function trialBalance(_req, res) {
    const accounts = store.listAccounts();
    const lines = store.listAllLines();
    sendJson(res, 200, computeTrialBalance(accounts, lines));
  }

  return { healthz, trialBalance };
}
