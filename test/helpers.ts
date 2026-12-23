import { spawn, spawnSync } from "node:child_process"
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs"
import { createServer, type AddressInfo } from "node:net"
import { after } from "node:test"
import { availableParallelism, tmpdir } from "node:os"
import path from "node:path"
import { fileURLToPath } from "node:url"

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..")
export const CLI = path.join(ROOT, "dist", "cli.js")
export const FIXTURES = path.join(ROOT, "test", "fixtures", "reviews")

export function freePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const server = createServer()
    server.on("error", reject)
    server.listen(0, "127.0.0.1", () => {
      const { port } = server.address() as AddressInfo
      server.close(() => resolve(port))
    })
  })
}

export function filesUnder(dir: string): string[] {
  return readdirSync(dir, { recursive: true, withFileTypes: true })
    .filter((entry) => !entry.isDirectory())
    .map((entry) => path.join(entry.parentPath, entry.name))
}

export function builtText(dir: string): string {
  return filesUnder(dir)
    .filter((file) => /\.(?:html|js|css)$/.test(file))
    .map((file) => readFileSync(file, "utf8"))
    .join("\n")
}

export interface Run {
  code: number | null
  stdout: string
  stderr: string
  /** stdout and stderr together, for asserting on a message wherever it went. */
  output: string
}

export function run(command: string, args: string[], options: { cwd?: string; env?: NodeJS.ProcessEnv } = {}): Run {
  const result = spawnSync(command, args, { cwd: options.cwd ?? ROOT, env: options.env ?? process.env, encoding: "utf8", maxBuffer: 64 * 1024 * 1024 })
  if (result.error) throw result.error
  return { code: result.status, stdout: result.stdout, stderr: result.stderr, output: result.stdout + result.stderr }
}

/** The built lighttable CLI, as a user runs it. */
export function lighttable(args: string[], options: { cwd?: string; env?: NodeJS.ProcessEnv } = {}): Run {
  return run(process.execPath, [CLI, ...args], options)
}

/** Like run, but async, so a test can wait on several long commands without blocking the event loop. */
export function runAsync(command: string, args: string[], options: { cwd?: string } = {}): Promise<Run> {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, { cwd: options.cwd ?? ROOT, env: process.env })
    let stdout = ""
    let stderr = ""
    child.stdout.on("data", (chunk) => (stdout += chunk))
    child.stderr.on("data", (chunk) => (stderr += chunk))
    child.on("error", reject)
    child.on("close", (code) => resolve({ code, stdout, stderr, output: stdout + stderr }))
  })
}

// A suite can share fixtures created in before() across all its tests.
const temporary = new Set<string>()
after(() => {
  for (const dir of temporary) rmSync(dir, { recursive: true, force: true })
})

/** A fresh directory under the OS temp dir, by its real path (macOS links /var to /private/var). */
export function tempDir(prefix: string): string {
  const dir = realpathSync(mkdtempSync(path.join(tmpdir(), `lighttable-test-${prefix}-`)))
  temporary.add(dir)
  return dir
}

/** Runs `check` over every item, one per CPU at a time. For checks that each wait on a process of their own. */
export async function inParallel<T>(items: readonly T[], check: (item: T) => Promise<void>): Promise<void> {
  const queue = items.values()
  await Promise.all(Array.from({ length: availableParallelism() }, async () => {
    for (const item of queue) await check(item)
  }))
}

export function qaFailure(qa: Run): string {
  // The summary lists capture names only. Keep the assertions even when later viewports pass.
  return qa.stdout.match(/^FAIL  .+$/gm)?.join("\n") ?? qa.output
}

/** A folder holding `files` (path to text), and with `git`, a repo with them committed. */
export function writeRepo(files: Record<string, string>, { git = true }: { git?: boolean } = {}): string {
  const dir = tempDir("repo")
  for (const [file, text] of Object.entries(files)) {
    mkdirSync(path.dirname(path.join(dir, file)), { recursive: true })
    writeFileSync(path.join(dir, file), text)
  }
  if (git) {
    for (const args of [["init", "-q"], ["add", "-A"], ["-c", "user.name=Acme Bot", "-c", "user.email=bot@acme.example", "commit", "-q", "-m", "init"]]) {
      const result = run("git", ["-C", dir, ...args])
      if (result.code !== 0) throw new Error(result.output)
    }
  }
  return dir
}
