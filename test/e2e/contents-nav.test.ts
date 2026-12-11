import assert from "node:assert/strict"
import { spawn, type ChildProcess } from "node:child_process"
import { existsSync, mkdirSync, readFileSync } from "node:fs"
import { createServer } from "node:net"
import path from "node:path"
import { test } from "node:test"
import { Cdp, sleep, Tab, waitFor, type Viewport } from "../../src/cli/cdp.ts"
import { CLI, lighttable, ROOT, tempDir } from "../helpers.ts"

/*
  The brief's contents in the rail, in Google Chrome over a built demo
  review: a link opens the brief at its section from another page and marks
  that section current, and on a phone the menu closes on the section.
*/

const DEMO = path.join(ROOT, "examples", "demo")
const SECTION = "notices"

function chromePath(): string {
  if (process.env.CHROME_PATH) return process.env.CHROME_PATH
  if (process.platform === "darwin") return "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome"
  return ["/usr/bin/google-chrome", "/usr/bin/google-chrome-stable", "/usr/bin/chromium", "/usr/bin/chromium-browser"].find((file) => existsSync(file)) ?? "/usr/bin/google-chrome"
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

/** Where the section's top sits, and which contents link is marked current, once the page stops scrolling. */
async function settledSection(tab: Tab) {
  let last = ""
  const settled = await waitFor(
    async () => {
      const now = await tab.evaluate((id: string) => {
        const top = document.getElementById(`wt-${id}`)?.getBoundingClientRect().top ?? null
        const current = document.querySelector('[data-contents-link][aria-current="location"]')?.getAttribute("data-contents-link") ?? null
        return JSON.stringify({ hash: location.hash, top: top === null ? null : Math.round(top), current, sheet: Boolean(document.querySelector(".lt-nav-sheet")) })
      }, SECTION)
      const still = now === last
      last = now
      return still ? (JSON.parse(now) as { hash: string; top: number | null; current: string | null; sheet: boolean }) : undefined
    },
    { what: "the scroll to settle", interval: 250 },
  )
  return settled!
}

test("a contents link in the rail opens the brief at its section from another page, and on a phone closes the menu there", async () => {
  const out = tempDir("contents-nav")
  const built = lighttable(["build", "--dir", DEMO, "--review", "acme-ledger-pr42", "--out", out])
  assert.equal(built.code, 0, built.output)
  const port = await freePort()
  const server: ChildProcess = spawn(process.execPath, [CLI, "preview", "--dir", DEMO, "--out", out, "--port", String(port)], { stdio: "ignore" })
  const base = `http://localhost:${port}/`
  const profile = path.join(out, "..", `${path.basename(out)}-chrome`)
  mkdirSync(profile)
  const chrome: ChildProcess = spawn(chromePath(), ["--headless=new", "--remote-debugging-port=0", `--user-data-dir=${profile}`, "--no-first-run", "--hide-scrollbars", "about:blank"], { stdio: "ignore" })
  let cdp: Cdp | null = null
  try {
    await waitFor(async () => ((await fetch(base).catch(() => null))?.ok ? true : undefined), { what: "lighttable preview" })
    const active = await waitFor(async () => readFileSync(path.join(profile, "DevToolsActivePort"), "utf8").trim().split("\n"), { what: "Chrome's DevTools port" })
    cdp = await Cdp.connect(`ws://127.0.0.1:${active[0]}${active[1]}`)

    const desktop: Viewport = { id: "desktop-light", width: 1440, height: 900, mobile: false, scheme: "light" }
    const tab = await Tab.open(cdp)
    await tab.configure(desktop)
    await tab.load(`${base}#/architecture`)
    assert.equal(await tab.evaluate(() => document.querySelectorAll("[data-contents-link]").length), 6, "five sections and the findings list under Brief")
    await tab.click(`.lt-rail [data-contents-link="${SECTION}"]`)
    const landed = await settledSection(tab)
    assert.equal(landed.hash, "#/", "the link opened the brief")
    assert.ok(landed.top !== null && landed.top >= 56 && landed.top <= 120, `the section's top sits under the top bar, at ${landed.top}px`)
    assert.equal(landed.current, SECTION, "the rail marks the section in view")
    // Scrolling back to the first screen clears the mark.
    await tab.evaluate(() => window.scrollTo(0, 0))
    await sleep(300)
    assert.equal(await tab.evaluate(() => document.querySelector('[data-contents-link][aria-current="location"]')), null)

    const phone: Viewport = { id: "mobile-light", width: 390, height: 844, mobile: true, scheme: "light" }
    const mobile = await Tab.open(cdp)
    await mobile.configure(phone)
    await mobile.load(base)
    await mobile.click(".lt-menu-button")
    await mobile.click(`.lt-nav-sheet [data-contents-link="${SECTION}"]`)
    const tapped = await settledSection(mobile)
    assert.equal(tapped.sheet, false, "the menu closed")
    assert.ok(tapped.top !== null && tapped.top >= 56 && tapped.top <= 120, `the section's top sits under the top bar, at ${tapped.top}px`)

    for (const page of [tab, mobile]) {
      const problems = page.takeProblems()
      assert.deepEqual([...problems.consoleErrors, ...problems.exceptions, ...problems.failedRequests], [])
    }
  } finally {
    cdp?.close()
    chrome.kill("SIGKILL")
    server.kill("SIGKILL")
  }
})
