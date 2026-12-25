import assert from "node:assert/strict"
import { test } from "node:test"
import { sweep, type Capture } from "./qa-sweep.ts"

test("qa passes every gate in all four viewports over the sparse packet", async () => {
  const { report, states } = await sweep("acme-library-pr12")
  assert.equal(report.summary.diagramsChecked, 0)

  // One module and one table before, a note of every kind in the hunk the code-note state opens.
  for (const state of ["code-note", "architecture-before", "architecture-database-before", "architecture-database-table", "architecture-node", "question-proof-static", "decisions-routine-open"]) {
    assert.ok(states.includes(state), `the sparse packet lacks state ${state}`)
  }
  const notes = report.interactions.filter((item: Capture) => item.id === "code-note")
  assert.ok(notes.length === 4 && notes.every((item: { result?: { markers?: number } }) => item.result?.markers === 6), "the code-note state opens all six note markers")
})
