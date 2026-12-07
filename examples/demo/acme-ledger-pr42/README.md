# acme/ledger #42

Review of `feature/journal-reversals` (`921bd6616..5ead60774`, 27 files, +1,187 / -56).

Verdict: **HOLD**. Keep the old status column one more release, require a webhook signing key, and stop stray or lost webhook resends. Ten findings; nine rest on a run recorded with `lighttable prove`.

## Commands

From the `lighttable` repository root, after `npm run build` and `node examples/fixture/build.mjs /tmp/acme-ledger`:

```sh
node dist/cli.js verify --dir examples/demo --review acme-ledger-pr42 --target-repo /tmp/acme-ledger
node dist/cli.js dev --dir examples/demo --review acme-ledger-pr42
node dist/cli.js qa --dir examples/demo --review acme-ledger-pr42 --out /tmp/lighttable-qa-pr42
```

Each receipt in `data/receipts.json` names the command that made it. To record one again:

```sh
node dist/cli.js prove acme-ledger-pr42 --dir examples/demo --target-repo /tmp/acme-ledger --id tests-head --sha head -- node --test
```
