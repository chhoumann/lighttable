import { readFileSync, statSync } from "node:fs"
import path from "node:path"
import { plainText } from "./text.ts"

/*
  Tells a run that tested something from one that only exited well. Test
  runners pass when every test was skipped or filtered out, or none was
  found, and evidence like that proves nothing.
*/

const NUMBER = String.raw`(\d+)`
const counted = (text: string, words: string) => [...text.matchAll(new RegExp(`${NUMBER} (?:tests? )?(?:${words})\\b`, "g"))].reduce((sum, match) => sum + Number(match[1]), 0)
const all = (...groups: (string | undefined)[]) => groups.reduce((sum, text) => sum + Number(text ?? 0), 0)

/**
 * How test runners end their output, one line at a time, and how many tests each line says passed or failed. unittest
 * counts the skipped ones in and takes them back a line later. "0 failed" alone is no summary: linters say it too.
 */
const SUMMARIES: [line: RegExp, ran: (match: RegExpExecArray) => number][] = [
  // Vitest and Jest
  [/^\s*Tests:?\s+((?:\d+ (?:passed|failed|skipped|todo|total|pending)|no tests\b|0 total).*)$/, ([, rest]) => counted(rest!, "passed|failed")],
  [/^\s*No tests? (?:files? )?found\b/i, () => 0],
  // node --test
  [/^(?:#|ℹ) (?:pass|fail) (\d+)$/, ([, n]) => all(n)],
  // pytest and unittest
  [/^(?:=+ )?((?:\d+ (?:passed|failed|skipped|deselected|xfailed|xpassed|errors?)\b|no tests ran).*) in [\d.:]+s?\b/, ([, rest]) => counted(rest!, "passed|failed|xfailed|xpassed|errors?")],
  [/^Ran (\d+) tests? in /, ([, n]) => all(n)],
  [/^(?:OK|FAILED) \((?:\w[\w ]*=\d+, )*skipped=(\d+)/, ([, n]) => -all(n)],
  // RSpec
  [/^(\d+) examples?, \d+ failures?(?:, (\d+) pending)?/, ([, n, pending]) => all(n) - all(pending)],
  // dotnet
  [/^\s*(?:Passed|Failed|Skipped)!\s+- Failed:\s*(\d+), Passed:\s*(\d+)/, ([, failed, passed]) => all(failed, passed)],
  [/^Test summary: total: \d+, failed: (\d+), succeeded: (\d+)/, ([, failed, passed]) => all(failed, passed)],
  [/^No test (?:matches the given testcase filter|is available in)/, () => 0],
  // cargo
  [/^test result: \w+\. (\d+) passed; (\d+) failed/, ([, passed, failed]) => all(passed, failed)],
  // Mocha, Playwright, Bun, and scripts that say it the same way
  [/^\s*(\d+) (?:passed|passing|flaky|pass)\b/, ([, n]) => all(n)],
  [/^\s*([1-9]\d*) (?:failed|failing|fail)\b/, ([, n]) => all(n)],
  [/^Running \d+ tests? using \d+ workers?/, () => 0],
  // PHPUnit
  [/^No tests executed!/, () => 0],
  [/^OK \((\d+) tests?, /, ([, n]) => all(n)],
  [/^Tests: (\d+), Assertions: \d+(?:, (?!Skipped)\w[\w ]*: \d+)*(?:, Skipped: (\d+))?/, ([, n, skipped]) => all(n) - all(skipped)],
]
/** The title Node gives a passing test. For a file in which no test ran, that is the file. */
const NODE_PASS = /^(?:✔ (.+) \([\d.]+ms\)|ok \d+ - (.+))$/

/** How -v ends each Go test. Without it only failures print one. */
const GO_TEST = /^\s*--- (PASS|FAIL|SKIP): /
/** The line that ends a Go package. It says ok even when each of its tests was skipped, which only -v tells. */
const GO_PACKAGE = /^(?:ok|FAIL|\?)\s+\S+\s+(?:[\d.]+s|\(cached\)|\[no test files\])/
/**
 * How Go says that a package ran nothing. It outranks a pass before it: a filter such as -run '^TestA$/^gone$' runs
 * TestA to look for its subtest, and TestA passes.
 */
const GO_NOTHING = /^(?:testing: warning: no tests to run|ok\s.*\[no tests to run\]|\?\s.*\[no test files\])/

/** One line of Go's -json, which prints an event a line and names the package in each. */
function goEvent(line: string): { Action: string; Package: string; Test?: string; Output?: string } | undefined {
  if (!line.startsWith("{") || !line.includes('"Action":')) return undefined
  try {
    const event = JSON.parse(line)
    return event.Package === undefined ? undefined : event
  } catch {
    return undefined
  }
}

/** Whether a title is the path of a file that defines tests for Node's runner, or has nothing in it to run. Any other script is itself the test, and its pass counts. */
function isTestFile(folder: string, title: string): boolean {
  if (!/\.[cm]?[jt]sx?$/.test(title)) return false
  // An export's own path is written as <export> in what a command printed.
  const file = path.resolve(folder, title.replace(/^<export>\//, ""))
  if (!statSync(file, { throwIfNoEntry: false })?.isFile()) return false
  const source = readFileSync(file, "utf8")
  return source.includes("node:test") || !source.replace(/\/\*[^]*?\*\/|\/\/.*/g, "").trim()
}

/**
 * The line in which a test runner said it ran nothing. It can exit 0 all the same, which would otherwise read as a pass.
 * `folder` is where the command ran, to tell a test file from a test that is only named like one.
 */
export function ranNoTests({ stdout, stderr }: { stdout: string; stderr: string }, folder: string): string | undefined {
  let ran = 0
  let first: string | undefined
  /** The tests of each Go package that has not ended. Only -json names it before then; as text, one package follows another, under "". */
  const packages = new Map<string, number>()
  const count = (line: string, tests: number) => {
    ran += tests
    first ??= tests > 0 ? undefined : line
  }
  const tested = (name: string, tests: number) => packages.set(name, (packages.get(name) ?? 0) + tests)
  const ranNothing = (name: string, line: string) => {
    packages.set(name, 0)
    count(line, 0)
  }
  // A package that names no test and does not say it ran none ran some: without -v, that is each one that passed.
  const ended = (name: string, line: string) => {
    count(line, packages.get(name) ?? 1)
    packages.delete(name)
  }
  for (const line of plainText(`${stdout}\n${stderr}`).split("\n")) {
    // Jest and Vitest as JSON, on one line or many.
    const json = [...line.matchAll(/"num(?:Passed|Failed)Tests":\s*(\d+)/g)]
    if (json.length) count('"numPassedTests" and "numFailedTests" are 0', all(...json.map((match) => match[1])))
    const event = goEvent(line)
    if (event) {
      const { Action, Package, Test, Output = "" } = event
      const done = Action === "pass" || Action === "fail"
      if (Test !== undefined) tested(Package, Number(done))
      else if (GO_NOTHING.test(Output)) ranNothing(Package, Output)
      else if (done) ended(Package, "no test in the JSON events passed or failed")
      continue
    }
    const test = GO_TEST.exec(line)
    if (test) {
      tested("", Number(test[1] !== "SKIP"))
      if (test[1] === "SKIP") count(line, 0)
      continue
    }
    if (GO_NOTHING.test(line)) ranNothing("", line)
    if (GO_PACKAGE.test(line)) {
      ended("", line)
      continue
    }
    const title = NODE_PASS.exec(line)
    if (title && isTestFile(folder, title[1] ?? title[2]!)) count(line, -1)
    for (const [pattern, tests] of SUMMARIES) {
      const match = pattern.exec(line)
      if (!match) continue
      count(line, tests(match))
      break
    }
  }
  // A test binary run by itself names no package.
  for (const tests of packages.values()) ran += tests
  return ran > 0 ? undefined : first?.trim().slice(0, 160)
}
