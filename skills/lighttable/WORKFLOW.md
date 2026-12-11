# Writing a lighttable review

A review answers a reader's questions in order: what to decide, what changed for a user, how it works and why it was built this way, what breaks, how you proved it, and what you recommend.
Assume zero context. The first screen gives the decision in seconds; the walkthrough builds the mental model needed to trust it, and the **Quiz me** drawer lets the reviewer stress-test that model Socratically.

## Split the work

A small fix needs one agent and no walkthrough. For any PR a reviewer needs explained, split the review across three specialized agents so each carries one kind of load:

| Agent | Owns | Delivers |
| --- | --- | --- |
| Auditor and prover | `data/review-core.json`, `data/receipts.json`, `receipts/`, optional views | Steps 1 to 6: pinned range, probes recorded via `lighttable prove`, findings that survive the skeptic pass, and the verdict |
| Editorial writer | `data/walkthrough.json` | Step 7: walkthrough sections, tradeoffs, model checks, and concept map, citing only runs and hunks the auditor verified |
| Visual engineer | `visuals/*.tsx`, `visuals` and `qaStates` in `index.tsx` | Step 7's one or two inline visuals showing a moving mechanism with real values from the receipts |

Run the auditor first so the receipts and hunks exist. Then launch the editorial writer and visual engineer in parallel; their file ownership does not overlap, so neither overwrites the other.
The coordinator runs steps 8 and 9 on the combined packet and routes each gate failure back to the agent that owns the file.
If the editorial writer needs a fact nobody proved, ask the auditor for a run instead of guessing.

## 1. Pin the range and leave the repo untouched

```sh
git -C <repo> rev-parse HEAD; git -C <repo> status --short        # record both; neither may change
BASE=$(git -C <repo> rev-parse <base-ref>); HEAD=$(git -C <repo> rev-parse <head-ref>)
npx lighttable init <slug> --repo <owner/repo> --pr <n> --title "<PR title>" --base "$BASE" --head "$HEAD"
git -C <repo> diff --numstat --find-renames=50% --diff-algorithm=myers "$BASE" "$HEAD"
```

The numstat row count is `meta.fileCount`; column sums (treating `-` as 0) are `meta.additions` and `meta.deletions`.
Inspect code through `git show` and `git diff` only. Never check out, build, or run commands inside the target repository: `lighttable prove` executes inside a clean `git archive` export.

## 2. Record how the owner ships

Fill `ownerContext` before looking for bugs: deploy model (rolling, maintenance window, migrations first), audience (feature flag, internal users, public), and standing team rules ("no limits without a measured reason", "do not fix rare edge cases").
Pull these from the author, repo docs, or PR description.
Judge every finding against `ownerContext`. A harm ruled out by the deploy or audience model is not a finding, and a fix that breaks a standing rule is not a fix.

If the PR intentionally removed a limit, cache, or check, do not call it a regression. Prove a concrete harm that outweighs the author's reason, or drop it.

## 3. Write the brief for a reader with no context

- `context`: what the product or subsystem does, in one or two sentences.
- `problem`: what users or operators saw before.
- `change`: what they see now.
- `example`: one concrete before-and-after case. Prefer real output (a `specimen` table or compare view from a run), paired screenshots, or for refactors the same probe run at base and head (`receipts`) printing identical bytes.
- `meta.verdict.title`: the smallest required action in one or two sentences. The UI renders "Ship", "Fix N items first", or "Do not ship" above it, so omit leading labels like "Ship." or "Hold:".

Write to a smart engineer on another team. Describe what a person observes, not which function runs.
Keep file names, `function()` calls, `snake_case`, dotted names, and backticks out of the brief, verdict, and finding titles (`verify` rejects them). Code symbols belong inside a finding's `claim`.

## 4. List candidates and prove each one

Pick the strongest proof available for every claim:

| Proof | Use it for | How |
| --- | --- | --- |
| `executed` | runtime behavior, including every bug you report | `npx lighttable prove <slug> --target-repo <repo> --id <id> --sha head --excerpt "<line it prints>" -- <command>` |
| `static-witness` | exact code text: a dropped column, hardcoded secret, missing check | `{ kind: "static-witness", anchor: "<sha>:<path>:<start>-<end>", quote: "<exact text on those lines>" }` |
| `ci-check` | a CI job at the pinned head | `{ kind: "ci-check", name, url, conclusion, headSha }` |
| `doc-citation` | documented platform or library behavior | `{ kind: "doc-citation", url, quote, title? }` |
| `projection` | what changed in a structure Projections extracts: tables, public API, services | `npx lighttable extract --review <slug> --from <comparison.json>`, then paste the proof it prints |

