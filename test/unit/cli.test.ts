import assert from "node:assert/strict"
import { existsSync, readdirSync, readFileSync, writeFileSync } from "node:fs"
import path from "node:path"
import { test } from "node:test"
import { lighttable, ROOT, run, tempDir } from "../helpers.ts"

const COMMANDS = ["init", "dev", "build", "preview", "verify", "prove", "classify", "qa", "skill"]

function filesUnder(dir: string, prefix = ""): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) =>
    entry.isDirectory() ? filesUnder(path.join(dir, entry.name), `${prefix}${entry.name}/`) : [`${prefix}${entry.name}`],
  )
}

test("--help lists every command and <command> --help prints its usage and flags", () => {
  const help = lighttable(["--help"])
  assert.equal(help.code, 0)
  for (const command of COMMANDS) assert.match(help.stdout, new RegExp(`^  ${command} `, "m"))

  const flags: Record<string, string[]> = {
    init: ["--dir", "--repo", "--pr", "--title", "--base", "--head"],
    dev: ["--dir", "--review", "--port"],
    build: ["--dir", "--review", "--out"],
    preview: ["--out", "--port"],
    verify: ["--dir", "--review", "--target-repo", "--sem-jiff"],
    prove: ["--dir", "--target-repo", "--id", "--sha", "--excerpt", "<command...>"],
    classify: ["--dir", "--review", "--target-repo", "--json", "--write"],
    qa: ["--dir", "--review", "--all", "--out"],
    skill: ["--copy"],
  }
  for (const command of COMMANDS) {
    const usage = lighttable([command, "--help"])
    assert.equal(usage.code, 0, usage.output)
    assert.match(usage.stdout, new RegExp(`^Usage: lighttable ${command}`, "m"))
    for (const flag of flags[command]!) assert.match(usage.stdout, new RegExp(`^  ${flag.replace(/[.]/g, "\\.")}(?:\\s|$)`, "m"), `${command} --help lacks ${flag}`)
  }
})

test("an unknown command, flag or stray argument fails with a message", () => {
  const command = lighttable(["deploy"])
  assert.equal(command.code, 2)
  assert.match(command.stderr, /Unknown command "deploy"/)

  const flag = lighttable(["build", "--minify"])
  assert.equal(flag.code, 2)
  assert.match(flag.stderr, /Unknown flag --minify for lighttable build\./)

  const missing = lighttable(["build", "--out"])
  assert.equal(missing.code, 2)
  assert.match(missing.stderr, /--out needs a value/)

  const stray = lighttable(["verify", "extra"])
  assert.equal(stray.code, 2)
  assert.match(stray.stderr, /Unexpected argument "extra" for lighttable verify/)

  const port = lighttable(["dev", "--port", "http"])
  assert.equal(port.code, 2)
  assert.match(port.stderr, /--port must be a whole number from 1 to 65535/)
})

test("init tells a packet inside a git repository to be ignored there, and says nothing once it is", () => {
  const repo = tempDir("init-repo")
  assert.equal(run("git", ["init", "-q"], { cwd: repo }).code, 0)
  const inside = lighttable(["init", "acme-api-pr7", "--repo", "acme/api", "--pr", "7"], { cwd: repo })
  assert.equal(inside.code, 0, inside.output)
  assert.match(inside.stdout, /\.lighttable\/ is inside the git repository at .+\. If that is the repo under review, add \.lighttable\/ to its \.gitignore/)
  writeFileSync(path.join(repo, ".gitignore"), ".lighttable/\n")
  const ignored = lighttable(["init", "acme-api-pr8", "--repo", "acme/api", "--pr", "8"], { cwd: repo })
  assert.equal(ignored.code, 0, ignored.output)
  assert.doesNotMatch(ignored.stdout, /gitignore/)
})

