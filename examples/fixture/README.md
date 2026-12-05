# acme/ledger fixture

Deterministic git repository generator for the synthetic double-entry bookkeeping service `acme/ledger`. Used as the demo target repository for `lighttable` reviews.

## Requirements

- Node.js 22 or newer (zero external dependencies)
- Git

## Build

Generate a fresh git repository at `<destDir>` (must not exist or must be empty):

```sh
node examples/fixture/build.mjs /tmp/acme-ledger
```

All commits use fixed author/committer identity (`Acme Ledger Bot <ledger-bot@acme.example>`) and fixed UTC timestamps so every run produces identical SHAs.

## Verify

Build into a temporary directory, compare every branch SHA and PR diff stat against `pins.json`, run `node --test` on `main` and both PR heads, and clean up:

```sh
node examples/fixture/build.mjs --check
```

## Pull requests

- **PR #42** (`feature/journal-reversals`, based on `main`): Full-stack journal entry reversals with migrations `004`-`006`, idempotency keys, transactional outbox, post-commit signed webhooks, and a URL-driven reversal state machine in `web/`. Description in `prs/42.md`.
- **PR #57** (`refactor/modularize-ledger-core`, based on `main`): Pure backend refactor splitting `ledgerStore.js` into repositories, extracting `src/core/errors.js`, relocating `src/http/` to `src/transport/` and `src/outbox/` to `src/events/`, and moving tests with their modules. No SQL or `web/` changes. Description in `prs/57.md`.
