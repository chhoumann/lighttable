# lighttable demo reviews (`acme/ledger`)

Two sample review packets for pull requests in `acme/ledger`, a generated repository built by `examples/fixture/`. Every command receipt was recorded against that repository with `lighttable prove`.

- **`acme-ledger-pr42`** (`feature/journal-reversals`, 27 files): a full-stack feature adding idempotent journal reversals and signed webhooks. Two concept primers teach mirror-entry bookkeeping and idempotency keys; three judgment calls (mirror entries, inline webhooks vs. an outbox worker, and HTTP 200 vs. 201 on retries, two with side-by-side decision options) and three folded routine calls document the design choices, backed by command receipts and a stand-in trace excerpt; six open questions list remaining release items. The walkthrough combines a scrub-synced UI screen codepath and a four-step backend payload codepath locked to Git-verified diffs with inline provenance notes, a sparse five-node system map and clickable Pele diagrams with click-to-zoom node diffs, an inline database schema view, wire payloads, three model checks, and two interactive simulators.
- **`acme-ledger-pr57`** (`refactor/modularize-ledger-core`, 19 files): a backend storage refactor whose change brief opens with a plain-English `story` example backed by identical base-and-head surface and rollback probes. One primer teaches in-memory snapshot rollback; two judgment calls (keeping a flat store facade and sharing one state object) and one routine call record the design choices with a stand-in trace excerpt; two open questions note rebase and layering tradeoffs. The walkthrough shows an inline system map, structural move classification, two model checks, and an interactive rollback stepper.

Both trace excerpts are clearly labeled stand-ins written for the demo, since no live agent session authored these generated pull requests.

## Run

From the repository root:

```sh
pnpm build
node examples/fixture/build.mjs /tmp/acme-ledger
node dist/cli.js verify --dir examples/demo --target-repo /tmp/acme-ledger
node dist/cli.js dev --dir examples/demo
node dist/cli.js qa --dir examples/demo --all --out /tmp/lighttable-demo-qa
```
