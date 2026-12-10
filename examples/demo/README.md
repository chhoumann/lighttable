# lighttable demo reviews (`acme/ledger`)

Two sample reviews for pull requests in `acme/ledger`, a generated repository built by `examples/fixture/`. Every receipt was recorded against it with `lighttable prove`.

- **`acme-ledger-pr42`** (`feature/journal-reversals`, 27 files, **HOLD**): a full-stack feature with two blockers (dropping a column in the same release that replaces it, and a hardcoded webhook signing key), three concerns, and five passing checks. Its walkthrough teaches reversals and idempotency keys from first principles with a coat-check analogy and the real HTTP exchange, places the idempotency lab and the webhook fault simulator inline, names three tradeoffs (inline webhooks instead of an outbox relay, a 200 replay, an unmeasured backfill), and asks three model checks. Findings cite the database schema, request side effects, console state flow, and four screens.
- **`acme-ledger-pr57`** (`refactor/modularize-ledger-core`, 19 files, **APPROVE**): a backend refactor whose brief runs the same probe at base and head and prints identical bytes. Its walkthrough explains the store split and how rollback swaps in a snapshot, with an inline rollback stepper backed by a run of a repository that kept a stale state object. Findings cite the system map and file tree with `@plannotator/sem-jiff` tags.

## Run

From the repository root:

```sh
npm run build
node examples/fixture/build.mjs /tmp/acme-ledger
node dist/cli.js verify --dir examples/demo --target-repo /tmp/acme-ledger
node dist/cli.js dev --dir examples/demo
node dist/cli.js qa --dir examples/demo --all --out /tmp/lighttable-demo-qa
```
