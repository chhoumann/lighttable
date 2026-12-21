import { spawn, spawnSync } from "node:child_process"
import { createHash } from "node:crypto"
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, statSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import path from "node:path"
import type { Receipt } from "../types/review"
import { UsageError, type ParsedArgs } from "./args"
import { resolveCommit, sameRepoState, snapshotRepoState } from "../git.ts"
import { citersOf, dataFile, pinnedRange, requirePackets, reviewsDir, type Packet } from "./reviews"
import { shellJoin } from "./shell"
import { shortSha } from "../kit/code/anchors"

/*
  Runs one command against an export of a packet's pinned base or head and
  records what happened as a receipt: the command, its exit code, how long
  it took, the full SHA it ran at, and its whole output in
  receipts/<id>.log with that file's digest. The export comes from
  `git archive`, so the target repo's checkout, index and HEAD stay as they
  were, and the command sees only committed files. A failing command still
  makes a receipt: a repro that fails on head is proof too.

  --with copies a local probe file into the export and snapshots it into
  receipts/probes/, so the receipt reruns after the original is gone.
  --setup prepares the export (say, installs dependencies) before the
  command; it is recorded but kept out of the command and the log.
  --rm deletes a receipt, its log and its snapshots. With no command,
  --excerpt or --label picks a receipt's text again from the log it saved,
  and an --excerpt the output lacks keeps the run with its last line, so a
  finished run never runs twice for its text.

  The command and --setup run the PR's code, so they get only the variables
  a toolchain needs to find itself, its home, a temp dir, the locale and the
  terminal, never the caller's tokens. --env passes one more on purpose, and
  the receipt keeps each --env as given: NAME=value whole, a NAME taken from
  this shell by name only.

  The export exists so a receipt reruns from the commit alone, so prove
  refuses a command, --setup or --env value that names a path inside
  --target-repo: that file is not in the export, and an independent clone
  will not have it. --with snapshots it instead. This reads the literal
  arguments only; a path a script builds while it runs cannot be seen here.
*/

const ID = /^[a-z0-9][a-z0-9-]*$/

/** What a toolchain needs to run: where binaries, home and temp files are, the locale, the terminal, and CI and color switches. */
const PASSED_ENV = new Set(["PATH", "HOME", "TMPDIR", "TEMP", "TMP", "USER", "SHELL", "LANG", "LC_ALL", "TERM", "TZ", "NODE_ENV", "CI", "FORCE_COLOR", "NO_COLOR"])
const ENV_NAME = /^[A-Za-z_][A-Za-z0-9_]*$/

/** The environment the command and --setup see: the allowlist, any XDG_ base dir, and each --env, as <name> from this process or <name>=<value>. */
function scrubbedEnv(source: NodeJS.ProcessEnv, extra: readonly string[]): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = {}
  for (const [name, value] of Object.entries(source)) if (PASSED_ENV.has(name) || name.startsWith("XDG_")) env[name] = value
  for (const entry of extra) {
    const eq = entry.indexOf("=")
    const name = eq === -1 ? entry : entry.slice(0, eq)
    if (!ENV_NAME.test(name)) throw new UsageError(`--env ${entry}: "${name}" is not a variable name.`)
    if (eq !== -1) env[name] = entry.slice(eq + 1)
    else if (source[name] !== undefined) env[name] = source[name]
    else throw new UsageError(`--env ${name}: this shell does not set ${name}; pass --env ${name}=<value>.`)
  }
  return env
}

/** The first literal path inside one of the repo's paths (as given and behind any symlink): the path itself or a descendant, standing alone or after `=`, `:`, a quote or a space. */
function worktreePath(text: string, repoPaths: readonly string[]): string | undefined {
  for (const repoPath of repoPaths) {
    const escaped = repoPath.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")
    const match = new RegExp(`(?<![^\\s='":])${escaped}(?:/[^\\s'"]*)?(?![^\\s'"/:;&|)])`).exec(text)
    if (match) return match[0]
  }
  return undefined
}

