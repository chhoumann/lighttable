import assert from "node:assert/strict"
import { existsSync, readFileSync, rmSync } from "node:fs"
import path from "node:path"
import { test } from "node:test"
import { CLI, FIXTURES, ROOT, runAsync } from "../helpers.ts"

/*
  lighttable qa for real, in Google Chrome, over both fixture packets and
  over the flagship demo, from this checkout. The screenshots stay in OUT
  and DEMO_OUT for a person to look at.
*/
const OUT = process.env.LIGHTTABLE_QA_OUT ?? "/tmp/lighttable-qa-engineering"
const DEMO_OUT = process.env.LIGHTTABLE_QA_DEMO_OUT ?? "/tmp/lighttable-qa-demo"
const DEMO = path.join(ROOT, "examples", "demo")

const GATES = [
  "consoleErrors",
  "failedRequests",
  "brokenImages",
  "overflowFailures",
  "contrastViolations",
  "contrastSkipped",
  "codeViewerMaxShiftPx",
  "edgeLabelOverlaps",
  "labelsOnNodes",
  "markerOverlaps",
  "nodeOverlaps",
  "edgesThroughNodes",
  "canvasesOpenClipped",
  "canvasesOpenEmpty",
]

interface Capture {
  config: string
  review: string | null
  route?: string
  id?: string
  screenshot: string
  pass: boolean
}

test("qa passes every gate in all four viewports over both fixture packets", async () => {
  rmSync(OUT, { recursive: true, force: true })
  const qa = await runAsync(process.execPath, [CLI, "qa", "--dir", FIXTURES, "--all", "--out", OUT])
  assert.equal(qa.code, 0, qa.output.slice(-4000))
  const report = JSON.parse(readFileSync(path.join(OUT, "report.json"), "utf8"))
  const summary = report.summary
  assert.equal(report.pass, true)
  for (const key of GATES) assert.equal(summary[key], 0, `${key} is ${summary[key]}`)
  assert.ok(summary.contrastChecked > 0)
  assert.deepEqual(summary.reviews, ["acme-billing-pr7", "acme-shop-pr42"])

  const captures: Capture[] = [...report.pages, ...report.interactions]
  assert.equal(captures.length, summary.screenshots)
  assert.deepEqual([...new Set(captures.map((capture) => capture.config))].sort(), ["desktop-dark", "desktop-light", "mobile-dark", "mobile-light"])
  for (const capture of captures) {
    assert.ok(existsSync(capture.screenshot), `${capture.screenshot} is missing`)
    assert.deepEqual([...readFileSync(capture.screenshot).subarray(0, 4)], [0x89, 0x50, 0x4e, 0x47], `${capture.screenshot} is not a PNG`)
  }

  const routes = (review: string) => report.pages.filter((page: Capture) => page.review === review).map((page: Capture) => page.route)
  const states = (review: string) => report.interactions.filter((item: Capture) => item.review === review).map((item: Capture) => item.id)

  // The full packet has every page, tab and state.
  for (const route of ["#/r/acme-shop-pr42", "#/r/acme-shop-pr42/implications", "#/r/acme-shop-pr42/journeys", "#/r/acme-shop-pr42/refund-walkthrough"]) {
    assert.ok(routes("acme-shop-pr42").includes(route), `the shop packet lacks ${route}`)
  }
  for (const state of ["architecture-database", "architecture-ui-flow", "architecture-side-effects", "architecture-file-tree", "journey-canvas", "code-note", "race-locked-outcome", "race-unlocked", "specimen-takeaway"]) {
    assert.ok(states("acme-shop-pr42").includes(state), `the shop packet lacks state ${state}`)
  }
  // The backend-only packet drops what it has no data for.
  assert.ok(!routes("acme-billing-pr7").some((route: string) => /journeys|implications/.test(route)), "the backend-only packet shows journeys or implications")
  assert.ok(!states("acme-billing-pr7").some((state: string) => /database|journey|ui-flow|file-tree|architecture-diff/.test(state)), "the backend-only packet shows a map it has no data for")
  assert.ok(states("acme-billing-pr7").includes("backoff-exhausted"))
  assert.ok(states("acme-billing-pr7").includes("decision-link"))

  console.log(`qa ${summary.passed}/${summary.screenshots} captures pass, ${summary.contrastChecked} contrast checks, screenshots in ${OUT}`)
})

test("qa passes every gate in all four viewports over both demo reviews", async () => {
  rmSync(DEMO_OUT, { recursive: true, force: true })
  const qa = await runAsync(process.execPath, [CLI, "qa", "--dir", DEMO, "--all", "--out", DEMO_OUT])
  assert.equal(qa.code, 0, qa.output.slice(-4000))
  const report = JSON.parse(readFileSync(path.join(DEMO_OUT, "report.json"), "utf8"))
  const summary = report.summary
  assert.equal(report.pass, true)
  assert.deepEqual(summary.reviews, ["acme-ledger-pr42", "acme-ledger-pr57"])
  assert.equal(summary.passed, summary.screenshots)
  for (const key of GATES) assert.equal(summary[key], 0, `${key} is ${summary[key]}`)
  assert.ok(summary.contrastChecked > 0)
  console.log(`demo qa ${summary.passed}/${summary.screenshots} captures pass, ${summary.contrastChecked} contrast checks, screenshots in ${DEMO_OUT}`)
})
