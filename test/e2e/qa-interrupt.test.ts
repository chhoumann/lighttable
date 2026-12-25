import assert from "node:assert/strict"
import { spawn } from "node:child_process"
import { existsSync, readdirSync } from "node:fs"
import path from "node:path"
import { test } from "node:test"
import { waitFor } from "../../src/cli/cdp.ts"
import { CLI, FIXTURES, run, tempDir } from "../helpers.ts"

/* lighttable qa interrupted in each phase: it exits with the signal's code and leaves no Chrome and no build behind. */

/** What qa left in its temp folder: its build, and the Chrome profile inside it once one exists. */
const builds = (temp: string) => readdirSync(temp).filter((name) => name.startsWith("lighttable-qa-"))
const profileFiles = (temp: string) => builds(temp).map((name) => path.join(temp, name, "chrome")).flatMap((profile) => (existsSync(profile) ? readdirSync(profile) : []))
function chromes(temp: string): number {
  const ps = run("ps", ["-eo", "args"])
  assert.equal(ps.code, 0, ps.output)
  return ps.stdout.split("\n").filter((args) => args.includes(`--user-data-dir=${temp}`)).length
}

/** Under the 15 s qa allows Chrome to write its port, so a run that waits that out fails. */
const EXIT_MS = 10000

for (const [what, reached, signal, code, group] of [
  ["from the start of its build", (temp: string) => builds(temp).length > 0, "SIGTERM", 143, false],
  // As Ctrl+C in a terminal does, which ends Chrome before it writes its port.
  ["with its process group while Chrome starts", (temp: string) => profileFiles(temp).length > 0, "SIGINT", 130, true],
  ["while it captures", (temp: string, out: string) => readdirSync(out).length > 0 && chromes(temp) > 0, "SIGTERM", 143, false],
] as const) {
  test(`qa interrupted repeatedly ${what} closes its Chrome and removes its build`, async () => {
    const out = tempDir("qa-interrupted-out")
    const temp = tempDir("qa-interrupted-tmp")
    // A process group of its own, so its signals never reach the tests and the teardown can end all of it.
    // Deliver one last real signal during process.exit(), a window the polling loop can miss.
    const lastSignal = `data:text/javascript,process.once('exit', () => process.kill(process.pid, '${signal}'))`
    const child = spawn(process.execPath, ["--import", lastSignal, CLI, "qa", "--dir", FIXTURES, "--review", "acme-library-pr12", "--out", out], { env: { ...process.env, TMPDIR: temp }, stdio: "ignore", detached: true })
    const pid = child.pid!
    try {
      await waitFor(async () => reached(temp, out), { what: `qa ${what}`, timeout: 30000, interval: 5 })
      await waitFor(async () => {
        if (child.exitCode !== null || child.signalCode !== null) return true
        process.kill(group ? -pid : pid, signal)
      }, { what: "qa to exit", timeout: EXIT_MS, interval: 50 })
      assert.deepEqual([child.exitCode, child.signalCode], [code, null])
      // Chrome's helper processes end a moment after the browser process qa waits for.
      await waitFor(async () => chromes(temp) === 0, { what: "every Chrome process qa started to end" })
      assert.deepEqual(builds(temp), [])
    } finally {
      try {
        process.kill(-pid, "SIGKILL")
      } catch {
        // Nothing of qa is left to end, as it should be.
      }
    }
  })
}
