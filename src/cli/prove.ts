import { spawn, spawnSync } from "node:child_process"
import { createHash } from "node:crypto"
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import path from "node:path"
import type { Receipt } from "../types/review"
import { UsageError, type ParsedArgs } from "./args"
import { requirePackets, reviewsDir } from "./reviews"

/*
  Runs one command against an export of a packet's pinned base or head and
  records what happened as a receipt: the command, its exit code, how long
  it took, the full SHA it ran at, and its whole output in
  receipts/<id>.log with that file's digest. The export comes from
  `git archive`, so the target repo's checkout, index and HEAD stay as they
  were, and the command sees only committed files. A failing command still
  makes a receipt: a repro that fails on head is proof too.
*/

const ID = /^[a-z0-9][a-z0-9-]*$/
const SAFE_ARG = /^[\w@%+=:,./-]+$/

const json = (value: unknown) => JSON.stringify(value, null, 2) + "\n"

/** The command as a shell would take it back, so a reader can rerun it. */
export function shellJoin(argv: readonly string[]): string {
  return argv.map((arg) => (SAFE_ARG.test(arg) ? arg : `'${arg.replace(/'/g, `'\\''`)}'`)).join(" ")
}

function git(repo: string, args: string[]): string | null {
  const result = spawnSync("git", ["-C", repo, "--no-optional-locks", ...args], { encoding: "utf8", maxBuffer: 256 * 1024 * 1024 })
  return result.status === 0 ? result.stdout : null
}

/** Runs argv in cwd, echoing its output as it comes and keeping stdout and stderr interleaved in one log. */
function runLogged(argv: readonly string[], cwd: string): Promise<{ exitCode: number; log: Buffer; durationMs: number }> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = []
    const started = performance.now()
    const child = spawn(argv[0]!, argv.slice(1), { cwd, env: process.env, stdio: ["ignore", "pipe", "pipe"] })
    child.stdout.on("data", (chunk: Buffer) => {
      chunks.push(chunk)
      process.stdout.write(chunk)
    })
    child.stderr.on("data", (chunk: Buffer) => {
      chunks.push(chunk)
      process.stderr.write(chunk)
    })
    child.on("error", reject)
    child.on("close", (code, signal) =>
      resolve({ exitCode: code ?? (signal ? 128 : 1), log: Buffer.concat(chunks), durationMs: Math.round(performance.now() - started) }),
    )
  })
}

export async function prove(args: ParsedArgs): Promise<number> {
  const slug = args.positionals[0]!
  const id = args.get("id")
  if (id === undefined || !ID.test(id)) throw new UsageError(`--id must be lowercase letters, digits and dashes, e.g. tests-head, not "${id ?? ""}".`)
  const side = args.get("sha")
  if (side !== "head" && side !== "base") throw new UsageError(`--sha must be head or base, not "${side ?? ""}".`)
  const target = args.get("target-repo")
  if (target === undefined) throw new UsageError("--target-repo <path> is required: prove runs the command in an export of that repo.")
  const repo = path.resolve(target)
  if (!existsSync(repo)) throw new UsageError(`--target-repo ${repo} does not exist.`)
  const [packet] = requirePackets(reviewsDir(args), slug)
  const corePath = path.join(packet!.dir, "data", "review-core.json")
  if (!existsSync(corePath)) throw new UsageError(`${slug}/data/review-core.json is missing.`)
  const pinned = (JSON.parse(readFileSync(corePath, "utf8")) as { meta?: Record<string, unknown> }).meta?.[side]
  if (typeof pinned !== "string" || /^0+$/.test(pinned)) throw new UsageError(`${slug} has no real meta.${side} SHA to run at.`)

  const state = () => `${git(repo, ["rev-parse", "HEAD"])}\n${git(repo, ["status", "--short"])}`
  const before = state()
  const sha = git(repo, ["rev-parse", "--verify", `${pinned}^{commit}`])?.trim()
  if (!sha) throw new UsageError(`${repo} has no commit ${pinned} (meta.${side}).`)

  const work = mkdtempSync(path.join(tmpdir(), "lighttable-prove-"))
  try {
    const tree = path.join(work, "tree")
    mkdirSync(tree)
    const tarball = path.join(work, "export.tar")
    const archive = spawnSync("git", ["-C", repo, "archive", "--format=tar", "-o", tarball, sha], { encoding: "utf8" })
    if (archive.status !== 0) throw new Error(`git archive ${sha} failed: ${archive.stderr}`)
    const untar = spawnSync("tar", ["-x", "-f", tarball, "-C", tree], { encoding: "utf8" })
    if (untar.status !== 0) throw new Error(`tar could not unpack the export of ${sha}: ${untar.stderr}`)

    console.log(`Running ${shellJoin(args.rest)} at ${sha.slice(0, 9)} (meta.${side}) ...`)
    const run = await runLogged(args.rest, tree)
    const text = run.log.toString("utf8")
    const wanted = args.get("excerpt")
    if (wanted !== undefined && !text.includes(wanted)) throw new UsageError(`The output does not contain --excerpt "${wanted}". Pass text copied from the output above.`)
    const excerpt = wanted ?? text.trimEnd().split("\n").filter((line) => line.trim()).at(-1) ?? ""
    if (!excerpt) throw new UsageError("The command printed nothing, so there is no excerpt to show; run a command whose output shows the claim.")

    const log = `receipts/${id}.log`
    mkdirSync(path.join(packet!.dir, "receipts"), { recursive: true })
    writeFileSync(path.join(packet!.dir, log), run.log)
    const receipt: Receipt = {
      id,
      command: shellJoin(args.rest),
      exitCode: run.exitCode,
      sha,
      excerpt,
      log,
      logSha256: createHash("sha256").update(run.log).digest("hex"),
      durationMs: run.durationMs,
    }
    const receiptsPath = path.join(packet!.dir, "data", "receipts.json")
    const file = existsSync(receiptsPath) ? (JSON.parse(readFileSync(receiptsPath, "utf8")) as { receipts?: Receipt[] }) : {}
    const receipts = file.receipts ?? []
    const at = receipts.findIndex((item) => item.id === id)
    if (at === -1) receipts.push(receipt)
    else receipts[at] = receipt
    writeFileSync(receiptsPath, json({ ...file, receipts }))

    if (state() !== before) {
      console.error(`The target repo's HEAD or git status changed while the command ran in its export. Check ${repo}.`)
      return 1
    }
    console.log(`Receipt ${id}: exit ${run.exitCode} in ${run.durationMs} ms at ${sha.slice(0, 9)} (meta.${side}), log ${log}, excerpt "${excerpt.split("\n")[0]}"`)
    return 0
  } finally {
    rmSync(work, { recursive: true, force: true })
  }
}
