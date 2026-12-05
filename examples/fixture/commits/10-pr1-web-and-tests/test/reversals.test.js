import assert from 'node:assert/strict';
import http from 'node:http';
import { after, before, describe, it } from 'node:test';
import { createApp } from '../src/app.js';
import { seedLedgerStore } from '../src/storage/seed.js';
import { verifyWebhookSignature } from '../src/webhooks/signer.js';

describe('reversals API and workflow', () => {
  let server;
  let baseUrl;
  let app;
  let webhookCalls;
  let webhookMode;

  function postReverse(entryId, key, body, clientId = 'cli_treasury_01') {
    return fetch(`${baseUrl}/v1/entries/${entryId}/reverse`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-client-id': clientId, 'idempotency-key': key },
      body: JSON.stringify(body),
    });
  }

  before(async () => {
    webhookCalls = [];
    webhookMode = 'ok';
    app = createApp({
      now: () => '2026-10-07T12:00:00.000Z',
      webhookTransport: async (url, req) => {
        webhookCalls.push({ url, headers: req.headers, body: req.body });
        return webhookMode === 'fail' ? { ok: false, status: 504 } : { ok: true, status: 200 };
      },
    });
    seedLedgerStore(app.store);
    server = http.createServer(app.handleRequest);
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
    baseUrl = `http://127.0.0.1:${server.address().port}`;
  });

  after(async () => {
    await new Promise((resolve) => server.close(resolve));
  });

  it('reverses a posted entry, keeps trial balance balanced, enqueues outbox, and signs webhook', async () => {
    const res = await postReverse('je_1004', 'idem-rev-je1004-01', {
      reasonCode: 'duplicate_posting',
      reasonNote: 'Duplicate batch capture #891',
    });
    assert.equal(res.status, 201);
    const body = await res.json();
    assert.equal(body.reversal.webhookStatus, 'delivered');
    assert.equal(body.reversalEntry.lifecycleState, 'reversal');
    assert.equal(body.reversalEntry.reference, 'REV-INV-2026-0891');
    assert.ok(body.outboxEventId);

    const orig = await (await fetch(`${baseUrl}/v1/entries/je_1004`)).json();
    assert.equal(orig.entry.lifecycleState, 'reversed');
    assert.equal(orig.entry.reversedByEntryId, body.reversalEntry.id);

    const tb = await (await fetch(`${baseUrl}/v1/trial-balance`)).json();
    assert.equal(tb.balanced, true);
    assert.equal(webhookCalls.length, 1);
    assert.equal(
      verifyWebhookSignature(webhookCalls[0].body, webhookCalls[0].headers['x-acme-signature'], app.webhookDispatcher.signingKey),
      true
    );
  });

  it('replays matching idempotency key without re-firing webhook and rejects altered parameters', async () => {
    const beforeCalls = webhookCalls.length;
    const replay = await postReverse('je_1004', 'idem-rev-je1004-01', {
      reasonCode: 'duplicate_posting',
      reasonNote: 'Duplicate batch capture #891',
    });
    assert.equal(replay.status, 200);
    assert.equal(replay.headers.get('x-idempotent-replay'), 'true');
    assert.equal(webhookCalls.length, beforeCalls);

    const conflict = await postReverse('je_1004', 'idem-rev-je1004-01', {
      reasonCode: 'wrong_account',
      reasonNote: 'Altered reason on same key',
    });
    assert.equal(conflict.status, 409);
    assert.equal((await conflict.json()).error.code, 'IDEMPOTENCY_CONFLICT');
  });

  it('rejects double-reversal, reversing a reversal, frozen accounts, and readonly clients', async () => {
    const dup = await postReverse('je_1004', 'idem-rev-je1004-02', { reasonCode: 'duplicate_posting' });
    assert.equal(dup.status, 409);
    assert.equal((await dup.json()).error.code, 'ALREADY_REVERSED');
    assert.ok(app.auditLog.list({ resourceId: 'je_1004' }).some((l) => l.action === 'entry.reversal_conflict'));

    const revEntry = app.store.listEntries({ lifecycleState: 'reversal' })[0];
    const chain = await postReverse(revEntry.id, 'idem-rev-chain-01', { reasonCode: 'manual_adjustment' });
    assert.equal(chain.status, 422);
    assert.equal((await chain.json()).error.code, 'CANNOT_REVERSE_REVERSAL');

    const frozen = await postReverse('je_1005', 'idem-rev-je1005-01', { reasonCode: 'settlement_failed' });
    assert.equal(frozen.status, 422);
    assert.equal((await frozen.json()).error.code, 'ACCOUNT_FROZEN');

    const denied = await postReverse('je_1003', 'idem-rev-ro-01', { reasonCode: 'customer_refund' }, 'cli_auditor_01');
    assert.equal(denied.status, 403);
    assert.ok(app.auditLog.list({ resourceId: 'je_1003' }).some((l) => l.action === 'entry.reversal_denied'));
  });

  it('commits reversal durably when webhook fails and supports manual retry', async () => {
    webhookMode = 'fail';
    const res = await postReverse('je_1003', 'idem-rev-je1003-01', {
      reasonCode: 'customer_refund',
      reasonNote: 'Annual plan refunded in full',
    });
    assert.equal(res.status, 201);
    const created = await res.json();
    assert.equal(created.reversal.webhookStatus, 'deferred');
    assert.equal(created.webhookDelivery.httpStatus, 504);

    const deferred = await (await fetch(`${baseUrl}/v1/reversals?webhookStatus=deferred`)).json();
    assert.equal(deferred.reversals.length, 1);
    assert.equal(deferred.reversals[0].id, created.reversal.id);

    webhookMode = 'ok';
    const retry = await fetch(`${baseUrl}/v1/reversals/${created.reversal.id}/retry-webhook`, {
      method: 'POST',
      headers: { 'x-client-id': 'cli_treasury_01' },
    });
    assert.equal(retry.status, 200);
    assert.equal((await retry.json()).reversal.webhookStatus, 'delivered');
  });
});