A probe is usually a small script that exercises the claimed behavior, or the repo's own test command.
Keep probes in a scratch directory and pass them with `--with ./probe.mjs:probes/probe.mjs`: `prove` copies them into the export and snapshots them into `receipts/probes/` so the recorded command reads `node probes/probe.mjs` instead of a local path.
Install dependencies via `--setup "pnpm install --frozen-lockfile --prefer-offline --ignore-scripts"` so setup noise stays out of the command and log.
In a large monorepo where a fresh install is too slow, never symlink the clone's whole `node_modules` into the export: its workspace links point back at the clone's checkout, so a `--sha base` run can import head code.
Instead, write a `link-deps.mjs` that links only third-party packages from the clone and lets workspace packages resolve inside the export, and pass `--with ./link-deps.mjs:probes/link-deps.mjs --setup "node probes/link-deps.mjs"`.
Run one probe at both SHAs and check that the outputs differ where the diff says they should before you trust the setup.
If a script regenerates `data/review-core.json`, rerun `lighttable classify --write` afterwards: the structural tags it wrote are gone.
Set `--label` for a plain-English run name and `--excerpt` for the proving lines (multi-line excerpts work). Run the same probe at `--sha base` when before-and-after comparison matters, and delete exploratory runs with `--rm <id>`. Never author a receipt by hand.

A static witness states only what the code says. "The sweep queries only deferred rows" is a static witness; "a crash strands the row" requires an executed run. `verify` fails static-witness findings that mention crash, race, leak, slow, timeout, or under load.
A `confirmed` finding requires an executed run, CI check, doc citation, or projection.
A projection proves what changed in the extracted structure, never what the code does at runtime. When the packet also draws that structure, draw it from the extraction (`--write-db` or `--write-map`) and add the prose; `verify` fails a drawing that disagrees with it. Cite the extraction from the walkthrough as `[label](projection:<id>)` where the prose leans on it.

Record anything untested in `unchecked` as a plain fact, never as speculation: "Migrations were not run on a live database."

## 5. Try to disprove every finding

Before keeping any finding, argue against it:

- Does `ownerContext` rule it out? A flag-gated change with three internal users has no public abuse path.
- Would a careful production engineer change the code for this? If not, drop it or mark it `known-limit`.
- Are you reversing an intentional choice? Name the author's reason and the concrete harm that outweighs it.
- Does your proof demonstrate the claim itself, or only something adjacent?

Record the strongest failed counter-argument in `disproveNote` ("A failed send is retried; only a send that never returns strands the row."). Drop any finding that loses.

**Cluster by cause.** When two findings share one root cause (the same function or design choice), merge them: lead with the cause, list the symptoms in `claim`, and ask once whether the design should change.

## 6. Decide

- `blocker`: proven harm to users, data, or security with a realistic path under the owner's deploy and audience. Requires one-sentence `impact.whoIsHurt`, `impact.how`, `impact.likelihood`, plus `productionEngineerCheck` and `recommendation: "fix-now"`.
- `concern`: valid issue below the blocker bar. Ends in one recommendation (`fix-now`, `known-limit`, or `drop`) and a one-line `reason`.
- `confirmed`: a behavior that holds and that a cold reviewer would otherwise worry about.
- Verdict: `APPROVE` (ship; known limits allowed), `HOLD` (fix `fix-now` items first), or `BLOCK` (do not ship; requires a blocker).

On a re-review, compare against the previous round. New edge issues introduced by a fix default to `known-limit` unless they meet the blocker bar. Summarize prior rounds in `history` (folded at the bottom).

## 7. Write the walkthrough

`data/walkthrough.json` teaches the change from first principles to a smart engineer from another team. Because it sits below the first screen, a complex architectural PR can take 1,200 to 2,400 words of prose plus tables, tradeoffs, and model checks. Write it after findings settle, using only proven facts.