/** Refuses a run whose command, --setup or --env names a file in the target repo's worktree, which the export and an independent clone both lack. */
function refuseWorktreePaths(repo: string, places: readonly [where: string, text: string][]) {
  const repoPaths = [...new Set([repo, realpathSync(repo)])]
  for (const [where, text] of places) {
    const found = worktreePath(text, repoPaths)
    if (found === undefined) continue
    throw new UsageError(
      `${where} names ${found}, inside --target-repo ${repo}. prove runs in a git archive export of the pinned commit, so a worktree-local file is not there, and an independent clone will not have it either. Snapshot the file into the export with --with <path>[:<dest>] and refer to it by <dest>.`,
    )
  }
}

const sha256 = (bytes: Buffer) => createHash("sha256").update(bytes).digest("hex")

const json = (value: unknown) => JSON.stringify(value, null, 2) + "\n"

/** Runs argv in cwd, echoing its output as it comes and keeping stdout and stderr interleaved in one log. */
function runLogged(argv: readonly string[], cwd: string, env: NodeJS.ProcessEnv): Promise<{ exitCode: number; log: Buffer; durationMs: number }> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = []
    const started = performance.now()
    const child = spawn(argv[0]!, argv.slice(1), { cwd, env, stdio: ["ignore", "pipe", "pipe"] })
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

interface ReceiptsFile {
  receipts?: Receipt[]
}

function readReceipts(packet: Packet): { file: ReceiptsFile; receipts: Receipt[]; save: () => void } {
  const receiptsPath = dataFile(packet, "receipts")
  const file: ReceiptsFile = existsSync(receiptsPath) ? JSON.parse(readFileSync(receiptsPath, "utf8")) : {}
  const receipts = file.receipts ?? []
  return { file, receipts, save: () => writeFileSync(receiptsPath, json({ ...file, receipts })) }
}

/** Deletes a receipt's log and probe snapshots, which live inside the packet. */
function removeFiles(packet: Packet, receipt: Receipt, keep: ReadonlySet<string> = new Set()) {
  for (const file of [receipt.log, ...(receipt.probeFiles ?? [])]) {
    if (!keep.has(file) && file.startsWith("receipts/")) rmSync(path.join(packet.dir, file), { force: true })
  }
}

function remove(packet: Packet, id: string): number {
  const { receipts, save } = readReceipts(packet)
  const at = receipts.findIndex((item) => item.id === id)
  if (at === -1) throw new UsageError(`${packet.slug} has no receipt "${id}". Receipts there: ${receipts.map((item) => item.id).join(", ") || "none"}.`)
  const [receipt] = receipts.splice(at, 1)
  removeFiles(packet, receipt!)
  save()
  console.log(`Removed receipt ${id}, its log and ${countFiles(receipt!.probeFiles?.length ?? 0)}.`)
  const cited = citersOf(packet, "receipt", id)
  if (cited.length) console.log(`Still cited by ${cited.join(", ")}: verify fails until nothing cites it.`)
  return 0
}

const countFiles = (count: number) => `${count} probe ${count === 1 ? "snapshot" : "snapshots"}`

/** A --with value, `<src>[:<dest>]`: a local file and where it goes inside the export (default its own name). */
function parseWith(value: string): { src: string; dest: string } {
  const colon = value.indexOf(":")
  const src = path.resolve(colon === -1 ? value : value.slice(0, colon))
  const dest = colon === -1 ? path.basename(src) : value.slice(colon + 1)
  if (!existsSync(src) || !statSync(src).isFile()) throw new UsageError(`--with ${value}: ${src} is not a file.`)
  if (!dest || path.isAbsolute(dest) || dest.split(/[\\/]/).includes("..")) throw new UsageError(`--with ${value}: the destination must be a path inside the export, like probes/check.mjs.`)
  return { src, dest }
}

