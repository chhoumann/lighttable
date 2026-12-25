import assert from "node:assert/strict"
import { test } from "node:test"
import { sweep, type Capture } from "./qa-sweep.ts"

test("qa passes every gate in all four viewports over the full packet", async () => {
  const { report, states } = await sweep("acme-shop-pr42")
  assert.equal(report.summary.diagramsChecked, 12, "the shop's three diagrams are drawn and checked in all four viewports")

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
  assert.equal(diagrams.length, 4)
  for (const item of diagrams) assert.deepEqual(item.result.nodeLink, { diagram: "one-refund-1", node: "D", opened: true }, item.config)
})
