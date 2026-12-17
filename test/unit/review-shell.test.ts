import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { test } from "node:test"
import { evidenceKey, evidenceStore } from "../../src/kit/evidenceStore.ts"
import type { ViewRef } from "../../src/types/review.ts"
import { resolveTarget } from "../../src/kit/viewRefs.ts"

test("the shell uses explicit triggers and evidence components leave requests to the cache", () => {
  const component = (name: string) => readFileSync(new URL(`../../src/kit/${name}.tsx`, import.meta.url), "utf8")
  assert.doesNotMatch(component("ReviewShell"), /window\.event/)
  for (const name of ["EvidenceDrawer", "ProjectionEvidence"]) {
    assert.doesNotMatch(component(name), /\bfetch\(|\buseEffect\(/)
  }
})

test("go resolves citations and forwards direct routes, finding links, sections and explicit evidence", () => {
  const resolve = (ref: ViewRef) =>
    ref.kind === "hunk" && ref.id === "refund" ? { label: "Refund", evidence: ref } : null
  const hunk = { kind: "hunk", id: "refund", line: 12 } as const
  assert.deepEqual(resolveTarget(hunk, resolve), { label: "Refund", evidence: hunk })
  assert.equal(resolveTarget({ kind: "hunk", id: "missing" }, resolve), null)
  assert.deepEqual(resolveTarget({ evidence: { kind: "index" } }, resolve), { evidence: { kind: "index" } })
  assert.deepEqual(resolveTarget({ finding: "limit" }, resolve), { route: { page: "brief", findingId: "limit" } })
  assert.deepEqual(resolveTarget({ section: "wt-flow" }, resolve), { section: "wt-flow" })
  assert.deepEqual(resolveTarget({ page: "architecture", tab: "database" }, resolve), { route: { page: "architecture", tab: "database" } })
  assert.equal(evidenceKey(hunk), evidenceKey({ ...hunk, line: 15 }))
  assert.notEqual(evidenceKey(hunk), evidenceKey({ kind: "receipt", id: "refund" }))
})

test("log subscriptions share a request, cancel only the last reader and reuse success within one review", async (t) => {
  const requests: { signal: AbortSignal; finish: (response: Response) => void }[] = []
  t.mock.method(globalThis, "fetch", (_url: string, { signal }: RequestInit) =>
    new Promise<Response>((finish) => requests.push({ signal: signal!, finish })))
  const files = evidenceStore({ probeSources: {} })
  const log = files.log("receipt.log")
  const first = log.subscribe(() => assert.fail("stale subscriber"))
  const second = files.log("receipt.log").subscribe(() => assert.fail("stale subscriber"))
  assert.equal(requests.length, 1)
  first()
  assert.equal(requests[0]!.signal.aborted, false)
  second()
  assert.equal(requests[0]!.signal.aborted, true)
  let stop: () => void
  const ready = new Promise<void>((done) => { stop = log.subscribe(done) })
  requests[0]!.finish(new Response("obsolete"))
  requests[1]!.finish(new Response("pass"))
  await ready
  assert.deepEqual(log.getSnapshot(), { value: "pass", failed: false })
  stop!()
  const reopen = files.log("receipt.log").subscribe(() => assert.fail("unnecessary reload"))
  assert.equal(requests.length, 2)
  assert.equal(files.log("receipt.log").getSnapshot().value, "pass")
  assert.equal(evidenceStore({ probeSources: {} }).log("receipt.log").getSnapshot().value, null)
  reopen()
})

test("a failed probe can retry on reopen and is never imported before subscription", async () => {
  let calls = 0
  const files = evidenceStore({ probeSources: { "probe.js": async () => {
    if (++calls === 1) throw new Error("offline")
    return "probe text"
  } } })
  const probe = files.probe("probe.js")
  assert.equal(calls, 0)
  for (const expected of [{ failed: true, value: null }, { failed: false, value: "probe text" }]) {
    let stop: () => void
    const ready = new Promise<void>((done) => { stop = probe.subscribe(done) })
    await ready
    assert.deepEqual(probe.getSnapshot(), expected)
    stop!()
  }
})
