import assert from "node:assert/strict"
import { spawn, type ChildProcess } from "node:child_process"
import { mkdirSync, readdirSync, readFileSync, statSync } from "node:fs"
import { createServer } from "node:net"
import { homedir } from "node:os"
import path from "node:path"
import { test } from "node:test"
import { startChrome } from "../../src/cli/chrome.ts"
import { Cdp, sleep, Tab, waitFor, type Viewport } from "../../src/cli/cdp.ts"
import { parseRepoMap } from "../../src/schema/map.ts"
import { CLI, lighttable, ROOT, run, tempDir, writeRepo } from "../helpers.ts"

/*
  lighttable map as a user runs it: --json on this repo, --out built and
  served with lighttable preview, the live server, and the built map in
  Google Chrome on desktop and phone sizes in both themes. The fixture is a
  small CLI with every structure the checks report: a runtime cycle between
  app and store, a type-only cycle through types, a shared util module in the
  Foundation Bar, an implied reference, an orphan and a pass-through module.
*/

const FIXTURE = {
  "package.json": JSON.stringify({ name: "acme-tool", private: true, bin: { acme: "./src/cli/main.ts" } }),
  "src/cli/main.ts": 'import { run } from "../app/run"\nimport { open } from "../store/db"\nimport { load } from "../plugins/load"\nimport { fmt } from "../format/fmt"\nimport { log } from "../util/log"\nexport function main() {\n  log(fmt(run(open(), load())))\n}\n',
  "src/app/run.ts": 'import { open, type Db } from "../store/db"\nimport type { Config } from "../types/config"\nimport { log } from "../util/log"\nexport function run(db: Db, config?: Config) {\n  log("run")\n  return open() === db ? config : undefined\n}\n',
  "src/app/view.ts": 'import { open } from "../store/db"\nexport const view = () => open()\n',
  "src/app/notify.ts": "export const notify = (message: string) => message\n",
  "src/store/db.ts": 'import { notify } from "../app/notify"\nimport type { Config } from "../types/config"\nimport { log } from "../util/log"\nexport interface Db {\n  config?: Config\n}\nexport function open(): Db {\n  log(notify("open"))\n  return {}\n}\n',
  "src/types/config.ts": 'import type { Db } from "../store/db"\nexport interface Config {\n  db?: Db\n}\n',
  "src/util/log.ts": "export function log(...args: unknown[]) {\n  return args.length\n}\n",
  "src/plugins/load.ts": 'import { fmt } from "../format/fmt"\nexport function load() {\n  return fmt(undefined)\n}\n',
  "src/format/fmt.ts": "export const fmt = (value: unknown) => String(value)\n",
  "src/legacy/old.ts": "export const old = 1\n",
}

function freePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const server = createServer()
    server.on("error", reject)
    server.listen(0, "127.0.0.1", () => {
      const address = server.address()
      server.close(() => resolve(typeof address === "object" && address ? address.port : 0))
    })
  })
}

async function stop(child: ChildProcess | null) {
  if (!child || child.exitCode !== null) return
  const exited = new Promise((resolve) => child.once("exit", resolve))
  child.kill("SIGTERM")
  await Promise.race([exited, sleep(3000)])
  if (child.exitCode === null) child.kill("SIGKILL")
}

/** Starts a lighttable command that serves, and resolves once its URL answers. */
async function serve(args: string[], port: number): Promise<{ child: ChildProcess; log: () => string }> {
  const child = spawn(process.execPath, [CLI, ...args, "--port", String(port)], { stdio: ["ignore", "pipe", "pipe"] })
  let log = ""
  child.stdout!.on("data", (chunk) => (log += chunk))
  child.stderr!.on("data", (chunk) => (log += chunk))
  await waitFor(async () => ((await fetch(`http://localhost:${port}/`).catch(() => null))?.ok ? true : undefined), { what: `lighttable ${args[0]} on ${port}`, timeout: 30000 }).catch((error: Error) => {
    throw new Error(`${error.message}\n${log}`)
  })
  return { child, log: () => log }
}

