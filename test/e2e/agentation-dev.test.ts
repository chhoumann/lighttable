import assert from "node:assert/strict"
import { spawn, type ChildProcess } from "node:child_process"
import { cpSync, mkdirSync, readFileSync } from "node:fs"
import { createServer } from "node:net"
import path from "node:path"
import { test } from "node:test"
import { startChrome } from "../../src/cli/chrome.ts"
import { Cdp, sleep, Tab, waitFor } from "../../src/cli/cdp.ts"
import { CLI, FIXTURES, tempDir } from "../helpers.ts"

/*
  lighttable dev mounts Agentation in Google Chrome: the toolbar renders and
  the page logs no error. The build side, that no build holds it, is in
  test/unit/build.test.ts.
*/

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

test("lighttable dev mounts the Agentation toolbar without a console error", async () => {
  const reviews = tempDir("dev-annotations")
  cpSync(path.join(FIXTURES, "acme-billing-pr7"), path.join(reviews, "acme-billing-pr7"), { recursive: true })
  const port = await freePort()
  const dev = spawn(process.execPath, [CLI, "dev", "--dir", reviews, "--review", "acme-billing-pr7", "--port", String(port)], { stdio: ["ignore", "pipe", "pipe"] })
  let log = ""
  dev.stdout.on("data", (chunk) => (log += chunk))
  dev.stderr.on("data", (chunk) => (log += chunk))
  let chrome: ChildProcess | null = null
  let cdp: Cdp | null = null
  const tabs: Tab[] = []
  try {
    const base = `http://localhost:${port}/`
    await waitFor(async () => ((await fetch(base).catch(() => null))?.ok ? true : undefined), { what: "the dev server", timeout: 30000 })
    assert.match(await (await fetch(base)).text(), /<script type="module" src="\.\/dev-annotations\.js"><\/script>/, "dev serves the page with the Agentation module")

    const profile = path.join(reviews, "..", `chrome-${port}`)
    mkdirSync(profile)
    chrome = startChrome(profile)
    const active = await waitFor(async () => readFileSync(path.join(profile, "DevToolsActivePort"), "utf8").trim().split("\n"), { what: "Chrome's DevTools port" })
    cdp = await Cdp.connect(`ws://127.0.0.1:${active[0]}${active[1]}`)
    const tab = await Tab.open(cdp)
    tabs.push(tab)
    await tab.configure({ id: "desktop-light", width: 1440, height: 900, mobile: false, scheme: "light" })
    await tab.load(base)
    // The first visit can optimize a dependency Vite found late and reload once; the toolbar is checked after that settles.
    const toolbar = await waitFor(
      () =>
        tab.evaluate(() => {
          const bar = document.querySelector("agentation-toolbar")?.shadowRoot?.querySelector("[data-feedback-toolbar]")
          const rect = bar?.getBoundingClientRect()
          return rect && rect.width > 0 && rect.height > 0 && document.querySelector(".lt-shell") ? { width: rect.width, height: rect.height } : undefined
        }),
      { what: "the Agentation toolbar", timeout: 30000 },
    )
    assert.ok(toolbar && toolbar.width > 0 && toolbar.height > 0)
    await sleep(500)
    const problems = tab.takeProblems()
    assert.deepEqual([...problems.consoleErrors, ...problems.exceptions], [], "the page logged errors")
    assert.deepEqual(problems.failedRequests, [], "a request failed")
  } catch (error) {
    throw new Error(`${(error as Error).message}\n--- dev log ---\n${log}`)
  } finally {
    // Each tab disposes the browser context it made; the rest of the teardown runs even if a close fails.
    try {
      for (const tab of tabs) await tab.close()
    } finally {
      cdp?.close()
      await stop(chrome)
      await stop(dev)
    }
  }
})
