# acme/ledger

Double-entry bookkeeping service and treasury console for Acme.

## Requirements

- Node.js 22 or newer (zero external dependencies)

## Commands

```sh
npm test
npm start
```

## Layout

- `db/migrations/` - forward SQL schema migrations
- `src/` - Node HTTP service, domain rules, in-memory store, outbox, and audit log
- `web/` - static ledger console (opens directly via `file://` with embedded sample data)
- `test/` - `node --test` unit and HTTP integration suites
