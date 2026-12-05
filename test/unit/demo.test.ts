import assert from "node:assert/strict"
import path from "node:path"
import { test } from "node:test"
import { lighttable, ROOT, run, tempDir } from "../helpers.ts"

/*
  The flagship demo is held to the bar of a real review: both packets in
  examples/demo verify against the acme/ledger repo that examples/fixture
  builds, and verify leaves that repo as it found it.
*/

const DEMO = path.join(ROOT, "examples", "demo")

test("both demo packets pass verify against the acme/ledger fixture repo, which they leave untouched", () => {
  const repo = path.join(tempDir("demo-target"), "acme-ledger")
  const built = run(process.execPath, [path.join(ROOT, "examples", "fixture", "build.mjs"), repo])
  assert.equal(built.code, 0, built.output)
  const git = (args: string[]) => run("git", ["-C", repo, ...args]).stdout
  const head = git(["rev-parse", "HEAD"])
  const status = git(["status", "--short"])

  const result = lighttable(["verify", "--dir", DEMO, "--target-repo", repo])
  assert.equal(result.code, 0, result.output)
  assert.doesNotMatch(result.stdout, /^FAIL/m)
  assert.match(result.stdout, /PASS pinned diff 921bd6616\.\.5ead60774 recounted/)
  assert.match(result.stdout, /PASS pinned diff 921bd6616\.\.53270279f recounted/)
  assert.match(result.stdout, /verify acme-ledger-pr42: PASS/)
  assert.match(result.stdout, /verify acme-ledger-pr57: PASS/)
  assert.match(result.stdout, /All 2 packets pass/)
  assert.equal(git(["rev-parse", "HEAD"]), head)
  assert.equal(git(["status", "--short"]), status)
})
