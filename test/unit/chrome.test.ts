import assert from "node:assert/strict"
import { spawn } from "node:child_process"
import { once } from "node:events"
import { test, type TestContext } from "node:test"
import { stopProcess } from "../../src/cli/chrome.ts"

async function exitedWithHelper(t: TestContext) {
  // The grandchild inherits stderr and stays alive until we close its stdin on fd 3.
  const script = `
    require("node:child_process").spawn(process.execPath, ["-e", "process.stdin.resume()"], {
      stdio: [3, "ignore", "inherit"]
    }).unref()
  `
  const child = spawn(process.execPath, ["-e", script], { stdio: ["ignore", "ignore", "pipe", "pipe"] })
  const { stderr } = child
  const control = child.stdio[3]
  assert.ok(stderr && control)
  const release = () => control.destroy()
  t.after(release)
  stderr.resume()
  await once(child, "exit")
  assert.equal(child.exitCode, 0)
  t.mock.timers.enable({ apis: ["setTimeout"] })
  return { child, stderr, release }
}

test("a helper holding stderr open cannot block teardown past three seconds", async (t) => {
  const { child, stderr } = await exitedWithHelper(t)
  const stopped = stopProcess(child)
  t.mock.timers.tick(2999)
  assert.equal(stderr.destroyed, false)
  t.mock.timers.tick(1)
  assert.ok(stderr.destroyed, "a stuck helper still holds the stderr pipe open after three seconds")
  await stopped
})

test("teardown returns as soon as the last helper closes stderr", async (t) => {
  const { child, stderr, release } = await exitedWithHelper(t)
  const stopped = stopProcess(child)
  release()
  await stopped
  assert.ok(stderr.readableEnded, "teardown returned before the helper finished")
})
