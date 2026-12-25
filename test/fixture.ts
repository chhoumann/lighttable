import { spawn, spawnSync } from "node:child_process"
import { chmodSync, cpSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, renameSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import path from "node:path"
import { after } from "node:test"
import { fileURLToPath } from "node:url"
import type { Capture, ReplayFile } from "../src/model.ts"

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..")
const CLI = path.join(ROOT, "dist/cli.js")

export interface Run {
  code: number | null
  stdout: string
  stderr: string
  output: string
}

export function run(command: string, args: string[], env = process.env): Run {
  const { status, stdout, stderr, error } = spawnSync(command, args, { env, encoding: "utf8", maxBuffer: 64 * 1024 * 1024 })
  if (error) throw error
  return { code: status, stdout, stderr, output: stdout + stderr }
}

/** The built command, as a user runs it. Async, so tests that each wait on one can overlap. */
export function lighttable(args: string[], env = process.env): Promise<Run> {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [CLI, ...args], { env })
    let [stdout, stderr] = ["", ""]
    child.stdout.on("data", (chunk) => (stdout += chunk))
    child.stderr.on("data", (chunk) => (stderr += chunk))
    child.on("error", reject)
    child.on("close", (code) => resolve({ code, stdout, stderr, output: stdout + stderr }))
  })
}

export function ok(result: Run): Run {
  if (result.code !== 0) throw new Error(result.output)
  return result
}

const temporary = new Set<string>()
after(() => {
  for (const dir of temporary) rmSync(dir, { recursive: true, force: true })
})

export function tempDir(name: string): string {
  const dir = realpathSync(mkdtempSync(path.join(tmpdir(), `lighttable-test-${name}-`)))
  temporary.add(dir)
  return dir
}

export function write(dir: string, files: Record<string, string>) {
  for (const [file, text] of Object.entries(files)) {
    mkdirSync(path.dirname(path.join(dir, file)), { recursive: true })
    writeFileSync(path.join(dir, file), text)
  }
}

export function document(source: string, name = "index.mdx"): string {
  const doc = tempDir("doc")
  write(doc, { [name]: source })
  return doc
}

export function commit(repo: string, files: Record<string, string>): string {
  write(repo, files)
  ok(run("git", ["-C", repo, "add", "-A"]))
  ok(run("git", ["-C", repo, "-c", "user.name=Acme Bot", "-c", "user.email=bot@acme.example", "commit", "-q", "-m", "change"]))
  return run("git", ["-C", repo, "rev-parse", "HEAD"]).stdout.trim()
}

export function newRepo(files: Record<string, string>): { repo: string; first: string } {
  const repo = tempDir("repo")
  ok(run("git", ["init", "-q", repo]))
  return { repo, first: commit(repo, files) }
}

/** Every kind of change that leaves a side of a diff, or all of it, without lines. */
export const ONE_SIDED = {
  before: { "deleted.ts": "/* one\n   two */\nexport const gone = 1\n", "inserted.ts": lines(1, 20), "removed.ts": lines(1, 20), "blank.ts": "\n", "old-name.ts": lines(30, 60), "mode.sh": "echo hi\n", "binary.bin": "\0a" },
  after: { "new.ts": "/* one\n   two */\nexport const added = 1\n", "empty.ts": "", "inserted.ts": lines(1, 20).replace("10\n", "10\nconst inserted = 1\n"), "removed.ts": lines(1, 20).replace("const v10 = 10\n", ""), "blank.ts": "const filled = 1\n", "binary.bin": "\0b" },
}
function lines(from: number, to: number) {
  return Array.from({ length: to - from + 1 }, (_, i) => `const v${from + i} = ${from + i}\n`).join("")
}

/** Commits those changes to a repo that starts from `ONE_SIDED.before`. */
export function oneSided(repo: string): string {
  rmSync(path.join(repo, "deleted.ts"))
  renameSync(path.join(repo, "old-name.ts"), path.join(repo, "new-name.ts"))
  chmodSync(path.join(repo, "mode.sh"), 0o755)
  return commit(repo, ONE_SIDED.after)
}

/** A document of this repo, copied, so a test can build it without touching the original. */
function copied(from: string): string {
  const doc = path.join(tempDir("doc"), path.basename(from))
  cpSync(path.join(ROOT, from), doc, { recursive: true, filter: (file) => path.basename(file) !== "dist" })
  return doc
}
/** The atlas of a real pull request, which uses every atlas component. */
export const demo = () => copied("examples/demo")
/** A page with every other component, and a replay in which claims moved and broke. */
export const components = () => copied("test/components")

const readJson = <T>(file: string) => JSON.parse(readFileSync(file, "utf8")) as T
export const readCaptureFile = <K extends Capture["kind"]>(doc: string, id: string, _kind: K) => readJson<Extract<Capture, { kind: K }>>(path.join(doc, "captures", `${id}.json`))
export const readReplayFile = (doc: string) => readJson<ReplayFile>(path.join(doc, "captures/replay.json"))
export const bundleOf = (doc: string) => readJson<import("../src/model.ts").Bundle>(path.join(doc, ".lighttable.json"))
