# lighttable demo reviews (`acme/ledger`)

Two sample review packets for change sets in `acme/ledger`, a generated repository built by `examples/fixture/`. Every command receipt was recorded against that repository with `lighttable prove`.

- **`acme-ledger-pr42`** (`feature/journal-reversals`, 27 files): adds idempotent journal reversals and signed webhooks. Includes two key concepts, three judgment calls (two with side-by-side decision options), three folded routine calls, six open questions, two scrub-synced codepaths, clickable Pele diagrams with click-to-zoom node diffs, an inline database schema, and two interactive simulators.
- **`acme-ledger-pr57`** (`refactor/modularize-ledger-core`, 19 files): splits storage into three repositories behind an unchanged facade. Opens with a plain-English `story` example backed by base/head surface and rollback probes, followed by one key concept, two judgment calls, one routine call, two open questions, an inline system map with two trace flows (one rejected entry before and after the split), structural move classification, and a rollback stepper.

Both trace excerpts are labeled stand-ins written for the demo, since no live agent session authored these generated change sets.

## Run

From the repository root:

```sh
pnpm build
node examples/fixture/build.mjs /tmp/acme-ledger
node dist/cli.js verify --dir examples/demo --target-repo /tmp/acme-ledger
node dist/cli.js dev --dir examples/demo
node dist/cli.js qa --dir examples/demo --all --out /tmp/lighttable-demo-qa
```
