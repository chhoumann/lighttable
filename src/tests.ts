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
  // Go, with -v and without
  [/^\s*--- (PASS|FAIL|SKIP): /, ([, result]) => (result === "SKIP" ? 0 : 1)],
  [/^testing: warning: no tests to run/, () => 0],
  [/^\?\s+\S+\s+\[no test files\]/, () => 0],
]
/** The title Node gives a passing test. For a file in which no test ran, that is the file. */
const NODE_PASS = /^(?:✔ (.+) \([\d.]+ms\)|ok \d+ - (.+))$/

/** Go names a package that passed even when each of its tests was skipped, which only -v tells. */
const GO_PACKAGE = /^ok\s+\S+\s+(?:[\d.]+s|\(cached\))(.*)$/

/** Go's -json prints one event a line; the ones that end a test name it. */
function goEvent(line: string): number | undefined {
  if (!line.startsWith("{") || !line.includes('"Action":')) return undefined
  try {
    const { Action, Test, Package } = JSON.parse(line) as Record<string, unknown>
    return Package === undefined ? undefined : Number(Test !== undefined && (Action === "pass" || Action === "fail"))
  } catch {
    return undefined
  }
}

/** Whether a title is the path of a file that defines tests for Node's runner. One without any is itself the test, and its pass counts. */
function isTestFile(folder: string, title: string): boolean {
  if (!/\.[cm]?[jt]sx?$/.test(title)) return false
  // An export's own path is written as <export> in what a command printed.
  const file = path.resolve(folder, title.replace(/^<export>\//, ""))
  return (statSync(file, { throwIfNoEntry: false })?.isFile() ?? false) && readFileSync(file, "utf8").includes("node:test")
}

/**
 * The line in which a test runner said it ran nothing. It can exit 0 all the same, which would otherwise read as a pass.
 * `folder` is where the command ran, to tell a test file from a test that is only named like one.
 */
export function ranNoTests({ stdout, stderr }: { stdout: string; stderr: string }, folder: string): string | undefined {
  let ran = 0
  let first: string | undefined
  const packages: [line: string, ran: number][] = []
  let verbose = false
  const count = (line: string, tests: number) => {
    ran += tests
    first ??= tests > 0 ? undefined : line
  }
  for (const line of plainText(`${stdout}\n${stderr}`).split("\n")) {
    // Jest and Vitest as JSON, on one line or many.
    const json = [...line.matchAll(/"num(?:Passed|Failed)Tests":\s*(\d+)/g)]
    if (json.length) count('"numPassedTests" and "numFailedTests" are 0', all(...json.map((match) => match[1])))
    const event = goEvent(line)
    if (event !== undefined) {
      count("no test in the JSON events passed or failed", event)
      continue
    }
    const title = NODE_PASS.exec(line)
    if (title && isTestFile(folder, title[1] ?? title[2]!)) count(line, -1)
    const go = GO_PACKAGE.exec(line)
    if (go) packages.push([line, go[1]!.includes("[no tests to run]") ? 0 : 1])
    for (const [pattern, tests] of SUMMARIES) {
      const match = pattern.exec(line)
      if (!match) continue
      if (line.trimStart().startsWith("--- ")) verbose = true
      count(line, tests(match))
      break
    }
  }
  if (!verbose) for (const [line, tests] of packages) count(line, tests)
  return ran > 0 ? undefined : first?.trim().slice(0, 160)
}
