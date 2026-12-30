/*
  Runs the browser tests, one file for every two CPUs.

  Chrome paints a 2x screen without a GPU here, so a file with its four tabs
  keeps more than one CPU busy. With more files at once, every frame a test
  waits for waits for a CPU.

    pnpm run test:browser
    pnpm run test:browser --test-name-pattern="the page"
*/
import { spawn } from "node:child_process"
import { availableParallelism } from "node:os"

const files = Math.max(1, Math.ceil(availableParallelism() / 2))
// Node reads an option only when it comes before the files.
const child = spawn(process.execPath, ["--test", `--test-concurrency=${files}`, ...process.argv.slice(2), "test/browser/*.test.ts"], { stdio: "inherit" })
// The tests stop their Chrome before they end, so this waits for them.
for (const signal of ["SIGINT", "SIGTERM"] as const) process.on(signal, () => child.kill(signal))
child.on("exit", (code, signal) => {
  if (!signal) return void (process.exitCode = code!)
  process.removeAllListeners(signal)
  process.kill(process.pid, signal)
})
