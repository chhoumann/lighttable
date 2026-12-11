# lighttable demo reviews (`acme/ledger`)

Two sample reviews for pull requests in `acme/ledger`, a generated repository built by `examples/fixture/`. Every receipt was recorded against it with `lighttable prove`.

- **`acme-ledger-pr42`** (`feature/journal-reversals`, 27 files, **HOLD**): a full-stack feature with two blockers (dropping a column in the same release that replaces it, and a hardcoded webhook signing key), three concerns, and six passing checks, one of them a Projections extraction of the schema at base and head. Its walkthrough teaches mirror-entry reversals and idempotency keys, renders two clickable Pele flow diagrams (request commit boundary and before/after console UX), places the interactive reversal endpoint and webhook fault simulator inline, lists three tradeoffs (inline webhooks instead of an outbox relay, a 200 replay status, and an unmeasured backfill), and asks three model checks. Findings cite the database schema and four screens.
- **`acme-ledger-pr57`** (`refactor/modularize-ledger-core`, 19 files, **APPROVE**): a backend refactor whose brief runs the same probe at base and head and prints byte-identical output. Its walkthrough explains the flat-store split and snapshot rollback invariant, with an inline rollback stepper backed by a run showing what happens when a repository caches a stale state object. Findings cite the system map and file tree with `@plannotator/sem-jiff` tags.

## Run

From the repository root:

```sh
npm run build
node examples/fixture/build.mjs /tmp/acme-ledger
node dist/cli.js verify --dir examples/demo --target-repo /tmp/acme-ledger
node dist/cli.js dev --dir examples/demo
node dist/cli.js qa --dir examples/demo --all --out /tmp/lighttable-demo-qa
```
