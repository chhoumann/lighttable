import assert from "node:assert/strict"
import { test } from "node:test"
import { ltAnchor } from "../../src/kit/anchors.ts"
import { parseAnchor, tryParseAnchor } from "../../src/kit/code/anchors.ts"
import { hunkStructure } from "../../src/kit/structural.ts"

test("malformed anchors have no structural annotations and fail strict parsing", () => {
  for (const anchor of ["1234567:x:0", "123456:x:1", "1234567:x:10-5"]) {
    assert.equal(tryParseAnchor(anchor), null, anchor)
    assert.throws(() => parseAnchor(anchor), /Malformed code anchor/, anchor)
    assert.deepEqual(hunkStructure(anchor, new Map()), {}, anchor)
  }
  assert.equal(tryParseAnchor(null), null)
  assert.deepEqual(tryParseAnchor("1234567:x:1"), { sha: "1234567", path: "x", start: 1, end: 1 })
})

test("feedback anchor names are deterministic, built from packet ids alone, and drop into a selector as they are", () => {
  const names = {
    step: ltAnchor.step("submit"),
    scenario: ltAnchor.scenario("refund-row", "replay"),
    hunk: ltAnchor.hunk("reversal-tx"),
    newLine: ltAnchor.line("reversal-tx", "new", 81),
    oldLine: ltAnchor.line("reversal-tx", "old", 81),
    excerptLine: ltAnchor.line("migration-sql", "excerpt", 3),
    note: ltAnchor.note("reversal-tx", "new", 81),
    noteCard: ltAnchor.noteCard("reversal-tx", "new", 81),
    trace: ltAnchor.traceExcerpt("mirror-choice"),
    systemNode: ltAnchor.systemNode("tx"),
    diff: ltAnchor.diff("system", "tx"),
    diagramDiff: ltAnchor.diff("one-reversal-3", "tx"),
  }
  assert.deepEqual(names, {
    step: "step:submit",
    scenario: "specimen:refund-row:scenario:replay",
    hunk: "hunk:reversal-tx",
    newLine: "hunk:reversal-tx:new:81",
    oldLine: "hunk:reversal-tx:old:81",
    excerptLine: "hunk:migration-sql:excerpt:3",
    note: "note:reversal-tx:new:81",
    noteCard: "note:reversal-tx:new:81:card",
    trace: "trace:mirror-choice:excerpt",
    systemNode: "system:node:tx",
    diff: "diff:system:tx",
    diagramDiff: "diff:one-reversal-3:tx",
  })
  // A context line has an anchor on each side, and a card's name never collides with its trigger's.
  assert.notEqual(names.newLine, names.oldLine)
  assert.notEqual(names.note, names.noteCard)
  for (const name of Object.values(names)) assert.match(name, /^[a-zA-Z0-9._:-]+$/, name)
})
