# acme/ledger #42

Visual, proof-backed review of `feature/journal-reversals` (`921bd6616..5ead60774`, 27 files, +1,187 / -56).

Verdict: **HOLD** pending fixes to migration 006 (`DROP COLUMN status` contradicts the PR description and omits the deferred-webhook index), webhook signing secret configuration, retry ownership/state guards, and `IDEMPOTENCY_CONFLICT` audit logging.

## Commands

Run from the `lighttable` repository root after `npm run build` and `node examples/fixture/build.mjs /tmp/lighttable-demo-target`:

```sh
node dist/cli.js verify --dir examples/demo --review acme-ledger-pr42 --target-repo /tmp/lighttable-demo-target
node dist/cli.js dev --dir examples/demo --review acme-ledger-pr42
node dist/cli.js qa --dir examples/demo --review acme-ledger-pr42 --out /tmp/lighttable-qa-pr42
node dist/cli.js build --dir examples/demo --review acme-ledger-pr42 --out /tmp/lighttable-dist-pr42
```
