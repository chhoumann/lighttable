import { describe, test } from "node:test"
import { hostileInputs, sampleDiff, sampleDocument } from "../scripts/samples.ts"
import { hunkLines, parseDiff } from "../src/diff.ts"
import { parseDocument } from "../src/parse.ts"
import { ranNoTests } from "../src/tests.ts"
import { findLeaks } from "../src/text.ts"
import { scales } from "./scales.ts"

/* A file of its own, so that its long checks run beside those of the parser. */

describe("speed", () => {
  test("MDX parsing scales with document size", () => {
    const small = sampleDocument(40)
    parseDocument(small)
    scales("MDX", parseDocument, small, sampleDocument(400))
  })

  test("parsing, numbering and scanning scale up to a 5,000-line diff", () => {
    const [small, large] = [sampleDiff(500), sampleDiff(5000)]
    // sampleDiff grows the file count. Grow one hunk too, so recounting every preceding line is visible.
    const hunk = (pairs: number) => `@@ -1,${pairs} +1,${pairs} @@\n${"-old value\n+new value\n".repeat(pairs)}`
    scales("diff", (text) => parseDiff(text).forEach((file) => file.hunks.forEach(hunkLines)), small, large)
    scales("line numbering", hunkLines, hunk(250), hunk(2500))
    scales("diff leak scan", findLeaks, small, large)
  })

  test("parsing and both scans scale up to 50 KB of hostile input", () => {
    const small = hostileInputs(5 * 1024)
    // Parsing these stops at the depth limit checked above. Both scanners still read the entire input.
    const depthLimited = ["nested quotes", "nested lists", "nested images", "emphasis inside emphasis"]
    for (const [name, text] of Object.entries(hostileInputs())) {
      if (!depthLimited.includes(name)) scales(`parsing ${name}`, parseDocument, small[name]!, text)
      scales(`leak scan of ${name}`, findLeaks, small[name]!, text)
      scales(`test scan of ${name}`, (stdout) => ranNoTests({ stdout, stderr: "" }, "/"), small[name]!, text)
    }
  })
})
