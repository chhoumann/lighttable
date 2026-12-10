import assert from "node:assert/strict"
import { existsSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import path from "node:path"
import { test } from "node:test"
import { CLI, FIXTURES, ROOT, runAsync, tempDir } from "../helpers.ts"

/*
  lighttable qa for real, in Google Chrome, over both fixture packets and
  over the flagship demo, from this checkout. The screenshots stay in OUT
  and DEMO_OUT for a person to look at.
*/
const OUT = process.env.LIGHTTABLE_QA_OUT ?? "/tmp/lighttable-qa-engineering"
const DEMO_OUT = process.env.LIGHTTABLE_QA_DEMO_OUT ?? "/tmp/lighttable-qa-demo"
const DEMO = path.join(ROOT, "examples", "demo")

/** Every gate SKILL.md documents, each a total in report.json's summary. */
const GATES = [
  "consoleErrors",
  "exceptions",
  "failedRequests",
  "brokenImages",
  "overflowFailures",
  "stripsCut",
  "pluralCounts",
  "contrastViolations",
  "contrastSkipped",
  "codeViewerMaxShiftPx",
  "edgeLabelOverlaps",
  "labelsOnNodes",
  "unmaskedLabels",
  "markerOverlaps",
  "nodeOverlaps",
  "edgesThroughNodes",
  "canvasesOpenClipped",
  "canvasesOpenEmpty",
  "selectionsPushOut",
  "touchTraps",
  "verdictBelowFold",
  "exampleBelowFold",
  "visualsBroken",
]

interface Capture {
  config: string
  review: string | null
  route?: string
  id?: string
  screenshot: string
  pass: boolean
}

test("qa passes every gate in all four viewports over the fixture packets", async () => {
  rmSync(OUT, { recursive: true, force: true })
  const qa = await runAsync(process.execPath, [CLI, "qa", "--dir", FIXTURES, "--all", "--out", OUT])
  assert.equal(qa.code, 0, qa.output.slice(-4000))
  const report = JSON.parse(readFileSync(path.join(OUT, "report.json"), "utf8"))
  const summary = report.summary
  assert.equal(report.pass, true)
  for (const key of GATES) assert.equal(summary[key], 0, `${key} is ${summary[key]}`)
  assert.ok(summary.contrastChecked > 0)
  assert.ok(summary.touchChecked > 0)
  assert.equal(summary.briefsChecked, 12, "every fixture's brief is checked for the verdict fold in all four viewports")
  assert.deepEqual(summary.reviews, ["acme-billing-pr7", "acme-library-pr12", "acme-shop-pr42"])

  const captures: Capture[] = [...report.pages, ...report.interactions]
  assert.equal(captures.length, summary.screenshots)
  assert.deepEqual([...new Set(captures.map((capture) => capture.config))].sort(), ["desktop-dark", "desktop-light", "mobile-dark", "mobile-light"])
  for (const capture of captures) {
    assert.ok(existsSync(capture.screenshot), `${capture.screenshot} is missing`)
    assert.deepEqual([...readFileSync(capture.screenshot).subarray(0, 4)], [0x89, 0x50, 0x4e, 0x47], `${capture.screenshot} is not a PNG`)
  }

  const routes = (review: string) => report.pages.filter((page: Capture) => page.review === review).map((page: Capture) => page.route)
  const states = (review: string) => report.interactions.filter((item: Capture) => item.review === review).map((item: Capture) => item.id)

  // The full packet cites every kind of view, so the rail and the captures reach each one.
  for (const route of ["#/r/acme-shop-pr42", "#/r/acme-shop-pr42/architecture", "#/r/acme-shop-pr42/journeys", "#/r/acme-shop-pr42/refund-walkthrough", "#/r/acme-shop-pr42/primer/request-ids"]) {
    assert.ok(routes("acme-shop-pr42").includes(route), `the shop packet lacks ${route}`)
  }
  for (const state of ["architecture-database", "architecture-ui-flow", "architecture-side-effects", "architecture-file-tree", "journey-canvas", "code-note", "race-locked-outcome", "race-unlocked", "specimen-takeaway", "reviewed-toggle", "structural-filter-chips", "feedback-note-drawer", "brief-finding-static", "brief-areas-open", "brief-checks-open"]) {
    assert.ok(states("acme-shop-pr42").includes(state), `the shop packet lacks state ${state}`)
  }
  // The sparse packet: one module and one table before, a note of every kind in the hunk the code-note state opens.
  for (const state of ["code-note", "architecture-before", "architecture-database-before", "architecture-database-table", "architecture-node", "brief-finding-static"]) {
    assert.ok(states("acme-library-pr12").includes(state), `the sparse packet lacks state ${state}`)
  }
  const notes = report.interactions.filter((item: Capture & { result?: { markers?: number } }) => item.review === "acme-library-pr12" && item.id === "code-note")
  assert.ok(notes.length === 4 && notes.every((item: { result?: { markers?: number } }) => item.result?.markers === 6), "the code-note state opens all six note markers")
  // The backend-only packet drops what it has no data for.
  assert.ok(!routes("acme-billing-pr7").some((route: string) => /journeys|primer/.test(route)), "the backend-only packet shows journeys or a primer")
  assert.ok(!states("acme-billing-pr7").some((state: string) => /database|journey|ui-flow|file-tree|architecture-diff/.test(state)), "the backend-only packet shows a map it has no data for")
  for (const state of ["backoff-exhausted", "finding-link"]) assert.ok(states("acme-billing-pr7").includes(state), `the billing packet lacks state ${state}`)

  console.log(`qa ${summary.passed}/${summary.screenshots} captures pass, ${summary.contrastChecked} contrast checks, screenshots in ${OUT}`)
})

const WIDE_INDEX = `import { defineReview, fromDataPack } from "@chhoumann/lighttable"
import receipts from "./data/receipts.json"
import core from "./data/review-core.json"

function Wide() {
  return (
    <div className="lt-page">
      <p className="lt-prose">See keyedItems/createDropRecovery/moveByKeyboard/handleDrop for the path.</p>
    </div>
  )
}

export const review = defineReview({
  ...fromDataPack({ core, receipts }),
  extraRoutes: [{ id: "wide", label: "Wide", component: Wide }],
})
`

test("qa fails a phone page that Chrome widens its viewport to fit", async () => {
  const reviews = tempDir("qa-wide")
  const out = tempDir("qa-wide-out")
  const init = await runAsync(process.execPath, [CLI, "init", "acme-wide-pr1", "--dir", reviews, "--repo", "acme/wide", "--pr", "1", "--base", "1".repeat(40), "--head", "2".repeat(40)])
  assert.equal(init.code, 0, init.output)
  writeFileSync(path.join(reviews, "acme-wide-pr1", "index.tsx"), WIDE_INDEX)
  // The rail lists an extra route only when a finding cites it.
  const corePath = path.join(reviews, "acme-wide-pr1", "data", "review-core.json")
  const core = JSON.parse(readFileSync(corePath, "utf8"))
  core.findings = [{ id: "wide", severity: "confirmed", title: "Wide", claim: "Wide.", proof: { kind: "ci-check", name: "ci", url: "https://ci.acme.example/1", conclusion: "success", headSha: "2".repeat(40) }, see: [{ kind: "route", id: "wide" }] }]
  writeFileSync(corePath, JSON.stringify(core))

  const qa = await runAsync(process.execPath, [CLI, "qa", "--dir", reviews, "--review", "acme-wide-pr1", "--out", out])
  assert.equal(qa.code, 1, qa.output.slice(-4000))
  const report = JSON.parse(readFileSync(path.join(out, "report.json"), "utf8"))
  const failed = report.pages.filter((page: Capture & { overflow: { pass: boolean } }) => !page.overflow.pass)
  assert.deepEqual(
    failed.map((page: Capture) => `${page.config} ${page.route}`),
    ["mobile-light #/wide", "mobile-dark #/wide"],
  )
  // An unbreakable line makes a phone's layout viewport grow to fit it, so the page is no wider than innerWidth and only the configured 390 px shows the overflow.
  for (const page of failed) assert.ok(page.overflow.scrollWidth > 390 && page.overflow.innerWidth === page.overflow.scrollWidth, JSON.stringify(page.overflow))
  assert.match(qa.stdout, /FAIL\s+mobile-light .*#\/wide .*overflow: page \d+px wide in a 390px viewport, which Chrome widened to \d+px/)
  assert.equal(report.summary.overflowFailures, 2)
  rmSync(reviews, { recursive: true, force: true })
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
  assert.ok(summary.touchChecked > 0)
  assert.equal(summary.briefsChecked, 8, "both briefs are checked for the verdict fold in all four viewports")
  const statesOf = (review: string) => report.interactions.filter((item: Capture) => item.review === review).map((item: Capture) => item.id)
  for (const state of ["structural-filter-chips", "reviewed-toggle", "inline-note-composer", "feedback-drawer-export", "brief-finding-executed", "brief-finding-static", "brief-areas-open"]) {
    assert.ok(statesOf("acme-ledger-pr57").includes(state), `acme-ledger-pr57 lacks state ${state}`)
  }
  for (const state of ["brief-finding-executed", "brief-finding-static", "brief-finding-projection", "brief-checks-open", "lab-replay-200", "sim-crash-pending", "architecture-database", "walkthrough-visuals", "model-checks-revealed", "quiz-drawer"]) {
    assert.ok(statesOf("acme-ledger-pr42").includes(state), `acme-ledger-pr42 lacks state ${state}`)
  }
  for (const state of ["walkthrough-visuals", "model-checks-revealed", "quiz-drawer", "rollback-kept-object"]) {
    assert.ok(statesOf("acme-ledger-pr57").includes(state), `acme-ledger-pr57 lacks state ${state}`)
  }
  // Three inline visuals in four viewports, each with a size and nothing past its frame; every model check answered; the quiz drawer open in each viewport.
  assert.equal(summary.visualsChecked, 12)
  assert.equal(summary.modelCheckStates, 8)
  assert.equal(summary.quizDrawerStates, 8)
  // The projection proof's drawer, with its extracted changes open, in all four viewports: capped at the preview's 50 rows.
  const projection = report.interactions.filter((item: Capture & { result?: { rows?: number } }) => item.id === "brief-finding-projection")
  assert.deepEqual(projection.map((item: Capture) => item.config).sort(), ["desktop-dark", "desktop-light", "mobile-dark", "mobile-light"])
  for (const item of projection) assert.equal(item.result?.rows, 50, `${item.config} shows ${item.result?.rows} change rows`)
  console.log(`demo qa ${summary.passed}/${summary.screenshots} captures pass, ${summary.contrastChecked} contrast checks, screenshots in ${DEMO_OUT}`)
})