const filesUnder = (dir: string): string[] => readdirSync(dir, { withFileTypes: true }).flatMap((entry) => (entry.isDirectory() ? filesUnder(path.join(dir, entry.name)) : [path.join(dir, entry.name)]))
const state = (dir: string) => [run("git", ["-C", dir, "--no-optional-locks", "status", "--porcelain"]).stdout, run("git", ["-C", dir, "rev-parse", "HEAD"]).stdout]

test("lighttable map --json prints this repo's map with no local path in it", () => {
  const before = state(ROOT)
  const result = lighttable(["map", ROOT, "--json"])
  assert.equal(result.code, 0, result.stderr)
  assert.equal(result.stderr, "", "--json writes nothing but the JSON")
  const issues: string[] = []
  const map = parseRepoMap(JSON.parse(result.stdout), (issue) => issues.push(issue))
  assert.deepEqual(issues, [])
  assert.ok(map && map.files.some((file) => file.path === "src/map/analyze.ts"), "the map reads its own analyzer")
  assert.ok(map.files.every((file) => !file.path.includes("test/") && !file.path.endsWith(".d.ts")))
  for (const local of [ROOT, homedir()]) assert.ok(!result.stdout.includes(local), `the JSON names ${local}`)
  assert.deepEqual(state(ROOT), before, "mapping a repo leaves its status and HEAD as they were")
})

test("lighttable map serves live with Agentation and writes nothing into the repo", async () => {
  const repo = writeRepo(FIXTURE)
  const before = state(repo)
  const port = await freePort()
  const server = await serve(["map", repo], port)
  try {
    const html = await (await fetch(`http://localhost:${port}/`)).text()
    assert.match(html, /<title>lighttable map<\/title>/)
    assert.match(html, /<script type="module" src="\.\/dev-annotations\.js"><\/script>/, "the live map mounts Agentation")
    assert.match(server.log(), /Mapped [^:]+: 10 files, \d+ lines, 8 modules, 1 runtime cycle in \d+ ms\./)
  } finally {
    await stop(server.child)
  }
  assert.deepEqual(state(repo), before)
  assert.deepEqual(readdirSync(repo).sort(), [".git", "package.json", "src"])
})

const VIEWPORTS: Viewport[] = [
  { id: "desktop-light", width: 1440, height: 900, mobile: false, scheme: "light" },
  { id: "desktop-dark", width: 1440, height: 900, mobile: false, scheme: "dark" },
  { id: "mobile-light", width: 390, height: 844, mobile: true, scheme: "light" },
  { id: "mobile-dark", width: 390, height: 844, mobile: true, scheme: "dark" },
]

