import assert from "node:assert/strict"
import type { ChildProcess } from "node:child_process"
import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs"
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
/** Whether the faded cards have settled: opaque, with names a reader can still make out and never takes for lit ones. */
const steppedBack = (tab: Tab) =>
  tab.evaluate(() => {
    const canvas = document.createElement("canvas").getContext("2d", { willReadFrequently: true })!
    const luminance = (color: string) => {
      canvas.clearRect(0, 0, 1, 1)
      canvas.fillStyle = color
      canvas.fillRect(0, 0, 1, 1)
      const [r, g, b, a] = canvas.getImageData(0, 0, 1, 1).data
      const channel = (value: number) => ((value /= 255) <= 0.03928 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4)
      return { value: 0.2126 * channel(r!) + 0.7152 * channel(g!) + 0.0722 * channel(b!), opaque: a === 255 }
    }
    return [...document.querySelectorAll(".am-node[data-faded]")].every((node) => {
      const card = luminance(getComputedStyle(node).backgroundColor)
      const text = luminance(getComputedStyle(node.querySelector(".am-node-label")!).color)
      const [low, high] = [card.value, text.value].sort((a, b) => a - b) as [number, number]
      const ratio = (high + 0.05) / (low + 0.05)
      return getComputedStyle(node).opacity === "1" && card.opaque && ratio >= 2.5 && ratio <= 3.2
    })
  })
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
    cdp = await Cdp.connectToProfile(profile)
    const page = await Tab.open(cdp)
    tab = page
    await page.configure({ id: "desktop-light", width: 1440, height: 900, mobile: false, scheme: "light" })
    await page.load(url)

    // 1. Compare hides the two unchanged references the head and base both imply, folds Domain Errors, and measures the change.
    assert.deepEqual(await page.evaluate(() => [...document.querySelectorAll("[data-mode-option]")].map((item) => item.textContent)), ["Before", "After", "Compare"])
    assert.equal(await page.evaluate(() => document.querySelector("[data-implied-toggle]")?.textContent), "Implied refs2")
    assert.deepEqual(await implied(page), [])
    assert.equal(await page.evaluate(() => document.querySelectorAll('path.am-edge:not([data-implied])').length), 15)
    assert.deepEqual(await page.evaluate(() => [...document.querySelectorAll<HTMLElement>("[data-foundation-hub]")].map((hub) => `${hub.dataset.foundationHub} ${hub.getAttribute("aria-label")}`)), [
      "n-errors Domain Errors, used by 4 modules",
    ])
    assert.equal(await page.evaluate(() => document.querySelector('.am-node[data-node-id="n-errors"]')), null, "a folded hub has no box on the map")
    // Base: clients, server, app, transport, audit, the store facade, core. Head adds the repositories and Domain Errors.
    assert.deepEqual(await strip(page), ["0 cycles", "Longest chain 9, was 7", "15 of 21 refs drawn"])

    // 2. In Compare each bar is the lines the change adds and removes, over the largest change on the map, in two parts; an unchanged module has none, and neither does a view of one version.
    const bars = await page.evaluate(() =>
      [...document.querySelectorAll<HTMLElement>("[data-node-mass]")].map((bar) => {
        const node = bar.closest<HTMLElement>(".am-node")!
        const count = (sel: string) => Number(node.querySelector(sel)!.textContent!.replace(/[^\d]/g, ""))
        const width = (el: Element) => el.getBoundingClientRect().width
        return { id: node.dataset.nodeId, status: node.dataset.status, added: count(".lt-num-add"), removed: count(".lt-num-del"), share: width(bar) / width(bar.parentElement!), split: width(bar.querySelector("[data-side=added]")!) / width(bar) }
      }),
    )
    assert.ok(bars.length > 0 && bars.every((bar) => bar.status !== "unchanged"), JSON.stringify(bars))
    const largest = Math.max(...bars.map((bar) => bar.added + bar.removed))
    for (const { id, added, removed, share, split } of bars) {
      assert.ok(Math.abs(share - (added + removed) / largest) < 0.02, `${id}: ${added + removed} of ${largest} lines draws ${share}`)
      assert.ok(Math.abs(split - added / (added + removed)) < 0.1, `${id}: +${added} -${removed} draws ${split} of its bar as added`)
    }

    // 3. The toggle draws the implied references, dashed, keyed in the legend.
    await page.click("[data-implied-toggle]")
    assert.deepEqual(await implied(page), ["n-app n-audit", "n-transport n-uow"])
    assert.equal(await page.evaluate(() => getComputedStyle(document.querySelector("path.am-edge[data-implied]")!).strokeDasharray), "2px, 4px")
    assert.match(String(await page.evaluate(() => document.querySelector(".am-key")?.textContent)), /Implied$/)
    assert.deepEqual(await strip(page), ["0 cycles", "Longest chain 9, was 7", "17 of 21 refs drawn"])
    await page.click('[data-mode-option="after"]')
    assert.equal(await page.evaluate(() => document.querySelector("[data-implied-toggle]")?.textContent), "Implied refs4")
    assert.deepEqual(await implied(page), ["n-app n-audit", "n-app n-uow", "n-transport n-core", "n-transport n-uow"])
    await page.click("[data-implied-toggle]")
    assert.equal(await page.evaluate(() => document.querySelectorAll("[data-node-mass]").length), 0, "After alone changes nothing, so no module shows a change")
    // Before draws the base's own references: the dispatcher app.js built then, never the worker it builds now.
    await page.click('[data-mode-option="before"]')
    assert.deepEqual(await page.evaluate(() => [...document.querySelectorAll<SVGElement>('path[data-route-ends="n-app n-events"]')].map((path) => path.dataset.edgePath)), ["e57-app-dispatcher"])
    assert.deepEqual(await strip(page), ["0 cycles", "Longest chain 7", "8 of 13 refs drawn"])
    await page.click('[data-mode-option="diff"]')

    // 4. Hovering a node steps all but it, its callers and its callees back, still opaque and still readable, and draws its implied references too.
    await page.hover('.am-node[data-node-id="n-transport"]')
    assert.deepEqual(await faded(page), ["n-clients", "n-events", "n-repos", "n-server"])
    assert.deepEqual(await implied(page), ["n-transport n-uow"])
