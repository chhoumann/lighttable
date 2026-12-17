import assert from "node:assert/strict"
import { mkdirSync, rmSync, symlinkSync, writeFileSync } from "node:fs"
import path from "node:path"
import { test } from "node:test"
import { forbiddenTerms, scanDir, scanRepo } from "../../scripts/check-clean.ts"
import { ROOT, run, tempDir } from "../helpers.ts"

const SCRIPT = path.join(ROOT, "scripts", "check-clean.ts")
const EM_DASH = String.fromCharCode(0x2014)

test("check:clean catches every forbidden term planted in a tree, naming file, line and term", () => {
  const terms = forbiddenTerms()
  assert.equal(terms.length, 15)
  const dir = tempDir("clean-planted")
  mkdirSync(path.join(dir, "docs"))
  terms.forEach((term, i) => {
    // Each term sits on line 3 of its own file, in a sentence and in a different case than it is stored in.
    const planted = i % 2 ? term.toUpperCase() : term.toLowerCase()
    writeFileSync(path.join(dir, "docs", `note-${i}.md`), `# Notes\n\nWe talked to ${planted} about it.\n`)
  })
  writeFileSync(path.join(dir, "dash.txt"), `one\ntwo ${EM_DASH} three\n`)

  const findings = scanDir(dir)
  for (const i of terms.keys()) {
    assert.ok(
      findings.some((finding) => finding.where === path.join("docs", `note-${i}.md`) && finding.line === 3 && finding.term === i),
      `term ${i} was not caught at docs/note-${i}.md:3`,
    )
  }
  assert.ok(findings.some((finding) => finding.where === "dash.txt" && finding.line === 2 && finding.term === "em dash"))

  const cli = run(process.execPath, [SCRIPT, "--dir", dir])
  assert.equal(cli.code, 1)
  assert.match(cli.stdout, /^docs\/note-0\.md:3: forbidden term 0$/m)
  assert.match(cli.stdout, /^dash\.txt:2: em dash$/m)
  assert.match(cli.stdout, new RegExp(`check:clean FAIL: ${findings.length} findings`))
  for (const term of terms) assert.ok(!cli.output.toLowerCase().includes(term.toLowerCase()), "the output names a term by its position, never its text")
})

test("check:clean run through a symlinked path still scans", () => {
  const dir = tempDir("clean-symlink")
  writeFileSync(path.join(dir, "note.md"), `We talked to ${forbiddenTerms()[0]} about it.\n`)
  const linked = path.join(tempDir("clean-link"), "scripts")
  symlinkSync(path.dirname(SCRIPT), linked)
  const cli = run(process.execPath, [path.join(linked, "check-clean.ts"), "--dir", dir])
  assert.equal(cli.code, 1, cli.output)
  assert.match(cli.stdout, /^note\.md:1: forbidden term 0$/m)
})

test("check:clean catches a forbidden term in a file's path", () => {
  const dir = tempDir("clean-path")
  writeFileSync(path.join(dir, `${forbiddenTerms()[0]}-notes.txt`), "nothing here\n")
  assert.deepEqual(
    scanDir(dir).map((finding) => finding.term),
    [0],
  )
})

test("check:clean catches a term inside a longer word, except the two terms ordinary words contain", () => {
  const dir = tempDir("clean-inside")
  forbiddenTerms().forEach((term, i) => writeFileSync(path.join(dir, `inside-${i}.txt`), `x${term}0\n`))
  const caught = new Set(scanDir(dir).map((finding) => finding.term))
  assert.deepEqual(
    [...forbiddenTerms().keys()].filter((i) => !caught.has(i)),
    [7, 12],
    "only terms 7 and 12 match as whole words",
  )
})

test("check:clean passes ordinary words that contain a short term", () => {
  const dir = tempDir("clean-control")
  writeFileSync(
    path.join(dir, "control.md"),
    "The central queue declined the request, so the incline of the chart flattened.\nA plain dash - is fine, and so is a minus sign − or an en dash –.\n",
  )
  assert.deepEqual(scanDir(dir), [])
  const cli = run(process.execPath, [SCRIPT, "--dir", dir])
  assert.equal(cli.code, 0, cli.output)
  assert.match(cli.stdout, /check:clean PASS/)
})

/** A repo whose first commit adds `notes.md` and `planned`, and whose second commit removes both. */
function repoWithRemovedFiles(prefix: string, notes: string, planned: string): { repo: string; added: string } {
  const repo = tempDir(prefix)
  const git = (args: string[]) => {
    const result = run("git", ["-C", repo, ...args], {
      env: { ...process.env, GIT_AUTHOR_NAME: "Acme Bot", GIT_AUTHOR_EMAIL: "bot@acme.example", GIT_COMMITTER_NAME: "Acme Bot", GIT_COMMITTER_EMAIL: "bot@acme.example" },
    })
    assert.equal(result.code, 0, result.output)
    return result.stdout.trim()
  }
  git(["init", "-q", "-b", "main"])
  writeFileSync(path.join(repo, "notes.md"), notes)
  writeFileSync(path.join(repo, planned), "nothing here\n")
  git(["add", "."])
  git(["commit", "-q", "-m", "Add notes"])
  const added = git(["rev-parse", "--short=12", "HEAD"])
  writeFileSync(path.join(repo, "notes.md"), "# Notes\n\nNothing yet.\n")
  rmSync(path.join(repo, planned))
  git(["add", "-A"])
  git(["commit", "-q", "-m", "Trim notes"])
  return { repo, added }
}

test("check:clean catches a term that one commit added and the next removed, naming the commit and file", () => {
  const terms = forbiddenTerms()
  const { repo, added } = repoWithRemovedFiles("clean-history", `# Notes\n\nWe talked to ${terms[11]} about it.\n`, `${terms[6]}-plan.md`)
  assert.deepEqual(scanRepo(repo), [
    { where: `commit ${added} ${terms[6]}-plan.md (path)`, line: 0, term: 6 },
    { where: `commit ${added} notes.md`, line: 3, term: 11 },
  ])
})

test("check:clean passes a history whose commits add only ordinary words", () => {
  const { repo } = repoWithRemovedFiles("clean-history-control", "# Notes\n\nThe central queue declined the request.\n", "plan.md")
  assert.deepEqual(scanRepo(repo), [])
})

test("the built dist/ that ships in the package passes the clean scan, so no bundler inlines an em dash into it", () => {
  // npm test builds dist/ first. The tarball test scans the packed copy too, but only in the slower browser suite.
  const result = run(process.execPath, [SCRIPT, "--dir", path.join(ROOT, "dist")])
  assert.equal(result.code, 0, result.output)
})
