import { createAuditLog } from './audit/auditLog.js';
import { LedgerError } from './core/errors.js';
import { createOutboxDispatcher } from './outbox/dispatcher.js';
import { createLedgerStore } from './storage/unitOfWork.js';
import { createAccountHandlers } from './transport/handlers/accounts.js';
import { createEntryHandlers } from './transport/handlers/entries.js';
import { createHealthHandlers } from './transport/handlers/health.js';
import { createOutboxHandlers } from './transport/handlers/outbox.js';
import { sendDomainError, sendJson } from './transport/httpJson.js';
import { createRouter } from './transport/router.js';

export function createApp(options = {}) {
  const store = options.store ?? createLedgerStore({ now: options.now });
  const auditLog = createAuditLog(store);
  const outboxDispatcher = createOutboxDispatcher(store, {
    publish: options.publishEvent,
    now: options.now,
  });

  const router = createRouter();
  const health = createHealthHandlers({ store });
  const accounts = createAccountHandlers({ store, auditLog });
  const entries = createEntryHandlers({ store, auditLog });
  const outbox = createOutboxHandlers({ store, auditLog });

  router.get('/healthz', health.healthz);
  router.get('/v1/trial-balance', health.trialBalance);
  router.get('/v1/accounts', accounts.list);
  router.post('/v1/accounts', accounts.create);
  router.get('/v1/accounts/:id', accounts.getById);
  router.get('/v1/entries', entries.list);
  router.post('/v1/entries', entries.create);
  router.get('/v1/entries/:id', entries.getById);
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

  return { store, auditLog, outboxDispatcher, handleRequest };
}
