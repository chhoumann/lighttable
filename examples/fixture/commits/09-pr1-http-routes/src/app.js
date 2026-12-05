import { createAuditLog } from './audit/auditLog.js';
import { LedgerError } from './domain/ledger.js';
import { createAccountHandlers } from './http/handlers/accounts.js';
import { createEntryHandlers } from './http/handlers/entries.js';
import { createHealthHandlers } from './http/handlers/health.js';
import { createOutboxHandlers } from './http/handlers/outbox.js';
import { createReversalHandlers } from './http/handlers/reversals.js';
import { sendJson } from './http/json.js';
import { sendDomainError } from './http/responseHelpers.js';
import { createRouter } from './http/router.js';
import { createOutboxDispatcher } from './outbox/dispatcher.js';
import { createReversalService } from './services/reversalService.js';
import { createLedgerStore } from './storage/ledgerStore.js';
import { createWebhookDispatcher } from './webhooks/webhookDispatcher.js';

export function createApp(options = {}) {
  const store = options.store ?? createLedgerStore({ now: options.now });
  const auditLog = createAuditLog(store);
  const outboxDispatcher = createOutboxDispatcher(store, {
    publish: options.publishEvent,
    now: options.now,
  });
  const webhookDispatcher = createWebhookDispatcher({
    transport: options.webhookTransport,
    signingKey: options.webhookSigningKey,
    now: options.now,
  });
  const reversalService = createReversalService({
    store,
    auditLog,
    webhookDispatcher,
  });

  const router = createRouter();
  const health = createHealthHandlers({ store });
  const accounts = createAccountHandlers({ store, auditLog });
  const entries = createEntryHandlers({ store, auditLog });
  const outbox = createOutboxHandlers({ store, auditLog });
  const reversals = createReversalHandlers({ store, reversalService });

  router.get('/healthz', health.healthz);
  router.get('/v1/trial-balance', health.trialBalance);
  router.get('/v1/accounts', accounts.list);
  router.post('/v1/accounts', accounts.create);
  router.get('/v1/accounts/:id', accounts.getById);
  router.get('/v1/entries', entries.list);
  router.post('/v1/entries', entries.create);
  router.get('/v1/entries/:id', entries.getById);
  router.post('/v1/entries/:id/reverse', reversals.reverse);
  router.get('/v1/reversals', reversals.list);
  router.get('/v1/reversals/:id', reversals.getById);
  router.post('/v1/reversals/:id/retry-webhook', reversals.retryWebhook);
  router.get('/v1/outbox', outbox.listOutbox);
  router.get('/v1/audit', outbox.listAudit);

  async function handleRequest(req, res) {
    const url = new URL(req.url ?? '/', 'http://localhost');
    const matched = router.match(req.method ?? 'GET', url.pathname);
    if (!matched) {
      sendJson(res, 404, {
        error: { code: 'ROUTE_NOT_FOUND', message: `No route for ${req.method} ${url.pathname}` },
      });
      return;
    }

    try {
      await matched.handler(req, res, {
        params: matched.params,
        searchParams: url.searchParams,
      });
    } catch (err) {
      if (err instanceof LedgerError) {
        sendDomainError(res, err);
        return;
      }
      sendJson(res, 500, {
        error: { code: 'INTERNAL_ERROR', message: 'Unexpected internal server error' },
      });
    }
  }

  return { store, auditLog, outboxDispatcher, webhookDispatcher, reversalService, handleRequest };
}
