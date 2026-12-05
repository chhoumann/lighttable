import assert from "node:assert/strict"
import path from "node:path"
import { test } from "node:test"
import { pathToFileURL } from "node:url"
import { ROOT } from "../helpers.ts"

/* What `import ... from "lighttable"` offers at runtime: the documented public API, and nothing internal. */

test("the built package exports the public API and nothing else", async () => {
  const api = await import(pathToFileURL(path.join(ROOT, "dist", "index.js")).href)
  assert.deepEqual(Object.keys(api).sort(), [
    "ArchitectureMap",
    "AuditMark",
    "Cite",
    "CodeViewer",
    "ComponentStateFlow",
    "ConceptPrimer",
    "DataSpecimen",
    "DatabaseSchemaDiff",
    "ErdDiagram",
    "FileTreeDiff",
    "ImplicationsDashboard",
    "InteractiveStepper",
    "MigrationTimeline",
    "PageHeader",
    "PanZoomCanvas",
    "PeleDiagram",
    "Prose",
    "RequestSideEffects",
    "Section",
    "StatusMark",
    "SubsystemExplainer",
    "UserJourneyCanvas",
    "defineReview",
    "fromDataPack",
    "useReview",
  ])
})
