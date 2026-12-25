import assert from "node:assert/strict"
import { rmSync, symlinkSync, writeFileSync } from "node:fs"
import path from "node:path"
import { test } from "node:test"
import { scanDir, scanRepo } from "../../scripts/check-clean.ts"
import { ROOT, run, tempDir } from "../helpers.ts"

const SCRIPT = path.join(ROOT, "scripts", "check-clean.ts")
const EM_DASH = String.fromCharCode(0x2014)

const term = Buffer.from("aGVub3NpYQ==", "base64").toString("utf8")

test("check:clean run through a symlinked path still scans", () => {
  const dir = tempDir("clean-symlink")
  writeFileSync(path.join(dir, "note.md"), `We talked to ${term} about it.\n`)
  const linked = path.join(tempDir("clean-link"), "scripts")
  symlinkSync(path.dirname(SCRIPT), linked)
  const cli = run(process.execPath, [path.join(linked, "check-clean.ts"), "--dir", dir])
  assert.equal(cli.code, 1, cli.output)
  assert.match(cli.stdout, /^note\.md:1: private identifier$/m)
})

test("check:clean catches a forbidden term in a file's path", () => {
  const dir = tempDir("clean-path")
  writeFileSync(path.join(dir, `${term}-notes.txt`), "nothing here\n")
  assert.deepEqual(scanDir(dir), [{ where: `${term}-notes.txt (path)`, line: 0 }])
})

test("check:clean screens private names, internal PRs and projects in shipped files", () => {
  const dir = tempDir("clean-private")
  const examples = Buffer.from("aGVubmluZwpQUiAjNjY2ClBSICM2NjEKUFIgIzU5OApQaSBtaWdyYXRpb24KQWdlbnQgTG9va3MKQ29ubmVjdCBIb29r", "base64").toString("utf8")
  writeFileSync(path.join(dir, "index.js"), examples.toUpperCase())
  assert.deepEqual(scanDir(dir).map((finding) => finding.line), [1, 2, 3, 4, 5, 6, 7])
})

test("check:clean screens new files before git add and respects ignore rules", () => {
  const repo = tempDir("clean-new")
  const init = run("git", ["init", "-q", repo])
  assert.equal(init.code, 0, init.output)
  writeFileSync(path.join(repo, ".gitignore"), "ignored.md\n")
  writeFileSync(path.join(repo, "ignored.md"), term)
  writeFileSync(path.join(repo, "new.md"), term)
  assert.deepEqual(scanRepo(repo), [{ where: "new.md", line: 1 }])
})

test("check:clean checks tracked files and shipped trees without policing history or ordinary text", () => {
  const repo = tempDir("clean-history")
  const planned = `${term}-plan.md`
  const git = (args: string[]) => {
    const result = run("git", ["-C", repo, ...args], {
      env: { ...process.env, GIT_AUTHOR_NAME: "Acme Bot", GIT_AUTHOR_EMAIL: "bot@acme.example", GIT_COMMITTER_NAME: "Acme Bot", GIT_COMMITTER_EMAIL: "bot@acme.example" },
    })
    assert.equal(result.code, 0, result.output)
  }
  git(["init", "-q", "-b", "main"])
  writeFileSync(path.join(repo, "notes.md"), term)
  writeFileSync(path.join(repo, planned), "nothing here\n")
  git(["add", "."])
  git(["commit", "-q", "-m", "Add notes"])
  writeFileSync(path.join(repo, "notes.md"), "# Notes\n\nNothing yet.\n")
  rmSync(path.join(repo, planned))
  git(["add", "-A"])
  git(["commit", "-q", "-m", "Trim notes"])
  assert.deepEqual(scanRepo(repo), [], "deleted files and old revisions must not block a clean checkout")
  writeFileSync(path.join(repo, "notes.md"), `Microsoft 365 ${EM_DASH} Entra, SharePoint and Cline.\n`)
  assert.deepEqual(scanRepo(repo), [], "ordinary product names and punctuation are allowed")
  writeFileSync(path.join(repo, "notes.md"), `Private: ${term.toUpperCase()}-client\n`)
  assert.deepEqual(scanRepo(repo), [{ where: "notes.md", line: 1 }])
  const dir = tempDir("shipped")
  writeFileSync(path.join(dir, "index.js"), `S3 ${EM_DASH} SharePoint\n`)
  assert.deepEqual(scanDir(dir), [])
  writeFileSync(path.join(dir, "index.js"), term)
  assert.equal(scanDir(dir).length, 1)
})

test("the built dist/ that ships in the package passes the disclosure check", () => {
  // npm test builds dist/ first. The tarball test scans the packed copy too, but only in the slower browser suite.
  const result = run(process.execPath, [SCRIPT, "--dir", path.join(ROOT, "dist")])
  assert.equal(result.code, 0, result.output)
})
