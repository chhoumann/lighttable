import assert from "node:assert/strict"
import { test } from "node:test"
import { createElement, Fragment } from "react"
import { renderToStaticMarkup } from "react-dom/server"
import { inlineCode } from "../../src/kit/inlineCode.ts"
import type { ReviewIndex } from "../../src/kit/ReviewContext.tsx"
import { refTarget } from "../../src/kit/viewRefs.ts"
import type { Finding, Receipt, ReviewDefinition } from "../../src/types/review.ts"

/* What the brief shows for a finding's prose and its links to runs. */

const markup = (text: string) => renderToStaticMarkup(createElement(Fragment, null, ...inlineCode(text)))

test("backtick spans in a finding's prose render as code, and nothing else changes", () => {
  assert.equal(
    markup("retryWebhook() checks only `requireWriteClient`, so `cli_admin_01` resends."),
    'retryWebhook() checks only <code class="lt-inline-code">requireWriteClient</code>, so <code class="lt-inline-code">cli_admin_01</code> resends.',
  )
  assert.equal(markup("No code here."), "No code here.")
  assert.equal(markup("An unpaired ` stays as written."), "An unpaired ` stays as written.")
  assert.equal(markup("<b> is text, `<b>` is code"), '&lt;b&gt; is text, <code class="lt-inline-code">&lt;b&gt;</code> is code')
})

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
  const review = { meta: { base: BASE, head: HEAD }, receipts, hunks: [], specimens: [] } as unknown as ReviewDefinition
  const index = { receipts: new Map(receipts.map((receipt) => [receipt.id, receipt])) } as unknown as ReviewIndex
  const finding = { id: "f", severity: "confirmed", title: "t", claim: "c", proof: { kind: "executed", receiptId: "probe-head" } } as Finding
  return { review, index, finding }
}

test("a base run is called the same run only when it ran the finding's own command", () => {
  const { review, index, finding } = setup([
    run("probe-head", HEAD, "node probe.mjs"),
    run("probe-base", BASE, "node probe.mjs"),
    run("suite-base", BASE, "npm test"),
    run("named-base", BASE, "npm run lint", "Lint at the base"),
  ])
  const label = (id: string, extra: { label?: string } = {}) => refTarget({ kind: "receipt", id, ...extra }, review, index, finding)?.label
  assert.equal(label("probe-base"), "The same run at the base")
  assert.equal(label("suite-base"), "Base run: suite-base")
  assert.equal(label("named-base"), "Lint at the base")
  assert.equal(label("suite-base", { label: "The suite before the change" }), "The suite before the change")
  assert.equal(refTarget({ kind: "receipt", id: "probe-base" }, review, index)?.label, "Base run: probe-base", "without the finding there is no run to compare")
})
