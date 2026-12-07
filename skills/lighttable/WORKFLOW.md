# Writing a lighttable review

A review answers one reader's questions in this order: what changed for a user, why, what could go wrong, was it proven, what to decide, and what you recommend. The reader has no context and five minutes. Everything below serves that.

## 1. Pin the range and keep the repo untouched

```sh
git -C <repo> rev-parse HEAD; git -C <repo> status --short        # note both; they must not change
BASE=$(git -C <repo> rev-parse <base-ref>); HEAD=$(git -C <repo> rev-parse <head-ref>)
npx lighttable init <slug> --repo <owner/repo> --pr <n> --title "<PR title>" --base "$BASE" --head "$HEAD"
git -C <repo> diff --numstat --find-renames=50% --diff-algorithm=myers "$BASE" "$HEAD"
```

The numstat rows are `meta.fileCount`; the summed columns (a `-` counts 0) are `meta.additions` and `meta.deletions`. Read code with `git show` and `git diff` only. Never check out, build or run anything in the repo itself: `lighttable prove` runs commands in an export.

## 2. Write down how the owner ships

Fill `ownerContext` before looking for problems: how and when it deploys (rolling? night window? migrations first?), who can reach the change (a flag, internal users, everyone), and the team's standing rules ("no limits without a measured reason", "do not fix rare edge cases"). Take it from the owner, the repo's docs or the PR. Every finding is weighed against it: a harm the deploy or audience model rules out is not a finding, and a fix that breaks a stated rule is not a fix.

If the PR removed something on purpose (a limit, a cache, a check), do not call the removal a regression. Raise a concrete harm and say why it outweighs the owner's reason, or say nothing.

## 3. Write the brief for a reader with no context

- `context`: what the product or area does, in one or two sentences.
- `problem`: what a user or operator saw before.
- `change`: what they see now.
- `example`: one real case, before and after. Prefer real data (a `specimen` table or compare view taken from a run), a pair of screenshots, or for a refactor the same probe run at base and head (`receipts`), which shows identical output.
- `meta.verdict.title`: the smallest action, in one or two sentences. The brief already prints "Ship", "Fix N items first" or "Do not ship" above it, so do not start with "Ship." or "Hold:".

Write as you would to a smart colleague from another team. Name what a person sees, not the function that does it. No file names, `function()` calls, `snake_case`, dotted names or backticks in the brief, the verdict or a finding title: `verify` fails them. Symbols are fine inside a finding's claim, which the reader opens on purpose.

## 4. List candidates, then prove each one

For each thing you think is true, pick the strongest proof you can get:

| Proof | Use it for | How |
| --- | --- | --- |
| `executed` | behavior: what happens when the code runs, including every bug you report | `npx lighttable prove <slug> --target-repo <repo> --id <id> --sha head --excerpt "<line it prints>" -- <command>` |
| `static-witness` | what the code says, quoted: a dropped column, a hardcoded value, a missing check | `{ kind: "static-witness", anchor: "<sha>:<path>:<start>-<end>", quote: "<exact text on those lines>" }` |
| `ci-check` | a CI job at the pinned head | `{ kind: "ci-check", name, url, conclusion, headSha }` |
| `doc-citation` | how a platform or library behaves | `{ kind: "doc-citation", url, quote, title? }` |

A probe is usually a short script that prints the fact the finding claims, or the repo's own test command. Keep the script in a scratch folder and pass it with `--with ./probe.mjs:probes/probe.mjs`: `prove` copies it into the export and snapshots it into the packet, so the command reads `node probes/probe.mjs`, not a path on your machine. When the repo needs dependencies, pass the install as `--setup "pnpm install --frozen-lockfile --prefer-offline --ignore-scripts"`; it runs first and stays out of the command and the log. Add `--label` with the run's plain meaning, and `--excerpt` with the lines that prove the claim (several lines are fine). Run the same probe at `--sha base` when the before matters. Remove an exploratory run with `--rm <id>`. Never type a receipt by hand.

A static witness may only say what the code says. "The sweep selects only deferred rows" is a witness; "a crash strands the row" is a run. `verify` fails a static-witness finding that says crash, race, leak, slow, timeout or under load. A `confirmed` finding (a check that holds) needs a run, CI or a doc.

What you cannot prove goes in `unchecked` as a fact about the review, never as a risk: "Migrations were not run on a real database."

## 5. Try to disprove every finding

Before keeping a finding, argue against it as hard as you can:

- Does the owner context rule it out? A flag-gated change with three internal users does not have a public abuse path.
- Would a careful engineer shipping to production change the code for this? If not, drop it or mark it `known-limit`.
- Is it a deliberate decision you are reversing? Then state the owner's reason and the harm that outweighs it.
- Does the proof show the claim, or only something next to it?

Record the strongest counter-argument that failed in `disproveNote` ("A failed send is retried; only a send that never returns strands the row."). Delete findings that lose.

**Cluster by cause.** When two findings share one mechanism (the same function, the same design choice), merge them: lead with the cause, list the symptoms in the claim, and ask once whether the design itself is the problem.

## 6. Decide

- `blocker`: proven, real harm to users, data or security, and a realistic path under the owner's deploy and audience. It must state `impact.whoIsHurt`, `impact.how`, `impact.likelihood` (one sentence each), `productionEngineerCheck` and `recommendation: "fix-now"`.
- `concern`: real, but not that. Every concern ends in one word: `fix-now`, `known-limit` or `drop`, with a one-line `reason`.
- `confirmed`: a check that holds and a reader would want to know held.
- Verdict: `APPROVE` (ship; known limits allowed), `HOLD` (fix the fix-now items first), `BLOCK` (do not ship; needs a blocker).

