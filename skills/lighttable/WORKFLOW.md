# Writing a lighttable review

A review answers a reader's questions in order: what changed for a user, why, what breaks, how you proved it, what to decide, and what you recommend.
Assume the reader has zero context and five minutes.

## 1. Pin the range and leave the repo untouched

```sh
git -C <repo> rev-parse HEAD; git -C <repo> status --short        # record both; neither may change
BASE=$(git -C <repo> rev-parse <base-ref>); HEAD=$(git -C <repo> rev-parse <head-ref>)
npx lighttable init <slug> --repo <owner/repo> --pr <n> --title "<PR title>" --base "$BASE" --head "$HEAD"
git -C <repo> diff --numstat --find-renames=50% --diff-algorithm=myers "$BASE" "$HEAD"
```

The numstat row count is `meta.fileCount`; the column sums (treating `-` as 0) are `meta.additions` and `meta.deletions`.
Inspect code through `git show` and `git diff` only. Never check out, build, or execute anything inside the repo itself: `lighttable prove` runs commands in a clean export.

## 2. Record how the owner ships

Fill `ownerContext` before hunting for bugs: how and when deploys happen (rolling, maintenance window, migrations first), who can hit the change (feature flag, internal users, public), and the team's standing rules ("no limits without a measured reason", "do not fix rare edge cases").
Pull this from the author, repo docs, or PR description.
Weigh every finding against it: a harm ruled out by the deploy or audience model is not a finding, and a fix violating a team rule is not a fix.

If the PR removed a limit, cache, or check intentionally, do not label it a regression. Either prove a concrete harm that outweighs the author's reason, or drop it.

## 3. Write the brief for a reader with no context

- `context`: what the product or subsystem does, in one or two sentences.
- `problem`: what users or operators saw before.
- `change`: what they see now.
- `example`: one concrete before-and-after case. Prefer real output (a `specimen` table or compare view from a run), paired screenshots, or for refactors the same probe run at base and head (`receipts`) printing identical bytes.
- `meta.verdict.title`: the smallest required action in one or two sentences. The brief already renders "Ship", "Fix N items first", or "Do not ship" above it, so omit leading labels like "Ship." or "Hold:".

Write as you would to a smart colleague on another team. Describe what a person sees, not which function runs.
Keep file names, `function()` calls, `snake_case`, dotted names, and backticks out of the brief, verdict, and finding titles (`verify` rejects them). Code symbols belong inside a finding's `claim`.

## 4. List candidates and prove each one

Pick the strongest proof available for every claim:

| Proof | Use it for | How |
| --- | --- | --- |
| `executed` | runtime behavior, including every bug you report | `npx lighttable prove <slug> --target-repo <repo> --id <id> --sha head --excerpt "<line it prints>" -- <command>` |
| `static-witness` | exact code text: a dropped column, hardcoded secret, missing check | `{ kind: "static-witness", anchor: "<sha>:<path>:<start>-<end>", quote: "<exact text on those lines>" }` |
| `ci-check` | a CI job at the pinned head | `{ kind: "ci-check", name, url, conclusion, headSha }` |
| `doc-citation` | documented platform or library behavior | `{ kind: "doc-citation", url, quote, title? }` |

A probe is usually a small script that prints the claimed behavior, or the repo's own test command.
Keep probes in a scratch directory and pass them with `--with ./probe.mjs:probes/probe.mjs`: `prove` copies them into the export and snapshots them into the packet so the recorded command reads `node probes/probe.mjs` rather than a local path.
When dependencies are required, pass the install via `--setup "pnpm install --frozen-lockfile --prefer-offline --ignore-scripts"` so it stays out of the command and log.
Add `--label` for plain-language display and `--excerpt` for the proving lines (multi-line excerpts work). Run the same probe at `--sha base` when before-and-after matters, and delete exploratory runs with `--rm <id>`. Never author a receipt by hand.

A static witness states only what the code says. "The sweep queries only deferred rows" is a static witness; "a crash strands the row" needs an executed run. `verify` rejects static-witness findings that mention crash, race, leak, slow, timeout, or under load.
A `confirmed` finding requires an executed run, CI check, or doc citation.

Anything left untested goes in `unchecked` as a plain fact, never as a risk guess: "Migrations were not run on a live database."

## 5. Try to disprove every finding

Before keeping a finding, argue against it:

- Does `ownerContext` rule it out? A flag-gated change with three internal users has no public abuse path.
- Would a careful production engineer actually change the code for this? If not, drop it or mark it `known-limit`.
- Are you reversing an intentional choice? State the author's reason and the concrete harm that outweighs it.
- Does your proof demonstrate the claim itself, or only something adjacent?

Record the strongest failed counter-argument in `disproveNote` ("A failed send is retried; only a send that never returns strands the row."). Drop any finding that loses.

**Cluster by cause.** When two findings share one root cause (the same function or design decision), merge them: lead with the cause, list the symptoms in `claim`, and ask once whether the design needs to change.

## 6. Decide