test("init scaffolds one packet folder and nothing else, and verify holds it to real SHAs and a written brief", () => {
  const cwd = tempDir("init")
  const init = lighttable(["init", "acme-api-pr42", "--repo", "acme/api", "--pr", "42", "--title", "Paginate the orders list"], { cwd })
  assert.equal(init.code, 0, init.output)
  // No git repository holds the temp folder, so there is nothing to ignore.
  assert.doesNotMatch(init.stdout, /gitignore/)
  assert.deepEqual(filesUnder(cwd).sort(), [
    ".lighttable/acme-api-pr42/README.md",
    ".lighttable/acme-api-pr42/data/receipts.json",
    ".lighttable/acme-api-pr42/data/review-core.json",
    ".lighttable/acme-api-pr42/index.tsx",
  ])
  const entry = readFileSync(path.join(cwd, ".lighttable/acme-api-pr42/index.tsx"), "utf8")
  assert.match(entry, /from "@chhoumann\/lighttable"/)
  // The next steps name the walkthrough flow: its file, its concept map, and the visuals and qa states it places.
  for (const step of ["data/walkthrough.json", "conceptMap", "`walkthrough`", "visuals/", "`visuals`", "`qaStates`"]) assert.ok(entry.includes(step), `index.tsx does not mention ${step}`)
  assert.doesNotMatch(entry, /walkthrough a finding cites goes in `extraRoutes`/)
  assert.match(readFileSync(path.join(cwd, ".lighttable/acme-api-pr42/README.md"), "utf8"), /\| `data\/walkthrough\.json` \|/)
  const core = JSON.parse(readFileSync(path.join(cwd, ".lighttable/acme-api-pr42/data/review-core.json"), "utf8"))
  assert.equal(core.meta.title, "Paginate the orders list")

  const zero = lighttable(["verify"], { cwd })
  assert.equal(zero.code, 1)
  assert.match(zero.stdout, /FAIL meta\.base is still the zero placeholder lighttable init wrote/)

  const pinned = lighttable(["init", "acme-api-pr43", "--repo", "acme/api", "--pr", "43", "--base", "a1b2c3d4e5f6", "--head", "0f9e8d7c6b5a"], { cwd })
  assert.equal(pinned.code, 0, pinned.output)
  const empty = lighttable(["verify", "--review", "acme-api-pr43"], { cwd })
  assert.equal(empty.code, 1)
  assert.doesNotMatch(empty.stdout, /zero placeholder/)
  for (const expected of [/^FAIL meta\.verdict\.title is empty/m, /^FAIL brief\.context is empty$/m, /^FAIL brief\.example points at "", which does not exist$/m]) assert.match(empty.stdout, expected)

  const again = lighttable(["init", "acme-api-pr43"], { cwd })
  assert.equal(again.code, 2)
  assert.match(again.stderr, /already exists/)

  const slug = lighttable(["init", "Acme API"], { cwd })
  assert.equal(slug.code, 2)
  assert.match(slug.stderr, /<slug> must be lowercase letters, digits and dashes/)

  const dist = lighttable(["init", "dist"], { cwd })
  assert.equal(dist.code, 2)
  assert.match(dist.stderr, /<slug> cannot be "dist"/)
})

test("commands that need a packet name the one that is missing", () => {
  const cwd = tempDir("missing")
  const empty = lighttable(["verify"], { cwd })
  assert.equal(empty.code, 2)
  assert.match(empty.stderr, /No review packets in .*\.lighttable\. Create one with lighttable init <slug>/)

  lighttable(["init", "acme-api-pr1"], { cwd })
  const missing = lighttable(["build", "--review", "acme-api-pr2"], { cwd })
  assert.equal(missing.code, 2)
  assert.match(missing.stderr, /No packet "acme-api-pr2" in .*: .*acme-api-pr2\/index\.tsx does not exist\. Packets there: acme-api-pr1\./)
})

test("build refuses an --out whose emptying would delete the reviews dir", () => {
  const cwd = tempDir("out")
  lighttable(["init", "acme-api-pr1"], { cwd })
  const result = lighttable(["build", "--out", "."], { cwd })
  assert.equal(result.code, 2)
  assert.match(result.stderr, /would be emptied before the build, and it holds the reviews dir/)
  assert.ok(existsSync(path.join(cwd, ".lighttable/acme-api-pr1/index.tsx")))
})

test("skill prints the bundled SKILL.md and copies the skill folder", () => {
  const printed = lighttable(["skill"])
  assert.equal(printed.code, 0, printed.output)
  const skillFile = path.join(ROOT, "skills", "lighttable", "SKILL.md")
  assert.equal(printed.stdout.split("\n")[0], skillFile)
  assert.ok(printed.stdout.endsWith(readFileSync(skillFile, "utf8")))

  const dest = tempDir("skills")
  const copied = lighttable(["skill", "--copy", dest])
  assert.equal(copied.code, 0, copied.output)
  assert.deepEqual(readdirSync(path.join(dest, "lighttable")).sort(), ["SKILL.md", "WORKFLOW.md"])
  const again = lighttable(["skill", "--copy", dest])
  assert.equal(again.code, 2)
  assert.match(again.stderr, /already exists/)
})

test("qa without Chrome fails with how to point it at one", () => {
  const result = lighttable(["qa", "--dir", path.join(ROOT, "test", "fixtures", "reviews")], { env: { ...process.env, CHROME_PATH: "/nonexistent/chrome" } })
  assert.equal(result.code, 2)
  assert.match(result.stderr, /Google Chrome not found at \/nonexistent\/chrome\. Install Google Chrome, or set CHROME_PATH/)
})
