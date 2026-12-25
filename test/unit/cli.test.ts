import assert from "node:assert/strict"
import { existsSync, lstatSync, mkdirSync, readdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs"
import path from "node:path"
import { test } from "node:test"
import { lighttable, ROOT, run, tempDir, writeRepo } from "../helpers.ts"

const COMMANDS = ["init", "dev", "build", "preview", "verify", "prove", "trace", "classify", "qa", "reader-text", "map", "skill"]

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
    init: ["--dir", "--target-repo", "--repo", "--pr", "--title", "--base", "--head"],
    dev: ["--dir", "--review", "--port"],
    build: ["--dir", "--review", "--out"],
    preview: ["--out", "--port"],
    verify: ["--dir", "--review", "--target-repo", "--sem-jiff"],
    prove: ["--dir", "--target-repo", "--id", "--sha", "--excerpt", "<command...>"],
    trace: ["--dir", "--id", "--title", "--from", "--excerpt", "--source", "--timestamp", "--rm"],
    classify: ["--dir", "--review", "--target-repo", "--json", "--write"],
    qa: ["--dir", "--review", "--all", "--out"],
    "reader-text": ["--dir", "--review"],
    map: ["<dir>", "--out", "--json", "--max-modules", "--enrich", "--open", "--port"],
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

  // An optional positional may be left out, but not given twice.
  const extra = lighttable(["map", ".", "other"])
  assert.equal(extra.code, 2)
  assert.match(extra.stderr, /Unexpected argument "other" for lighttable map/)
  assert.match(lighttable(["map", "--help"]).stdout, /^Usage: lighttable map \[<dir>\] /m)
  const modes = lighttable(["map", "--json", "--out", "x"])
  assert.equal(modes.code, 2)
  assert.match(modes.stderr, /--json and --out each choose what lighttable map does; give one\./)
  const limit = lighttable(["map", "--max-modules", "0"])
  assert.equal(limit.code, 2)
  assert.match(limit.stderr, /--max-modules must be a whole number of at least 1, not "0"\./)
  const enrich = lighttable(["map", "--json", "--enrich", "no-such-enrichment.json"])
  assert.equal(enrich.code, 2)
  assert.match(enrich.stderr, /No enrichment file at no-such-enrichment\.json\./)

  const port = lighttable(["dev", "--port", "http"])
  assert.equal(port.code, 2)
  assert.match(port.stderr, /--port must be a whole number from 1 to 65535/)
})

test("init tells a packet inside a git repository to be ignored there, and says nothing once it is", () => {
  const repo = tempDir("init-repo")
  assert.equal(run("git", ["init", "-q"], { cwd: repo }).code, 0)
  const inside = lighttable(["init", "acme-api-pr7", "--repo", "acme/api", "--pr", "7"], { cwd: repo })
  assert.equal(inside.code, 0, inside.output)
  assert.match(inside.stdout, /\.lighttable\/ is inside the git worktree at .+\nIf that is the repo under review, add \.lighttable\/ to its \.gitignore/)
  writeFileSync(path.join(repo, ".gitignore"), ".lighttable/\n")
  const ignored = lighttable(["init", "acme-api-pr8", "--repo", "acme/api", "--pr", "8"], { cwd: repo })
  assert.equal(ignored.code, 0, ignored.output)
  assert.doesNotMatch(ignored.stdout, /gitignore/)
})

const WORKTREE_WARNING = /is inside the git worktree at .+: the packet does not travel with git and is deleted with that worktree\. For a handoff to another checkout, pass --dir an absolute path outside disposable worktrees\./

