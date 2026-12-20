import assert from "node:assert/strict"
import type { ChildProcess } from "node:child_process"
import { mkdtempSync, readFileSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import path from "node:path"
import { test } from "node:test"
import { preview } from "vite"
import { startChrome } from "../../src/cli/chrome.ts"
import { Cdp, sleep, Tab, waitFor } from "../../src/cli/cdp.ts"
import { lighttable, ROOT } from "../helpers.ts"

/*
  The PR #57 demo's system map in a real browser: implied references hidden
  and one click away, the shared errors module folded into the Foundation
  Bar, sparkbars, the structure checks, and hover, keyboard and touch
  isolation with an edge's facts in a tip that never leaves the viewport.
*/

async function stopProcess(child: ChildProcess | null) {
  if (!child || child.exitCode !== null) return
  const done = new Promise((resolve) => child.once("exit", resolve))
  child.kill("SIGTERM")
  await Promise.race([done, sleep(2000)])
  if (child.exitCode === null) child.kill("SIGKILL")
}

const faded = (tab: Tab) => tab.evaluate(() => [...document.querySelectorAll<HTMLElement>(".am-node[data-faded]")].map((node) => node.dataset.nodeId).sort())
const implied = (tab: Tab) => tab.evaluate(() => [...document.querySelectorAll("path.am-edge[data-implied]")].map((path) => path.getAttribute("data-route-ends")).sort())
const strip = (tab: Tab) => tab.evaluate(() => [...document.querySelectorAll("[data-check-strip] [data-check]")].map((item) => item.textContent))

test("browser e2e: the system map folds hubs, hides implied references, isolates neighborhoods and explains each edge", async () => {
  const work = mkdtempSync(path.join(tmpdir(), "lighttable-e2e-system-map-"))
  const dist = path.join(work, "dist")
  const built = lighttable(["build", "--dir", path.join(ROOT, "examples", "demo"), "--review", "acme-ledger-pr57", "--out", dist])
  assert.equal(built.code, 0, built.output)

  let server: Awaited<ReturnType<typeof preview>> | null = null
  let browser: ChildProcess | null = null
  let cdp: Cdp | null = null
  let tab: Tab | null = null
  try {
    server = await preview({ configFile: false, root: work, base: "./", logLevel: "error", build: { outDir: dist }, preview: { host: "127.0.0.1", port: 0 } })
    const url = `http://127.0.0.1:${(server.httpServer.address() as { port: number }).port}/#/architecture`
    const profile = path.join(work, "chrome")
    browser = startChrome(profile)
    const activePort = await waitFor(async () => readFileSync(path.join(profile, "DevToolsActivePort"), "utf8").trim().split("\n"), { what: "Chrome DevTools port" })
    cdp = await Cdp.connect(`ws://127.0.0.1:${activePort[0]}${activePort[1]}`)
    const page = await Tab.open(cdp)
    tab = page
    await page.configure({ id: "desktop-light", width: 1440, height: 900, mobile: false, scheme: "light" })
    await page.load(url)

    // 1. Before -> After hides the two unchanged references the head and base both imply, folds Domain Errors, and measures the PR.
    assert.equal(await page.evaluate(() => document.querySelector("[data-implied-toggle]")?.textContent), "Implied refs2")
    assert.deepEqual(await implied(page), [])
    assert.equal(await page.evaluate(() => document.querySelectorAll('path.am-edge:not([data-implied])').length), 12)
    assert.deepEqual(await page.evaluate(() => [...document.querySelectorAll<HTMLElement>("[data-foundation-hub]")].map((hub) => `${hub.dataset.foundationHub} ${hub.getAttribute("aria-label")}`)), [
      "n-errors Domain Errors, used by 4 modules",
    ])
    assert.equal(await page.evaluate(() => document.querySelector('.am-node[data-node-id="n-errors"]')), null, "a folded hub has no box on the map")
    assert.deepEqual(
      await page.evaluate(() => [...document.querySelectorAll<HTMLElement>("[data-hub-dot]")].map((dot) => `${dot.closest<HTMLElement>(".am-node")!.dataset.nodeId} ${dot.dataset.key}`).sort()),
      ["n-app 1", "n-core 1", "n-repos 1", "n-transport 1"],
    )
    assert.deepEqual(await strip(page), ["0 cycles", "Longest chain 9, was 5", "12 of 18 refs drawn"])

    // 2. Each sparkbar is its module's lines of code over the largest module's, Focused Repositories' 280.
    const bars = await page.evaluate(() =>
      Object.fromEntries([...document.querySelectorAll<HTMLElement>("[data-node-mass]")].map((bar) => [bar.closest<HTMLElement>(".am-node")!.dataset.nodeId, [Number(bar.dataset.nodeMass), bar.getBoundingClientRect().width / bar.parentElement!.getBoundingClientRect().width]])),
    )
    assert.equal(Object.keys(bars).length, 8, "every module with a size has a bar; the external clients have none")
    for (const [id, [loc, share]] of Object.entries(bars) as [string, [number, number]][]) assert.ok(Math.abs(share - loc / 280) < 0.02, `${id}: ${loc} lines draws ${share}, not ${loc / 280}`)

    // 3. The toggle draws the implied references, dashed, keyed in the legend.
    await page.click("[data-implied-toggle]")
    assert.deepEqual(await implied(page), ["n-app n-audit", "n-transport n-uow"])
    assert.equal(await page.evaluate(() => getComputedStyle(document.querySelector("path.am-edge[data-implied]")!).strokeDasharray), "2px, 4px")
    assert.match(String(await page.evaluate(() => document.querySelector(".am-key")?.textContent)), /Implied$/)
    assert.deepEqual(await strip(page), ["0 cycles", "Longest chain 9, was 5", "14 of 18 refs drawn"])
    await page.click('[data-mode-option="after"]')
    assert.equal(await page.evaluate(() => document.querySelector("[data-implied-toggle]")?.textContent), "Implied refs4")
    assert.deepEqual(await implied(page), ["n-app n-audit", "n-app n-uow", "n-transport n-core", "n-transport n-uow"])
    await page.click("[data-implied-toggle]")
    await page.click('[data-mode-option="diff"]')

    // 4. Hovering a node fades all but it, its callers and its callees to a tenth, and draws its implied references too.
    await page.hover('.am-node[data-node-id="n-transport"]')
    assert.deepEqual(await faded(page), ["n-clients", "n-events", "n-repos", "n-server"])
    assert.deepEqual(await implied(page), ["n-transport n-uow"])
    await waitFor(async () => (await page.evaluate(() => getComputedStyle(document.querySelector(".am-node[data-faded]")!).opacity)) === "0.1", { what: "the rest of the map faded to a tenth" })
    assert.equal(await page.evaluate(() => document.querySelector('[data-foundation-hub="n-errors"]')!.hasAttribute("data-faded")), false, "transport's foundation hub stays lit")

    // 5. Hovering an edge shows why it exists, its symbols and counts, inside the viewport and clear of both ends.
    await page.hover('[data-edge-id="e57-transport-audit"]')
    const tip = await page.evaluate(() => {
      const el = document.querySelector<HTMLElement>("[data-edge-tip]")!
      const box = el.getBoundingClientRect()
      const ends = ["n-transport", "n-audit"].map((id) => document.querySelector(`.am-node[data-node-id="${id}"]`)!.getBoundingClientRect())
      const covers = ends.some((end) => box.left < end.right && end.left < box.right && box.top < end.bottom && end.top < box.bottom)
      return { text: el.innerText.replace(/\n+/g, "\n"), inside: box.left >= 0 && box.top >= 0 && box.right <= innerWidth && box.bottom <= innerHeight, covers }
    })
    assert.equal(tip.text, "AUDIT_ACTIONS\nHTTP Transport Layer\nAudit Log\nThe account and entry handlers record what they did through the audit log.\nAUDIT_ACTIONS\nauditLog.record\nauditLog.list\n3 symbols\n3 files")
    assert.deepEqual([tip.inside, tip.covers], [true, false])
    assert.deepEqual(await faded(page), ["n-app", "n-clients", "n-core", "n-events", "n-repos", "n-server", "n-uow"])

    // 6. Hovering a Foundation Bar hub lights the four modules that use it.
    await page.evaluate(() => document.querySelector('[data-foundation-hub="n-errors"]')!.scrollIntoView({ block: "center" }))
    await page.hover('[data-foundation-hub="n-errors"]')
    assert.deepEqual(await faded(page), ["n-audit", "n-clients", "n-events", "n-server", "n-uow"])
    assert.equal(await page.evaluate(() => document.querySelector("[data-edge-tip]")), null)

    // 7. Keyboard focus isolates; Escape clears; an implied reference is a button a keyboard reaches, with its tip.
    await page.send("Input.dispatchMouseEvent", { type: "mouseMoved", x: 4, y: 4 })
    await page.evaluate(() => document.querySelector<HTMLElement>('.am-node[data-node-id="n-server"]')!.focus())
    await page.key("Tab", "Tab", 9)
    assert.equal(await page.evaluate(() => document.activeElement?.getAttribute("data-node-id")), "n-app")
    assert.deepEqual(await faded(page), ["n-clients", "n-repos"], "every module App uses, implied or folded, stays lit")
    await page.key("Escape", "Escape", 27)
    assert.deepEqual(await faded(page), [])
    await page.click("[data-implied-toggle]")
    await page.evaluate(() => document.querySelector<HTMLElement>("[data-architecture-map] .lt-canvas")!.focus())
    await page.key("Tab", "Tab", 9)
    assert.equal(await page.evaluate(() => document.activeElement?.getAttribute("data-edge-hit")), "e57-app-audit")
    assert.deepEqual(
      await page.evaluate(() => {
        const hit = document.querySelector('[data-edge-hit="e57-app-audit"]')!
        return [hit.getAttribute("role"), hit.getAttribute("aria-label"), document.getElementById(hit.getAttribute("aria-describedby") ?? "")?.querySelector(".am-tip-via")?.textContent]
      }),
      ["button", "App Composition Root depends on Audit Log, implied via HTTP Transport Layer", "Implied, via HTTP Transport Layer"],
    )
    assert.deepEqual(await faded(page), ["n-clients", "n-core", "n-events", "n-repos", "n-server", "n-uow"], "an implied reference lights the path that implies it")
    await page.key("Enter", "Enter", 13)
    assert.equal(await page.evaluate(() => document.querySelector("[data-inspector-kind]")?.getAttribute("data-inspector-kind")), "edge")
    assert.deepEqual(Object.values(page.takeProblems()).flat(), [])

    // 8. A phone: the first tap isolates instead of opening, the second opens, and a tap on empty map clears.
    await page.configure({ id: "mobile-light", width: 390, height: 844, mobile: true, scheme: "light" })
    await page.load(url)
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true, "the map overflows a phone")
    const tap = async (selector: string) => {
      const point = await page.evaluate((sel: string) => {
        const el = document.querySelector(sel)!
        el.scrollIntoView({ block: "center" })
        const box = el.getBoundingClientRect()
        return { x: box.left + Math.min(box.width / 2, 40), y: box.top + box.height / 2 }
      }, selector)
      await page.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [point] })
      await page.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] })
      await sleep(250)
    }
    await tap('.am-node[data-node-id="n-events"]')
    assert.deepEqual(await faded(page), ["n-audit", "n-clients", "n-core", "n-repos", "n-server", "n-transport"])
    assert.equal(await page.evaluate(() => document.querySelector("[data-inspector]")), null)
    await tap('.am-node[data-node-id="n-events"]')
    assert.equal(await page.evaluate(() => document.querySelector<HTMLElement>(".am-node[data-selected]")?.dataset.nodeId), "n-events")
    await tap('[data-edge-id="e57-transport-audit"]')
    assert.equal(
      await page.evaluate(() => {
        const box = document.querySelector("[data-edge-tip]")!.getBoundingClientRect()
        return box.left >= 0 && box.right <= innerWidth && box.top >= 0 && box.bottom <= innerHeight
      }),
      true,
      "the tip leaves a phone's viewport",
    )
    await tap(".am-band-label")
    assert.deepEqual(await faded(page), [])
    assert.deepEqual(Object.values(page.takeProblems()).flat(), [])
  } finally {
    // The rest of the teardown runs even if the tab fails to close.
    try {
      await tab?.close()
    } finally {
      cdp?.close()
      await stopProcess(browser)
      await server?.close()
      rmSync(work, { recursive: true, force: true, maxRetries: 5 })
    }
  }
})
