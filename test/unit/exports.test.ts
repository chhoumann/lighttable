import { execFileSync } from "node:child_process"
import { readFileSync } from "node:fs"
import assert from "node:assert/strict"
import path from "node:path"
import { test } from "node:test"
import { pathToFileURL } from "node:url"
import type { DecisionItem, TraceExcerpt } from "@chhoumann/lighttable/types"
import decisions from "../fixtures/reviews/acme-shop-pr42/data/decisions.json" with { type: "json" }
import traces from "../fixtures/reviews/acme-shop-pr42/data/traces.json" with { type: "json" }
import { ROOT } from "../helpers.ts"

/* What `import ... from "@chhoumann/lighttable"` offers at runtime: the documented public API, and nothing internal. */

test("the built package exports the public API and nothing else", async () => {
  const api = await import(pathToFileURL(path.join(ROOT, "dist", "index.js")).href)
  assert.deepEqual(Object.keys(api).sort(), [
    "ArchitectureMap",
    "Cite",
    "CodeViewer",
    "DataSpecimen",
    "DatabaseSchemaDiff",
    "ErdDiagram",
    "FileTreeDiff",
    "InteractiveStepper",
    "MigrationTimeline",
    "PageHeader",
    "PanZoomCanvas",
    "PeleDiagram",
    "ProjectionsFormatError",
    "Prose",
    "Section",
    "StatusMark",
    "UserJourneyCanvas",
    "changeCounts",
    "changeRows",
    "definePacket",
    "fieldDiff",
    "mapApiComparisonToTable",
    "mapArchitectureComparisonToGraph",
    "mapDatabaseComparisonToErd",
    "parseComparison",
    "parseEnforce",
    "stripComparison",
    "toStashFeedbackBatch",
    "useOptionalReview",
    "useReview",
  ])
})

test("the projections entry runs in Node without UI or stylesheet imports", () => {
  const output = execFileSync(process.execPath, ["--input-type=module", "-e", `
    import * as projections from "@chhoumann/lighttable/projections"
    console.log(Object.keys(projections).sort().join(" "))
  `], { cwd: ROOT, encoding: "utf8" })
  assert.equal(output.trim(), "ProjectionsFormatError changeCounts changeRows fieldDiff mapApiComparisonToTable mapArchitectureComparisonToGraph mapDatabaseComparisonToErd parseComparison parseEnforce stripComparison")
  assert.doesNotMatch(readFileSync(path.join(ROOT, "dist/projections.js"), "utf8"), /react|\.css|highlight\.js|@pierre|\bdocument\b|\bwindow\b/i)
})

test("the feedback entry runs in Node without UI or stylesheet imports", () => {
  const output = execFileSync(process.execPath, ["--input-type=module", "-e", `
    import * as feedback from "@chhoumann/lighttable/feedback"
    console.log(Object.keys(feedback).sort().join(" "))
  `], { cwd: ROOT, encoding: "utf8" })
  assert.equal(output.trim(), "toStashFeedbackBatch")
  assert.doesNotMatch(readFileSync(path.join(ROOT, "dist/feedback.js"), "utf8"), /react|\.css|\bdocument\b|\bwindow\b|\bfetch\b/i)
})

test("the published types describe packet JSON as it is written", () => {
  // JSON imports widen a union like kind to string, so a decision needs a cast; a trace excerpt has no union and needs none.
  const shown = decisions.decisions as DecisionItem[]
  const excerpts: TraceExcerpt[] = traces.traces
  assert.equal(shown.find((item) => item.kind === "judgment")?.evidence.some((ref) => ref.kind === "trace"), true)
  assert.match(excerpts[0]!.file, /^traces\/lock-choice\.jsonl$/)
})
