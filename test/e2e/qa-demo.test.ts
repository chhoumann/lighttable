import assert from "node:assert/strict"
import { readFileSync, rmSync } from "node:fs"
import path from "node:path"
import { test } from "node:test"
import { CLI, qaFailure, ROOT, runAsync } from "../helpers.ts"
import { GATES, type Capture } from "./qa-shared.ts"

/*
  lighttable qa for real, in Google Chrome, over the flagship demo, from this checkout.
  The screenshots stay in DEMO_OUT for a person to look at.
*/
const DEMO_OUT = process.env.LIGHTTABLE_QA_DEMO_OUT ?? "/tmp/lighttable-qa-demo"
const DEMO = path.join(ROOT, "examples", "demo")

test("qa passes every gate in all four viewports over both demo reviews", async () => {
  rmSync(DEMO_OUT, { recursive: true, force: true })
  const qa = await runAsync(process.execPath, [CLI, "qa", "--dir", DEMO, "--all", "--out", DEMO_OUT])
  assert.equal(qa.code, 0, qaFailure(qa))
  const report = JSON.parse(readFileSync(path.join(DEMO_OUT, "report.json"), "utf8"))
  const summary = report.summary
  assert.equal(report.pass, true)
  assert.deepEqual(summary.reviews, ["acme-ledger-pr42", "acme-ledger-pr57"])
  assert.equal(summary.passed, summary.screenshots)
  for (const key of GATES) assert.equal(summary[key], 0, `${key} is ${summary[key]}`)
  assert.ok(summary.contrastChecked > 0)
  assert.ok(summary.touchChecked > 0)
  assert.equal(summary.briefsChecked, 8, "both briefs are checked for the fold in all four viewports")
  const statesOf = (review: string) => report.interactions.filter((item: Capture) => item.review === review).map((item: Capture) => item.id)
  for (const state of ["structural-filter-chips", "question-proof-static", "brief-areas-open", "primers", "decisions", "decisions-routine-open", "trace-excerpt", "inline-maps", "anchor-popover"]) {
    assert.ok(statesOf("acme-ledger-pr57").includes(state), `acme-ledger-pr57 lacks state ${state}`)
  }
  for (const state of ["question-proof-executed", "question-proof-static", "lab-replay-200", "sim-crash-pending", "architecture-database", "walkthrough-visuals", "model-checks-revealed", "primers", "decisions", "decisions-routine-open", "trace-excerpt", "inline-maps", "decision-options", "feedback-draft", "feedback-receipt", "anchor-popover"]) {
    assert.ok(statesOf("acme-ledger-pr42").includes(state), `acme-ledger-pr42 lacks state ${state}`)
  }
  for (const state of ["walkthrough-visuals", "model-checks-revealed", "rollback-kept-object", "map-changed-only"]) {
    assert.ok(statesOf("acme-ledger-pr57").includes(state), `acme-ledger-pr57 lacks state ${state}`)
  }
  // Three inline visuals in four viewports, each with a size and nothing past its frame; every model check answered; both trace excerpts opened.
  assert.equal(summary.visualsChecked, 12)
  assert.equal(summary.modelCheckStates, 8)
  assert.equal(summary.traceStates, 8)
  // The walkthrough's citation of the schema extraction opens its drawer, with the extracted changes open, in all four viewports: capped at the preview's 50 rows.
  const projection = report.interactions.filter((item: Capture & { result?: { rows?: number } }) => item.id === "walkthrough-projection-cite")
  assert.deepEqual(projection.map((item: Capture) => item.config).sort(), ["desktop-dark", "desktop-light", "mobile-dark", "mobile-light"])
  for (const item of projection) assert.equal(item.result?.rows, 50, `${item.config} shows ${item.result?.rows} change rows`)
  // The drawer lists the one rule enforce judged, whether an inline citation or the drawn schema's source opened it.
  for (const id of ["walkthrough-projection-cite", "architecture-database-source"]) {
    const opened = report.interactions.filter((item: Capture) => item.review === "acme-ledger-pr42" && item.id === id)
    assert.equal(opened.length, 4, `${id} runs in all four viewports`)
    for (const item of opened as (Capture & { result?: { rules?: number } })[]) assert.equal(item.result?.rules, 1, `${item.config} ${id} lists ${item.result?.rules} rules`)
  }
  console.log(`demo qa ${summary.passed}/${summary.screenshots} captures pass, ${summary.contrastChecked} contrast checks, screenshots in ${DEMO_OUT}`)
})
