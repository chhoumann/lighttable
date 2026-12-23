import assert from "node:assert/strict"
import { readdirSync, readFileSync } from "node:fs"
import path from "node:path"
import { test } from "node:test"
import { ROOT } from "../helpers.ts"

/*
  Every test file owns its temp folders, ports and Chrome, so files run side by side. Running them one at a time
  took the browser suite past 20 minutes in CI. A file that fails beside another has shared state to separate.
*/
test("no script or workflow runs the test files one at a time", () => {
  const { scripts } = JSON.parse(readFileSync(path.join(ROOT, "package.json"), "utf8")) as { scripts: Record<string, string> }
  const workflows = path.join(ROOT, ".github", "workflows")
  const sources = [
    ...Object.entries(scripts).map(([name, command]) => [`package.json ${name}`, command] as const),
    ...readdirSync(workflows).map((file) => [file, readFileSync(path.join(workflows, file), "utf8")] as const),
  ]
  const serial = sources.filter(([, text]) => /--(?:experimental-)?test-(?:concurrency[=\s]+["']?[01]\b|isolation[=\s]+["']?none)/.test(text)).map(([name]) => name)
  assert.deepEqual(serial, [], "these run the test files one at a time")
  for (const name of ["test", "test:e2e"]) assert.match(scripts[name]!, /node --test .*\*\.test\.ts$/, `${name} hands every file to one node --test, which runs them side by side`)
})