await waitFor(async () => (await steppedBack(page)) || undefined, { what: "the rest of the map stepped back to words between 2.5 and 3.2 to 1 on an opaque card" })
    assert.equal(await page.evaluate(() => document.querySelector('[data-foundation-hub="n-errors"]')!.hasAttribute("data-faded")), false, "transport's foundation hub stays lit")
    assert.deepEqual(await strip(page), ["0 cycles", "Longest chain 9, was 7", "16 of 21 refs drawn"], "the count follows the lines on screen, the hovered implied one included")

    // 5. Hovering an edge shows why it exists, its symbols and counts, inside the viewport and clear of both ends.
    await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur())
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
    // Escape clears the tip and the isolation though focus is on the page, not the map.
    assert.equal(await page.evaluate(() => document.activeElement === document.body), true)
    await page.key("Escape", "Escape", 27)
    assert.deepEqual([await page.evaluate(() => Boolean(document.querySelector("[data-edge-tip]"))), await faded(page)], [false, []])
    // A drawn edge lights itself alone: the base's dispatcher import, parallel to the worker's, stays faded.
    await page.send("Input.dispatchMouseEvent", { type: "mouseMoved", x: 4, y: 4 })
    await page.hover('[data-edge-id="e57-app-events"]')
    assert.deepEqual(
      await page.evaluate(() => [...document.querySelectorAll<SVGElement>('path[data-route-ends="n-app n-events"]')].map((path) => `${path.dataset.edgePath} ${path.hasAttribute("data-faded") ? "faded" : "lit"}`).sort()),
      ["e57-app-dispatcher faded", "e57-app-events lit"],
    )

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
    await page.click("[data-implied-toggle]")

    // 8. A folded hub keeps its anchor, and its inspector carries every reference into it, with its facts.
    await page.evaluate(() => document.querySelector('[data-foundation-hub="n-errors"]')!.scrollIntoView({ block: "center" }))
    assert.equal(await page.evaluate(() => document.querySelector('[data-foundation-hub="n-errors"]')!.getAttribute("data-lt-anchor")), "system:node:n-errors")
    await page.click('[data-foundation-hub="n-errors"]')
    assert.deepEqual(
      await page.evaluate(() => [...document.querySelectorAll<HTMLElement>("[data-inspector] [data-hub-edge]")].map((item) => `${item.dataset.hubEdge}: ${item.querySelector(".am-refs-node")!.textContent}, ${item.querySelectorAll(".am-tip-symbols li").length} symbols`)),
      ["e57-app-errors: App Composition Root, 1 symbols", "e57-transport-errors: HTTP Transport Layer, 2 symbols", "e57-core-errors: Core Bookkeeping, 1 symbols", "e57-repos-errors: Focused Repositories, 1 symbols"],
    )
    // A reference's revision note comes with it into the hub's inspector.
    assert.equal(
      await page.evaluate(() => document.querySelector('[data-hub-edge="e57-transport-errors"] [data-edge-note="after"]')?.textContent),
      "After The status table moved here from src/http/responseHelpers.js",
    )
    // A selection the next view leaves out closes with the switch: Domain Errors does not exist before the change.
    await page.click('[data-mode-option="before"]')
    assert.deepEqual(await page.evaluate(() => [Boolean(document.querySelector("[data-inspector]")), location.hash]), [false, "#/architecture"])
    await page.click('[data-mode-option="diff"]')

    // 9. A tip a keyboard opened stays open, and inside the viewport, through the scroll the focus causes and a resize.
    await page.evaluate(() => document.querySelector<HTMLElement>('.am-node[data-node-id="n-uow"]')!.focus())
    await page.key("Tab", "Tab", 9)
    assert.equal(await page.evaluate(() => document.activeElement?.getAttribute("data-edge-id")), "e57-clients-server")
    await page.evaluate(() => document.activeElement!.scrollIntoView({ block: "center" }))
    await page.send("Emulation.setDeviceMetricsOverride", { width: 1150, height: 900, deviceScaleFactor: 2, mobile: false })
    await waitFor(
      () => page.evaluate(() => {
        const tip = document.querySelector('[data-edge-tip="e57-clients-server"]')?.getBoundingClientRect()
        return Boolean(tip && tip.left >= 8 && tip.right <= innerWidth - 8 && tip.top >= 0 && tip.bottom <= innerHeight)
      }),
      { what: "the tip inside a narrowed viewport" },
    )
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
    const tapLine = async (edge: string) => {
      const point = await page.evaluate((id: string) => {
        const hit = document.querySelector<SVGPathElement>(`[data-edge-hit="${id}"]`)!
        const at = hit.getPointAtLength(hit.getTotalLength() / 2)
        hit.scrollIntoView({ block: "center" })
        const matrix = hit.getScreenCTM()!
        return { x: at.x * matrix.a + matrix.e, y: at.y * matrix.d + matrix.f }
      }, edge)
      await page.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [point] })
      await page.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] })
      await sleep(250)
    }
    // Every count on a card is whole: nothing sits over it or cuts it.
    assert.deepEqual(
      await page.evaluate(() =>
        [...document.querySelectorAll<HTMLElement>(".am-node-stats")]
          .filter((stats) => {
            const box = stats.getBoundingClientRect()
            const card = stats.closest(".am-node")!.getBoundingClientRect()
            const over = [...document.querySelectorAll("[data-node-details]")].some((button) => {
              const other = button.getBoundingClientRect()
              return other.left < box.right && box.left < other.right && other.top < box.bottom && box.top < other.bottom
            })
            return over || stats.scrollWidth > stats.clientWidth + 1 || box.right > card.right
          })
          .map((stats) => stats.textContent),
      ),
      [],
      "a count on a card is covered or cut",
    )
    await tap('.am-node[data-node-id="n-events"]')
    assert.deepEqual(await faded(page), ["n-audit", "n-clients", "n-core", "n-repos", "n-server", "n-transport"])
    assert.equal(await page.evaluate(() => document.querySelector("[data-inspector]")), null)
    await tap('.am-node[data-node-id="n-events"]')
    assert.equal(await page.evaluate(() => document.querySelector<HTMLElement>(".am-node[data-selected]")?.dataset.nodeId), "n-events")
    // As a list the lines carry no labels; a tap on one names it.
    assert.equal(await page.evaluate(() => document.querySelectorAll("[data-edge-label]").length), 0)
    await tapLine("e57-transport-audit")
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
    // Tab from the map to its first line; the focused tip and its isolation survive the scroll.
    await page.evaluate(() => document.querySelector<HTMLElement>("[data-architecture-map] .lt-canvas")!.focus())
    await page.key("Tab", "Tab", 9)
    await sleep(300)
    assert.deepEqual(
      await page.evaluate(() => {
        const tip = document.querySelector('[data-edge-tip="e57-clients-server"]')?.getBoundingClientRect()
        return [document.activeElement?.getAttribute("data-edge-hit"), Boolean(tip && tip.left >= 0 && tip.right <= innerWidth && tip.top >= 0 && tip.bottom <= innerHeight), document.querySelectorAll(".am-node[data-faded]").length > 0]
      }),
      ["e57-clients-server", true, true],
    )
    // Scrolled out of the viewport, the edge takes its tip with it; scrolled back, the tip returns beside it.
    await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight))
    await waitFor(() => page.evaluate(() => document.querySelector('[data-edge-hit="e57-clients-server"]')!.getBoundingClientRect().bottom < 0 && !document.querySelector("[data-edge-tip]")), { what: "the tip gone with its edge" })
    const describes = () => page.evaluate(() => {
      const id = document.querySelector('[data-edge-hit="e57-clients-server"]')!.getAttribute("aria-describedby")
      return id === null ? null : (document.getElementById(id)?.getAttribute("data-edge-tip") ?? `missing #${id}`)
    })
    assert.equal(await describes(), null, "an edge whose tip waits off screen points at no tooltip")
    await page.evaluate(() => document.querySelector('[data-edge-hit="e57-clients-server"]')!.scrollIntoView({ block: "center" }))
    await waitFor(() => page.evaluate(() => Boolean(document.querySelector('[data-edge-tip="e57-clients-server"]'))), { what: "the tip back with its edge" })
    assert.equal(await describes(), "e57-clients-server")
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

