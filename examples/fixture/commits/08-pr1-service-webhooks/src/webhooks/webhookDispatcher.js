import crypto from 'node:crypto';
import { signWebhookPayload } from './signer.js';

const DEFAULT_SIGNING_KEY = 'acme-ledger-webhook-demo-hmac-v1';

export function createWebhookDispatcher(options = {}) {
  const signingKey = options.signingKey ?? DEFAULT_SIGNING_KEY;
  const timeoutMs = options.timeoutMs ?? 4000;
  const now = options.now ?? (() => new Date().toISOString());
  const transport = options.transport ?? (async (url, request) => {
    const res = await fetch(url, {
      method: 'POST',
      headers: request.headers,
      body: request.body,
      signal: AbortSignal.timeout(timeoutMs),
    });
    return { ok: res.ok, status: res.status };
  });

  async function deliverReversalWebhook({ url, reversal, reversalEntry }) {
    const deliveryId = `dlv_${crypto.createHash('sha256').update(`${reversal.id}:${now()}`).digest('hex').slice(0, 12)}`;
    const timestamp = String(Math.floor(Date.parse(now()) / 1000));
    const body = JSON.stringify({
      event: 'journal.entry.reversed',
      deliveryId,
      reversal: {
        id: reversal.id,
        originalEntryId: reversal.originalEntryId,
        reversalEntryId: reversal.reversalEntryId,
        reasonCode: reversal.reasonCode,
      },
      entry: { id: reversalEntry.id, reference: reversalEntry.reference, currency: reversalEntry.currency },
    });
    const headers = {
      'content-type': 'application/json; charset=utf-8',
      'x-acme-event': 'journal.entry.reversed',
      'x-acme-delivery-id': deliveryId,
      'x-acme-signature': signWebhookPayload(body, timestamp, signingKey),
    };

    try {
      const response = await transport(url, { headers, body });
      if (response?.ok) return { status: 'delivered', deliveryId, httpStatus: response.status ?? 200 };
      const code = response?.status ?? 502;
      return { status: 'deferred', deliveryId, httpStatus: code, error: `Endpoint returned HTTP ${code}` };
    } catch (err) {
      return { status: 'deferred', deliveryId, httpStatus: null, error: err instanceof Error ? err.message : 'Transport error' };
    }
  }

  return { deliverReversalWebhook, signingKey };
}
