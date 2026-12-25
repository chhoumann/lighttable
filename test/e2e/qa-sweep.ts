import assert from "node:assert/strict"
import { cpSync, existsSync, readFileSync, rmSync } from "node:fs"
import path from "node:path"
import { CLI, FIXTURES, qaFailure, runAsync, tempDir } from "../helpers.ts"

/*
  lighttable qa for real, in Google Chrome, from this checkout, over a hub of
  one fixture packet. The qa-shop files sweep the full packet, one per screen
  size so CI can run them on different machines, and qa-library.test.ts sweeps
  the sparse one in all four viewports at once. The codepath packet has its sweep in
  codepath-qa.test.ts, the backend-only one is swept from the installed
  package in tarball.test.ts, and qa-gates.test.ts sweeps a hub of several
  packets and trips the gates. The screenshots stay in OUT for a person to
  look at.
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

export interface Capture {
  config: string
  review: string | null
  route?: string
  id?: string
  screenshot: string
  problems: string[]
  pass: boolean
}

const CONFIGS = ["desktop-light", "desktop-dark", "mobile-light", "mobile-dark"]

/** Sweeps a hub that holds `slug` alone, on both screen sizes or on `viewport`, and asserts what every passing sweep must show. */
export async function sweep(slug: string, viewport?: "desktop" | "mobile") {
  const configs = CONFIGS.filter((config) => !viewport || config.startsWith(viewport))
  const out = path.join(OUT, viewport ? `${slug}-${viewport}` : slug)
  rmSync(out, { recursive: true, force: true })
  const reviews = tempDir("qa")
  cpSync(path.join(FIXTURES, slug), path.join(reviews, slug), { recursive: true })
  const qa = await runAsync(process.execPath, [CLI, "qa", "--dir", reviews, "--all", ...(viewport ? ["--viewport", viewport] : []), "--out", out])
  assert.equal(qa.code, 0, qaFailure(qa))
  const report = JSON.parse(readFileSync(path.join(out, "report.json"), "utf8"))
  const summary = report.summary
  assert.equal(report.pass, true)
  assert.equal(report.peakCaptures, 2 * configs.length, "two tabs in each viewport capture at once")
  for (const key of GATES) assert.equal(summary[key], 0, `${key} is ${summary[key]}`)
  assert.ok(summary.contrastChecked > 0)
  // Only a phone has fingers to trap.
  if (viewport !== "desktop") assert.ok(summary.touchChecked > 0)
  assert.equal(summary.briefsChecked, configs.length, "the packet's brief is checked for the fold in every viewport")
  assert.deepEqual(summary.reviews, [slug])

  const captures: Capture[] = [...report.pages, ...report.interactions]
  assert.equal(captures.length, summary.screenshots)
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
  assert.equal(report.pages.filter((page: Capture) => page.review === null).length, configs.length, "the hub is captured in every viewport")

  const states: string[] = report.interactions.map((item: Capture) => item.id)
  const nodes = report.interactions.filter((item: Capture) => item.id === "architecture-node")
  assert.deepEqual(nodes.map((item: Capture) => item.config), configs)
  for (const node of nodes) {
    assert.equal(node.result.inspector, "node")
    assert.ok(node.contrast?.checked > 0, `${node.config} checks contrast with the node inspector open`)
    assert.equal(node.contrast.violationCount, 0)
  }
  for (const item of report.interactions.filter((capture: Capture) => capture.id === "trace-excerpt")) assert.equal(item.result.excerptMarked, true, item.config)

  console.log(`qa ${summary.passed}/${summary.screenshots} captures pass, ${summary.contrastChecked} contrast checks, screenshots in ${out}`)
  return { report, states, configs }
}

/** Sweeps the full packet on one screen size. */
export async function sweepShop(viewport: "desktop" | "mobile") {
  const { report, states, configs } = await sweep("acme-shop-pr42", viewport)
  assert.equal(report.summary.diagramsChecked, 3 * configs.length, "the shop's three diagrams are drawn and checked in every viewport")

  // The full packet cites every kind of view, so the rail and the captures reach each one.
  const routes = report.pages.map((page: Capture) => page.route)
  for (const route of ["#/r/acme-shop-pr42", "#/r/acme-shop-pr42/architecture", "#/r/acme-shop-pr42/journeys"]) {
    assert.ok(routes.includes(route), `the shop packet lacks ${route}`)
  }
  for (const state of ["architecture-database", "architecture-file-tree", "journey-canvas", "code-note", "walkthrough-visuals", "walkthrough-diagrams", "race-locked-outcome", "race-unlocked", "specimen-takeaway", "structural-filter-chips", "question-proof-static", "brief-areas-open", "primers", "decisions", "decisions-routine-open", "trace-excerpt", "inline-maps", "model-checks-revealed", "decision-options", "feedback-draft", "feedback-receipt", "anchor-popover", "flow-first", "flow-middle", "flow-last", "flow-exit", "flow-inline", "flow-zoom", "flow-zoom-back", "flow-inspector", "node-explainer", "edge-data"]) {
    assert.ok(states.includes(state), `the shop packet lacks state ${state}`)
  }
  // The shop's three inline maps each draw something in every viewport.
  for (const item of report.interactions.filter((capture: Capture) => capture.id === "inline-maps")) {
    assert.deepEqual(item.result.maps.map((map: { kind: string }) => map.kind), ["system-map", "schema", "journey"], item.config)
    assert.ok(item.result.maps.every((map: { drawn: number }) => map.drawn > 0), item.config)
  }

  // Its linked node opened the code it cites, in every viewport.
  const diagrams = report.interactions.filter((item: Capture) => item.id === "walkthrough-diagrams")
  assert.equal(diagrams.length, configs.length)
  for (const item of diagrams) assert.deepEqual(item.result.nodeLink, { diagram: "one-refund-1", node: "D", opened: true }, item.config)
}
