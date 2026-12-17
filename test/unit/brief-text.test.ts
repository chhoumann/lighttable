import assert from "node:assert/strict"
import { test } from "node:test"
import { plainText, tokenize } from "../../src/kit/narrative/inline.ts"
import type { ReviewIndex } from "../../src/kit/ReviewContext.tsx"
import { refTarget } from "../../src/kit/viewRefs.ts"
import type { LoadedReview, Receipt } from "../../src/types/review.ts"

/* What the reading flow reads out of rich text, and the names its links to runs take. RichText renders these tokens. */

const BASE = "a".repeat(40)
const HEAD = "b".repeat(40)
const run = (id: string, sha: string, command: string, label?: string): Receipt => ({
  id,
  command,
  sha,
  exitCode: 0,
  excerpt: "ok",
  log: `receipts/${id}.log`,
  logSha256: "0".repeat(64),
  durationMs: 1,
  ...(label && { label }),
})

function setup(receipts: Receipt[]) {
  const review = { meta: { base: BASE, head: HEAD }, receipts, hunks: [], specimens: [], projectionFiles: {} } as unknown as LoadedReview
  const index = { receipts: new Map(receipts.map((receipt) => [receipt.id, receipt])) } as unknown as ReviewIndex
  return { review, index }
}

test("backtick spans are code, an unpaired backtick and markup stay text, and a reader sees a citation's label", () => {
  assert.deepEqual(tokenize("retryWebhook() checks only `requireWriteClient`."), [
    { kind: "text", text: "retryWebhook() checks only " },
    { kind: "code", text: "requireWriteClient" },
    { kind: "text", text: "." },
  ])
  assert.deepEqual(tokenize("An unpaired ` stays as written."), [{ kind: "text", text: "An unpaired ` stays as written." }])
  assert.deepEqual(tokenize("<b> is text, `<b>` is code"), [{ kind: "text", text: "<b> is text, " }, { kind: "code", text: "<b>" }, { kind: "text", text: " is code" }])
  assert.equal(plainText("See [the run](receipt:gone) or [the commit](commit:abc), with `code`."), "See the run or the commit, with code.")
})

test("a run is named by its label, or by its side and id", () => {
  const { review, index } = setup([run("suite-base", BASE, "npm test"), run("suite-head", HEAD, "npm test"), run("named-base", BASE, "npm run lint", "Lint at the base")])
  const label = (id: string, extra: { label?: string } = {}) => refTarget({ kind: "receipt", id, ...extra }, review, index)?.label
  assert.equal(label("suite-base"), "Base run: suite-base")
  assert.equal(label("suite-head"), "Head run: suite-head")
  assert.equal(label("named-base"), "Lint at the base")
  assert.equal(label("suite-base", { label: "The suite before the change" }), "The suite before the change")
  assert.equal(label("missing"), undefined)
})
