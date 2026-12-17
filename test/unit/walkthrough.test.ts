import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import path from "node:path"
import { test } from "node:test"
import { narrativeJourneys, narrativeRefs, narrativeTexts, parseRef, tokenize } from "../../src/kit/narrative/inline.ts"
import { fromDataPack } from "../../src/kit/packet.ts"
import { ROOT } from "../helpers.ts"

/* The reading flow as the app and verify read it: rich text, the refs it cites, and the packet boundary. */

const DEMO = path.join(ROOT, "examples", "demo", "acme-ledger-pr42", "data")
const json = (name: string) => JSON.parse(readFileSync(path.join(DEMO, name), "utf8"))
const pack = () => ({
  core: json("review-core.json"),
  receipts: json("receipts.json"),
  specimens: json("data-specimens.json"),
  walkthrough: json("walkthrough.json"),
  journeys: json("journey-graph.json"),
  databaseSchema: json("database-schema.json"),
  primers: json("primers.json"),
  decisions: json("decisions.json"),
  traces: json("traces.json"),
})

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
  for (const kind of ["projection", "trace", "primer", "decision"] as const) assert.deepEqual(parseRef(`${kind}:some-id`), { kind, id: "some-id" })
  assert.equal(parseRef("finding:old-id"), null, "findings are gone")
})

test("the reading flow's citations include inline refs, evidence and see lists, the specimens and screens its blocks show, its inline maps and its diagrams' linked nodes", () => {
  const walkthrough = [
    {
      id: "s",
      title: "S",
      lead: "See [the run](receipt:r1).",
      blocks: [
        { kind: "specimen", specimenId: "rows" },
        { kind: "diagram", source: "flowchart LR\n  A --> B", nodeLinks: { A: "hunk:h2#4", B: "not a ref" } },
        { kind: "system-map", focus: ["api"] },
        { kind: "schema" },
        { kind: "journey", journeyId: "j1", screenId: "s2" },
        { kind: "media", screenId: "s3", alt: "A screen" },
      ],
      checks: [{ id: "c", kind: "predict", prompt: "P", reveal: "R", evidence: [{ kind: "hunk", id: "h" }] }],
    },
  ]
  const decisions = [{ id: "d", kind: "judgment", summary: "See [the notes](trace:t1).", choice: "C", why: "W", evidence: [{ kind: "decision", id: "d2" }] }]
  const primers = [{ id: "p", summary: "S", explanation: "E", whyItMatters: "W", scenario: { setup: "Read [it](primer:p2).", steps: ["One"] } }]
  const openQuestions = [{ id: "q", title: "Q", summary: "S", see: [{ kind: "view", view: "database" }] }]
  assert.deepEqual(narrativeRefs({ walkthrough, decisions, primers, openQuestions }), [
    { where: "walkthrough section s lead", ref: { kind: "receipt", id: "r1" } },
    { where: "primer p scenario.setup", ref: { kind: "primer", id: "p2" } },
    { where: "decision d summary", ref: { kind: "trace", id: "t1" } },
    { where: "walkthrough section s check c evidence[0]", ref: { kind: "hunk", id: "h" } },
    { where: "walkthrough section s blocks[0]", ref: { kind: "specimen", id: "rows" } },
    { where: "walkthrough section s blocks[1].nodeLinks.A", ref: { kind: "hunk", id: "h2", line: 4 } },
    { where: "walkthrough section s blocks[2]", ref: { kind: "view", view: "system" } },
    { where: "walkthrough section s blocks[3]", ref: { kind: "view", view: "database" } },
    { where: "walkthrough section s blocks[4].screenId", ref: { kind: "screen", id: "s2" } },
    { where: "walkthrough section s blocks[5].screenId", ref: { kind: "screen", id: "s3" } },
    { where: "decision d evidence[0]", ref: { kind: "decision", id: "d2" } },
    { where: "open question q see[0]", ref: { kind: "view", view: "database" } },
  ])
  assert.deepEqual(narrativeJourneys(walkthrough), [{ where: "walkthrough section s blocks[4]", journeyId: "j1" }])
  // Once loaded, a node link is already a ref, and it counts the same.
  const loaded = [{ ...walkthrough[0]!, blocks: [{ kind: "diagram", source: "flowchart LR\n  A --> B", nodeLinks: { A: { kind: "receipt", id: "r2" } } }] }]
  assert.ok(narrativeRefs({ walkthrough: loaded }).some((item) => item.where === "walkthrough section s blocks[0].nodeLinks.A" && item.ref.kind === "receipt" && item.ref.id === "r2"))
})

test("a routine decision shows only its summary until opened, so the rest is off the reading pace", () => {
  const decisions = [{ id: "r", kind: "routine", summary: "S", choice: "C", why: "W", alternatives: ["A"] }, { id: "j", kind: "judgment", summary: "S", choice: "C", why: "W" }]
  const shown = narrativeTexts({ decisions }).filter((text) => !text.hidden).map((text) => text.where)
  assert.deepEqual(shown, ["decision r summary", "decision j summary", "decision j choice", "decision j why"])
})

test("fromDataPack parses a diagram's node links into refs, and fails one that is not a ref", () => {
  const diagram = (nodeLinks: unknown) => {
    const data = pack()
    data.walkthrough.sections[0].blocks.push({ kind: "diagram", source: "flowchart LR\n  A --> B", nodeLinks })
    return data
  }
  const block = fromDataPack(diagram({ B: "receipt:replay-head", A: "view:database/mig-006" })).walkthrough![0]!.blocks.at(-1)
  assert.deepEqual(block, { kind: "diagram", source: "flowchart LR\n  A --> B", nodeLinks: { B: { kind: "receipt", id: "replay-head" }, A: { kind: "view", view: "database", id: "mig-006" } } })
  assert.throws(() => fromDataPack(diagram({ B: "receipts/replay-head.log" })), /walkthrough\.sections\[0\]\.blocks\[\d+\]\.nodeLinks\.B: "receipts\/replay-head\.log" is not a ref\./)
  assert.throws(() => fromDataPack(diagram(["hunk:a"])), /walkthrough\.sections\[0\]\.blocks\[\d+\]\.nodeLinks must map a node id to a ref/)
})

test("fromDataPack is strict: a block kind outside the vocabulary or a field nobody reads fails at load", () => {
  const review = fromDataPack(pack())
  assert.deepEqual(review.walkthrough?.map((section) => section.id), ["undo-safely", "one-reversal", "notices", "rollout"])
  assert.equal(review.primers?.length, 2)
  assert.deepEqual(review.decisions?.map((decision) => decision.kind), ["judgment", "judgment", "judgment", "routine", "routine", "routine"])
  const analogy = pack()
  analogy.walkthrough.sections[0].blocks.push({ kind: "analogy", text: "A coat check." })
  assert.throws(() => fromDataPack(analogy), /walkthrough\.sections\[0\]\.blocks\[\d+\]\.kind: "analogy" is not one of prose, callout, /)
  const conceptMap = pack()
  conceptMap.walkthrough.conceptMap = []
  assert.throws(() => fromDataPack(conceptMap), /walkthrough\.conceptMap is not a field here; use sections/)
  const verdict = pack()
  verdict.core.meta.verdict = { status: "HOLD", title: "Fix it." }
  assert.throws(() => fromDataPack(verdict), /^Error: meta\.verdict is not a field here; use repository, /)
})
