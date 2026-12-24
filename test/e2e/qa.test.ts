import assert from "node:assert/strict"
import { cpSync, existsSync, readFileSync, rmSync } from "node:fs"
import path from "node:path"
import { test } from "node:test"
import { CLI, FIXTURES, qaFailure, runAsync, tempDir } from "../helpers.ts"

/*
  lighttable qa for real, in Google Chrome, from this checkout, over a full
  and a sparse packet. The codepath packet has its own sweep in
  codepath.test.ts, the backend-only one is swept from the installed package
  in tarball.test.ts, and qa-gates.test.ts trips the gates. The screenshots
  stay in OUT for a person to look at.
*/
const OUT = process.env.LIGHTTABLE_QA_OUT ?? "/tmp/lighttable-qa-engineering"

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
  "briefBelowFold",
  "judgmentBelowFold",
  "exampleBelowFold",
  "visualsBroken",
  "diagramsBroken",
]

interface Capture {
  config: string
  review: string | null
  route?: string
  id?: string
  screenshot: string
  problems: string[]
  pass: boolean
}

test("qa passes every gate in all four viewports over the full and the sparse packet", async () => {
  rmSync(OUT, { recursive: true, force: true })
  const reviews = tempDir("qa")
  for (const slug of ["acme-library-pr12", "acme-shop-pr42"]) cpSync(path.join(FIXTURES, slug), path.join(reviews, slug), { recursive: true })
  const qa = await runAsync(process.execPath, [CLI, "qa", "--dir", reviews, "--all", "--out", OUT])
  assert.equal(qa.code, 0, qaFailure(qa))
  const report = JSON.parse(readFileSync(path.join(OUT, "report.json"), "utf8"))
  const summary = report.summary
  assert.equal(report.pass, true)
  assert.equal(report.peakCaptures, 8, "two tabs in each of the four viewports capture at once")
  for (const key of GATES) assert.equal(summary[key], 0, `${key} is ${summary[key]}`)
  assert.ok(summary.contrastChecked > 0)
  assert.ok(summary.touchChecked > 0)
  assert.equal(summary.diagramsChecked, 12, "the shop's three diagrams are drawn and checked in all four viewports")
  assert.equal(summary.briefsChecked, 8, "each packet's brief is checked for the fold in all four viewports")
  assert.deepEqual(summary.reviews, ["acme-library-pr12", "acme-shop-pr42"])

  const captures: Capture[] = [...report.pages, ...report.interactions]
  assert.equal(captures.length, summary.screenshots)
  const configs = ["desktop-light", "desktop-dark", "mobile-light", "mobile-dark"]
  for (const group of [report.pages, report.interactions] as Capture[][]) {
    const order = group.map((item) => item.config).filter((config, i) => config !== group[i - 1]?.config)
    assert.deepEqual(order, configs)
  }
  assert.equal(new Set(captures.map((capture) => capture.screenshot)).size, captures.length)
  for (const capture of captures) {
    assert.deepEqual(capture.problems, [], "a passing capture must have an empty list of problems")
    assert.ok(existsSync(capture.screenshot), `${capture.screenshot} is missing`)
    assert.deepEqual([...readFileSync(capture.screenshot).subarray(0, 4)], [0x89, 0x50, 0x4e, 0x47], `${capture.screenshot} is not a PNG`)
  }

  const routes = (review: string) => report.pages.filter((page: Capture) => page.review === review).map((page: Capture) => page.route)
  const states = (review: string) => report.interactions.filter((item: Capture) => item.review === review).map((item: Capture) => item.id)

  // The full packet cites every kind of view, so the rail and the captures reach each one.
  for (const route of ["#/r/acme-shop-pr42", "#/r/acme-shop-pr42/architecture", "#/r/acme-shop-pr42/journeys"]) {
    assert.ok(routes("acme-shop-pr42").includes(route), `the shop packet lacks ${route}`)
  }
  for (const state of ["architecture-database", "architecture-file-tree", "journey-canvas", "code-note", "walkthrough-visuals", "walkthrough-diagrams", "race-locked-outcome", "race-unlocked", "specimen-takeaway", "structural-filter-chips", "question-proof-static", "brief-areas-open", "primers", "decisions", "decisions-routine-open", "trace-excerpt", "inline-maps", "model-checks-revealed", "decision-options", "feedback-draft", "feedback-receipt", "anchor-popover", "flow-first", "flow-middle", "flow-last", "flow-exit", "flow-inline", "flow-zoom", "flow-zoom-back", "flow-inspector", "node-explainer", "edge-data"]) {
    assert.ok(states("acme-shop-pr42").includes(state), `the shop packet lacks state ${state}`)
  }
  // The sparse packet: one module and one table before, a note of every kind in the hunk the code-note state opens.
  for (const state of ["code-note", "architecture-before", "architecture-database-before", "architecture-database-table", "architecture-node", "question-proof-static", "decisions-routine-open"]) {
    assert.ok(states("acme-library-pr12").includes(state), `the sparse packet lacks state ${state}`)
  }
  const nodes = report.interactions.filter((item: Capture) => item.id === "architecture-node")
  assert.deepEqual([...new Set(nodes.map((item: Capture) => item.config))].sort(), ["desktop-dark", "desktop-light", "mobile-dark", "mobile-light"])
  for (const node of nodes) {
    assert.equal(node.result.inspector, "node")
    assert.ok(node.contrast?.checked > 0, `${node.review} ${node.config} checks contrast with the node inspector open`)
    assert.equal(node.contrast.violationCount, 0)
  }
  const notes = report.interactions.filter((item: Capture & { result?: { markers?: number } }) => item.review === "acme-library-pr12" && item.id === "code-note")
  assert.ok(notes.length === 4 && notes.every((item: { result?: { markers?: number } }) => item.result?.markers === 6), "the code-note state opens all six note markers")
  // The shop's three inline maps each draw something in every viewport, and the trace excerpts open with their quote marked.
  for (const item of report.interactions.filter((capture: Capture) => capture.review === "acme-shop-pr42" && capture.id === "inline-maps")) {
    assert.deepEqual(item.result.maps.map((map: { kind: string }) => map.kind), ["system-map", "schema", "journey"], item.config)
    assert.ok(item.result.maps.every((map: { drawn: number }) => map.drawn > 0), item.config)
  }
  for (const item of report.interactions.filter((capture: Capture) => capture.id === "trace-excerpt")) assert.equal(item.result.excerptMarked, true, `${item.review} ${item.config}`)

  // Its linked node opened the code it cites, in every viewport.
  const diagrams = report.interactions.filter((item: Capture) => item.review === "acme-shop-pr42" && item.id === "walkthrough-diagrams")
  assert.equal(diagrams.length, 4)
  for (const item of diagrams) assert.deepEqual(item.result.nodeLink, { diagram: "one-refund-1", node: "D", opened: true }, item.config)

  console.log(`qa ${summary.passed}/${summary.screenshots} captures pass, ${summary.contrastChecked} contrast checks, screenshots in ${OUT}`)
})
