# lighttable

Short, proven reviews for pull requests.

A review opens on one page: what the change is, what a user saw before and sees now, one real example, the verdict, and the findings as a decision table. Every finding rests on a proof: a command `lighttable prove` ran at the pinned commit, a quoted line of code, a CI check, or a doc. Maps, schemas, screenshots, primers and labs open only from a finding that cites them. `lighttable verify` fails a review that guesses, hedges, pads, names code symbols in the brief, or runs past a five-minute read.

A review is a packet folder (`index.tsx`, `data/*.json`, `receipts/`) pinned to one `base..head` range. The CLI records runs, verifies the packet against the repository under review without touching it, serves and builds it, and screenshot-checks every page in Google Chrome. A packet needs no Vite config, `index.html` or CSS.

## What a review looks like

The brief of the bundled `acme/ledger` PR #42 demo (`examples/demo/acme-ledger-pr42/`), a 27-file feature. Its reading path is 697 words, about three minutes:

![The brief: context, before and after, a ledger example, the verdict and the findings](docs/media/brief.png)

A finding opens in place to its claim, who it hurts, the ask, the skeptic's check and the run that proves it. The full log opens beside the page:

![An opened finding with its run, and the run's log in the evidence drawer](docs/media/finding-receipt.png)

## Requirements

- Node.js 22 or newer.
- Google Chrome for `lighttable qa` (`CHROME_PATH` points at another Chrome).

## Install

```sh
npm install --save-dev lighttable
```

## Quick start

Inside the repository you are reviewing:

```sh
npx lighttable init pr-42 --repo owner/repo --pr 42 --base "$(git rev-parse main)" --head "$(git rev-parse HEAD)"

# Record a run at the head (or --sha base): the repo itself is never touched
npx lighttable prove pr-42 --target-repo . --id tests-head --sha head -- npm test

# Write the brief and findings in .lighttable/pr-42/data/review-core.json, then
npx lighttable verify --review pr-42 --target-repo .
npx lighttable dev --review pr-42
npx lighttable qa --review pr-42 --out /tmp/pr-42-qa
npx lighttable build --review pr-42 --out ./pr-42-dist && npx lighttable preview --out ./pr-42-dist
```

Add `.lighttable/` to the reviewed repository's `.gitignore`.

## Commands

| Command | Purpose |
| --- | --- |
| `init <slug>` | Scaffold a packet whose empty brief `verify` rejects until it is written. |
| `prove <slug> -- <cmd>` | Run a command in a `git archive` export of the pinned base or head and record its exit code, log and digest as a receipt. |
| `verify` | Check the brief, every proof, the verdict, plain wording, reading budgets and citations, and with `--target-repo` the diff counts, anchors, hunks and quotes against git, read-only. |
| `classify` | Tag moved, renamed, extracted, inlined, reformatted and edited lines with `@plannotator/sem-jiff`. |
| `dev`, `build`, `preview` | Serve with hot reload, build a static site (one review with `--review`, otherwise a hub), serve a build. |
| `qa` | Capture every page and state in Chrome at desktop and phone size, light and dark, and check overflow, contrast, layout and that the verdict sits above the fold. |
| `skill` | Print the bundled agent skill, or copy it with `--copy <dir>`. |

Run `lighttable <command> --help` for flags.

## For agents

[skills/lighttable/SKILL.md](skills/lighttable/SKILL.md) is the reference and [skills/lighttable/WORKFLOW.md](skills/lighttable/WORKFLOW.md) the procedure: owner context first, a plain-words brief, a proof for every finding, a skeptic pass that tries to disprove each one, findings clustered by cause, and a list of what to leave out.

```sh
npx skills add chhoumann/lighttable --skill lighttable
# or, from an installed package
npx lighttable skill --copy <dir>
```

## The bundled demo

`examples/demo/` reviews two pull requests in a generated fictional repository (`acme/ledger`, built by `examples/fixture/build.mjs`). Every receipt was recorded with `lighttable prove` against it.

| | PR #42, a feature (HOLD) | PR #57, a refactor (APPROVE) |
| --- | --- | --- |
| Reading path | 697 words, 3.0 min | 263 words, 1.1 min |
| Authored words | 3,778 | 960 |
| Findings resting on a run | 9 of 10 | 3 of 4 |

```sh
npm install && npm run build
node examples/fixture/build.mjs /tmp/acme-ledger
node dist/cli.js verify --dir examples/demo --target-repo /tmp/acme-ledger
node dist/cli.js dev --dir examples/demo
```

See [examples/demo/README.md](examples/demo/README.md).

## License

MIT
