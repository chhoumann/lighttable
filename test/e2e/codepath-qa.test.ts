import assert from "node:assert/strict"
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs"
import path from "node:path"
import { test } from "node:test"
import { CODEPATH_SLUG, makeCodepathPacket } from "../fixtures/make-codepath.ts"
import { CLI, qaFailure, runAsync, tempDir } from "../helpers.ts"

/** The states qa drives from the packet's data, each captured in all four viewports. */
const STATES = [
  "codepath-first",
  "codepath-scrub",
  "codepath-last",
  "codepath-back",
  "codepath-video",
  "codepath-payload",
  "code-note-linked",
  "note-session",
  "note-return",
  "system-zoom",
  "system-zoom-changed",
  "diagram-zoom",
  "zoom-back",
  "step-feedback",
  "line-feedback",
  "node-feedback",
  "architecture-node",
]

test("a JSON-only codepath packet passes qa in all four viewports", async () => {
  const work = tempDir("codepath-qa")
  const { reviews } = makeCodepathPacket(work)

  const out = path.join(work, "qa")
  const qa = await runAsync(process.execPath, [CLI, "qa", "--dir", reviews, "--review", CODEPATH_SLUG, "--out", out])
  const reportPath = path.join(out, "report.json")
  assert.ok(existsSync(reportPath), qaFailure(qa))
  const report = JSON.parse(readFileSync(reportPath, "utf8"))
  // Keep only the video assertions in CI, without paths, browser logs or packet contents.
  const failures = process.env.LIGHTTABLE_QA_VIDEO_FAILURES
  if (failures && qa.code !== 0) {
    const lines = report.interactions.flatMap(({ id, config, result }: { id: string; config: string; result?: { problems: string[] } }) =>
      id === "codepath-video" ? result?.problems.map((problem) => `${config} ${problem}`) ?? [] : [],
    )
    if (lines.length) {
      mkdirSync(path.dirname(failures), { recursive: true })
      writeFileSync(failures, lines.join("\n") + "\n")
    }
  }
  assert.equal(qa.code, 0, qaFailure(qa))
  for (const id of STATES) {
    const captures = report.interactions.filter((capture: { id: string }) => capture.id === id)
    assert.deepEqual(
      captures.map((capture: { config: string; pass: boolean; problems: string[] }) => [capture.config, capture.pass, capture.problems]),
      ["desktop-light", "desktop-dark", "mobile-light", "mobile-dark"].map((config) => [config, true, []]),
      `state ${id}`,
    )
  }
  for (const key of ["contrastViolations", "overflowFailures", "consoleErrors", "exceptions", "failedRequests", "brokenImages", "codeViewerMaxShiftPx", "selectionsPushOut", "touchTraps"]) {
    assert.equal(report.summary[key], 0, `${key} is ${report.summary[key]}`)
  }
  for (const { config, result } of report.interactions.filter((capture: { id: string }) => capture.id === "architecture-node")) {
    assert.equal(result.selection.selected, "ledger", `${config} selects the hub folded into the Foundation Bar`)
  }
  assert.equal(report.summary.codepathStates, 24)
  assert.equal(report.summary.zoomStates, 16)
})
