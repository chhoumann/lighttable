import assert from "node:assert/strict"
import { cpSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import path from "node:path"
import { test } from "node:test"
import { FIXTURES, lighttable, ROOT, tempDir } from "../helpers.ts"

/*
  lighttable reader-text prints what a reader meets on a review's brief
  page, in the order the page shows it, so a cold reader can audit the
  review from one command. Citations keep their label and lose their
  target; folded parts say they are folded.
*/

const DEMO = path.join(ROOT, "examples", "demo")
const REF_TARGET = /\]\((?:hunk|receipt|specimen|screen|view|projection|trace|primer|decision):/

/** Where each line starting with `heading` sits, failing when one is missing. */
function positions(text: string, headings: string[]): number[] {
  const lines = text.split("\n")
  return headings.map((heading) => {
    const at = lines.findIndex((line) => line === heading || line.startsWith(`${heading} `))
    assert.ok(at >= 0, `reader-text lacks "${heading}"`)
    return at
  })
}

test("reader-text prints the demo's brief page top to bottom, with citation labels and no targets", () => {
  const result = lighttable(["reader-text", "--dir", DEMO, "--review", "acme-ledger-pr42"])
  assert.equal(result.code, 0, result.output)
  const text = result.stdout
  const core = JSON.parse(readFileSync(path.join(DEMO, "acme-ledger-pr42", "data", "review-core.json"), "utf8"))
  const order = positions(text, [
    `# ${core.meta.title}`,
    "## Change brief",
    "Touches:",
    "Before:",
    "After:",
    "## Ready for your judgment",
    "## Example",
    "## Not checked",
    "## Key concepts",
    "## How it works",
    "## Decisions",
    "## Open questions",
  ])
  assert.deepEqual(order, [...order].sort((a, b) => a - b), "the parts print in the page's order")
  assert.ok(text.includes(`Touches: ${core.brief.touches}`))
  assert.ok(text.includes(core.brief.judgment))
  for (const fact of core.unchecked) assert.ok(text.includes(`- ${fact}`), `not checked lacks "${fact}"`)

  // The example is the specimen the brief shows, as a table of its rows.
  assert.match(text, /## Example\n\n### Entry je_1004 before and after reversal\n\nScenario: Journal lines\n\nTable entry_lines:\n\n\| Change \| entry \|/)
  // A citation reads as its label in brackets, code keeps its backticks, and no ref target leaks.
  assert.doesNotMatch(text, REF_TARGET)
  assert.match(text, /\[the reversal run\]/)
  assert.match(text, /`je_1011`/)
  // Evidence chips read as the page labels them, and a model check's answer is marked as folded.
  assert.match(text, /^Evidence: \[Reverse entry je_1004\], \[Code: [^\]]+\], \[Trace: Choosing a mirror entry over deleting\]$/m)
  assert.match(text, /^\*\*Check your model \(Predict\)\*\*$/m)
  assert.match(text, /^Folded until the reader answers:$/m)
  assert.match(text, /^- If they pick B, Correct: /m)
  assert.match(text, /^Options for the reviewer to pick:\n- Keep inline send and sweep stale pending rows \(Recommended\): /m)
  assert.match(text, /^For you: /m)
  // Routine calls fold into one list on the page, so they print as one-liners under a heading that says so.
  assert.match(text, /^### 3 routine calls, folded\n\n- \*\*Return the stored reversal on identical retries\*\* Repeating a call /m)
  assert.doesNotMatch(text, /\n{3,}/, "one blank line between blocks")
})

const howItWorks = (dir: string, review: string) => {
  const result = lighttable(["reader-text", "--dir", dir, "--review", review])
  assert.equal(result.code, 0, result.output)
  assert.doesNotMatch(result.stdout, REF_TARGET)
  return result.stdout
}

test("reader-text puts every view a walkthrough draws in words, and says what the page folds", () => {
  const text = howItWorks(FIXTURES, "acme-shop-pr42")
  // A diagram: its title, its nodes, edges and labels as Mermaid, then its caption.
  assert.match(text, /^\[Diagram: Where a refund goes\]\n\n```mermaid\nflowchart LR\n {2}D\[Refund dialog\] -->\|POST \/refunds\| S\[Refund service\]\n[^`]+```\n\nEach step with code opens it/m)
  // The map: its flows, the open one's first step, the rest folded, modules, connections and explainers.
  assert.match(text, /^\[Architecture map: Where the refund runs\]\n\nFlows to pick: One refund, start to finish \(open\); A charge at checkout\n\n\*\*Open flow: One refund, start to finish\*\* \(on the After map\)\n\nAn agent returns 20 euros of a paid order\.\n\n1\. Support console: The agent submits the refund dialog\. Data: 2,000 cents, a reason and a fresh request id\n\nFolded until the reader steps on:\n\n2\. Refunds API: /m)
  assert.match(text, /^7\. Refunds API: Its reply lands in the open transaction, [^\n]+ Data: The provider's reference$/m)
  assert.match(text, /^- Refunds API \(added, \+326 -0\): services\/api\/src\/refunds$/m)
  assert.match(text, /^- Support console -> Refunds API: POST \/refunds \(added\)$/m)
  assert.match(text, /^Folded until the reader opens a module:$/m)
  assert.match(text, /^- \*\*Refunds API\*\*\n {2}- After: [^\n]+\n {2}- Owns: Deciding which refunds go through[^\n]+\n {2}- Invariant: [^\n]*\[the row lock\][^\n]*\n {2}- Invariant: [^\n]+\n {2}- Key types: `refundOrder`, `RefundInput`$/m)
  assert.match(text, /^- \*\*Support console -> Refunds API\*\* POST \/refunds \(added\)\n {2}- Why: [^\n]+\n {2}- Data: Order id, amount in cents, reason, request id\n {2}- After: [^\n]+\n {2}- Data example: The refund request$/m)
  assert.match(text, /^Folded until the reader picks the flow "A charge at checkout":\n\n1\. Checkout: /m)
  // The schema: what each table, index, key and migration changes.
  assert.match(text, /^Lit: payments, refunds$/m)
  assert.match(text, /^- \*\*payments\*\* \(modified\)$/m)
  assert.match(text, /^ {2}- `refunded_cents` integer \(added\)$/m)
  assert.match(text, /^ {2}- Index `refunds_provider_ref_key` on provider_ref, unique \(added\)$/m)
  assert.match(text, /^- refunds\.order_id -> orders\.id \(added\): N:1, on delete RESTRICT$/m)
  assert.match(text, /^2\. Add refunded_cents and backfill \([^)]+\): Medium risk, One-way$/m)
  assert.match(text, /^Folded until the reader picks a migration:$/m)
  assert.match(text, /^ {2}- Add column payments\.refunded_cents: integer NOT NULL DEFAULT 0\.$/m)
  // The journey: the open screen with its callouts and ways on, the others folded.
  assert.match(text, /^Open at screen 2 of 4:\n\n2\. \*\*Refund dialog\*\* \(Support agent\): Amount and reason, [^\n]+\n {2}- Callout 1, Amount: /m)
  assert.match(text, /^ {2}- Refusal: Provider declines -> Provider declined$/m)
  assert.match(text, /^Folded until the reader steps to another screen:\n\n1\. \*\*Order page\*\*/m)
  // A packet's own visual is its caption: its slot id is for code.
  assert.match(text, /^\[Interactive visual\]\n\nThe request, the lock it takes, and the rows it writes\.$/m)
  for (const slot of ["refund-walkthrough", "refund-race"]) assert.ok(!text.includes(slot), `reader-text names the slot ${slot}`)
  // An option's media, data and folded trade-offs.
  assert.match(text, /^ {2}- Recording: A recording of one refund going through\n {2}- Data example: A refund row\n\n {4}Scenario: After the request$/m)
  assert.match(text, /^ {2}- Image: The refund dialog, with the balance as the limit\n {2}- Folded under Trade-offs:\n {4}- Pro: No refund ever waits\.\n {4}- Con: /m)
})

test("reader-text prints each codepath step beside its screen or data, its code and its run, and a data example's provenance", () => {
  const text = howItWorks(DEMO, "acme-ledger-pr42")
  assert.match(text, /^\[Codepath: From deferred notice to local retry in the console\]\n\n1\. Deferred banner confirms commit and offers retry\n\n {3}\[Screen: Committed; webhook deferred \(HTTP 504\)\] When the webhook [^\n]+\n\n {3}- Callout 1: Durable commit notice\n {3}- Callout 2: Retry Webhook Delivery\n\n {3}\[Code: Deferred webhook alert[^\]]+\] lines 75-82\n\n {3}\[Run: [^\]]+\]\n\nFolded until the reader steps on:\n\n2\. /m)
  assert.match(text, /^ {3}\[Data example: Entry je_1004 before and after reversal\]\n\n {3}Scenario: Journal lines\n\n {3}Table entry_lines:$/m)
  assert.match(text, /^ {3}Provenance: From the reversal probe at head\.$/m)
  for (const slot of ["idempotency-lab", "webhook-simulator"]) assert.ok(!text.includes(slot), `reader-text names the slot ${slot}`)
})

test("reader-text prints the schema's tables and its migrations once each, whichever block draws them first", () => {
  const reviews = tempDir("reader-text-schema")
  cpSync(path.join(FIXTURES, "acme-shop-pr42"), path.join(reviews, "acme-shop-pr42"), { recursive: true })
  const file = path.join(reviews, "acme-shop-pr42", "data", "walkthrough.json")
  const source = readFileSync(file, "utf8")
  for (const modes of [["migrations", "erd", "both"], ["erd", "migrations", "both"]]) {
    const walkthrough = JSON.parse(source)
    walkthrough.sections[2].blocks = modes.map((mode) => ({ kind: "schema", title: `As ${mode}`, mode }))
    writeFileSync(file, JSON.stringify(walkthrough))
    const text = howItWorks(reviews, "acme-shop-pr42")
    const part = (mode: string) => text.split(`[Database schema: As ${mode}]\n`)[1]!.split("\n[Database schema: ")[0]!.split("\n## ")[0]!
    const holds = (mode: string) => [/^Tables:$/m.test(part(mode)), /^Migrations, in the order they run:$/m.test(part(mode))]
    assert.deepEqual([holds("erd"), holds("migrations"), holds("both")], [[true, false], [false, true], [false, false]], modes.join(" then "))
    assert.match(part("both"), /^\nThe tables and migrations are those of the schema above\.\n/)
    assert.doesNotMatch(part("erd") + part("migrations"), /of the schema above/)
  }
  // The tables alone can repeat beside migrations no block has drawn yet, and a repeated list still says which one is open.
  const walkthrough = JSON.parse(source)
  walkthrough.sections[2].blocks = [{ kind: "schema", title: "First", mode: "erd" }, { kind: "schema", title: "Second" }, { kind: "schema", title: "Third", mode: "migrations", focus: ["m0043"] }]
  writeFileSync(file, JSON.stringify(walkthrough))
  const text = howItWorks(reviews, "acme-shop-pr42")
  assert.match(text, /^\[Database schema: Second\]\n\nThe tables are those of the schema above\.\n\nMigrations, in the order they run:$/m)
  assert.match(text, /^\[Database schema: Third\]\n\nThe migrations are those of the schema above\. Open here: 2\. Add refunded_cents and backfill\.$/m)
})

test("reader-text folds every screen's callouts and route under a journey that opens on its canvas", () => {
  const reviews = tempDir("reader-text-journey")
  cpSync(path.join(FIXTURES, "acme-shop-pr42"), path.join(reviews, "acme-shop-pr42"), { recursive: true })
  const file = path.join(reviews, "acme-shop-pr42", "data", "walkthrough.json")
  const walkthrough = JSON.parse(readFileSync(file, "utf8"))
  delete walkthrough.sections[2].blocks.find((block: { kind: string }) => block.kind === "journey").screenId
  writeFileSync(file, JSON.stringify(walkthrough))
  const graphFile = path.join(reviews, "acme-shop-pr42", "data", "journey-graph.json")
  const graph = JSON.parse(readFileSync(graphFile, "utf8"))
  graph.provenance = { mock: "Drawn for this fixture." }
  graph.screens[0].provenance = "mock"
  delete graph.screens[1].provenance
  writeFileSync(graphFile, JSON.stringify(graph))
  const text = howItWorks(reviews, "acme-shop-pr42")
  assert.match(text, /^Screens:\n\n1\. \*\*Order page\*\* \(Support agent\)\n {2}- Next: Clicks Refund -> Refund dialog$/m)
  assert.match(text, /^Folded until the reader opens a screen:\n\n1\. \*\*Order page\*\* \(Support agent\): [^\n]+\n {2}- Callout 1, Refund: New\. [^\n]+\n {2}- Route: \/orders\/ord_51\n {2}- Provenance: Drawn for this fixture\.\n2\. \*\*Refund dialog\*\* \(Support agent\): [^\n]+\n {2}- Callout 1, Amount: Defaults to the refundable balance\.\n {2}- Callout 2, Refund: /m)
})

test("reader-text says a Before-only flow runs on the Before map, and prints a map the page draws twice once", () => {
  const reviews = tempDir("reader-text-maps")
  cpSync(path.join(DEMO, "acme-ledger-pr57"), path.join(reviews, "acme-ledger-pr57"), { recursive: true })
  const file = path.join(reviews, "acme-ledger-pr57", "data", "walkthrough.json")
  const walkthrough = JSON.parse(readFileSync(file, "utf8"))
  walkthrough.sections[2].blocks.push({ kind: "system-map", title: "The old path", flow: "reject-before" }, { kind: "system-map", title: "The split", focus: ["n-uow", "n-repos"] })
  writeFileSync(file, JSON.stringify(walkthrough))
  const text = howItWorks(reviews, "acme-ledger-pr57")
  assert.match(text, /^Foundation, under the map:\n\n- Domain Errors \(added, \+38 -0\): src\/core\/errors\.js$/m)
  assert.match(text, /^\[Architecture map: The old path\]\n\n[^\n]+\n\n\*\*Open flow: The same rejection, before\*\* \(on the Before map\)$/m)
  assert.match(text, /^Lit: Store Facade, Focused Repositories\n\nThe modules, connections and other flows are those of the map above\.$/m)
  assert.equal(text.match(/^Folded until the reader opens a module:$/gm)?.length, 1)
})

test("reader-text prints a story example, a run that failed, and every packet when no review is named", () => {
  const story = lighttable(["reader-text", "--dir", FIXTURES, "--review", "acme-billing-pr7"])
  assert.equal(story.code, 0, story.output)
  assert.match(
    story.stdout,
    /## Example\n\n### One invoice email during a provider outage\n\nMaya's invoice goes out while [^\n]+\n\nBefore: The first send failed, [^\n]+\n\nAfter: The service waits one minute [^\n]+\n\nEvidence: \[The three tries, one by one\], \[Trace: Why retries stop at five\]\n\n## Not checked/,
  )

  const reviews = tempDir("reader-text")
  cpSync(path.join(DEMO, "acme-ledger-pr57"), path.join(reviews, "acme-ledger-pr57"), { recursive: true })
  const receiptsFile = path.join(reviews, "acme-ledger-pr57", "data", "receipts.json")
  const receipts = JSON.parse(readFileSync(receiptsFile, "utf8"))
  receipts.receipts.find((receipt: { id: string }) => receipt.id === "kept-state-head").exitCode = 1
  writeFileSync(receiptsFile, JSON.stringify(receipts))
  const failing = lighttable(["reader-text", "--dir", reviews])
  assert.equal(failing.code, 0, failing.output)
  assert.match(failing.stdout, /\[[^\]]+\] \(exit 1\)/, "a chip of a run that exited 1 says so")
  rmSync(reviews, { recursive: true, force: true })

  const all = lighttable(["reader-text", "--dir", DEMO])
  assert.equal(all.code, 0, all.output)
  const titles = all.stdout.split("\n").filter((line) => line.startsWith("# "))
  assert.equal(titles.length, 2, "both demo reviews print")
  assert.match(all.stdout, /\n---\n\n# /)
})

test("reader-text names a packet that does not load, and points at verify", () => {
  const reviews = tempDir("reader-text-broken")
  cpSync(path.join(FIXTURES, "acme-billing-pr7"), path.join(reviews, "acme-billing-pr7"), { recursive: true })
  const coreFile = path.join(reviews, "acme-billing-pr7", "data", "review-core.json")
  const core = JSON.parse(readFileSync(coreFile, "utf8"))
  delete core.brief.example.setup
  writeFileSync(coreFile, JSON.stringify(core))
  const result = lighttable(["reader-text", "--dir", reviews])
  assert.equal(result.code, 1, result.output)
  assert.match(result.stderr, /^acme-billing-pr7 does not load: brief\.example\.setup must be a string\. Run lighttable verify --review acme-billing-pr7 for every problem\.$/m)
  rmSync(reviews, { recursive: true, force: true })
})
