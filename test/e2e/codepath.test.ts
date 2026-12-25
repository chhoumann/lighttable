import assert from "node:assert/strict"
import type { ChildProcess } from "node:child_process"
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import path from "node:path"
import { test } from "node:test"
import { preview } from "vite"
import { startChrome, stopProcess } from "../../src/cli/chrome.ts"
import { Cdp, Tab, waitFor } from "../../src/cli/cdp.ts"
import { CODEPATH_SLUG, makeCodepathPacket } from "../fixtures/make-codepath.ts"
import { CLI, lighttable, qaFailure, runAsync, tempDir } from "../helpers.ts"

/*
  A packet of JSON and files alone, over a tiny pinned git repo: verify
  against git, lighttable qa in all four viewports, then the reader's three
  round trips in a hub build, checked against values worked out by hand from
  the fixture's diffs rather than by the code under test.
*/

/** The states qa drives from the packet's data, each captured in all four viewports. */
const STATES = [
  "codepath-first",
  "codepath-scrub",
  "codepath-last",
  "codepath-back",
  "codepath-video",
  "codepath-payload",
  "code-note-linked",
  "note-session",
  "note-return",
  "system-zoom",
  "system-zoom-changed",
  "diagram-zoom",
  "zoom-back",
  "step-feedback",
  "line-feedback",
  "node-feedback",
  "architecture-node",
]

const BUTTON = "  return `<button data-order=\"${order.id}\">Refund up to ${left / 100}</button>`"

