import assert from "node:assert/strict"
import { parseDocument } from "../src/parse.ts"

/** The first mistake a document has, with its place. */
export const problem = (source: string) => {
  const [first] = parseDocument(source).problems
  assert.ok(first, `expected a problem in ${JSON.stringify(source.slice(0, 60))}`)
  return `${first.line}:${first.column} ${first.message}`
}
