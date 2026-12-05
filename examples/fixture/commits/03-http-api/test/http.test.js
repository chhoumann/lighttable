import assert from 'node:assert/strict';
import http from 'node:http';
import { after, before, describe, it } from 'node:test';
import { createApp } from '../src/app.js';

describe('http API', () => {
  let server;
  let baseUrl;
  let app;

  before(async () => {
    app = createApp({ now: () => '2026-10-06T12:00:00.000Z' });
    app.store.insertClient({ id: 'cli_ops', name: 'Operations', role: 'operator' });
    app.store.insertClient({ id: 'cli_ro', name: 'Auditor', role: 'readonly' });
    server = http.createServer(app.handleRequest);
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
    const addr = server.address();
    baseUrl = `http://127.0.0.1:${addr.port}`;
  });

  after(async () => {
    await new Promise((resolve) => server.close(resolve));
  });

  it('creates accounts, posts a balanced entry, and reports a balanced trial balance', async () => {
    const a1Res = await fetch(`${baseUrl}/v1/accounts`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-client-id': 'cli_ops' },
      body: JSON.stringify({
        code: '1010',
        name: 'Operating Cash',
        accountType: 'asset',
        currency: 'USD',
      }),
    });
    assert.equal(a1Res.status, 201);
    const { account: cash } = await a1Res.json();

    const a2Res = await fetch(`${baseUrl}/v1/accounts`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-client-id': 'cli_ops' },
      body: JSON.stringify({
        code: '4010',
        name: 'Subscription Revenue',
        accountType: 'revenue',
        currency: 'USD',
      }),
    });
    assert.equal(a2Res.status, 201);
    const { account: revenue } = await a2Res.json();

    const entryRes = await fetch(`${baseUrl}/v1/entries`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-client-id': 'cli_ops' },
      body: JSON.stringify({
        reference: 'INV-2026-0001',
        description: 'Annual enterprise billing',
        currency: 'USD',
        lines: [
          { accountId: cash.id, direction: 'debit', amountCents: 120000, memo: 'Wire received' },
          { accountId: revenue.id, direction: 'credit', amountCents: 120000, memo: 'Recognized' },
        ],
      }),
    });
    assert.equal(entryRes.status, 201);
    const posted = await entryRes.json();
    assert.equal(posted.entry.reference, 'INV-2026-0001');
    assert.ok(posted.outboxEventId);

    const tbRes = await fetch(`${baseUrl}/v1/trial-balance`);
    assert.equal(tbRes.status, 200);
    const tb = await tbRes.json();
    assert.equal(tb.balanced, true);
    assert.equal(tb.totalDebitsCents, 120000);
    assert.equal(tb.totalCreditsCents, 120000);
  });

  it('rejects readonly clients attempting to post entries', async () => {
    const res = await fetch(`${baseUrl}/v1/entries`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-client-id': 'cli_ro' },
      body: JSON.stringify({
        reference: 'INV-RO-1',
        description: 'Should fail',
        currency: 'USD',
        lines: [],
      }),
    });
    assert.equal(res.status, 403);
    const body = await res.json();
    assert.equal(body.error.code, 'FORBIDDEN');
  });

  it('returns 422 for unbalanced entries and 404 for unknown entry IDs', async () => {
    const accounts = app.store.listAccounts();
    const badRes = await fetch(`${baseUrl}/v1/entries`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-client-id': 'cli_ops' },
      body: JSON.stringify({
        reference: 'INV-BAD-1',
        description: 'Unbalanced test',
        currency: 'USD',
        lines: [
          { accountId: accounts[0].id, direction: 'debit', amountCents: 5000 },
          { accountId: accounts[1].id, direction: 'credit', amountCents: 4500 },
        ],
      }),
    });
    assert.equal(badRes.status, 422);

    const missingRes = await fetch(`${baseUrl}/v1/entries/je_missing`);
    assert.equal(missingRes.status, 404);
  });
});
