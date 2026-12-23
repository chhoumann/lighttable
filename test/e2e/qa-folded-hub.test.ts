import assert from "node:assert/strict"
import { cpSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import path from "node:path"
import { test } from "node:test"
import { CLI, qaFailure, ROOT, runAsync, tempDir } from "../helpers.ts"
import type { Capture } from "./qa-shared.ts"

const DEMO = path.join(ROOT, "examples", "demo")

test("qa opens, selects and returns to a hub the system map folds into its Foundation Bar, in all four viewports", async () => {
  // PR #42 with its webhook dispatcher used by three modules, so it folds: listed first, it is the node qa zooms into and selects.
  const reviews = tempDir("qa-folded-hub")
  const out = tempDir("qa-folded-hub-out")
  const packet = path.join(reviews, "acme-ledger-pr42")
  cpSync(path.join(DEMO, "acme-ledger-pr42"), packet, { recursive: true })
  const file = path.join(packet, "data", "architecture-diff.json")
  const map = JSON.parse(readFileSync(file, "utf8"))
  const webhook = map.nodes.find((node: { id: string }) => node.id === "n-webhook")
  map.nodes = [webhook, ...map.nodes.filter((node: unknown) => node !== webhook)]
  map.edges.push(
    { id: "e-http-webhook", source: "n-http", target: "n-webhook", label: "Retry endpoint", status: "added" },
    { id: "e-tx-webhook", source: "n-tx", target: "n-webhook", label: "Outbox row", status: "added" },
  )
  map.edges.find((edge: { id: string }) => edge.id === "e-post-webhook").specimenId = "wire-replay-responses"
  writeFileSync(file, JSON.stringify(map, null, 2) + "\n")
  const qa = await runAsync(process.execPath, [CLI, "qa", "--dir", reviews, "--review", "acme-ledger-pr42", "--out", out])
  assert.equal(qa.code, 0, qaFailure(qa))
  const report = JSON.parse(readFileSync(path.join(out, "report.json"), "utf8"))
  const states = (id: string) => report.interactions.filter((item: Capture) => item.id === id)
  for (const id of ["architecture-node", "system-zoom", "system-zoom-changed", "zoom-back"]) assert.equal(states(id).length, 4, `${id} runs in all four viewports`)
  for (const item of states("architecture-node") as (Capture & { result?: { selection?: { selected?: string } } })[]) assert.equal(item.result?.selection?.selected, "n-webhook", `${item.config} selects the folded hub`)
  rmSync(reviews, { recursive: true, force: true })
  rmSync(out, { recursive: true, force: true })
})
