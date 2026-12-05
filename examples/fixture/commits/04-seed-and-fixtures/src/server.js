import http from 'node:http';
import { createApp } from './app.js';
import { seedLedgerStore } from './storage/seed.js';

const port = Number(process.env.PORT ?? 4100);
const app = createApp();
seedLedgerStore(app.store);

const server = http.createServer(app.handleRequest);
server.listen(port, '127.0.0.1', () => {
  console.log(`acme-ledger listening on http://127.0.0.1:${port}`);
});
