import assert from "node:assert/strict"
import { cpSync, existsSync, readFileSync, rmSync } from "node:fs"
import path from "node:path"
import { CLI, FIXTURES, qaFailure, runAsync, tempDir } from "../helpers.ts"

/*
  lighttable qa for real, in Google Chrome, from this checkout, over a hub of
  one fixture packet. qa-shop.test.ts sweeps the full packet and
  qa-library.test.ts the sparse one, in files of their own so CI can run them
  on different machines. The codepath packet has its sweep in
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

/** Sweeps a hub that holds `slug` alone, and asserts what every passing sweep must show. */
export async function sweep(slug: string) {
  const out = path.join(OUT, slug)
  rmSync(out, { recursive: true, force: true })
  const reviews = tempDir("qa")
  cpSync(path.join(FIXTURES, slug), path.join(reviews, slug), { recursive: true })
  const qa = await runAsync(process.execPath, [CLI, "qa", "--dir", reviews, "--all", "--out", out])
  assert.equal(qa.code, 0, qaFailure(qa))
  const report = JSON.parse(readFileSync(path.join(out, "report.json"), "utf8"))
  const summary = report.summary
  assert.equal(report.pass, true)
  assert.equal(report.peakCaptures, 8, "two tabs in each of the four viewports capture at once")
  for (const key of GATES) assert.equal(summary[key], 0, `${key} is ${summary[key]}`)
  assert.ok(summary.contrastChecked > 0)
  assert.ok(summary.touchChecked > 0)
  assert.equal(summary.briefsChecked, 4, "the packet's brief is checked for the fold in all four viewports")
  assert.deepEqual(summary.reviews, [slug])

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
  assert.equal(report.pages.filter((page: Capture) => page.review === null).length, 4, "the hub is captured in all four viewports")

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
  return { report, states }
}
