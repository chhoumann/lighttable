# lighttable demo reviews (`acme/ledger`)

Two reviews of pull requests in the generated fictional repository `acme/ledger` (`examples/fixture/`). Every receipt was recorded with `lighttable prove` against it.

- **`acme-ledger-pr42`** (`feature/journal-reversals`, 27 files, **HOLD**): a full-stack feature. Two blockers (a column dropped in the same release that replaces it, and a webhook signing key written in the source), three concerns and five checks that hold. Its findings cite the database schema, the request side effects, the console's state flow, four screens, a primer on idempotency keys and two labs.
- **`acme-ledger-pr57`** (`refactor/modularize-ledger-core`, 19 files, **APPROVE**): a backend refactor. The brief's example is the same probe at base and head, printing the same bytes. Its findings cite the architecture map and the file tree with `@plannotator/sem-jiff` tags.

## Run

From the `lighttable` repository root:

```sh
npm run build
node examples/fixture/build.mjs /tmp/acme-ledger
node dist/cli.js verify --dir examples/demo --target-repo /tmp/acme-ledger
node dist/cli.js dev --dir examples/demo
node dist/cli.js qa --dir examples/demo --all --out /tmp/lighttable-demo-qa
```