const printExcerpt = (excerpt: string) => {
  const lines = excerpt.split("\n")
  console.log(`Excerpt (${lines.length === 1 ? "1 line" : `${lines.length} lines`}):\n${lines.map((line) => `  ${line}`).join("\n")}`)
}

/** Picks a receipt's excerpt or label again from the log it saved, so a run that is done never runs twice for its text. */
function reselect(packet: Packet, args: ParsedArgs, id: string): number {
  const running = ["sha", "target-repo", "with", "setup", "env"].filter((flag) => args.has(flag))
  if (running.length) throw new UsageError(`Without -- <command>, prove runs nothing and only picks --excerpt or --label from receipts/${id}.log; drop ${running.map((flag) => `--${flag}`).join(", ")}.`)
  const { receipts, save } = readReceipts(packet)
  const receipt = receipts.find((item) => item.id === id)
  if (!receipt) throw new UsageError(`${packet.slug} has no receipt "${id}" to pick from; run it first with -- <command>. Receipts there: ${receipts.map((item) => item.id).join(", ") || "none"}.`)
  const logFile = path.join(packet.dir, receipt.log)
  if (!existsSync(logFile)) throw new UsageError(`${receipt.log} does not exist, so there is nothing to pick from; rerun the command with -- <command>.`)
  const excerpt = args.get("excerpt")
  if (excerpt !== undefined) {
    if (!readFileSync(logFile, "utf8").includes(excerpt)) throw new UsageError(`${receipt.log} does not contain --excerpt "${excerpt}". Copy the line(s) from that log.`)
    receipt.excerpt = excerpt
  }
  const label = args.get("label")
  if (label !== undefined) receipt.label = label
  save()
  console.log(`Updated receipt ${id} from ${receipt.log}; nothing ran.`)
  printExcerpt(receipt.excerpt)
  return 0
}