test("init warns that a packet inside a git worktree is lost with it, ignored or not, and stays quiet for a --dir outside", () => {
  const repo = tempDir("init-worktree")
  const git = (args: string[]) => {
    const result = run("git", ["-C", repo, "-c", "user.name=Acme Bot", "-c", "user.email=bot@acme.example", ...args])
    assert.equal(result.code, 0, result.output)
  }
  git(["init", "-q", "-b", "main"])
  writeFileSync(path.join(repo, "a.txt"), "a\n")
  git(["add", "."])
  git(["commit", "-q", "-m", "base"])
  writeFileSync(path.join(repo, "a.txt"), "b\n")
  git(["commit", "-q", "-am", "head"])
  const init = (slug: string, dir: string) => lighttable(["init", slug, "--dir", dir, "--target-repo", repo, "--repo", "acme/api", "--base", "HEAD~1", "--head", "HEAD"], { cwd: repo })

  const inside = init("inside", path.join(repo, ".lighttable"))
  assert.equal(inside.code, 0, inside.output)
  assert.match(inside.stdout, WORKTREE_WARNING)
  assert.match(inside.stdout, /add \.lighttable\/ to its \.gitignore/)
  writeFileSync(path.join(repo, ".gitignore"), ".lighttable/\n")
  const ignored = init("ignored", path.join(repo, ".lighttable"))
  assert.equal(ignored.code, 0, ignored.output)
  assert.match(ignored.stdout, WORKTREE_WARNING, "ignoring the folder keeps it out of git, so it still dies with the worktree")
  assert.doesNotMatch(ignored.stdout, /gitignore/)

  const outside = init("outside", tempDir("init-handoff"))
  assert.equal(outside.code, 0, outside.output)
  assert.doesNotMatch(outside.stdout, /git worktree|gitignore/)
})

