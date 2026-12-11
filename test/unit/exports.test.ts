import assert from "node:assert/strict"
import path from "node:path"
import { test } from "node:test"
import { pathToFileURL } from "node:url"
import { ROOT } from "../helpers.ts"

/* What `import ... from "@chhoumann/lighttable"` offers at runtime: the documented public API, and nothing internal. */

test("the built package exports the public API and nothing else", async () => {
  const api = await import(pathToFileURL(path.join(ROOT, "dist", "index.js")).href)
  assert.deepEqual(Object.keys(api).sort(), [
    "ArchitectureMap",
    "Cite",
    "CodeViewer",
    "ComponentStateFlow",
    "ConceptPrimer",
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
    "RequestSideEffects",
    "Section",
    "StatusMark",
    "UserJourneyCanvas",
    "changeCounts",
    "changeRows",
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
