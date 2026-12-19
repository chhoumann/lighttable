import assert from "node:assert/strict"
import { createHash } from "node:crypto"
import { existsSync, mkdirSync, readFileSync, symlinkSync, writeFileSync } from "node:fs"
import path from "node:path"
import { before, test } from "node:test"
import { lighttable, run, tempDir } from "../helpers.ts"

/*
  lighttable prove as an author runs it: a packet made by init over a tiny
  git repo, receipts made at base and head, and verify holding the packet to
  them. The repo must come out as it went in.
*/

let repo = ""
let reviews = ""
let base = ""
let head = ""

function git(args: string[]) {
  const result = run("git", ["-C", repo, ...args], {
    env: { ...process.env, GIT_AUTHOR_NAME: "Acme Bot", GIT_AUTHOR_EMAIL: "bot@acme.example", GIT_COMMITTER_NAME: "Acme Bot", GIT_COMMITTER_EMAIL: "bot@acme.example" },
  })
  assert.equal(result.code, 0, result.output)
  return result.stdout.trim()
}

const prove = (id: string, side: "head" | "base", command: string[], extra: string[] = []) =>
  lighttable(["prove", "acme-calc-pr1", "--dir", reviews, "--target-repo", repo, "--id", id, "--sha", side, ...extra, "--", ...command])
const packetDir = () => path.join(reviews, "acme-calc-pr1")
const receipts = () => JSON.parse(readFileSync(path.join(packetDir(), "data", "receipts.json"), "utf8")).receipts as Record<string, unknown>[]

before(() => {
  repo = tempDir("prove-repo")
  reviews = tempDir("prove-reviews")
  git(["init", "-q", "-b", "main"])
  writeFileSync(path.join(repo, "total.mjs"), "console.log(`total ${2 + 3}`)\n")
  git(["add", "."])
  git(["commit", "-q", "-m", "base"])
  base = git(["rev-parse", "HEAD"])
  writeFileSync(path.join(repo, "total.mjs"), "console.log(`total ${2 + 5}`)\n")
  git(["commit", "-q", "-am", "head"])
  head = git(["rev-parse", "HEAD"])
  // An uncommitted change the export must not carry.
  writeFileSync(path.join(repo, "local.txt"), "not committed\n")
  const init = lighttable(["init", "acme-calc-pr1", "--dir", reviews, "--repo", "acme/calc", "--pr", "1", "--base", base, "--head", head])
  assert.equal(init.code, 0, init.output)
})

test("prove runs a command at the pinned head and records a receipt that matches its log", () => {
  const statusBefore = git(["status", "--short"])
  const result = prove("total-head", "head", ["node", "total.mjs"], ["--excerpt", "total 7"])
  assert.equal(result.code, 0, result.output)
  assert.match(result.stdout, new RegExp(`Receipt total-head: exit 0 in \\d+ ms at ${head.slice(0, 9)} \\(meta\\.head\\), log receipts/total-head\\.log\\nExcerpt \\(1 line\\):\\n  total 7`))
  const [receipt] = receipts()
  const log = readFileSync(path.join(packetDir(), "receipts", "total-head.log"))
  assert.equal(log.toString(), "total 7\n")
  assert.deepEqual({ ...receipt, durationMs: 0 }, {
    id: "total-head",
    command: "node total.mjs",
    exitCode: 0,
    sha: head,
    excerpt: "total 7",
    log: "receipts/total-head.log",
    logSha256: createHash("sha256").update(log).digest("hex"),
    durationMs: 0,
  })
  assert.ok(Number.isInteger(receipt!.durationMs))
  assert.equal(git(["rev-parse", "HEAD"]), head)
  assert.equal(git(["status", "--short"]), statusBefore)
})

