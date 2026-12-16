import assert from "node:assert/strict"
import { test } from "node:test"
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