test("a JSON-only codepath packet verifies against git, passes qa, and keeps the reader in place through steps, notes and zooms", async () => {
  const work = tempDir("codepath")
  const { reviews, repo, packet, base, head } = makeCodepathPacket(work)
  assert.equal(existsSync(path.join(packet, "index.tsx")), false, "the packet is its data alone")

  const verified = lighttable(["verify", "--dir", reviews, "--target-repo", repo])
  assert.equal(verified.code, 0, verified.output)
  assert.match(verified.stdout, /^PASS 5 unique anchors resolved across 6 blobs, 5 hunks verbatim$/m)
  assert.match(verified.stdout, /^PASS 3 code notes across 5 hunks with valid anchors$/m)

  // A cold reader meets each codepath as its title and its steps in order, as the player labels them.
  const read = lighttable(["reader-text", "--dir", reviews, "--review", CODEPATH_SLUG])
  assert.equal(read.code, 0, read.output)
  // Each codepath opens at its first step, and the others fold until the reader steps on.
  const codepaths = [...read.stdout.matchAll(/^\[Codepath: ([^\]]+)\]\n([^]*?)(?=^(?:\[(?!Screen|Data|Code|Run)|#))/gm)].map(([, title, body]) => [title, body!.match(/^(?:\d+\. .+|Folded until .+)$/gm)])
  assert.deepEqual(codepaths, [
    ["Refund from the order page", ["1. The order page names what is left", "Folded until the reader steps on:", "2. The customer types an amount", "3. The handler records what is left", "4. The old button is gone"]],
    ["One refund, then its replay", ["1. The first request leaves two thousand cents", "Folded until the reader steps on:", "2. The amount stays under the currency limit", "3. The ledger posts the entry", "4. The replay is refused with what is left"]],
  ])

  const out = path.join(work, "qa")
  const qa = await runAsync(process.execPath, [CLI, "qa", "--dir", reviews, "--review", CODEPATH_SLUG, "--out", out])
  const reportPath = path.join(out, "report.json")
  assert.ok(existsSync(reportPath), qaFailure(qa))
  const report = JSON.parse(readFileSync(reportPath, "utf8"))
  // Keep only the video assertions in CI, without paths, browser logs or packet contents.
  const failures = process.env.LIGHTTABLE_QA_VIDEO_FAILURES
  if (failures && qa.code !== 0) {
    const lines = report.interactions.flatMap(({ id, config, result }: { id: string; config: string; result?: { problems: string[] } }) =>
      id === "codepath-video" ? result?.problems.map((problem) => `${config} ${problem}`) ?? [] : [],
    )
    if (lines.length) {
      mkdirSync(path.dirname(failures), { recursive: true })
      writeFileSync(failures, lines.join("\n") + "\n")
    }
  }
  assert.equal(qa.code, 0, qaFailure(qa))
  for (const id of STATES) {
    const captures = report.interactions.filter((capture: { id: string }) => capture.id === id)
    assert.deepEqual(
      captures.map((capture: { config: string; pass: boolean; problems: string[] }) => [capture.config, capture.pass, capture.problems]),
      ["desktop-light", "desktop-dark", "mobile-light", "mobile-dark"].map((config) => [config, true, []]),
      `state ${id}`,
    )
  }
  for (const key of ["contrastViolations", "overflowFailures", "consoleErrors", "exceptions", "failedRequests", "brokenImages", "codeViewerMaxShiftPx", "selectionsPushOut", "touchTraps"]) {
    assert.equal(report.summary[key], 0, `${key} is ${report.summary[key]}`)
  }
  for (const { config, result } of report.interactions.filter((capture: { id: string }) => capture.id === "architecture-node")) {
    assert.equal(result.selection.selected, "ledger", `${config} selects the hub folded into the Foundation Bar`)
  }
  assert.equal(report.summary.codepathStates, 24)
  assert.equal(report.summary.zoomStates, 16)

  const dist = path.join(work, "dist")
  const built = lighttable(["build", "--dir", reviews, "--out", dist])
  assert.equal(built.code, 0, built.output)
  let server: Awaited<ReturnType<typeof preview>> | null = null
  let browser: ChildProcess | null = null
  let cdp: Cdp | null = null
  const tabs: Tab[] = []
  try {
    server = await preview({ configFile: false, root: work, base: "./", logLevel: "error", build: { outDir: dist }, preview: { host: "127.0.0.1", port: 0 } })
    const hub = `http://127.0.0.1:${(server.httpServer.address() as { port: number }).port}/#/r/${CODEPATH_SLUG}`
    const profile = path.join(work, "chrome")
    browser = startChrome(profile)
    cdp = await Cdp.connectToProfile(profile)
    const desktop = await Tab.open(cdp)
    tabs.push(desktop)
    await desktop.configure({ id: "desktop-light", width: 1440, height: 900, mobile: false, scheme: "light" })

    // 1. The screen codepath: each step's hunk, side and exact lines, the page held still, the panes side by side.
    await desktop.load(hub.replace(/#.*/, "#/"))
    assert.equal(await desktop.evaluate(() => document.querySelector(".hub-card-repo")?.textContent), "acme/refunds")
    await desktop.load(hub)
    const metadata = await desktop.evaluate(() => ({
      repository: document.querySelector(".br-meta > span")?.textContent?.trim(),
      range: document.querySelector(".br-meta .lt-mono")?.textContent,
      link: Boolean(document.querySelector("[data-change-link]")),
      rail: document.querySelector(".lt-rail-repo")?.textContent?.trim(),
    }))
    assert.deepEqual(metadata, { repository: "acme/refunds", range: `${base.slice(0, 9)}..${head.slice(0, 9)}`, link: false, rail: "refunds" })
    const page = '[data-lt-anchor="walkthrough:page:block:0"] [data-codepath]'
    await desktop.evaluate((sel: string) => document.querySelector(sel)!.scrollIntoView({ block: "center" }), page)
    const read = () =>
      desktop.evaluate((sel: string) => {
        const root = document.querySelector(sel)!
        const viewer = root.querySelector<HTMLElement>("[data-code-viewer]")!
        return {
          count: root.querySelector("[data-step-count]")!.textContent,
          hunk: viewer.dataset.hunk,
          side: viewer.dataset.focusSide ?? null,
          rows: [...viewer.querySelectorAll(".cv-row[data-focus] .cv-code")].map((code) => code.textContent),
          columns: getComputedStyle(root.querySelector(".cdp-split")!).gridTemplateColumns.split(" ").length,
          windowY: Math.round(scrollY),
        }
      }, page)
    const first = await read()
    assert.deepEqual({ ...first, windowY: 0 }, {
      count: "1/4",
      hunk: "web-button",
      side: "new",
      rows: ["  const left = order.totalCents - order.refundedCents", '  if (left <= 0) return `<p class="refunded">Fully refunded</p>`', BUTTON],
      columns: 2,
      windowY: 0,
    })
    await desktop.click(`${page} [data-step-next]`)
    const y = (await read()).windowY
    assert.deepEqual(await read(), { count: "2/4", hunk: "refunds-handler", side: "new", rows: ["  const left = order.totalCents - order.refundedCents", "  if (req.body.amount > left) return { status: 422, body: { left } }"], columns: 2, windowY: y })
    // The same hunk, another range: new lines 6 to 10 skip the removed line between them.
    await desktop.click(`${page} [data-step-next]`)
    assert.deepEqual((await read()).rows, [
      "  order.refundedCents += req.body.amount",
      "  store.refunds.push({ orderId: order.id, amount: req.body.amount })",
      "",
      " ",
      "  return { status: 201, body: { left: left - req.body.amount } }",
    ])
    const focused = await desktop.evaluate((sel: string) =>
      [...document.querySelectorAll(`${sel} .cv-row[data-focus]`)].map((row) => ({
        line: row.querySelectorAll(".cv-num")[1]!.textContent,
        height: row.getBoundingClientRect().height,
      })), page)
    assert.deepEqual(focused.map((row) => row.line), ["6", "7", "8", "9", "10"])
    assert.ok(focused.every((row) => row.height > 0 && row.height === focused[0]!.height), "blank lines keep a full code row")
    // The last step marks the removed line of a replacement, on its old side.
    await desktop.click(`${page} [data-step-next]`)
    assert.deepEqual(await read(), { count: "4/4", hunk: "web-button", side: "old", rows: ["  return `<button data-order=\"${order.id}\">Refund</button>`"], columns: 2, windowY: y })

    // Interrupt the command to the 1000 ms marker before Chrome can finish it.
    await desktop.evaluate((sel: string) => {
      document.querySelector(sel)!.addEventListener("seeking", (event) => {
        const video = event.target as HTMLVideoElement
        video.currentTime = 0.5
      }, { capture: true, once: true })
    }, page)
    await desktop.click(`${page} [data-step-previous]`)
    await waitFor(() => desktop.evaluate((sel: string) => {
      const video = document.querySelector<HTMLVideoElement>(`${sel} video`)!
      return !video.seeking && video.currentTime === 0.5 && video.paused && document.querySelector(`${sel} [data-step]`)?.getAttribute("data-step") === "type"
    }, page), { what: "a native seek to 500 ms to supersede the pending 1000 ms step command and select step 2/4" })

    // 2. The system map: a node opens exactly its changes, and Back finds the map as it was, its node focused.
    await desktop.load(hub.replace(/#.*/, `#/r/${CODEPATH_SLUG}/architecture`))
    const crumb = () =>
      desktop.evaluate(() => {
        const detail = document.querySelector("[data-node-diff]")
        return detail && { text: detail.querySelector(".nd-crumb")!.textContent, files: [...detail.querySelectorAll<HTMLElement>("[data-node-diff-file]")].map((file) => file.dataset.nodeDiffFile) }
      })
    for (const [node, expected] of [
      ["handler", { text: "Architecture→Refund handler(2 files, +42/−1)", files: ["server/refunds.js", "server/limits.js"] }],
      ["button", { text: "Architecture→Refund button(1 file, +3/−1)", files: ["web/refund.js"] }],
      // A hub in the Foundation Bar. The packet cites 10 of the module's 11 new lines.
      ["ledger", { text: "Architecture→Ledger(1 file, +10/−0 shown of +11/−0)", files: ["server/ledger.js"] }],
    ] as const) {
      await desktop.click(`[data-architecture-map] [data-node-id="${node}"]`)
      await waitFor(() => desktop.evaluate(() => Boolean(document.querySelector("[data-node-diff]"))), { what: `node ${node}'s changes` })
      assert.deepEqual(await crumb(), expected)
      await desktop.click("[data-node-diff-back]")
      await waitFor(() => desktop.evaluate(() => !document.querySelector("[data-node-diff]")), { what: "the map back" })
      assert.equal(await desktop.evaluate((id: string) => document.activeElement === document.querySelector(`[data-architecture-map] [data-node-id="${id}"]`), node), true, `focus back on node ${node}`)
    }
    // An unchanged node keeps ordinary selection; a mapped node's details sit on its Details button.
    await desktop.click('.am-node[data-node-id="browser"]')
    assert.equal(await desktop.evaluate(() => document.querySelector("[data-inspector-kind]")?.getAttribute("data-inspector-kind")), "node")
    await desktop.click('[data-node-details="ledger"]')
    assert.equal(await desktop.evaluate(() => document.querySelector("[data-foundation-hub][data-selected]")?.getAttribute("data-node-id")), "ledger")

    // 3. A diagram node in nodeHunks zooms; one in nodeLinks still opens its citation.
    await desktop.load(hub)
    const diagram = '[data-diagram="wire-1"]'
    await desktop.evaluate((sel: string) => document.querySelector(sel)!.scrollIntoView({ block: "center" }), diagram)
    await waitFor(() => desktop.evaluate((sel: string) => Boolean(document.querySelector(`${sel} .pele-node[data-id="L"]`)), diagram), { what: "the diagram drawn" })
    await desktop.click(`${diagram} .pele-node[data-id="L"]`)
    await waitFor(() => desktop.evaluate(() => Boolean(document.querySelector("[data-node-diff]"))), { what: "the ledger's changes" })
    assert.deepEqual(await crumb(), { text: "Where a refund goes→Ledger(1 file, +10/−0)", files: ["server/ledger.js"] })
    await desktop.key("Escape", "Escape", 27)
    await waitFor(() => desktop.evaluate(() => !document.querySelector("[data-node-diff]")), { what: "the diagram back" })
    await desktop.click(`${diagram} .pele-node[data-id="B"]`)
    await waitFor(() => desktop.evaluate(() => document.querySelector<HTMLElement>("[data-evidence-drawer] [data-code-viewer]")?.dataset.hunk === "web-button"), { what: "the linked hunk in the drawer" })

    // 4. A note's agent session arrives late and from the cache, and opens with the quote in view each time.
    assert.deepEqual(desktop.takeProblems().exceptions, [])
    // One tab in front at a time: a background tab gets no animation frames, which popovers open on.
    await tabs.pop()!.close()
    const phone = await Tab.open(cdp)
    tabs.push(phone)
    await phone.send("Emulation.setFocusEmulationEnabled", { enabled: true })
    await phone.configure({ id: "mobile-light", width: 390, height: 844, mobile: true, scheme: "light" })
    await phone.send("Fetch.enable", { patterns: [{ urlPattern: "*why-clamp*" }] })
    let delayed = 0
    const off = cdp.on((message) => {
      if (message.sessionId !== phone.sessionId || message.method !== "Fetch.requestPaused") return
      delayed++
      setTimeout(() => void phone.send("Fetch.continueRequest", { requestId: message.params.requestId }).catch(() => undefined), 800)
    })
    await phone.load(hub)
    // Taps land where the dot is once the fonts are in and the layout has settled.
    await phone.evaluate(() => document.fonts.ready.then(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)))))
    const wire = '[data-lt-anchor="walkthrough:wire:block:0"] [data-codepath]'
    assert.equal(await phone.evaluate((sel: string) => getComputedStyle(document.querySelector(`${sel} .cdp-split`)!).gridTemplateColumns.split(" ").length, wire), 1, "a phone stacks the stage over the code")
    const quoteInView = () =>
      phone.evaluate(() => {
        const mark = document.querySelector("[data-evidence-drawer] [data-trace-evidence] mark")?.getBoundingClientRect()
        const body = document.querySelector("[data-evidence-drawer] .ev-body")?.getBoundingClientRect()
        return Boolean(mark && body && mark.top >= body.top - 0.5 && mark.bottom <= Math.min(body.bottom, innerHeight) + 0.5)
      })
    for (const visit of ["late", "cached"]) {
      const dot = `${wire} [data-lt-anchor="note:refunds-handler:new:4"]`
      await phone.click(dot)
      await waitFor(() => phone.evaluate(() => Boolean(document.querySelector("[data-note-trace]"))), { what: `the note's card (${visit})` })
      await phone.click("[data-note-trace]")
      await waitFor(quoteInView, { what: `the ${visit} quote in view` })
      await phone.evaluate(() => document.querySelector<HTMLElement>('[data-evidence-drawer] [aria-label="Close evidence"]')!.click())
      await waitFor(() => phone.evaluate((sel: string) => document.activeElement === document.querySelector(sel), dot), { what: "focus back on the dot" })
      // The sheet slides away before the page takes taps again.
      await waitFor(() => phone.evaluate(() => !document.querySelector("[data-evidence-drawer]")), { what: "the sheet gone" })
    }
    off()
    assert.equal(delayed, 1, "the second opening read the trace from the cache")
    assert.deepEqual(phone.takeProblems().exceptions, [])
  } finally {
    try {
      for (const tab of tabs) await tab.close()
    } finally {
      cdp?.close()
      await stopProcess(browser)
      await server?.close()
      rmSync(work, { recursive: true, force: true, maxRetries: 5 })
    }
  }
})