test("browser e2e: a folded hub opens its changes and every reference's data example, long names wrap, tips count what they leave out, and bars scale to the largest change", async () => {
  const work = mkdtempSync(path.join(tmpdir(), "lighttable-e2e-system-map-hub-"))
  const reviews = path.join(work, "reviews")
  const dist = path.join(work, "dist")
  const packet = path.join(reviews, "acme-ledger-pr57")
  cpSync(path.join(ROOT, "examples", "demo", "acme-ledger-pr57"), packet, { recursive: true })
  const data = (name: string) => path.join(packet, "data", name)
  const read = (name: string) => JSON.parse(readFileSync(data(name), "utf8"))
  const write = (name: string, value: unknown) => writeFileSync(data(name), JSON.stringify(value, null, 2) + "\n")
  // Domain Errors opens the diff that adds src/core/errors.js, taken from the fixture's own source.
  const core = read("review-core.json")
  const errors = readFileSync(path.join(ROOT, "examples", "fixture", "commits", "11-pr2-core-extract", "src", "core", "errors.js"), "utf8").trimEnd().split("\n")
  core.hunks.push({ id: "h57-errors-diff", title: "src/core/errors.js as the PR adds it", anchor: `53270279f:src/core/errors.js:1-${errors.length}`, language: "javascript", diff: [`@@ -0,0 +1,${errors.length} @@`, ...errors.map((line) => `+${line}`)].join("\n") })
  write("review-core.json", core)
  const map = read("architecture-diff.json")
  const hub = map.nodes.find((node: { id: string }) => node.id === "n-errors")
  Object.assign(hub, { hunkIds: ["h57-errors-diff"], label: "Domain errors and the HTTP status for every error code" })
  map.edges.find((edge: { id: string }) => edge.id === "e57-repos-errors").specimenId = "duplicate-code"
  map.edges.find((edge: { id: string }) => edge.id === "e57-audit-uow").symbols = Array.from({ length: 35 }, (_, i) => `store.method${i + 1}`)
  map.nodes.push({ id: "n-legacy", label: "Legacy monolith", layer: "storage", status: "removed", loc: 5000, fileCount: 1, additions: 0, deletions: 5000, position: { x: 488, y: 0 } })
  map.edges.push({ id: "e57-legacy-core", source: "n-legacy", target: "n-core", label: "Everything", status: "removed" })
  write("architecture-diff.json", map)
  write("data-specimens.json", { specimens: [{ id: "duplicate-code", title: "A duplicate account code on the wire", scenarios: [{ id: "dup", label: "409", view: { kind: "json", value: { error: { code: "DUPLICATE_ACCOUNT_CODE" } } } }] }] })
  const built = lighttable(["build", "--dir", reviews, "--review", "acme-ledger-pr57", "--out", dist])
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
    cdp = await Cdp.connectToProfile(profile)
    const page = await Tab.open(cdp)
    tab = page
    await page.configure({ id: "desktop-light", width: 1440, height: 900, mobile: false, scheme: "light" })
    await page.load(url)

    // 1. The hub's pill opens what changed, and Back returns focus to it; its Details button opens the inspector.
    const pill = '[data-foundation-hub="n-errors"]'
    assert.match(String(await page.evaluate((sel: string) => document.querySelector(sel)!.getAttribute("aria-label"), pill)), /: open what changed$/)
    await page.click(pill)
    await waitFor(() => page.evaluate(() => Boolean(document.querySelector("[data-node-diff] [data-node-diff-counts]"))), { what: "the hub's changes" })
    assert.equal(await page.evaluate(() => document.querySelector<HTMLElement>("[data-node-diff-counts]")!.dataset.nodeDiffCounts), `1 ${errors.length} 0`)
    await page.click("[data-node-diff-back]")
    await waitFor(() => page.evaluate((sel: string) => document.activeElement === document.querySelector(sel), pill), { what: "focus back on the pill" })

    // 2. Every reference into the hub is in its inspector, and the one with a data example opens it.
    await page.click('[data-node-details="n-errors"]')
    assert.deepEqual(await page.evaluate(() => [...document.querySelectorAll<HTMLElement>("[data-inspector] [data-hub-edge]")].map((item) => item.dataset.hubEdge)), ["e57-app-errors", "e57-transport-errors", "e57-core-errors", "e57-repos-errors"])
    await page.click('[data-edge-specimen="e57-repos-errors"]')
    await waitFor(() => page.evaluate(() => /A duplicate account code on the wire/.test(document.querySelector("[data-evidence-drawer]")?.textContent ?? "")), { what: "the hub reference's data example" })
    await page.key("Escape", "Escape", 27)

    // 3. A tip shows eight symbols and counts the rest, so a long list never makes it taller than a phone.
    await page.send("Input.dispatchMouseEvent", { type: "mouseMoved", x: 4, y: 4 })
    await page.evaluate(() => document.querySelector('[data-edge-id="e57-audit-uow"]')!.scrollIntoView({ block: "center" }))
    await page.hover('[data-edge-id="e57-audit-uow"]')
    assert.deepEqual(
      await page.evaluate(() => {
        const tip = document.querySelector<HTMLElement>('[data-edge-tip="e57-audit-uow"]')!
        const chips = [...tip.querySelectorAll(".am-tip-symbols li")].map((chip) => chip.textContent)
        return [chips.length, chips.at(-1), tip.querySelector(".am-tip-counts")!.textContent, tip.getBoundingClientRect().height < 360]
      }),
      [9, "+27 more", "35 symbols1 file", true],
    )

    // 4. Bars scale to the largest change on the map, so a module that removes 5,000 lines shrinks every other.
    const share = await page.evaluate(() => {
      const bar = document.querySelector('.am-node[data-node-id="n-repos"] [data-node-mass]')!
      return bar.getBoundingClientRect().width / bar.parentElement!.getBoundingClientRect().width
    })
    assert.ok(share < 0.1, `the repositories' change draws ${share} beside one of 5,000 lines`)

    // 5. On a phone, a long hub name wraps inside its pill and the page keeps its width.
    await page.configure({ id: "mobile-light", width: 390, height: 844, mobile: true, scheme: "light" })
    await page.load(url)
    assert.deepEqual(
      await page.evaluate((sel: string) => {
        const box = document.querySelector(sel)!.getBoundingClientRect()
        return [document.documentElement.scrollWidth <= innerWidth, box.right <= innerWidth, box.height > 40]
      }, pill),
      [true, true, true],
    )
    assert.deepEqual(Object.values(page.takeProblems()).flat(), [])
  } finally {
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
