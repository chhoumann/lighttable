import { readJsonBody, sendJson } from '../json.js';
import { parseLimit, sendNotFound } from '../responseHelpers.js';

export function createReversalHandlers({ store, reversalService }) {
  function list(_req, res, { searchParams }) {
    const webhookStatus = searchParams.get('webhookStatus') || undefined;
    const clientId = searchParams.get('clientId') || undefined;
    const limit = parseLimit(searchParams.get('limit'), 50);

    const reversals =
      webhookStatus === 'deferred' && !clientId
        ? store.listDeferredReversals(limit)
        : store.listReversals({ webhookStatus, clientId }).slice(0, limit);

    sendJson(res, 200, { reversals });
  }

  function getById(_req, res, { params }) {
    const reversal = store.findReversalById(params.id);
    if (!reversal) {
      sendNotFound(res, 'reversal', params.id);
      return;
    }
    sendJson(res, 200, { reversal });
  }

  async function reverse(req, res, { params }) {
    const clientId = req.headers['x-client-id'];
    const idempotencyKey = req.headers['idempotency-key'];
    const body = await readJsonBody(req);

    const result = await reversalService.reverseEntry({
      clientId,
      entryId: params.id,
      idempotencyKey,
      reasonCode: body.reasonCode,
      reasonNote: body.reasonNote,
    });

    const statusCode = result.replayed ? 200 : 201;
    const headers = result.replayed ? { 'x-idempotent-replay': 'true' } : {};
    sendJson(
      res,
      statusCode,
      {
        reversal: result.reversal,
        reversalEntry: result.reversalEntry,
        outboxEventId: result.outboxEventId ?? null,
        webhookDelivery: result.webhookDelivery,
      },
      headers
    );
  }

  async function retryWebhook(req, res, { params }) {
    const clientId = req.headers['x-client-id'];
    const result = await reversalService.retryWebhook({
      clientId,
      reversalId: params.id,
    });
    sendJson(res, 200, result);
  }

  return { list, getById, reverse, retryWebhook };
}
