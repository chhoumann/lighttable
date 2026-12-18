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
    "## Before you judge",
    "## Decisions",
    "## How it works",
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
