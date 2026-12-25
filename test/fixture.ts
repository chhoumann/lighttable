import { spawn, spawnSync } from "node:child_process"
import { cpSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs"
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

/** The demo, copied, so a test can build it without touching the checkout. */
export function demo(): string {
  const doc = path.join(tempDir("demo"), "demo")
  cpSync(path.join(ROOT, "examples/demo"), doc, { recursive: true, filter: (file) => path.basename(file) !== "dist" })
  return doc
}

const readJson = <T>(file: string) => JSON.parse(readFileSync(file, "utf8")) as T
export const readCaptureFile = <K extends Capture["kind"]>(doc: string, id: string, _kind: K) => readJson<Extract<Capture, { kind: K }>>(path.join(doc, "captures", `${id}.json`))
export const readReplayFile = (doc: string) => readJson<ReplayFile>(path.join(doc, "captures/replay.json"))
export const bundleOf = (doc: string) => readJson<import("../src/model.ts").Bundle>(path.join(doc, ".lighttable.json"))