test("prove runs at the base, sees only committed files, keeps a failing command's exit code, and replaces a receipt by id", () => {
  const atBase = prove("total-base", "base", ["node", "total.mjs"])
  assert.equal(atBase.code, 0, atBase.output)
  const local = prove("sees-local", "head", ["node", "-e", "console.log('local file: ' + require('fs').existsSync('local.txt'))"])
  assert.equal(local.code, 0, local.output)
  const failing = prove("fails-head", "head", ["node", "-e", "console.log('boom'); process.exit(3)"])
  assert.equal(failing.code, 0, failing.output)
  const again = prove("total-head", "head", ["node", "total.mjs"])
  assert.equal(again.code, 0, again.output)
  assert.match(again.stdout, new RegExp(`Replacing receipt total-head, which ran at ${head.slice(0, 9)} with exit 0\\.`))

  const byId = new Map(receipts().map((receipt) => [receipt.id, receipt]))
  assert.deepEqual([...byId.keys()], ["total-head", "total-base", "sees-local", "fails-head"])
  assert.equal(byId.get("total-base")!.sha, base)
  assert.equal(byId.get("total-base")!.excerpt, "total 5", "the excerpt defaults to the last line")
  assert.equal(byId.get("sees-local")!.excerpt, "local file: false", "the export holds committed files only")
  assert.equal(byId.get("fails-head")!.exitCode, 3)
  assert.equal(byId.get("fails-head")!.command, `node -e 'console.log('\\''boom'\\''); process.exit(3)'`)
  assert.equal(byId.get("total-head")!.excerpt, "total 7")
  assert.equal(git(["rev-parse", "HEAD"]), head)
})