export async function prove(args: ParsedArgs): Promise<number> {
  const slug = args.positionals[0]!
  const [packet] = requirePackets(reviewsDir(args), slug)
  const removing = args.get("rm")
  if (removing !== undefined) {
    if (args.rest.length) throw new UsageError("--rm removes a receipt and runs nothing; drop the command after --.")
    return remove(packet!, removing)
  }
  const id = args.get("id")
  if (id === undefined || !ID.test(id)) throw new UsageError(`--id must be lowercase letters, digits and dashes, e.g. tests-head, not "${id ?? ""}".`)
  if (args.rest.length === 0) {
    if (args.has("excerpt") || args.has("label")) return reselect(packet!, args, id)
    throw new UsageError("lighttable prove needs -- <command...> to run, or --excerpt or --label to pick from receipt --id's saved log without running it again.")
  }
  const side = args.get("sha")
  if (side !== "head" && side !== "base") throw new UsageError(`--sha must be head or base, not "${side ?? ""}".`)
  const target = args.get("target-repo")
  if (target === undefined) throw new UsageError("--target-repo <path> is required: prove runs the command in an export of that repo.")
  const repo = path.resolve(target)
  if (!existsSync(repo)) throw new UsageError(`--target-repo ${repo} does not exist.`)
  const copies = args.all("with").map(parseWith)
  // Named after where the file lands, so rerunning from a snapshot keeps its name.
  const snapshots = copies.map(({ dest }) => `receipts/probes/${id}-${path.basename(dest)}`)
  if (new Set(snapshots).size !== snapshots.length) throw new UsageError("Two --with files land under one name; give each its own destination name.")
  const envFlags = args.all("env")
  const env = scrubbedEnv(process.env, envFlags)
  const label = args.get("label")
  const setup = args.get("setup")
  refuseWorktreePaths(repo, [
    ...args.rest.map((arg): [string, string] => ["the command", arg]),
    ...(setup === undefined ? [] : [["--setup", setup] as [string, string]]),
    ...envFlags.map((entry): [string, string] => ["--env", entry.slice(entry.indexOf("=") + 1)]),
  ])
  const pinned = pinnedRange(packet!)[side]
  const before = snapshotRepoState(repo)
  const sha = resolveCommit(repo, pinned)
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
    for (const { src, dest } of copies) {
      mkdirSync(path.dirname(path.join(tree, dest)), { recursive: true })
      copyFileSync(src, path.join(tree, dest))
    }
    if (setup !== undefined) {
      console.log(`Setting up the export: ${setup}`)
      const prepared = spawnSync("sh", ["-c", setup], { cwd: tree, env, stdio: "inherit" })
      if (prepared.status !== 0) {
        console.error(`--setup exited ${prepared.status ?? prepared.signal}; no receipt was written.`)
        return 1
      }
    }

    console.log(`Running ${shellJoin(args.rest)} at ${shortSha(sha)} (meta.${side}) ...`)
    const run = await runLogged(args.rest, tree, env)
    const text = run.log.toString("utf8")
    const wanted = args.get("excerpt")
    // A wanted excerpt the output lacks keeps the run, with its last line, for reselect to fix without running it again.
    const missed = wanted !== undefined && !text.includes(wanted)
    const excerpt = wanted !== undefined && !missed ? wanted : (text.trimEnd().split("\n").filter((line) => line.trim()).at(-1) ?? "")
    if (!excerpt) throw new UsageError("The command printed nothing, so there is no excerpt to show; run a command whose output shows the claim.")

    const log = `receipts/${id}.log`
    mkdirSync(path.join(packet!.dir, "receipts", "probes"), { recursive: true })
    writeFileSync(path.join(packet!.dir, log), run.log)
    const probeSha256 = copies.map(({ src }, i) => {
      const snapshot = path.join(packet!.dir, snapshots[i]!)
      if (path.resolve(src) !== path.resolve(snapshot)) copyFileSync(src, snapshot)
      return sha256(readFileSync(snapshot))
    })
    const { receipts, save } = readReceipts(packet!)
    const at = receipts.findIndex((item) => item.id === id)
    const previous = at === -1 ? undefined : receipts[at]
    if (previous) {
      console.log(`Replacing receipt ${id}, which ran at ${shortSha(previous.sha)} with exit ${previous.exitCode}.`)
      removeFiles(packet!, previous, new Set([log, ...snapshots]))
    }
    const receipt: Receipt = {
      id,
      ...(label !== undefined && { label }),
      command: shellJoin(args.rest),
      ...(setup !== undefined && { setup }),
      ...(envFlags.length > 0 && { env: envFlags }),
      ...(snapshots.length > 0 && { probeFiles: snapshots, probeSha256 }),
      exitCode: run.exitCode,
      sha,
      excerpt,
      log,
      logSha256: sha256(run.log),
      durationMs: run.durationMs,
    }
    if (at === -1) receipts.push(receipt)
    else receipts[at] = receipt
    save()

    if (!sameRepoState(before, snapshotRepoState(repo))) {
      console.error(`The target repo's HEAD or git status changed while the command ran in its export. Check ${repo}.`)
      return 1
    }
    console.log(`Receipt ${id}: exit ${run.exitCode} in ${run.durationMs} ms at ${shortSha(sha)} (meta.${side}), log ${log}${snapshots.length ? `, ${countFiles(snapshots.length)}` : ""}`)
    printExcerpt(excerpt)
    if (missed) {
      const dirFlag = args.get("dir") === undefined ? "" : ` --dir ${shellJoin([args.get("dir")!])}`
      console.error(`The output does not contain --excerpt "${wanted}". Recorded ${id} with its last line as the excerpt. Pick another without rerunning: lighttable prove ${slug}${dirFlag} --id ${id} --excerpt "<a line from ${log}>"`)
      return 1
    }
    return 0
  } finally {
    rmSync(work, { recursive: true, force: true })
  }
}
