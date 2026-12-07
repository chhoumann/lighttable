import assert from "node:assert/strict"
import { createHash } from "node:crypto"
import { existsSync, readFileSync, writeFileSync } from "node:fs"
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
  assert.match(result.stdout, new RegExp(`Receipt total-head: exit 0 in \\d+ ms at ${head.slice(0, 9)} \\(meta\\.head\\), log receipts/total-head\\.log, excerpt "total 7"`))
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

test("prove refuses a call it cannot run, and an excerpt the output does not hold", () => {
  const noCommand = lighttable(["prove", "acme-calc-pr1", "--dir", reviews, "--target-repo", repo, "--id", "x", "--sha", "head"])
  assert.equal(noCommand.code, 2)
  assert.match(noCommand.stderr, /lighttable prove needs -- <command\.\.\.>/)
  const badSide = prove("x", "tip" as "head", ["node", "total.mjs"])
  assert.equal(badSide.code, 2)
  assert.match(badSide.stderr, /--sha must be head or base, not "tip"/)
  const badExcerpt = prove("x", "head", ["node", "total.mjs"], ["--excerpt", "total 9"])
  assert.equal(badExcerpt.code, 2)
  assert.match(badExcerpt.stderr, /The output does not contain --excerpt "total 9"/)
  assert.ok(!existsSync(path.join(packetDir(), "receipts", "x.log")))
})

test("a packet whose findings cite those receipts passes verify against the repo", () => {
  const corePath = path.join(packetDir(), "data", "review-core.json")
  const core = JSON.parse(readFileSync(corePath, "utf8"))
  core.meta = { ...core.meta, fileCount: 1, additions: 1, deletions: 1, verdict: { status: "APPROVE", title: "Ship it." } }
  core.brief = {
    context: "A calculator prints a running total.",
    problem: "It added the wrong second number.",
    change: "It adds the right one, so the total reads seven.",
    example: { kind: "receipts", baseReceiptId: "total-base", headReceiptId: "total-head" },
  }
  core.subsystems = [{ id: "calc", label: "Calculator", summary: "The sum changes.", fileCount: 1, additions: 1, deletions: 1 }]
  core.findings = [
    { id: "total", severity: "confirmed", title: "The total reads seven at the head", claim: "Running the calculator prints total 7.", proof: { kind: "executed", receiptId: "total-head" } },
    {
      id: "export-only",
      severity: "concern",
      title: "A check sees only committed files",
      claim: "The export carries no uncommitted file.",
      recommendation: "drop",
      reason: "This is how the check is meant to work.",
      proof: { kind: "executed", receiptId: "sees-local" },
      see: [{ kind: "receipt", id: "fails-head" }],
    },
  ]
  writeFileSync(corePath, JSON.stringify(core, null, 2) + "\n")
  const result = lighttable(["verify", "--dir", reviews, "--target-repo", repo])
  assert.equal(result.code, 0, result.output)
  assert.match(result.stdout, /PASS brief, verdict and 2 findings: 2 ran, 0 read in code, 0 from CI, 0 from docs, 4 receipts matching their logs/)
})
