import http from 'node:http';
import { createApp } from './src/app.js';
import { seedLedgerStore } from './src/storage/seed.js';
const app = createApp({ now: () => '2026-10-07T12:00:00.000Z' });
seedLedgerStore(app.store);
console.log(`store methods: ${Object.keys(app.store).sort().join(' ')}`);
const server = http.createServer(app.handleRequest);
await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
const call = async (method, path, body) => {
  const res = await fetch(`http://127.0.0.1:${server.address().port}${path}`, { method, headers: { 'content-type': 'application/json', 'x-client-id': 'cli_treasury_01' }, body: body && JSON.stringify(body) });
  console.log(`${method} ${path} -> ${res.status} ${JSON.stringify(await res.json())}`);
};
await call('GET', '/v1/trial-balance');
await call('POST', '/v1/entries', { reference: 'PROBE-1', description: 'Unbalanced probe', currency: 'USD', lines: [{ accountId: 'acct_1010', direction: 'debit', amountCents: 100 }, { accountId: 'acct_1020', direction: 'credit', amountCents: 90 }] });
await call('GET', '/v1/entries/je_9999');
server.close();
