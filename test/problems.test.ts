import assert from "node:assert/strict"
import { describe, test } from "node:test"
import { parseDocument } from "../src/parse.ts"
import { problem } from "./problem.ts"

/* A file of its own, so that its deeply nested documents parse beside the tests in parser.test.ts. */

describe("problems name the line and column", () => {
  for (const [source, expected] of [
    ["One.\n\nTwo {", /^3:6 Unexpected end of file in expression/],
    ["One.\n\n  <b>x", /^3:3 Expected a closing tag for `<b>`/],
    ["# A\n\n<Callout>\n\nnever closed\n", /^3:1 Expected a closing tag for `<Callout>`/],
    ["x\n\n{a b}", /^3:\d Could not parse expression/],
    ["x\n\n- y\n\n  <Html title=\"a\">\n  z", /^5:3 <Html> is never closed/],
    ["<Html>a</Html> b", /^1:16 Text after <\/Html> belongs on a line of its own/],
    ["a\n\nb <!-- c\n\nd", /^3:3 This comment is never closed/],
    ["---\ntitle: x\n---\n\n<Nope />", /^5:1 there is no component <Nope>/],
    ["x\n\n" + "> ".repeat(4000) + "x", /^3:2001 this nests too deeply/],
    ["1. ".repeat(4000) + "x", /^1:3001 this nests too deeply/],
    ["![".repeat(1002) + "x" + "](u)".repeat(1002), /^1:3 this nests too deeply/],
    ["x\n\n" + "*a ".repeat(1002) + "x" + " b*".repeat(1002), /^3:4 this nests too deeply/],
  ] as const) test(JSON.stringify(source.slice(0, 40)), () => assert.match(problem(source), expected))

  test("a component the document declares or imports is not missing", () => {
    for (const source of ['import { A } from "./a.tsx"\n\n<A />', "export const B = () => 1\n\n<B />", "export const { E, x: F = 1, ...G } = {}, [H] = []\n\n<E /><F /><G /><H />", 'import * as C from "./c.tsx"\n\n<C.D />']) assert.deepEqual(parseDocument(source).problems, [])
  })
})
