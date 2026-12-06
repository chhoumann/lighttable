# lighttable demo reviews (`acme/ledger`)

Two contrasting pull-request reviews built with `lighttable` against the deterministic fictional repository `acme/ledger` (`examples/fixture/`):

- **`acme-ledger-pr42`** (`feature/journal-reversals`, `921bd6616..5ead60774`, 27 files, +1,187 / -56, verdict **HOLD**): Full-stack feature using every view that fits: Before -> After ERD and migration timeline (migrations `004`-`006`), layered architecture map, UI component state flow, 2 user journeys over 9 real headless-Chrome captures of `web/index.html`, backend request-to-side-effects paths, 5-dimension merge-risk assessment, deep subsystem explainers with concept primers, concrete data specimens, hand-written overview page, and two bespoke interactive playgrounds (`IdempotencyLab` and `CommitWebhookSimulator`).
- **`acme-ledger-pr57`** (`refactor/modularize-ledger-core`, `921bd6616..53270279f`, 19 files, +424 / -396, verdict **APPROVE**): Proportionate backend refactor review demonstrating graceful optionality: no journeys, no screens, no database view, and no playgrounds. `@plannotator/sem-jiff` structural diff tags and filter chips, uncertainty-first subsystem ordering, a collapsible `Safe to skim` card, multi-sitting reviewed marks, inline reviewer feedback notes, and base-vs-head behavior-preservation proof carry the review.

## Build the target repo and run the demo

From the root of the `lighttable` repository:

```sh
# 1. Build the lighttable CLI and bundle
npm run build

# 2. Generate the deterministic acme/ledger git repo (read-only target for verify)
node examples/fixture/build.mjs /tmp/lighttable-demo-target

# 3. Verify both packets against the pinned git commits
node dist/cli.js verify --dir examples/demo --target-repo /tmp/lighttable-demo-target

# 4. Open the interactive hub locally
node dist/cli.js dev --dir examples/demo

# 5. Build a static site for the hub (or pass --review acme-ledger-pr42 for one packet alone)
node dist/cli.js build --dir examples/demo --out /tmp/lighttable-demo-dist

# 6. Run automated Chrome QA across all viewports (desktop/mobile, light/dark)
node dist/cli.js qa --dir examples/demo --all --out /tmp/lighttable-demo-qa
```