test("init scaffolds one packet folder and nothing else, and verify holds it to real SHAs and a written brief", () => {
  const cwd = tempDir("init")
  const init = lighttable(["init", "acme-api-pr42", "--repo", "acme/api", "--pr", "42", "--title", "Paginate the orders list"], { cwd })
  assert.equal(init.code, 0, init.output)
  // No git repository holds the temp folder, so there is nothing to ignore.
  assert.doesNotMatch(init.stdout, /gitignore/)
  // lighttable loads data/ itself, so a new packet has no index.tsx.
  assert.deepEqual(filesUnder(cwd).sort(), [
    ".lighttable/acme-api-pr42/README.md",
    ".lighttable/acme-api-pr42/data/receipts.json",
    ".lighttable/acme-api-pr42/data/review-core.json",
  ])
  const readme = readFileSync(path.join(cwd, ".lighttable/acme-api-pr42/README.md"), "utf8")
  for (const step of ["| `data/walkthrough.json` |", "| `data/primers.json` |", "| `data/decisions.json` |", "| `data/traces.json` |", "`judgment`", "| `index.tsx` |", "definePacket", "`visuals`", "`qaStates`"]) assert.ok(readme.includes(step), `README.md does not mention ${step}`)
  const core = JSON.parse(readFileSync(path.join(cwd, ".lighttable/acme-api-pr42/data/review-core.json"), "utf8"))
  assert.equal(core.meta.title, "Paginate the orders list")
  assert.equal(core.meta.pullRequest, 42)
  assert.equal(core.meta.pullRequestUrl, "https://github.com/acme/api/pull/42")
  for (const value of ["0", "1.5", "9007199254740992"]) {
    const invalid = lighttable(["init", "bad-pr", "--pr", value], { cwd })
    assert.equal(invalid.code, 2, invalid.output)
    assert.match(invalid.stderr, /--pr must be a pull request number/)
  }

  const zero = lighttable(["verify"], { cwd })
  assert.equal(zero.code, 1)
  assert.match(zero.stdout, /FAIL meta\.base is still the zero placeholder lighttable init wrote/)

  const pinned = lighttable(["init", "acme-api-pr43", "--repo", "acme/api", "--pr", "43", "--base", "a1b2c3d4e5f6", "--head", "0f9e8d7c6b5a"], { cwd })
  assert.equal(pinned.code, 0, pinned.output)
  const empty = lighttable(["verify", "--review", "acme-api-pr43"], { cwd })
  assert.equal(empty.code, 1)
  assert.doesNotMatch(empty.stdout, /zero placeholder/)
  for (const expected of [/^FAIL brief\.touches is empty$/m, /^FAIL brief\.judgment is empty$/m, /^FAIL brief\.example points at "", which does not exist$/m]) assert.match(empty.stdout, expected)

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

test("init --target-repo pins the PR's range from git: full SHAs, the merge base, and counts and subsystems verify accepts", () => {
  const repo = tempDir("init-target")
  const env = { ...process.env, GIT_AUTHOR_NAME: "Acme Bot", GIT_AUTHOR_EMAIL: "bot@acme.example", GIT_COMMITTER_NAME: "Acme Bot", GIT_COMMITTER_EMAIL: "bot@acme.example" }
  const git = (...args: string[]) => {
    const result = run("git", ["-C", repo, ...args], { env })
    assert.equal(result.code, 0, result.output)
    return result.stdout.trim()
  }
  const write = (file: string, text: string) => {
    mkdirSync(path.dirname(path.join(repo, file)), { recursive: true })
    writeFileSync(path.join(repo, file), text)
  }
  git("init", "-q", "-b", "main")
  write("package.json", '{ "name": "x", "version": "1.0.0" }\n')
  write("src/a.ts", "export const a = 1\nexport const b = 2\nexport const c = 3\n")
  git("add", ".")
  git("commit", "-q", "-m", "base")
  const forkPoint = git("rev-parse", "HEAD")
  git("checkout", "-q", "-b", "feature")
  write("package.json", '{ "name": "x", "version": "1.1.0" }\n')
  write("src/a.ts", "export const a = 1\nexport const b = 20\nexport const c = 3\n")
  write("src/b.ts", "export function twice(n: number) {\n  return n * 2\n}\nexport const four = twice(2)\n")
  write("docs/x.md", "# X\nTwice a number.\n")
  git("add", ".")
  git("commit", "-q", "-m", "feature")
  const head = git("rev-parse", "HEAD")
  // main moves on after the fork, so --base main is not where the PR's diff starts.
  git("checkout", "-q", "main")
  write("lib/c.ts", "export const c = 3\n")
  git("add", ".")
  git("commit", "-q", "-m", "main moves on")
  const main = git("rev-parse", "HEAD")

  const cwd = tempDir("init-target-packets")
  const init = lighttable(["init", "acme-x-pr3", "--target-repo", repo, "--base", "main", "--head", "feature", "--repo", "acme/x", "--pr", "3"], { cwd })
  assert.equal(init.code, 0, init.output)
  assert.match(init.stdout, new RegExp(`^Pinned meta\\.base to the merge base ${forkPoint.slice(0, 9)} \\(was ${main.slice(0, 9)}\\)`, "m"))
  assert.match(init.stdout, new RegExp(`^Pinned ${forkPoint.slice(0, 9)}\\.\\.${head.slice(0, 9)} in .+: 4 files, \\+8 / -2, in 3 subsystems by top-level folder\\.$`, "m"))
  const core = JSON.parse(readFileSync(path.join(cwd, ".lighttable/acme-x-pr3/data/review-core.json"), "utf8"))
  assert.deepEqual([core.meta.base, core.meta.head], [forkPoint, head])
  // package.json +1 -1, src/a.ts +1 -1, src/b.ts +4, docs/x.md +2: what the files above change, counted by hand.
  assert.deepEqual([core.meta.fileCount, core.meta.additions, core.meta.deletions], [4, 8, 2])
  assert.deepEqual(core.subsystems, [
    { id: "root", label: ".", summary: "", fileCount: 1, additions: 1, deletions: 1 },
    { id: "docs", label: "docs", summary: "", fileCount: 1, additions: 2, deletions: 0 },
    { id: "src", label: "src", summary: "", fileCount: 2, additions: 5, deletions: 1 },
  ])

  // verify recounts the same diff and agrees, and holds the author to writing each subsystem's summary.
  const verify = lighttable(["verify", "--target-repo", repo], { cwd })
  assert.equal(verify.code, 1, verify.output)
  assert.match(verify.stdout, new RegExp(`^PASS pinned diff ${forkPoint.slice(0, 9)}\\.\\.${head.slice(0, 9)} recounted in `, "m"))
  assert.doesNotMatch(verify.stdout, /pinned diff (?:fileCount|additions|deletions) is/)
  assert.match(verify.stdout, /^PASS 4 files, \+8 \/ -2 agree across review-core\.json meta, subsystems$/m)
  assert.match(verify.stdout, /^FAIL subsystems\[0\] needs a label and a summary$/m)

  // A GitHub origin names the repository, a ref git cannot resolve is named, and a ref needs a repo to resolve in.
  git("remote", "add", "origin", "git@github.com:acme/x.git")
  const fromOrigin = lighttable(["init", "acme-x-pr4", "--target-repo", repo, "--base", forkPoint, "--head", "feature"], { cwd })
  assert.equal(fromOrigin.code, 0, fromOrigin.output)
  assert.equal(JSON.parse(readFileSync(path.join(cwd, ".lighttable/acme-x-pr4/data/review-core.json"), "utf8")).meta.repository, "acme/x")
  assert.doesNotMatch(fromOrigin.stdout, /merge base/)
  const missing = lighttable(["init", "acme-x-pr5", "--target-repo", repo, "--base", "nope", "--head", "feature"], { cwd })
  assert.equal(missing.code, 2)
  assert.match(missing.stderr, /--base nope is not a commit in /)
  const unresolved = lighttable(["init", "acme-x-pr6", "--base", "main", "--head", head], { cwd })
  assert.equal(unresolved.code, 2)
  assert.match(unresolved.stderr, /--base must be a commit SHA, not "main"; pass --target-repo <path> to name a branch, tag or other ref\./)
  git("remote", "remove", "origin")
  const noRepo = lighttable(["init", "acme-x-pr7", "--target-repo", repo, "--base", "main", "--head", "feature"], { cwd })
  assert.equal(noRepo.code, 2)
  assert.match(noRepo.stderr, /--repo <owner\/repo> is needed: the origin of .+ is not a GitHub repository\./)
})

test("verify rejects the owner/repo placeholder init writes without --repo", () => {
  const cwd = tempDir("init-placeholder")
  assert.equal(lighttable(["init", "acme-api-pr1", "--base", "a".repeat(40), "--head", "b".repeat(40)], { cwd }).code, 0)
  const result = lighttable(["verify"], { cwd })
  assert.match(result.stdout, /^FAIL meta\.repository is still the owner\/repo placeholder lighttable init wrote; name the repository under review$/m)
})

test("commands that need a packet name the one that is missing", () => {
  const cwd = tempDir("missing")
  const empty = lighttable(["verify"], { cwd })
  assert.equal(empty.code, 2)
  assert.match(empty.stderr, /No review packets in .*\.lighttable\. Create one with lighttable init <slug>/)

  lighttable(["init", "acme-api-pr1"], { cwd })
  const missing = lighttable(["build", "--review", "acme-api-pr2"], { cwd })
  assert.equal(missing.code, 2)
  assert.match(missing.stderr, /No packet "acme-api-pr2" in .*: .*acme-api-pr2\/data\/review-core\.json does not exist\. Packets there: acme-api-pr1\./)
})

test("build refuses an --out whose emptying would delete the reviews dir", () => {
  const cwd = tempDir("out")
  lighttable(["init", "acme-api-pr1"], { cwd })
  const result = lighttable(["build", "--out", "."], { cwd })
  assert.equal(result.code, 2)
  assert.match(result.stderr, /would be emptied before the build, and it holds the reviews dir/)
  assert.ok(existsSync(path.join(cwd, ".lighttable/acme-api-pr1/data/review-core.json")))
})

test("map --out refuses any folder whose emptying would touch the mapped repo, through a symlink too, and builds beside it", (t) => {
  const project = writeRepo({ "src/app/main.ts": 'import { b } from "../lib/b"\nexport const a = b\n', "src/lib/b.ts": "export const b = 1\n", "SENTINEL.md": "keep\n" })
  const parent = path.dirname(project)
  const alias = path.join(parent, `${path.basename(project)}-alias`)
  symlinkSync(project, alias)
  t.after(() => rmSync(alias, { force: true }))
  const intact = () => {
    assert.equal(readFileSync(path.join(project, "SENTINEL.md"), "utf8"), "keep\n")
    assert.equal(readFileSync(path.join(project, "src/lib/b.ts"), "utf8"), "export const b = 1\n")
    assert.equal(run("git", ["-C", project, "--no-optional-locks", "status", "--porcelain"]).stdout, "")
  }
  for (const [dir, out, message] of [
    [alias, project, /would be emptied before the build, and it holds the mapped folder/],
    [project, alias, /would be emptied before the build, and it holds the mapped folder/],
    [project, path.join(project, "src"), /is inside the mapped folder .+, which lighttable map only reads/],
    [project, path.join(alias, "src"), /is inside the mapped folder .+, which lighttable map only reads/],
    [project, path.join(alias, "not-yet", "site"), /is inside the mapped folder .+, which lighttable map only reads/],
  ] as const) {
    const refused = lighttable(["map", dir, "--out", out], { cwd: parent })
    assert.equal(refused.code, 2, `map ${dir} --out ${out}: ${refused.output}`)
    assert.match(refused.stderr, message)
    intact()
  }
  const site = path.join(parent, `${path.basename(project)}-site`)
  t.after(() => rmSync(site, { recursive: true, force: true }))
  const built = lighttable(["map", project, "--out", site], { cwd: parent })
  assert.equal(built.code, 0, built.output)
  assert.ok(existsSync(path.join(site, "index.html")))
  intact()
})

test("map --enrich that does not hold up exits 1 with every problem, writes nothing to stdout, and refuses before building", () => {
  const project = writeRepo({ "src/app/main.ts": 'import { b } from "../lib/b"\nexport const a = b\n', "src/lib/b.ts": "export const b = 1\n" })
  const work = tempDir("enrich")
  const file = path.join(work, "enrich.json")
  writeFileSync(file, JSON.stringify({ schemaVersion: 1, concepts: [{ id: "app", label: "App", summary: "The app.", files: ["src/app/**"] }], edges: [{ source: "app", target: "lib", why: "No such concept." }] }))
  const site = path.join(work, "site")
  for (const mode of [["--json"], ["--out", site]]) {
    const refused = lighttable(["map", project, ...mode, "--enrich", file], { cwd: work })
    assert.equal(refused.code, 1, refused.output)
    assert.equal(refused.stdout, "")
    assert.equal(refused.stderr, `--enrich ${file} does not hold up against the code:\n  - edges[0].target: "lib" is no node of the conceptual view; use one of "app"\n`)
  }
  assert.equal(existsSync(site), false, "a refused enrichment builds no site")
  writeFileSync(file, "{ not json")
  const broken = lighttable(["map", project, "--json", "--enrich", file], { cwd: work })
  assert.equal(broken.code, 1)
  assert.match(broken.stderr, /does not hold up against the code:\n {2}- it is not JSON: /)
})

test("map --out refuses a folder that holds the --enrich file, through a symlink too, or the file itself, and the file survives", () => {
  const project = writeRepo({ "src/app/main.ts": "export const a = 1\n" })
  const work = tempDir("enrich-out")
  const overlap = path.join(work, "out-overlap")
  mkdirSync(overlap)
  const file = path.join(overlap, "my-enrich.json")
  const bytes = JSON.stringify({ schemaVersion: 1 })
  writeFileSync(file, bytes)
  symlinkSync(overlap, path.join(work, "alias"))
  for (const [out, message] of [
    ["out-overlap", /would be emptied before the build, and it holds the enrichment file out-overlap\/my-enrich\.json\./],
    ["alias", /would be emptied before the build, and it holds the enrichment file out-overlap\/my-enrich\.json\./],
    ["out-overlap/my-enrich.json", /is the enrichment file out-overlap\/my-enrich\.json, or inside it\./],
  ] as const) {
    const refused = lighttable(["map", project, "--enrich", "out-overlap/my-enrich.json", "--out", out], { cwd: work })
    assert.equal(refused.code, 2, `--out ${out}: ${refused.output}`)
    assert.match(refused.stderr, message)
    assert.equal(readFileSync(file, "utf8"), bytes, `--out ${out} touched the enrichment file`)
  }
  const built = lighttable(["map", project, "--enrich", "out-overlap/my-enrich.json", "--out", "site"], { cwd: work })
  assert.equal(built.code, 0, built.output)
  assert.equal(readFileSync(file, "utf8"), bytes)
})

test("map --out refuses a folder that holds a symlink to the --enrich file, and leaves the link and its target alone", () => {
  const project = writeRepo({ "src/app/main.ts": "export const a = 1\n" })
  const work = tempDir("enrich-link")
  mkdirSync(path.join(work, "real"))
  mkdirSync(path.join(work, "linked-out"))
  const bytes = JSON.stringify({ schemaVersion: 1 })
  writeFileSync(path.join(work, "real", "input.json"), bytes)
  symlinkSync("../real/input.json", path.join(work, "linked-out", "input.json"))
  const refused = lighttable(["map", project, "--enrich", "linked-out/input.json", "--out", "linked-out"], { cwd: work })
  assert.equal(refused.code, 2, refused.output)
  assert.match(refused.stderr, /would be emptied before the build, and it holds the enrichment file linked-out\/input\.json\./)
  assert.equal(lstatSync(path.join(work, "linked-out", "input.json")).isSymbolicLink(), true, "the link the reader named is gone")
  assert.equal(readFileSync(path.join(work, "linked-out", "input.json"), "utf8"), bytes)
})

/** A folder of one source file and a sentinel that must survive whatever map --out is asked. */
function sentinelRepo(dir: string): () => void {
  mkdirSync(path.join(dir, "src"), { recursive: true })
  writeFileSync(path.join(dir, "src", "index.ts"), "export const kept = 1\n")
  writeFileSync(path.join(dir, "SENTINEL.md"), "keep\n")
  return () => {
    assert.equal(readFileSync(path.join(dir, "SENTINEL.md"), "utf8"), "keep\n", `${dir} lost its sentinel`)
    assert.equal(readFileSync(path.join(dir, "src", "index.ts"), "utf8"), "export const kept = 1\n")
  }
}

const caseBlind = (() => {
  const probe = tempDir("case")
  mkdirSync(path.join(probe, "Probe"))
  return existsSync(path.join(probe, "probe"))
})()

test("map --out refuses the mapped folder spelled in another case on a case-insensitive volume", { skip: !caseBlind && "this volume tells Project from project" }, () => {
  const parent = tempDir("case-alias")
  const intact = sentinelRepo(path.join(parent, "Project"))
  for (const [dir, out] of [
    ["Project", "project"],
    ["project", "Project"],
    ["Project", "PROJECT/src"],
  ]) {
    const refused = lighttable(["map", dir!, "--out", out!], { cwd: parent })
    assert.equal(refused.code, 2, `map ${dir} --out ${out}: ${refused.output}`)
    assert.match(refused.stderr, /would be emptied before the build, and it holds the mapped folder|is inside the mapped folder/)
    intact()
  }
})

test("map --out tells a folder named ..something from the parent it sits in, both ways", () => {
  const parent = tempDir("dotdot")
  const target = path.join(parent, "dest", "..project")
  const intactTarget = sentinelRepo(target)
  const intactDest = () => assert.ok(existsSync(path.join(parent, "dest", "..project", "SENTINEL.md")))
  // dest holds dest/..project, so emptying dest would delete the mapped folder.
  const holds = lighttable(["map", "dest/..project", "--out", "dest"], { cwd: parent })
  assert.equal(holds.code, 2, holds.output)
  assert.match(holds.stderr, /would be emptied before the build, and it holds the mapped folder/)
  intactTarget()
  intactDest()
  // repo/..generated is inside repo, which map only reads.
  const repo = path.join(parent, "repo")
  const intactRepo = sentinelRepo(repo)
  const nested = lighttable(["map", "repo", "--out", "repo/..generated"], { cwd: parent })
  assert.equal(nested.code, 2, nested.output)
  assert.match(nested.stderr, /is inside the mapped folder .+, which lighttable map only reads/)
  intactRepo()
  assert.equal(existsSync(path.join(repo, "..generated")), false)
})

test("build refuses an --out that is the reviews dir through a symlink", (t) => {
  const reviews = tempDir("reviews-alias")
  assert.equal(lighttable(["init", "acme-api-pr1", "--dir", reviews]).code, 0)
  writeFileSync(path.join(reviews, "SENTINEL.md"), "keep\n")
  const alias = `${reviews}-alias`
  symlinkSync(reviews, alias)
  t.after(() => rmSync(alias, { force: true }))
  const refused = lighttable(["build", "--dir", reviews, "--out", alias])
  assert.equal(refused.code, 2, refused.output)
  assert.match(refused.stderr, /would be emptied before the build, and it holds the reviews dir/)
  assert.equal(readFileSync(path.join(reviews, "SENTINEL.md"), "utf8"), "keep\n")
  assert.ok(existsSync(path.join(reviews, "acme-api-pr1", "data", "review-core.json")))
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
  assert.deepEqual(readdirSync(path.join(dest, "lighttable")).sort(), ["SKILL.md"])
  const again = lighttable(["skill", "--copy", dest])
  assert.equal(again.code, 2)
  assert.match(again.stderr, /already exists/)
})

test("qa without Chrome fails with how to point it at one", () => {
  const result = lighttable(["qa", "--dir", path.join(ROOT, "test", "fixtures", "reviews")], { env: { ...process.env, CHROME_PATH: "/nonexistent/chrome" } })
  assert.equal(result.code, 2)
  assert.match(result.stderr, /Google Chrome not found at \/nonexistent\/chrome\. Install Google Chrome, or set CHROME_PATH/)
})