test("prove refuses a call it cannot run", () => {
  const noCommand = lighttable(["prove", "acme-calc-pr1", "--dir", reviews, "--target-repo", repo, "--id", "x", "--sha", "head"])
  assert.equal(noCommand.code, 2)
  assert.match(noCommand.stderr, /lighttable prove needs -- <command\.\.\.> to run, or --excerpt or --label to pick from receipt --id's saved log/)
  const badSide = prove("x", "tip" as "head", ["node", "total.mjs"])
  assert.equal(badSide.code, 2)
  assert.match(badSide.stderr, /--sha must be head or base, not "tip"/)
  assert.ok(!existsSync(path.join(packetDir(), "receipts", "x.log")))
})

test("an excerpt the output lacks keeps the finished run, and --excerpt or --label without a command picks from its saved log and runs nothing", () => {
  const pick = (extra: string[]) => lighttable(["prove", "acme-calc-pr1", "--dir", reviews, "--id", "multi-head", ...extra])
  const missed = prove("multi-head", "head", ["node", "-e", "console.log('total 7'); console.log('done')"], ["--excerpt", "total 9"])
  assert.equal(missed.code, 1, missed.output)
  assert.match(missed.stderr, /The output does not contain --excerpt "total 9"\. Recorded multi-head with its last line as the excerpt\. Pick another without rerunning: lighttable prove acme-calc-pr1 --dir \S+ --id multi-head --excerpt "<a line from receipts\/multi-head\.log>"/)
  const recorded = receipts().find((item) => item.id === "multi-head")!
  assert.equal(recorded.excerpt, "done")
  const logFile = path.join(packetDir(), "receipts", "multi-head.log")
  const log = readFileSync(logFile)

  const picked = pick(["--excerpt", "total 7", "--label", "The head's total"])
  assert.equal(picked.code, 0, picked.output)
  assert.match(picked.stdout, /^Updated receipt multi-head from receipts\/multi-head\.log; nothing ran\.\nExcerpt \(1 line\):\n  total 7$/m)
  const updated = receipts().find((item) => item.id === "multi-head")!
  assert.deepEqual(updated, { ...recorded, excerpt: "total 7", label: "The head's total" }, "only the excerpt and label change: same run, same duration, same log digest")
  assert.deepEqual(readFileSync(logFile), log)

  const notInLog = pick(["--excerpt", "total 9"])
  assert.equal(notInLog.code, 2)
  assert.match(notInLog.stderr, /receipts\/multi-head\.log does not contain --excerpt "total 9"\. Copy the line\(s\) from that log\./)
  const runFlags = pick(["--excerpt", "done", "--sha", "head"])
  assert.equal(runFlags.code, 2)
  assert.match(runFlags.stderr, /Without -- <command>, prove runs nothing and only picks --excerpt or --label from receipts\/multi-head\.log; drop --sha\./)
  const unknown = lighttable(["prove", "acme-calc-pr1", "--dir", reviews, "--id", "nope", "--excerpt", "done"])
  assert.equal(unknown.code, 2)
  assert.match(unknown.stderr, /acme-calc-pr1 has no receipt "nope" to pick from; run it first with -- <command>\./)
  assert.equal(lighttable(["prove", "acme-calc-pr1", "--dir", reviews, "--rm", "multi-head"]).code, 0)
})

test("--with copies a probe in and snapshots it, --setup prepares the export outside the command and the log, and --label names the run", () => {
  const probes = tempDir("prove-probes")
  mkdirSync(path.join(probes, "deep"))
  writeFileSync(path.join(probes, "deep", "check.mjs"), "import { readFileSync } from 'node:fs'\nconsole.log(`prepared: ${readFileSync('prepared.txt', 'utf8').trim()}`)\n")
  const result = prove("checked-head", "head", ["node", "probes/check.mjs"], [
    "--with",
    `${path.join(probes, "deep", "check.mjs")}:probes/check.mjs`,
    "--setup",
    "echo setting up && echo ready > prepared.txt",
    "--label",
    "The probe sees what setup prepared",
    "--excerpt",
    "prepared: ready",
  ])
  assert.equal(result.code, 0, result.output)
  assert.match(result.stdout, /Setting up the export: echo setting up && echo ready > prepared\.txt/)
  const receipt = receipts().find((item) => item.id === "checked-head")!
  assert.equal(receipt.command, "node probes/check.mjs", "setup stays out of the command")
  assert.equal(receipt.setup, "echo setting up && echo ready > prepared.txt")
  assert.equal(receipt.label, "The probe sees what setup prepared")
  assert.deepEqual(receipt.probeFiles, ["receipts/probes/checked-head-check.mjs"])
  const probe = readFileSync(path.join(probes, "deep", "check.mjs"))
  assert.deepEqual(readFileSync(path.join(packetDir(), "receipts", "probes", "checked-head-check.mjs")), probe)
  assert.deepEqual(receipt.probeSha256, [createHash("sha256").update(probe).digest("hex")])
  const log = readFileSync(path.join(packetDir(), "receipts", "checked-head.log"), "utf8")
  assert.equal(log, "prepared: ready\n", "setup output stays out of the log")

  // Rerunning from the receipt's own snapshot keeps it, under the same name.
  const snapshot = path.join(packetDir(), "receipts", "probes", "checked-head-check.mjs")
  const rerun = prove("checked-head", "head", ["node", "probes/check.mjs"], ["--with", `${snapshot}:probes/check.mjs`, "--setup", "echo ready > prepared.txt"])
  assert.equal(rerun.code, 0, rerun.output)
  assert.deepEqual(receipts().find((item) => item.id === "checked-head")!.probeFiles, ["receipts/probes/checked-head-check.mjs"])
  assert.ok(existsSync(snapshot))

  const badDest = prove("x", "head", ["node", "x.mjs"], ["--with", `${path.join(probes, "deep", "check.mjs")}:../outside.mjs`])
  assert.equal(badDest.code, 2)
  assert.match(badDest.stderr, /the destination must be a path inside the export/)
  const failedSetup = prove("x", "head", ["node", "total.mjs"], ["--setup", "exit 4"])
  assert.equal(failedSetup.code, 1)
  assert.match(failedSetup.stderr, /--setup exited 4; no receipt was written\./)
  assert.ok(!receipts().some((item) => item.id === "x"))
})

test("the command and --setup see none of the caller's secrets unless --env names them", () => {
  const show = "console.log(`secret=${process.env.LIGHTTABLE_TEST_SECRET ?? 'unset'} home=${process.env.HOME ? 'set' : 'unset'}`)"
  const env = { ...process.env, LIGHTTABLE_TEST_SECRET: "shh-secret" }
  const proveWith = (id: string, extra: string[]) =>
    lighttable(["prove", "acme-calc-pr1", "--dir", reviews, "--target-repo", repo, "--id", id, "--sha", "head", "--setup", "echo \"setup sees ${LIGHTTABLE_TEST_SECRET:-unset}\"", ...extra, "--", "node", "-e", show], { env })

  const scrubbed = proveWith("env-default", [])
  assert.equal(scrubbed.code, 0, scrubbed.output)
  assert.match(scrubbed.stdout, /setup sees unset/)
  assert.equal(readFileSync(path.join(packetDir(), "receipts", "env-default.log"), "utf8"), "secret=unset home=set\n")

  const named = proveWith("env-named", ["--env", "LIGHTTABLE_TEST_SECRET"])
  assert.equal(named.code, 0, named.output)
  assert.match(named.stdout, /setup sees shh-secret/)
  assert.equal(readFileSync(path.join(packetDir(), "receipts", "env-named.log"), "utf8"), "secret=shh-secret home=set\n")

  const given = proveWith("env-given", ["--env", "LIGHTTABLE_TEST_SECRET=given"])
  assert.equal(given.code, 0, given.output)
  assert.equal(readFileSync(path.join(packetDir(), "receipts", "env-given.log"), "utf8"), "secret=given home=set\n")

  const unset = proveWith("x", ["--env", "LIGHTTABLE_NOT_SET"])
  assert.equal(unset.code, 2)
  assert.match(unset.stderr, /--env LIGHTTABLE_NOT_SET: this shell does not set LIGHTTABLE_NOT_SET; pass --env LIGHTTABLE_NOT_SET=<value>\./)
  for (const id of ["env-default", "env-named", "env-given"]) assert.equal(lighttable(["prove", "acme-calc-pr1", "--dir", reviews, "--rm", id]).code, 0)
})

test("a receipt records each --env by name, with a value only when one was given, so a rerun sees the same variables", () => {
  const env = { ...process.env, INHERITED_KEY: "inherited-secret-value" }
  const show = "console.log(`mode=${process.env.MODE} inherited=${process.env.INHERITED_KEY ? 'set' : 'unset'}`)"
  const result = lighttable(["prove", "acme-calc-pr1", "--dir", reviews, "--target-repo", repo, "--id", "env-recorded", "--sha", "head", "--env", "MODE=strict", "--env", "INHERITED_KEY", "--", "node", "-e", show], { env })
  assert.equal(result.code, 0, result.output)
  assert.equal(readFileSync(path.join(packetDir(), "receipts", "env-recorded.log"), "utf8"), "mode=strict inherited=set\n")
  assert.deepEqual(receipts().find((item) => item.id === "env-recorded")!.env, ["MODE=strict", "INHERITED_KEY"])
  assert.doesNotMatch(readFileSync(path.join(packetDir(), "data", "receipts.json"), "utf8"), /inherited-secret-value/, "an inherited value never reaches the packet")
  assert.ok(receipts().filter((item) => item.id !== "env-recorded").every((item) => !("env" in item)), "a run without --env records no env")
})

test("prove refuses a command, --setup or --env that points into the target repo's worktree, and --with snapshots such a file instead", () => {
  const link = path.join(tempDir("prove-link"), "repo-link")
  symlinkSync(repo, link)
  const refused = (extra: string[], command: string[], targetRepo = repo) =>
    lighttable(["prove", "acme-calc-pr1", "--dir", reviews, "--target-repo", targetRepo, "--id", "worktree-file", "--sha", "head", ...extra, "--", ...command])
  const cases: [string, string[], string[], string?][] = [
    ["the command", [], ["cat", path.join(repo, "local.txt")]],
    ["the command", [], ["ls", repo]],
    ["the command", [], ["node", "total.mjs", `--input=${repo}/local.txt`]],
    ["--setup", ["--setup", `cp '${repo}/local.txt' .`], ["node", "total.mjs"]],
    ["--env", ["--env", `INPUT=${repo}/local.txt`], ["node", "total.mjs"]],
    ["--env", ["--env", `TOOLS=/usr/bin:${repo}/bin`], ["node", "total.mjs"]],
    // A symlinked --target-repo is caught by its own path and by the real path behind it.
    ["the command", [], ["cat", path.join(repo, "local.txt")], link],
    ["the command", [], ["cat", path.join(link, "local.txt")], link],
  ]
  for (const [where, extra, command, targetRepo] of cases) {
    const result = refused(extra, command, targetRepo)
    assert.equal(result.code, 2, result.output)
    assert.match(result.stderr, new RegExp(`${where.replace(/-/g, "\\-")} names .+, inside --target-repo .+\\. prove runs in a git archive export of the pinned commit, so a worktree-local file is not there, and an independent clone will not have it either\\. Snapshot the file into the export with --with <path>\\[:<dest>\\] and refer to it by <dest>\\.`))
  }
  assert.ok(!receipts().some((item) => item.id === "worktree-file"))
  assert.ok(!existsSync(path.join(packetDir(), "receipts", "worktree-file.log")))

  // A sibling whose name only starts with the repo's path is not inside it.
  const sibling = prove("sibling", "head", ["node", "-e", "console.log('sibling ok')", `${repo}-sibling`])
  assert.equal(sibling.code, 0, sibling.output)
  assert.equal(lighttable(["prove", "acme-calc-pr1", "--dir", reviews, "--rm", "sibling"]).code, 0)

  const snapshot = prove("worktree-file", "head", ["cat", "local.txt"], ["--with", path.join(repo, "local.txt")])
  assert.equal(snapshot.code, 0, snapshot.output)
  const receipt = receipts().find((item) => item.id === "worktree-file")!
  assert.equal(receipt.excerpt, "not committed")
  assert.deepEqual(receipt.probeFiles, ["receipts/probes/worktree-file-local.txt"])
  assert.deepEqual(receipt.probeSha256, [createHash("sha256").update("not committed\n").digest("hex")])
  assert.equal(readFileSync(path.join(packetDir(), "receipts", "probes", "worktree-file-local.txt"), "utf8"), "not committed\n")
  assert.equal(lighttable(["prove", "acme-calc-pr1", "--dir", reviews, "--rm", "worktree-file"]).code, 0)
})

test("--rm deletes a receipt, its log and its probe snapshots", () => {
  const probes = tempDir("prove-rm")
  writeFileSync(path.join(probes, "scratch.mjs"), "console.log('scratch')\n")
  assert.equal(prove("scratch-head", "head", ["node", "scratch.mjs"], ["--with", path.join(probes, "scratch.mjs")]).code, 0)
  assert.ok(existsSync(path.join(packetDir(), "receipts", "probes", "scratch-head-scratch.mjs")))
  const removed = lighttable(["prove", "acme-calc-pr1", "--dir", reviews, "--rm", "scratch-head"])
  assert.equal(removed.code, 0, removed.output)
  assert.match(removed.stdout, /Removed receipt scratch-head, its log and 1 probe snapshot\./)
  assert.ok(!receipts().some((item) => item.id === "scratch-head"))
  assert.ok(!existsSync(path.join(packetDir(), "receipts", "scratch-head.log")))
  assert.ok(!existsSync(path.join(packetDir(), "receipts", "probes", "scratch-head-scratch.mjs")))
  const unknown = lighttable(["prove", "acme-calc-pr1", "--dir", reviews, "--rm", "scratch-head"])
  assert.equal(unknown.code, 2)
  assert.match(unknown.stderr, /acme-calc-pr1 has no receipt "scratch-head"/)
})

test("a packet whose open questions and decisions cite those receipts passes verify against the repo", () => {
  const corePath = path.join(packetDir(), "data", "review-core.json")
  const core = JSON.parse(readFileSync(corePath, "utf8"))
  core.meta = { ...core.meta, fileCount: 1, additions: 1, deletions: 1 }
  core.brief = {
    touches: "A calculator prints a running total.",
    before: "It added the wrong second number.",
    after: "It adds the right one, so the total reads seven.",
    example: { kind: "receipts", baseReceiptId: "total-base", headReceiptId: "total-head" },
    judgment: "Decide whether seven is the total the calculator should print.",
  }
  core.subsystems = [{ id: "calc", label: "Calculator", summary: "The sum changes.", fileCount: 1, additions: 1, deletions: 1 }]
  core.openQuestions = [
    {
      id: "export-only",
      title: "A check sees only committed files",
      summary: "The export carries no uncommitted file.",
      question: "Should a check ever see uncommitted work?",
      proof: { kind: "executed", receiptId: "sees-local" },
      see: [{ kind: "receipt", id: "fails-head" }],
    },
  ]
  writeFileSync(corePath, JSON.stringify(core, null, 2) + "\n")
  const decisions = {
    decisions: [
      {
        id: "prepared",
        title: "Prepare the export before the probe runs",
        kind: "routine",
        summary: "A copied probe reads a file setup wrote.",
        choice: "Setup writes the file, then the probe reads it.",
        why: "The probe needs the prepared file to exist.",
        evidence: [{ kind: "receipt", id: "checked-head" }],
      },
    ],
  }
  writeFileSync(path.join(packetDir(), "data", "decisions.json"), JSON.stringify(decisions, null, 2) + "\n")
  const result = lighttable(["verify", "--dir", reviews, "--target-repo", repo])
  assert.equal(result.code, 0, result.output)
  assert.match(result.stdout, /PASS 6 receipts matching their logs, 0 trace excerpts matching their files/)

  // Citing a receipt and then removing it leaves verify a dangling ref to report.
  const cited = lighttable(["prove", "acme-calc-pr1", "--dir", reviews, "--rm", "checked-head"])
  assert.equal(cited.code, 0, cited.output)
  assert.match(cited.stdout, /Still cited by decision prepared evidence\[0\]: verify fails until nothing cites it\./)
  const after = lighttable(["verify", "--dir", reviews, "--target-repo", repo])
  assert.equal(after.code, 1)
  assert.match(after.stdout, /FAIL decision prepared evidence\[0\] points at receipt "checked-head", which does not exist/)
})

test("a probe snapshot swapped after the run fails verify", () => {
  const probes = tempDir("prove-swap")
  writeFileSync(path.join(probes, "check.mjs"), "console.log('checked')\n")
  assert.equal(prove("checked-head", "head", ["node", "check.mjs"], ["--with", path.join(probes, "check.mjs"), "--label", "The probe sees what setup prepared"]).code, 0)
  const passing = lighttable(["verify", "--dir", reviews, "--target-repo", repo])
  assert.equal(passing.code, 0, passing.output)

  writeFileSync(path.join(packetDir(), "receipts", "probes", "checked-head-check.mjs"), "console.log('checked') // and nothing else\n")
  const swapped = lighttable(["verify", "--dir", reviews, "--target-repo", repo])
  assert.equal(swapped.code, 1)
  assert.match(swapped.stdout, /FAIL receipt checked-head: probe snapshot receipts\/probes\/checked-head-check\.mjs does not match its probeSha256; rerun lighttable prove with --with/)
})