1. **First principles.** Start from the problem in the world, not the diff: what invariant must hold, and what makes it hard. Introduce each concept where it first appears and explain its mechanism in plain words, in a `callout` when it needs room.
2. **What changed.** Walk through the new behavior in execution order using real data: a `specimen` from `data-specimens.json`, an inline `payload` with an actual request or row, or a comparison `table`. Every number and response must trace back to a receipt or hunk cited inline, such as `[the replay run](receipt:replay-head)`.
3. **One or two inline visuals,** only where a mechanism moves: a retry ladder, a rollback, a race, a fault boundary. Build a React component under `visuals/`, register it in `index.tsx`, and mount it with a `visual` block right where the reader needs it. Use real values from receipts, add `qaStates` for key states, and keep component chrome lean so it never repeats the walkthrough prose or caption. Follow the Visual craft rules in SKILL.md: one frame, space and hairlines over boxes, rows over narrow columns.
4. **Tradeoffs.** One `tradeoffs` section separates design decisions the reviewer should challenge or test: `shortcut` (what standard practice would do and the cost), `nonstandard-better` (why the unusual choice fits better here), and `unverified` (what nobody measured, with `howToVerify` naming the exact next check). Name the design choices around findings; do not repeat the findings list.
5. **Rollout,** when shipping takes care: migrations, feature flags, mixed-version servers.
6. **Model checks,** two or three, placed after sections carrying the hardest invariants. A `predict` card tests a concrete request or failure with realistic distractors that expose real edge cases, never throwaway wrong answers. A `spot-flaw` card quotes a plausible wrong claim. A `devils-advocate` card asks the reader to argue for the competing design. Every `reveal` states what the code actually does and cites its proving run. Choice feedback stays plain ("Not quite. The fingerprint hashes the reason code too."), with zero praise or flattery.
7. **Concept map.** Three to eight distinct pillars, each a name and one crisp sentence linked to its section. The **Quiz me** drawer turns these pillars, the tradeoffs, and the proven runs into a Socratic tutor prompt (one question at a time, 0 to 5 skill map, `just tell me`, `save state`, and `resume from:`).

Use analogies sparingly. Add one only when a concept is genuinely unfamiliar to a smart engineer on another team, as a single short sentence, and at most one per packet. Never stretch a metaphor across paragraphs or stack several: each one makes the reader translate back to the code, and the plain mechanics are almost always clearer.

Keep the pace crisp: one idea per paragraph (30 seconds / 115 words max), a new heading at least every 4 minutes (920 words max), and no more than 15 minutes (3,450 words) total. The one `tradeoffs` section gets 6 minutes (1,380 words), about ten cards. A model check's `reveal` and choice `feedback` stay folded until the reader answers, so only the paragraph cap applies to them. `verify` enforces these caps and rejects boilerplate such as "let's dive into", "it's worth noting", or "seamless".

## 8. Add views only when a finding or walkthrough needs them

Maps, schemas, screenshots, specimens, primers, labs, and visuals must be cited by the brief's `example`, the walkthrough, or a finding's `see` array; `verify` fails uncited views.

- `database-schema.json`: required by `verify --target-repo` whenever the diff touches migrations or schema files. Cite with `{ kind: "view", view: "database" }`.
- `journey-graph.json` + `screens/`: add when a finding concerns UI behavior. Capture screens from an export of the pinned commit.
- **Primers** (separate page): prefer teaching a concept inline in the walkthrough where it first appears. Keep a primer only for a packet with no walkthrough.
- **Labs** (`playgrounds/*.tsx` via `extraRoutes`): full-page labs behind a link. Prefer an inline visual in the walkthrough.
- **Code hunks**: static witnesses automatically cite the hunk covering their anchor; cite others with `{ kind: "hunk", id, line }`. Copy hunks via `git show <sha>:<path>` so bytes match verbatim. Annotations must explain what the code alone does not say.

`subsystems[]` powers the file accounting table ("Where the N files went"): assign every changed file to one area with a one-sentence summary, and set `skim: true` on mechanical areas. Run `lighttable classify --write` on refactors for moved-versus-edited tags.

## 9. Verify, inspect, build

```sh
npx lighttable verify --review <slug> --target-repo <repo>
npx lighttable qa --review <slug> --out /tmp/<slug>-qa
npx lighttable build --review <slug> --out ./<slug>-dist && npx lighttable preview --out ./<slug>-dist
```

Stay comfortably inside the reading budget and walkthrough pacing `verify` reports.
Once `qa` passes, open the desktop and phone screenshots and read them as a cold reviewer: the first screen, the walkthrough top to bottom, every inline visual, a revealed model check, and the quiz drawer. Fix clunky phrasing or crowding even when all automated gates pass.

## What to leave out

- Unproven claims. Move them to `unchecked` as facts, or cut them.
- Empty praise ("error handling looks good", "no UI issues"). Include `confirmed` checks only when a reader would otherwise worry.
- Diff narration. The reader can open the code; explain what it means.
- Hypothetical future issues ("if a second client is added later..."), cosmetic blockers, and edge cases excluded by `ownerContext.rules`.
- Process numbers in prose: test totals, capture counts, "checked 40 files". Put those in receipts.
- Internal codes (`T01`, `C2`) and raw ids in prose. Name the thing in plain words.
- Prior-round history in the main brief. Describe the code as it stands now.
- Mandatory views for every area. Most PRs need one or two views; many need none.
- A walkthrough that narrates the diff file by file, repeats findings, or explains basics the reader already knows. Teach the ideas the decision rests on.
- Analogies for familiar ideas, metaphors carried across paragraphs, or more than one analogy in a packet.
- Visuals for decoration. Build one only for a mechanism that moves.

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
