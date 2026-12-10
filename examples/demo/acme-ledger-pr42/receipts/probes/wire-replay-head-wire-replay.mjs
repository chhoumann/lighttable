import { createServer } from 'node:http';
import { createApp } from './src/app.js';
import { seedLedgerStore } from './src/storage/seed.js';
const app = createApp({ webhookTransport: async () => ({ ok: true, status: 200 }) });
seedLedgerStore(app.store);
const server = createServer(app.handleRequest);
await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
const url = `http://127.0.0.1:${server.address().port}/v1/entries/je_1004/reverse`;
const send = () =>
  fetch(url, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-client-id': 'cli_treasury_01', 'idempotency-key': 'idem-rev-je1004-01' },
    body: JSON.stringify({ reasonCode: 'duplicate_posting', reasonNote: 'Duplicate batch capture' }),
  });
for (const label of ['first', 'retry']) {
  const res = await send();
  const body = await res.json();
  console.log(`${label}: HTTP ${res.status}, x-idempotent-replay: ${res.headers.get('x-idempotent-replay') ?? 'absent'}`);
  console.log(`  reversal ${body.reversal.id}, entry ${body.reversalEntry.id}, outboxEventId ${body.outboxEventId}, webhook ${body.webhookDelivery.status}`);
}
console.log(`reversal entries posted: ${app.store.listEntries().filter((e) => e.lifecycleState === 'reversal').length}`);
server.close();