On a re-review, compare with the last round. New items found only at the freshly fixed edge are known limits unless they meet the blocker bar. Put the earlier round in `history`, one note, folded.

## 7. Add a view only when a finding needs it

A map, a schema, screenshots, a data specimen, a primer or a lab exists only if a finding's `see` (or the brief's example) cites it; `verify` fails anything else. Add:

- `database-schema.json` whenever the diff touches migrations or a schema file, cited from a finding with `{ kind: "view", view: "database" }`. `verify --target-repo` requires it.
- `journey-graph.json` with `screens/` when a finding is about what a user sees. Capture screens from an export of the pinned commit.
- A **primer** only when a finding depends on a concept most readers lack (idempotency keys, row locks, expand-and-contract migrations). Tell it through named people and real data: `{ id, title, intro, scenario: { actors: ["Dana, a treasury clerk", ...], steps: [...] }, example: <compare | table | json | http view>, analogy? }`.
- A **lab** (`playgrounds/*.tsx` as an `extraRoutes` entry) only for the one behavior a reader cannot get from prose and a run, such as a retry schedule or a race. Register its key states in `qaStates`.
- Code hunks: a static witness cites the hunk that covers its anchor; cite others with `{ kind: "hunk", id, line }`. Copy hunks with `git show <sha>:<path>` so they match byte for byte. Notes must add what the line does not say.

`subsystems[]` is the file accounting table ("Where the N files went"): every changed file in exactly one area, one-sentence summary, `skim: true` for mechanical areas. Run `lighttable classify --write` on refactors for moved-versus-edited chips.

## 8. Check, look, build

```sh
npx lighttable verify --review <slug> --target-repo <repo>
npx lighttable qa --review <slug> --out /tmp/<slug>-qa
npx lighttable build --review <slug> --out ./<slug>-dist && npx lighttable preview --out ./<slug>-dist
```

`verify` prints the reading budget it spent; stay well inside it. After `qa` passes, open the brief screenshots at both sizes and read the brief as the reader would. Fix what reads badly even when every gate passes.

## What to leave out

- Anything not proven. Move it to `unchecked` as a fact, or drop it.
- Findings that report nothing: "error handling looks good", "no issues in the UI". Checks that hold go in as `confirmed` only when a reader would otherwise worry.
- Restating the diff. The reader can open the code; the review says what it means.
- Hypothetical and future problems ("if a second client is added later..."), cosmetic issues as blockers, and edge cases the owner's rules say not to fix.
- Process numbers in prose: test counts, capture counts, "checked 40 files". The receipt shows them.
- Internal codes (T01, C2) and ids in prose. Say what the thing is.
- History in the story. The brief describes the code as it is now.
- A view per area. Most PRs need one or two views; many need none.

## A whole minimal `review-core.json`

```json
{
  "meta": {
    "repository": "acme/billing",
    "pullRequest": 7,
    "title": "Retry failed invoice emails with backoff",
    "base": "0c1d2e3f405162738495a6b7c8d9e0f1a2b3c4d5",
    "head": "5e4d3c2b1a09f8e7d6c5b4a39281706f5e4d3c2b",
    "fileCount": 3,
    "additions": 93,
    "deletions": 7,
    "verdict": { "status": "APPROVE", "title": "A failing send retries and is set aside when every try fails." }
  },
  "ownerContext": { "deploy": "Weekday deploys, one worker", "audience": "Every customer with an invoice", "rules": ["Do not fix rare edge cases"] },
  "brief": {
    "context": "The billing service emails each customer their invoice.",
    "problem": "When the email provider failed, the invoice email was lost and nobody knew.",
    "change": "A failed send now tries again with growing waits and is set aside for a person if every try fails.",
    "example": { "kind": "receipts", "baseReceiptId": "send-fails-base", "headReceiptId": "send-fails-head" }
  },
  "findings": [
    {
      "id": "retries-then-sets-aside",
      "severity": "confirmed",
      "title": "A send that keeps failing stops after five tries and is set aside",
      "claim": "With the provider failing every call, sendWithRetry() makes five attempts and inserts one dead-letter row.",
      "proof": { "kind": "executed", "receiptId": "send-fails-head" }
    },
    {
      "id": "total-wait",
      "severity": "concern",
      "title": "A send that keeps failing waits fifteen minutes before it is set aside",
      "claim": "The wait doubles from one minute after each failed try: 1, 2, 4 and 8 minutes.",
      "recommendation": "known-limit",
      "reason": "Fifteen minutes is fine for an invoice email.",
      "proof": { "kind": "static-witness", "anchor": "5e4d3c2b1:services/billing/src/retry.ts:17-17", "quote": "await wait(BASE_DELAY_MS * 2 ** (attempt - 1))" }
    }
  ],
  "unchecked": ["The provider's own retry behavior was not tested."],
  "subsystems": [{ "id": "mailer", "label": "Invoice mailer", "summary": "Sends an invoice email, retrying a failed send.", "fileCount": 3, "additions": 93, "deletions": 7 }],
  "hunks": []
}
```

The two receipts come from `lighttable prove` running the same probe at `--sha base` and `--sha head`. The static witness needs no hunk; add one only to show the code around it.
