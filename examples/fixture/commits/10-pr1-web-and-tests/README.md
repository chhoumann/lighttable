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

- `db/migrations/` - forward SQL schema migrations (`001` through `006`)
- `src/` - Node HTTP service, domain rules, in-memory store, reversal workflow, webhooks, outbox, and audit log
- `web/` - static ledger console (opens directly via `file://` with embedded sample data; supports `?state=idle|validating|submitting|succeeded|failed|conflict|deferred|accounts`)
- `test/` - `node --test` unit, migration, and HTTP integration suites
