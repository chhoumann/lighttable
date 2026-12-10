# acme/ledger #42

Review of `feature/journal-reversals` (`921bd6616..5ead60774`, 27 files, +1,187 / -56).

Verdict: **HOLD**. Keep the old status column one more release, require a signing key, and fix both stray resends and lost notices. Nine of eleven findings rest on runs recorded with `lighttable prove`, and one on a Projections comparison of the schema at base and head.

## Commands

From the repository root, after `npm run build` and `node examples/fixture/build.mjs /tmp/acme-ledger`:

```sh
node dist/cli.js verify --dir examples/demo --review acme-ledger-pr42 --target-repo /tmp/acme-ledger
node dist/cli.js dev --dir examples/demo --review acme-ledger-pr42
node dist/cli.js qa --dir examples/demo --review acme-ledger-pr42 --out /tmp/lighttable-qa-pr42
```

Each receipt in `data/receipts.json` records its command, and `receipts/probes/` holds its probe snapshot. To re-record one from its snapshot:

```sh
node dist/cli.js prove acme-ledger-pr42 --dir examples/demo --target-repo /tmp/acme-ledger --id replay-head --sha head \
  --label "Send the same reversal twice" \
  --with examples/demo/acme-ledger-pr42/receipts/probes/replay-head-replay.mjs:replay.mjs \
  -- node replay.mjs
```

## Schema extraction

`projections/ledger-schema.json` is a [githubnext/projections](https://github.com/githubnext/projections) 0.4.0 comparison of the schema at the pinned base and head, stripped by `lighttable extract`. No built-in extractor reads raw SQL migrations, so `examples/fixture/projections/` holds a small custom extractor that replays `db/migrations/*.sql`, and a rule that no foreign key deletes in cascade. `test/fixtures/make-projections.ts` reruns all of it with the real `projections` CLI. `verify` checks that `data/database-schema.json` agrees with the extraction on which tables changed.