- `blocker`: proven harm to users, data, or security with a realistic path under the owner's deploy and audience. Requires one-sentence `impact.whoIsHurt`, `impact.how`, `impact.likelihood`, plus `productionEngineerCheck` and `recommendation: "fix-now"`.
- `concern`: valid issue below the blocker bar. Ends in one recommendation (`fix-now`, `known-limit`, or `drop`) and a one-line `reason`.
- `confirmed`: a check that holds and that a reader would otherwise worry about.
- Verdict: `APPROVE` (ship; known limits allowed), `HOLD` (fix `fix-now` items first), or `BLOCK` (do not ship; requires a blocker).

On a re-review, compare against the previous round. New edge issues introduced by a fix default to `known-limit` unless they meet the blocker bar. Summarize the earlier round in `history` (folded at the bottom).

## 7. Add views only when a finding needs them

Maps, schemas, screenshots, specimens, primers, and labs must be cited by a finding's `see` array or the brief's `example`; `verify` fails uncited views.

- `database-schema.json`: required by `verify --target-repo` whenever the diff touches migrations or schema files. Cite with `{ kind: "view", view: "database" }`.
- `journey-graph.json` + `screens/`: add when a finding concerns UI behavior. Capture screens from an export of the pinned commit.
- **Primers**: add only when a finding relies on a concept most readers do not know (idempotency keys, row locks, expand-and-contract migrations). Use named people and concrete data: `{ id, title, intro, scenario: { actors: ["Dana, a treasury clerk", ...], steps: [...] }, example: <compare | table | json | http view>, analogy? }`.
- **Labs** (`playgrounds/*.tsx` via `extraRoutes`): build only for behavior a reader cannot grasp from prose and a log, such as a retry schedule or race. Register key states in `qaStates`.
- **Code hunks**: static witnesses automatically cite the hunk covering their anchor; cite others with `{ kind: "hunk", id, line }`. Copy hunks via `git show <sha>:<path>` so bytes match. Notes must explain what the code alone does not say.

`subsystems[]` powers the file accounting table ("Where the N files went"): assign every changed file to one area with a one-sentence summary, and set `skim: true` on mechanical areas. Run `lighttable classify --write` on refactors for moved-versus-edited chips.

## 8. Verify, inspect, build

```sh
npx lighttable verify --review <slug> --target-repo <repo>
npx lighttable qa --review <slug> --out /tmp/<slug>-qa
npx lighttable build --review <slug> --out ./<slug>-dist && npx lighttable preview --out ./<slug>-dist
```

Stay comfortably inside the reading budget `verify` reports.
Once `qa` passes, open the desktop and phone brief screenshots and read them as a cold reviewer. Fix clunky phrasing or crowding even when all gates are green.

## What to leave out

- Unproven claims. Move them to `unchecked` as facts, or cut them.
- Empty praise ("error handling looks good", "no UI issues"). Include `confirmed` checks only when a reader would otherwise worry.
- Diff narration. The reader can open the code; explain what it means.
- Hypothetical future issues ("if a second client is added later..."), cosmetic blockers, and edge cases excluded by `ownerContext.rules`.
- Process numbers in prose: test totals, capture counts, "checked 40 files". Put those in receipts.
- Internal codes (`T01`, `C2`) and raw ids in prose. Name the thing in plain words.
- Prior-round history in the main brief. Describe the code as it stands now.
- Mandatory views for every area. Most PRs need one or two views; many need none.

## Minimal `review-core.json`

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
    "verdict": { "status": "APPROVE", "title": "Failed sends retry with backoff and move to dead-letter after five tries." }
  },
  "ownerContext": { "deploy": "Weekday deploys, one worker", "audience": "Every customer with an invoice", "rules": ["Do not fix rare edge cases"] },
  "brief": {
    "context": "The billing service emails each customer their invoice.",
    "problem": "When the email provider failed, the invoice email was dropped silently.",
    "change": "Failed sends now retry with growing delays and move to a dead-letter queue if all five tries fail.",
    "example": { "kind": "receipts", "baseReceiptId": "send-fails-base", "headReceiptId": "send-fails-head" }
  },
  "findings": [
    {
      "id": "retries-then-sets-aside",
      "severity": "confirmed",
      "title": "A failing send stops after five tries and moves to dead-letter",
      "claim": "With the provider failing every call, `sendWithRetry()` makes five attempts and inserts one dead-letter row.",
      "proof": { "kind": "executed", "receiptId": "send-fails-head" }
    },
    {
      "id": "total-wait",
      "severity": "concern",
      "title": "A failing send waits fifteen minutes before moving to dead-letter",
      "claim": "Wait time doubles after each failed try: 1, 2, 4, and 8 minutes.",
      "recommendation": "known-limit",
      "reason": "Fifteen minutes is fine for an invoice email.",
      "proof": { "kind": "static-witness", "anchor": "5e4d3c2b1:services/billing/src/retry.ts:17-17", "quote": "await wait(BASE_DELAY_MS * 2 ** (attempt - 1))" }
    }
  ],
  "unchecked": ["The provider's own retry behavior was not tested."],
  "subsystems": [{ "id": "mailer", "label": "Invoice mailer", "summary": "Sends invoice emails and retries failed attempts.", "fileCount": 3, "additions": 93, "deletions": 7 }],
  "hunks": []
}
```

Both receipts come from running the same probe with `lighttable prove` at `--sha base` and `--sha head`. Static witnesses need no hunk unless surrounding context helps.
