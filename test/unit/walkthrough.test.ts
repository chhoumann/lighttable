import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import path from "node:path"
import { test } from "node:test"
import { narrativeRefs, parseRef, tokenize } from "../../src/kit/narrative/inline.ts"
import { defineReview, fromDataPack, type DataPack } from "../../src/kit/packet.ts"
import { buildQuizPrompt } from "../../src/kit/quizPrompt.ts"
import type { ReviewDefinition } from "../../src/types/review.ts"
import { ROOT } from "../helpers.ts"

/* The walkthrough as the app reads it: rich text, the packet boundary, and the "Quiz me" export. */

const DEMO = path.join(ROOT, "examples", "demo", "acme-ledger-pr42", "data")
const json = (name: string) => JSON.parse(readFileSync(path.join(DEMO, name), "utf8"))
const pack = (): DataPack => ({ core: json("review-core.json"), receipts: json("receipts.json"), specimens: json("data-specimens.json"), walkthrough: json("walkthrough.json") })

test("rich text splits into code spans, citations and plain text, and keeps a target that is not a ref for verify to name", () => {
  assert.deepEqual(tokenize("Run `node --test`, then read [the log](receipt:tests-head) and [the hunk](hunk:reversal-tx#33)."), [
    { kind: "text", text: "Run " },
    { kind: "code", text: "node --test" },
    { kind: "text", text: ", then read " },
    { kind: "ref", label: "the log", ref: { kind: "receipt", id: "tests-head" } },
    { kind: "text", text: " and " },
    { kind: "ref", label: "the hunk", ref: { kind: "hunk", id: "reversal-tx", line: 33 } },
    { kind: "text", text: "." },
  ])
  assert.deepEqual(tokenize("See [the commit](commit:abc)."), [
    { kind: "text", text: "See " },
    { kind: "bad-ref", label: "the commit", raw: "commit:abc" },
    { kind: "text", text: "." },
  ])
  assert.deepEqual(parseRef("view:database/mig-006"), { kind: "view", view: "database", id: "mig-006" })
  assert.deepEqual(parseRef("view:file-tree"), { kind: "view", view: "file-tree" })
  assert.equal(parseRef("view:galaxy"), null, "a view must be one of the architecture tabs")
  assert.equal(parseRef("receipt:tests-head#4"), null, "only a hunk takes a line")
  assert.deepEqual(parseRef("projection:ledger-schema"), { kind: "projection", id: "ledger-schema" })
  assert.deepEqual(tokenize("Read [the extraction](projection:ledger-schema)."), [
    { kind: "text", text: "Read " },
    { kind: "ref", label: "the extraction", ref: { kind: "projection", id: "ledger-schema" } },
    { kind: "text", text: "." },
  ])
})

test("the walkthrough's citations include inline refs, evidence lists, the specimens its blocks show and its diagrams' linked nodes", () => {
  const sections = [
    {
      id: "s",
      kind: "custom",
      title: "S",
      lead: "See [the run](receipt:r1).",
      blocks: [
        { kind: "specimen", specimenId: "rows" },
        { kind: "diagram", source: "flowchart LR\n  A --> B", nodeLinks: { A: "hunk:h2#4", B: "not a ref" } },
      ],
      checks: [{ id: "c", kind: "predict", prompt: "P", reveal: "R", evidence: [{ kind: "hunk", id: "h" }] }],
    },
  ]
  assert.deepEqual(narrativeRefs(sections), [
    { where: "walkthrough section s lead", ref: { kind: "receipt", id: "r1" } },
    { where: "walkthrough section s blocks[0]", ref: { kind: "specimen", id: "rows" } },
    { where: "walkthrough section s blocks[1].nodeLinks.A", ref: { kind: "hunk", id: "h2", line: 4 } },
    { where: "walkthrough section s check c evidence[0]", ref: { kind: "hunk", id: "h" } },
  ])
  // Once loaded, a node link is already a ref, and it counts the same.
  const loaded = [{ ...sections[0]!, blocks: [{ kind: "diagram", source: "flowchart LR\n  A --> B", nodeLinks: { A: { kind: "receipt", id: "r2" } } }] }]
  assert.deepEqual(narrativeRefs(loaded).map((item) => item.ref)[1], { kind: "receipt", id: "r2" })
})