test("browser e2e: the built map has no Agentation or local path, and its three views work together", async () => {
  const repo = writeRepo(FIXTURE)
  const work = tempDir("map-site")
  const out = path.join(work, "site")
  const built = lighttable(["map", repo, "--out", out])
  assert.equal(built.code, 0, built.output)
  assert.match(built.stdout, /^Mapped .+: 10 files, \d+ lines, 8 modules, 1 runtime cycle in \d+ ms\.$/m)
  const shipped = filesUnder(out)
  assert.ok(shipped.some((file) => file.endsWith(`${path.sep}index.html`)))
  for (const file of shipped) {
    const text = readFileSync(file, "latin1")
    assert.ok(!/agentation/i.test(text), `${path.relative(out, file)} holds Agentation`)
    for (const local of [repo, ROOT, homedir(), work]) assert.ok(!text.includes(local), `${path.relative(out, file)} names ${local}`)
  }
  assert.ok(statSync(path.join(out, "index.html")).size > 0)

  const port = await freePort()
  const preview = await serve(["preview", "--out", out], port)
  let chrome: ChildProcess | null = null
  let cdp: Cdp | null = null
  let tab: Tab | null = null
  try {
    const profile = path.join(work, "chrome")
    mkdirSync(profile)
    chrome = startChrome(profile)
    const active = await waitFor(async () => readFileSync(path.join(profile, "DevToolsActivePort"), "utf8").trim().split("\n"), { what: "Chrome's DevTools port" })
    cdp = await Cdp.connect(`ws://127.0.0.1:${active[0]}${active[1]}`)
    const page = await Tab.open(cdp)
    tab = page
    const base = `http://localhost:${port}/`
    const text = (selector: string) => page.evaluate((sel: string) => document.querySelector(sel)?.textContent?.replace(/\s+/g, " ").trim() ?? null, selector)
    const dimmed = () => page.evaluate(() => [...document.querySelectorAll<HTMLElement>(".am-node[data-dimmed]")].map((node) => node.dataset.nodeId).sort())
    const overflow = () => page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)

    // Every view, in every size and theme: no error and nothing wider than the screen.
    for (const viewport of VIEWPORTS) {
      await page.configure(viewport)
      for (const view of ["map", "matrix", "checks"]) {
        await page.load(`${base}#/${view}`)
        assert.equal(await overflow(), 0, `${viewport.id} ${view} scrolls sideways`)
        const problems = page.takeProblems()
        assert.deepEqual([...problems.consoleErrors, ...problems.exceptions, ...problems.failedRequests], [], `${viewport.id} ${view}`)
      }
    }

    await page.configure(VIEWPORTS[0]!)
    await page.load(`${base}#/map`)
    // The header counts what the checks prove.
    assert.deepEqual(await page.evaluate(() => [...document.querySelectorAll(".rm-kpis li")].map((item) => item.textContent)), ["10 files", "41 lines", "7 modules + 1 shared", "1 runtime cycle + 1 type-only", "depth 3"])
    assert.deepEqual(await page.evaluate(() => [...document.querySelectorAll<HTMLElement>("[data-foundation-hub]")].map((hub) => hub.dataset.foundationHub)), ["src/util"])
    assert.equal(await page.evaluate(() => document.querySelector("[data-mode-option]")), null, "a snapshot has no Before and After switch")
    assert.equal(await text("[data-implied-toggle]"), "Implied refs1")
    assert.equal(await page.evaluate(() => document.querySelectorAll("path.am-edge[data-type-only]").length > 0), true, "type-only references draw in their own dash")
    assert.deepEqual(await page.evaluate(() => [...document.querySelectorAll("[data-check-strip] [data-check]")].map((item) => item.textContent)), ["1 runtime cycle", "Longest chain 3", "9 of 13 refs drawn"])

    // A group's segment lights its modules; a click keeps them lit and Escape lets go.
    await page.hover('[data-group="src/app"]')
    assert.deepEqual(await dimmed(), ["src/cli", "src/format", "src/legacy", "src/plugins", "src/store", "src/types"])
    assert.deepEqual(await page.evaluate(() => [...document.querySelectorAll(".rm-groups-caption > span, .rm-groups-caption .lt-parts > span")].map((item) => item.textContent)), ["src/app", "10 lines24%1 module", "10 lines", "24%", "1 module"])
    await page.click('[data-group="src/app"]')
    await page.send("Input.dispatchMouseEvent", { type: "mouseMoved", x: 4, y: 880 })
    assert.equal(await page.evaluate(() => document.querySelector('[data-group="src/app"]')?.getAttribute("aria-pressed")), "true")
    assert.equal((await dimmed()).length, 6, "the click keeps the group lit after the pointer leaves")
    await page.key("Escape", "Escape", 27)
    assert.deepEqual(await dimmed(), [])

    // Matrix: the cycle's break edge sits below the diagonal; a hover shows its facts and a click opens them with a way back to the map.
    await page.click('[data-map-tab="matrix"]')
    assert.equal(await page.evaluate(() => location.hash), "#/matrix")
    assert.equal(await page.evaluate(() => document.querySelector<HTMLElement>('[data-matrix-edge="src/store->src/app"]')?.dataset.tone), "cycle")
    assert.equal(await page.evaluate(() => document.querySelector<HTMLElement>('[data-matrix-edge="src/types->src/store"]')?.dataset.tone), "type-back")
    await page.hover('[data-matrix-edge="src/cli->src/app"]')
    assert.equal(await page.evaluate(() => document.querySelector("[data-edge-tip]")?.querySelector(".am-tip-route")?.textContent), "src/clisrc/app")
    assert.equal(await page.evaluate(() => document.querySelectorAll('.dsm-cell[data-cross], .dsm-table th[data-cross]').length > 2), true, "the hover crosses its row and column")
    await page.click('[data-matrix-edge="src/cli->src/app"]')
    assert.deepEqual(
      await page.evaluate(() => {
        const inspector = document.querySelector("[data-matrix] [data-inspector]")!
        return [inspector.querySelector(".am-tip-label")?.textContent, inspector.querySelector(".am-tip-route")?.textContent, [...inspector.querySelectorAll(".am-tip-symbols li")].map((item) => item.textContent), inspector.querySelector(".am-tip-counts")?.textContent]
      }),
      ["imports", "src/clisrc/app", ["run"], "1 symbol1 file"],
    )
    await page.click("[data-show-on-map]")
    assert.equal(await page.evaluate(() => location.hash), "#/map")
    assert.equal(await page.evaluate(() => document.querySelector('[data-architecture-map] [data-inspector] [data-inspector-kind="edge"] .am-inspector-route')?.textContent), "src/cli  src/app")

    // Checks: each finding jumps to the map or matrix with exactly its modules lit.
    await page.click('[data-map-tab="checks"]')
    assert.deepEqual(
      await page.evaluate(() => [...document.querySelectorAll<HTMLElement>("[data-check-section]")].map((section) => `${section.dataset.checkSection} ${section.dataset.state} ${section.querySelector(".ck-count")?.textContent}`)),
      ["runtime-cycles finding 1 found", "type-cycles finding 1 found", "chain info depth 3, 2 hops", "hotspots finding 1 found", "orphans finding 1 found", "redundant finding 1 found", "indirections finding 1 found"],
    )
    assert.deepEqual(await page.evaluate(() => [...document.querySelectorAll("[data-finding=type-cycle] [data-break-edge]")].map((row) => row.getAttribute("data-break-edge"))), ["src/types->src/store"])
    await page.click('[data-check-section="runtime-cycles"] [data-jump="map"]')
    assert.equal(await page.evaluate(() => location.hash), "#/map")
    assert.deepEqual(await dimmed(), ["src/cli", "src/format", "src/legacy", "src/plugins", "src/types"])
    await page.click('[data-map-tab="checks"]')
    await page.click('[data-check-section="orphans"] [data-jump="matrix"]')
    assert.equal(await page.evaluate(() => location.hash), "#/matrix")
    assert.deepEqual(await page.evaluate(() => [...document.querySelectorAll<HTMLElement>(".dsm-table tbody th:not([data-dimmed]) .dsm-name")].map((name) => name.textContent)), ["src/legacy"])
    await page.click('[data-map-tab="checks"]')
    await page.click('[data-check-section="redundant"] [data-jump="map"]')
    assert.equal(await page.evaluate(() => document.querySelector("[data-implied-toggle]")?.getAttribute("aria-pressed")), "true", "a redundant import's jump draws implied references")
    assert.equal(await page.evaluate(() => document.querySelector('[data-architecture-map] [data-inspector] .am-inspector-route')?.textContent), "src/cli  src/format")
    // The header's cycle count opens its check.
    await page.click('[data-kpi="cycles"] button')
    assert.equal(await page.evaluate(() => location.hash), "#/checks")
    const problems = page.takeProblems()
    assert.deepEqual([...problems.consoleErrors, ...problems.exceptions, ...problems.failedRequests], [])
  } finally {
    try {
      await tab?.close()
    } finally {
      cdp?.close()
      await stop(chrome)
      await stop(preview.child)
    }
  }
})
