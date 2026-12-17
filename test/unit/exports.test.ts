import { execFileSync } from "node:child_process"
import { readFileSync } from "node:fs"
import assert from "node:assert/strict"
import path from "node:path"
import { test } from "node:test"
import { pathToFileURL } from "node:url"
import type { AuthoredReview, DataPack } from "@chhoumann/lighttable/types"
import ledger from "../../examples/demo/acme-ledger-pr57/data/review-core.json" with { type: "json" }
import core from "../fixtures/reviews/acme-shop-pr42/data/review-core.json" with { type: "json" }
import specimens from "../fixtures/reviews/acme-shop-pr42/data/data-specimens.json" with { type: "json" }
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
    "defineReview",
    "fieldDiff",
    "fromDataPack",
    "mapApiComparisonToTable",
    "mapArchitectureComparisonToGraph",
    "mapDatabaseComparisonToErd",
    "parseComparison",
    "parseEnforce",
    "stripComparison",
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

test("DataPack accepts imported JSON with different keys across tag counts and response bodies", async () => {
  const { fromDataPack } = await import("@chhoumann/lighttable")
  const pack: DataPack = { core, specimens }
  const review: AuthoredReview = fromDataPack(pack)
  assert.equal(review.specimens?.[0]?.id, "refund-request")
  assert.deepEqual(fromDataPack({ core: ledger }).subsystems[1]?.structuralBreakdown?.tagCounts, { edited: 6 })
})