test("fromDataPack parses a diagram's node links into refs, and fails one that is not a ref", () => {
  const diagram = (nodeLinks: unknown) => {
    const data = pack()
    data.walkthrough!.sections[0]!.blocks!.push({ kind: "diagram", source: "flowchart LR\n  A --> B", nodeLinks })
    return data
  }
  const block = fromDataPack(diagram({ B: "receipt:replay-head", A: "view:database/mig-006" })).walkthrough![0]!.blocks!.at(-1)
  assert.deepEqual(block, { kind: "diagram", source: "flowchart LR\n  A --> B", nodeLinks: { B: { kind: "receipt", id: "replay-head" }, A: { kind: "view", view: "database", id: "mig-006" } } })
  assert.throws(() => fromDataPack(diagram({ B: "receipts/replay-head.log" })), /walkthrough\.sections\[0\]\.blocks\[\d+\]\.nodeLinks\.B: "receipts\/replay-head\.log" is not a ref\./)
  assert.throws(() => fromDataPack(diagram(["hunk:a"])), /walkthrough\.sections\[0\]\.blocks\[\d+\]\.nodeLinks must map a node id to a ref/)
})

test("fromDataPack parses the walkthrough's vocabularies, and fails a kind outside them", () => {
  const review = fromDataPack(pack())
  assert.deepEqual(
    review.walkthrough?.map((section) => section.kind),
    ["first-principles", "what-changed", "first-principles", "tradeoffs", "rollout"],
  )
  assert.equal(review.conceptMap?.length, 5)
  const bad = pack()
  bad.walkthrough!.sections[3]!.tradeoffs![0]!.kind = "hack"
  assert.throws(() => fromDataPack(bad), /walkthrough\.sections\[3\]\.tradeoffs\[0\]\.kind: "hack" is not one of shortcut, nonstandard-better, unverified/)
})

test("defineReview fails a walkthrough visual whose slot the packet does not register", () => {
  const data = fromDataPack(pack())
  const Lab = () => null
  assert.doesNotThrow(() => defineReview({ ...data, visuals: [{ id: "idempotency-lab", component: Lab }, { id: "webhook-simulator", component: Lab }] }))
  assert.throws(() => defineReview({ ...data, visuals: [{ id: "idempotency-lab", component: Lab }] }), /walkthrough section "notices" shows visual "webhook-simulator", which defineReview\(\{ visuals \}\) does not register/)
})

test("the tutor prompt carries the PR, its pillars, tradeoffs and proven runs, and the Socratic rules", () => {
  const review = { id: "acme-ledger-pr42", ...fromDataPack(pack()) } as ReviewDefinition
  const prompt = buildQuizPrompt(review)
  assert.match(prompt, /^You are a Socratic tutor\. Your student is reviewing pull request acme\/ledger#42,/)
  for (const pillar of review.conceptMap!) assert.ok(prompt.includes(`**${pillar.name}**`), `the prompt lacks the pillar ${pillar.name}`)
  assert.match(prompt, /- Shortcut: \*\*Webhooks go out inline, not from the outbox\*\*\./)
  assert.match(prompt, /- Unverified assumption: \*\*The lifecycle backfill runs as one statement\*\*\. .* How to verify: Restore a production-sized copy/)
  assert.match(prompt, /- The same reversal request sent twice over HTTP \(exit 0 at head 5ead60774\)\n\n```\nfirst: HTTP 201, x-idempotent-replay: absent\n/)
  assert.ok(!/\]\((?:receipt|hunk|view):/.test(prompt), "citations become their labels")
  for (const rule of ["Ask exactly one question at a time", "predict", "spot the flaw", "devil's advocate", "from 0 (no model yet) to 5", "Give no praise and no flattery", '"just tell me"', '"save state"', "`resume from:`"]) {
    assert.ok(prompt.includes(rule), `the prompt lacks "${rule}"`)
  }
  assert.match(prompt, /Begin with one question on "Reversal by mirror entry"\.\n$/)
})
