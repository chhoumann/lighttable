import { spawn } from "node:child_process"
import { createHash } from "node:crypto"
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, statSync, writeFileSync } from "node:fs"
import { rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import path from "node:path"
import { UsageError } from "./args.ts"
import { DIFF_ARGS, parseDiff } from "./diff.ts"
import { git, resolveCommit } from "./git.ts"
import { canonical, shortSha, TruthError, type BlobCapture, type Capture, type CmdCapture, type DiffCapture, type FileCapture, type Json, type ReplayFile } from "./model.ts"
import { ranNoTests } from "./tests.ts"

/*
  Records evidence once and never edits it: a command's run, a git diff, a
  piece of a file at a commit, or a copy of a local file.

  A command with a repo runs in a `git archive` export of one commit, with
  only the variables a toolchain needs, and never the caller's tokens.
  --env NAME passes one on purpose: the record keeps its name, and its value
  is replaced wherever the command printed it.
*/

const ID = /^[a-z0-9][a-z0-9-]*$/
/** Output past this many bytes moves out of the record, into <id>.raw. */
const RAW_BYTES = 64 * 1024
const EXPORT = "<export>"
const SAFE_ARG = /^[\w@%+=:,./-]+$/
const PASSED_ENV = new Set(["PATH", "HOME", "TMPDIR", "TEMP", "TMP", "USER", "SHELL", "LANG", "LC_ALL", "TERM", "TZ", "NODE_ENV", "CI", "FORCE_COLOR", "NO_COLOR"])

const capturesDir = (doc: string) => path.join(doc, "captures")
export const replayPath = (doc: string) => path.join(capturesDir(doc), "replay.json")

export const digest = (record: object, raw: Buffer | string = "") => createHash("sha256").update(canonical({ ...record, sha256: undefined })).update("\n").update(raw).digest("hex")

/** The command as a shell would take it back, so a reader can run it again. */
const shellJoin = (argv: readonly string[]) => argv.map((arg) => (SAFE_ARG.test(arg) ? arg : `'${arg.replaceAll("'", `'\\''`)}'`)).join(" ")

const parseJson = (text: string): Json | undefined => {
  try {
    return JSON.parse(text) as Json
  } catch {
    return undefined
  }
}
const withJson = (text: string) => {
  const json = parseJson(text)
  return json === undefined ? {} : { json }
}

// Records

type Unsigned<T> = Omit<T, "v" | "sha256" | "capturedAt" | "raw">

/** Writes the record, moving large text beside it, and pins both with one digest. */
function writeCapture(doc: string, capture: Unsigned<CmdCapture> | Unsigned<DiffCapture> | Unsigned<BlobCapture> | Unsigned<FileCapture>): Capture {
  const { stdout = "", stderr = "", text = "", json: _, ...facts } = capture as { stdout?: string; stderr?: string; text?: string; json?: Json }
  const raw = Buffer.from(capture.kind === "cmd" ? stdout + stderr : text)
  const large = raw.length > RAW_BYTES
  const stored = {
    v: 1,
    ...(large ? facts : capture),
    capturedAt: new Date().toISOString(),
    ...(large && { raw: { bytes: raw.length, ...(capture.kind === "cmd" && { stdoutBytes: Buffer.byteLength(stdout) }) } }),
  }
  const rawFile = path.join(capturesDir(doc), `${capture.id}.raw`)
  if (large) writeFileSync(rawFile, raw)
  else rmSync(rawFile, { force: true })
  writeFileSync(path.join(capturesDir(doc), `${capture.id}.json`), `${JSON.stringify({ ...stored, sha256: digest(stored, large ? raw : "") }, null, 2)}\n`)
  return readCapture(doc, capture.id)
}

/** Whether a path leads out of a folder. */
export function escapes(dir: string, file: string): boolean {
  const relative = path.relative(dir, file)
  return relative === ".." || relative.startsWith(`..${path.sep}`) || path.isAbsolute(relative)
}

/** The real path of a file a page may publish: a regular one that is in the document folder itself, whatever links lead there. */
export function publishable(doc: string, file: string): { file: string } | { problem: "missing" | "outside" } {
  if (!existsSync(file)) return { problem: "missing" }
  const real = realpathSync(file)
  if (escapes(realpathSync(doc), real)) return { problem: "outside" }
  return statSync(real).isFile() ? { file: real } : { problem: "missing" }
}

/** The text of a file under captures/, or undefined when there is none. */
function readEvidence(doc: string, name: string): Buffer | undefined {
  const found = publishable(doc, path.join(doc, "captures", name))
  if ("file" in found) return readFileSync(found.file)
  if (found.problem === "outside") throw new TruthError(`captures/${name} is a link to a file outside the document folder`)
  return undefined
}

/** Reads a record whole, and refuses one whose bytes no longer match its digest. */
export function readCapture(doc: string, id: string): Capture {
  const at = `captures/${id}.json`
  const text = readEvidence(doc, `${id}.json`)?.toString("utf8")
  if (text === undefined) throw new TruthError(`${at} does not exist`)
  const stored = parseJson(text) as unknown as Capture | undefined
  if (!stored || typeof stored !== "object" || stored.id !== id) throw new TruthError(`${at} is not a capture named "${id}"`)
  const raw = stored.raw ? readEvidence(doc, `${id}.raw`) : Buffer.alloc(0)
  if (!raw) throw new TruthError(`captures/${id}.raw is missing; ${at} holds its digest`)
  const actual = digest(stored, raw)
  if (actual !== stored.sha256) throw new TruthError(`${at} was changed after it was captured: its SHA-256 is ${actual}, and it records ${stored.sha256}`)
  if (!stored.raw) return stored
  if (stored.kind !== "cmd") return { ...stored, text: raw.toString("utf8"), ...(stored.kind === "file" && withJson(raw.toString("utf8"))) } as Capture
  const stdout = raw.subarray(0, stored.raw.stdoutBytes).toString("utf8")
  return { ...stored, stdout, stderr: raw.subarray(stored.raw.stdoutBytes).toString("utf8"), ...withJson(stdout) }
}

export function captureIds(doc: string): string[] {
  if (!existsSync(capturesDir(doc))) return []
  return readdirSync(capturesDir(doc)).filter((name) => name.endsWith(".json") && name !== "replay.json").map((name) => name.slice(0, -".json".length)).sort()
}

export function readReplay(doc: string): ReplayFile | undefined {
  const text = readEvidence(doc, "replay.json")?.toString("utf8")
  if (text === undefined) return undefined
  const file = parseJson(text) as unknown as ReplayFile | undefined
  if (!file?.results || digest(file) !== file.sha256) throw new TruthError("captures/replay.json was changed after the replay wrote it; run replay again")
  return file
}

// Runs

/** The export's environment, and the inherited values its output must not repeat. */
function runEnv(entries: readonly string[], scrub: boolean): { env: NodeJS.ProcessEnv; secrets: [name: string, value: string][] } {
  const env: NodeJS.ProcessEnv = {}
  for (const [name, value] of Object.entries(process.env)) if (!scrub || PASSED_ENV.has(name) || name.startsWith("XDG_")) env[name] = value
  const secrets: [string, string][] = []
  for (const entry of entries) {
    const [, name, , value] = /^([A-Za-z_]\w*)(=([\s\S]*))?$/.exec(entry) ?? []
    if (!name) throw new UsageError(`--env ${entry.split("=")[0]}: not a variable name.`)
    if (value !== undefined) {
      if (/TOKEN|SECRET|PASSW|CREDENTIAL|API_?KEY|PRIVATE/i.test(name)) throw new UsageError(`--env ${name}=... would write its value into the capture. Export it and pass --env ${name}, which records the name only.`)
      env[name] = value
    } else if (process.env[name] === undefined) throw new UsageError(`--env ${name}: this shell does not set ${name}.`)
    else {
      env[name] = process.env[name]
      // A program that prints JSON writes a quote or a newline in the value as an escape.
      const value = process.env[name]!
      if (value.length >= 4) secrets.push(...[...new Set([value, JSON.stringify(value).slice(1, -1)])].map((form): [string, string] => [name, form]))
    }
  }
  return { env, secrets: secrets.sort((a, b) => b[1].length - a[1].length) }
}

function spawnRun(argv: readonly string[], cwd: string, env: NodeJS.ProcessEnv): Promise<{ exitCode: number; durationMs: number; stdout: string; stderr: string }> {
  return new Promise((resolve) => {
    const out: Buffer[] = []
    const err: Buffer[] = []
    const started = performance.now()
    const done = (exitCode: number, extra = "") =>
      resolve({ exitCode, durationMs: Math.round(performance.now() - started), stdout: Buffer.concat(out).toString("utf8"), stderr: Buffer.concat(err).toString("utf8") + extra })
    const child = spawn(argv[0]!, argv.slice(1), { cwd, env, stdio: ["ignore", "pipe", "pipe"] })
    child.stdout.on("data", (chunk: Buffer) => out.push(chunk))
    child.stderr.on("data", (chunk: Buffer) => err.push(chunk))
    // A command that cannot start is a failed run, with the exit code a shell gives it.
    child.on("error", (error) => done(127, `${error.message}\n`))
    child.on("close", (code, signal) => done(code ?? 128, signal ? `Killed by ${signal}\n` : ""))
  })
}

/** Temp exports of commits, removed when the work is done, on Ctrl-C too. */
export class Exports {
  readonly #work = realpathSync(mkdtempSync(path.join(tmpdir(), "lighttable-export-")))
  readonly #archives = new Map<string, string>()
  #trees = 0

  static async use<T>(run: (exports: Exports) => Promise<T>): Promise<T> {
    const exports = new Exports()
    const clean = () => rmSync(exports.#work, { recursive: true, force: true })
    const interrupted = () => process.exit(130)
    process.on("exit", clean)
    process.on("SIGINT", interrupted).on("SIGTERM", interrupted)
    try {
      return await run(exports)
    } finally {
      process.off("exit", clean).off("SIGINT", interrupted).off("SIGTERM", interrupted)
      clean()
    }
  }

  /**
   * Runs a command in a folder of its own holding one commit, after `setup`. Two commands never share one: what the
   * first left behind could make the second pass. git archives each commit once however many folders it fills.
   */
  async run(argv: readonly string[], { repo, sha, setup, envNames }: Place): Promise<Outcome & Verdict> {
    const key = `${repo}\0${sha}`
    let tar = this.#archives.get(key)
    if (!tar) {
      tar = path.join(this.#work, `${this.#archives.size}.tar`)
      if (git(repo, ["archive", "--format=tar", "-o", tar, sha]) === null) throw new Error(`git archive ${sha} failed in ${repo}`)
      this.#archives.set(key, tar)
    }
    const dir = path.join(this.#work, `tree-${this.#trees++}`)
    mkdirSync(dir)
    try {
      const untar = await spawnRun(["tar", "-x", "-f", tar, "-C", dir], this.#work, process.env)
      if (untar.exitCode !== 0) throw new Error(`tar could not unpack ${sha}: ${untar.stderr}`)
      const prepared = setup === undefined ? undefined : await execute(["sh", "-c", setup], envNames, dir)
      if (prepared && prepared.exitCode !== 0) return { ...prepared, setupFailed: true }
      const run = await execute(argv, envNames, dir)
      // Read now, while the files it ran are still there to ask.
      return { ...run, untested: ranNoTests(run, dir) }
    } finally {
      // Each folder can hold a whole install, so it goes as soon as its command is done.
      await rm(dir, { recursive: true, force: true })
    }
  }
}

export interface Place {
  repo: string
  sha: string
  setup?: string
  envNames: readonly string[]
}

/** What a run was worth, which is told apart from what it printed and is no part of a record. */
export interface Verdict {
  setupFailed?: true
  /** The line in which a test runner said that it ran nothing. */
  untested?: string
}

export type Outcome = Pick<CmdCapture, "exitCode" | "durationMs" | "stdout" | "stderr" | "json">

/** Runs a command in an export's folder, or without one where the caller stands. */
async function execute(argv: readonly string[], envNames: readonly string[], dir: string | undefined): Promise<Outcome> {
  const { env, secrets } = runEnv(envNames, dir !== undefined)
  const run = await spawnRun(argv, dir ?? process.cwd(), env)
  // The export's folder is new each time, so its name would make every replay look changed.
  const clean = (text: string) => secrets.reduce((all, [name, value]) => all.replaceAll(value, `[value of $${name}]`), dir ? text.replaceAll(dir, EXPORT) : text)
  const stdout = clean(run.stdout)
  return { ...run, stdout, stderr: clean(run.stderr), ...withJson(stdout) }
}

// Capture

export interface CaptureOptions {
  doc: string
  id: string
  kind: string
  label?: string
  repo?: string
  ref?: string
  replace?: boolean
  // cmd
  argv?: string[]
  setup?: string
  env?: string[]
  expectExit?: number
  // git-diff
  base?: string
  head?: string
  // git-diff, git-blob and file
  path?: string
  lines?: string
}

export function repoAt(given: string | undefined, kind: string): string {
  if (given === undefined) throw new UsageError(`--kind ${kind} needs --repo <path>.`)
  const root = existsSync(given) ? git(path.resolve(given), ["rev-parse", "--show-toplevel"])?.trim() : undefined
  if (!root) throw new UsageError(`--repo ${given} is not a git repository.`)
  return root
}

/** `owner/name` from the origin, without any credentials its URL carries, or the folder's name. */
export function repoName(repo: string): string {
  const origin = git(repo, ["config", "--get", "remote.origin.url"])?.trim().replace(/\.git$/, "")
  return /[:/]([\w.-]+\/[\w.-]+)$/.exec(origin ?? "")?.[1] ?? path.basename(repo)
}

export function commitAt(repo: string, ref: string): string {
  const sha = resolveCommit(repo, ref)
  if (!sha) throw new UsageError(`${repo} has no commit "${ref}".`)
  return sha
}

function required(value: string | undefined, flag: string, kind: string): string {
  if (value === undefined) throw new UsageError(`--kind ${kind} needs ${flag}.`)
  return value
}

const textOf = (bytes: string, what: string) => {
  if (bytes.includes("\0")) throw new UsageError(`${what} is binary; a capture holds text.`)
  return bytes
}

export async function capture(options: CaptureOptions, note?: (text: string) => void): Promise<Capture> {
  const { doc, id, kind, label, replace = false } = options
  if (!ID.test(id) || id === "replay" || id === "git") throw new UsageError(`--id "${id}" must be lowercase letters, digits and dashes, and not "replay" or "git".`)
  if (!replace && existsSync(path.join(capturesDir(doc), `${id}.json`))) throw new UsageError(`Capture "${id}" exists, and captures are immutable. Use another --id, or --replace to record it again.`)
  mkdirSync(capturesDir(doc), { recursive: true })
  const base = { id, ...(label !== undefined && { label }) }
  if (kind === "cmd") {
    const { argv = [], env = [], setup, expectExit } = options
    if (!argv.length) throw new UsageError("--kind cmd needs -- <command...>.")
    if (options.repo === undefined && (setup !== undefined || options.ref !== undefined)) throw new UsageError("--setup and --ref need --repo <path>.")
    const repo = options.repo === undefined ? undefined : repoAt(options.repo, kind)
    const local = repo && [...argv, setup ?? "", ...env].find((text) => text.includes(repo))
    if (local) throw new UsageError(`"${local}" names a path in ${repo}, but the command runs in an export of the commit. Use a path relative to the repo.`)
    const sha = repo && commitAt(repo, options.ref ?? "HEAD")
    const { setupFailed, untested, ...run }: Outcome & Verdict = await (repo ? Exports.use((exports) => exports.run(argv, { repo, sha: sha!, setup, envNames: env })) : execute(argv, env, undefined).then((run) => ({ ...run, untested: ranNoTests(run, process.cwd()) })))
    if (setupFailed) throw new UsageError(`--setup exited ${run.exitCode}, so the command never ran and nothing was recorded.\n${run.stderr || run.stdout}`)
    if (untested) note?.(`this command ran no tests ("${untested}"), so it proves nothing. A replay will call it stale.`)
    return writeCapture(doc, {
      ...base, kind, command: shellJoin(argv), argv,
      ...(setup !== undefined && { setup }),
      ...(repo && { repo: repoName(repo), repoPath: path.relative(realpathSync(doc), repo) || ".", ref: sha! }),
      envNames: env,
      ...(expectExit !== undefined && { expectExit }),
      ...run,
    })
  }
  if (kind === "git-diff") {
    const repo = repoAt(options.repo, kind)
    const [from, to] = [commitAt(repo, required(options.base, "--base <ref>", kind)), commitAt(repo, options.head ?? "HEAD")]
    const only = options.path
    const output = git(repo, [...DIFF_ARGS, from, to, ...(only === undefined ? [] : ["--", `:(literal)${only}`])])
    if (output === null) throw new Error(`git diff ${from} ${to} failed in ${repo}`)
    const files = parseDiff(output)
    if (only !== undefined && !files.length) throw new UsageError(`${shortSha(from)}..${shortSha(to)} does not change "${only}".`)
    return writeCapture(doc, { ...base, kind, repo: repoName(repo), base: from, head: to, ...(only !== undefined && { path: only }), files })
  }
  if (kind === "git-blob") {
    const repo = repoAt(options.repo, kind)
    const file = required(options.path, "--path <file>", kind)
    const ref = commitAt(repo, options.ref ?? "HEAD")
    const whole = git(repo, ["show", `${ref}:${file}`])
    if (whole === null) throw new UsageError(`${shortSha(ref)} has no file "${file}".`)
    const all = textOf(whole, file).replace(/\n$/, "").split("\n")
    const match = /^(\d+)(?:-(\d+))?$/.exec(options.lines ?? `1-${all.length}`)
    const [startLine, endLine] = [Number(match?.[1]), Number(match?.[2] ?? match?.[1])]
    if (!match || startLine < 1 || endLine < startLine || endLine > all.length) throw new UsageError(`--lines ${options.lines}: ${file} has lines 1-${all.length}.`)
    return writeCapture(doc, { ...base, kind, repo: repoName(repo), ref, path: file, startLine, endLine, text: all.slice(startLine - 1, endLine).join("\n") })
  }
  if (kind === "file") {
    const source = path.resolve(required(options.path, "--path <file>", kind))
    if (!existsSync(source)) throw new UsageError(`--path ${source} does not exist.`)
    const text = textOf(readFileSync(source, "utf8"), source)
    const relative = path.relative(process.cwd(), source)
    return writeCapture(doc, { ...base, kind, sourcePath: relative.startsWith("..") || path.isAbsolute(relative) ? path.basename(source) : relative, text, ...withJson(text) })
  }
  throw new UsageError(`--kind must be cmd, git-diff, git-blob or file, not "${kind}".`)
}
