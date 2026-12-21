import assert from "node:assert/strict"
import { spawn, type ChildProcess } from "node:child_process"
import { mkdirSync, readdirSync, readFileSync, statSync } from "node:fs"
import { createServer } from "node:net"
import { homedir } from "node:os"
import path from "node:path"
import { startChrome } from "../../src/cli/chrome.ts"
import { Cdp, sleep, Tab, waitFor, type Viewport } from "../../src/cli/cdp.ts"
import { CLI, lighttable, ROOT, tempDir } from "../helpers.ts"

/*
  What the lighttable map browser tests share: a free port, a served
  command, a built map checked for Agentation and local paths and opened in
  Google Chrome, and the four sizes and themes every view must fit.
*/

export function freePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const server = createServer()
    server.on("error", reject)
    server.listen(0, "127.0.0.1", () => {
      const address = server.address()
      server.close(() => resolve(typeof address === "object" && address ? address.port : 0))
    })
  })
}

export async function stop(child: ChildProcess | null) {
  if (!child || child.exitCode !== null) return
  const exited = new Promise((resolve) => child.once("exit", resolve))
  child.kill("SIGTERM")
  await Promise.race([exited, sleep(3000)])
  if (child.exitCode === null) child.kill("SIGKILL")
}

/** Starts a lighttable command that serves, and resolves once its URL answers. */
export async function serve(args: string[], port: number): Promise<{ child: ChildProcess; log: () => string }> {
  const child = spawn(process.execPath, [CLI, ...args, "--port", String(port)], { stdio: ["ignore", "pipe", "pipe"] })
  let log = ""
  child.stdout!.on("data", (chunk) => (log += chunk))
  child.stderr!.on("data", (chunk) => (log += chunk))
  await waitFor(async () => ((await fetch(`http://localhost:${port}/`).catch(() => null))?.ok ? true : undefined), { what: `lighttable ${args[0]} on ${port}`, timeout: 30000 }).catch((error: Error) => {
    throw new Error(`${error.message}\n${log}`)
  })
  return { child, log: () => log }
}

export const filesUnder = (dir: string): string[] => readdirSync(dir, { withFileTypes: true }).flatMap((entry) => (entry.isDirectory() ? filesUnder(path.join(dir, entry.name)) : [path.join(dir, entry.name)]))

export const VIEWPORTS: Viewport[] = [
  { id: "desktop-light", width: 1440, height: 900, mobile: false, scheme: "light" },
  { id: "desktop-dark", width: 1440, height: 900, mobile: false, scheme: "dark" },
  { id: "mobile-light", width: 390, height: 844, mobile: true, scheme: "light" },
  { id: "mobile-dark", width: 390, height: 844, mobile: true, scheme: "dark" },
]

export const overflow = (page: Tab) => page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)

/**
 * Builds `repo`'s map with --out and `flags`, checks it ships no Agentation and no local path (the repo, this
 * checkout, the home folder, the build's own folder, or any of `local`), serves it with lighttable preview, and runs
 * `use` in Chrome.
 */
export async function inChrome(
  repo: string,
  use: (page: Tab, base: string) => Promise<void>,
  { check = () => {}, flags = [], local = [] }: { check?: (built: string) => void; flags?: string[]; local?: string[] } = {},
) {
  const work = tempDir("map-site")
  const out = path.join(work, "site")
  const built = lighttable(["map", repo, "--out", out, ...flags])
  assert.equal(built.code, 0, built.output)
  check(built.stdout)
  const shipped = filesUnder(out)
  assert.ok(shipped.some((file) => file.endsWith(`${path.sep}index.html`)))
  for (const file of shipped) {
    const text = readFileSync(file, "latin1")
    assert.ok(!/agentation/i.test(text), `${path.relative(out, file)} holds Agentation`)
    for (const name of [repo, ROOT, homedir(), work, ...local]) assert.ok(!text.includes(name), `${path.relative(out, file)} names ${name}`)
  }
  assert.ok(statSync(path.join(out, "index.html")).size > 0)
  const port = await freePort()
  const preview = await serve(["preview", "--out", out], port)
  try {
    await withChrome(async (tab) => {
      await use(tab, `http://localhost:${port}/`)
      const problems = tab.takeProblems()
      assert.deepEqual([...problems.consoleErrors, ...problems.exceptions, ...problems.failedRequests], [])
    })
  } finally {
    await stop(preview.child)
  }
}

/** Runs `use` in a tab of a fresh headless Chrome, and closes it all after. */
export async function withChrome(use: (tab: Tab) => Promise<void>) {
  const profile = path.join(tempDir("map-chrome"), "profile")
  mkdirSync(profile)
  const chrome: ChildProcess = startChrome(profile)
  let cdp: Cdp | null = null
  let tab: Tab | null = null
  try {
    const active = await waitFor(async () => readFileSync(path.join(profile, "DevToolsActivePort"), "utf8").trim().split("\n"), { what: "Chrome's DevTools port" })
    cdp = await Cdp.connect(`ws://127.0.0.1:${active[0]}${active[1]}`)
    tab = await Tab.open(cdp)
    await use(tab)
  } finally {
    try {
      await tab?.close()
    } finally {
      cdp?.close()
      await stop(chrome)
    }
  }
}
