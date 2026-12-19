import assert from "node:assert/strict"
import type { ChildProcess } from "node:child_process"
import { createHash } from "node:crypto"
import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import path from "node:path"
import { test } from "node:test"
import { preview } from "vite"
import { startChrome } from "../../src/cli/chrome.ts"
import { Cdp, sleep, Tab, waitFor } from "../../src/cli/cdp.ts"
import { lighttable, ROOT } from "../helpers.ts"

async function stopProcess(child: ChildProcess | null) {
  if (!child || child.exitCode !== null) return
  const done = new Promise((resolve) => child.once("exit", resolve))
  child.kill("SIGTERM")
  await Promise.race([done, sleep(2000)])
  if (child.exitCode === null) child.kill("SIGKILL")
}

test("browser e2e: the reading flow, model checks, trace and routine drawers, decision citations and structural filters", async () => {
  const work = mkdtempSync(path.join(tmpdir(), "lighttable-e2e-interactive-"))
  const reviews = path.join(work, "reviews")
  const dist = path.join(work, "dist")
  const profile = path.join(work, "chrome")
  cpSync(path.join(ROOT, "examples", "demo", "acme-ledger-pr57"), path.join(reviews, "acme-ledger-pr57"), { recursive: true })
  // One run set up with a long command and one with a short one, so the drawer shows both.
  const LONG_SETUP = "pnpm install --frozen-lockfile --prefer-offline --ignore-scripts && node probes/link-deps.mjs --workspace packages"
  const receiptsPath = path.join(reviews, "acme-ledger-pr57", "data", "receipts.json")
  const receiptsJson = JSON.parse(readFileSync(receiptsPath, "utf8"))
  for (const receipt of receiptsJson.receipts) receipt.setup = { "kept-state-head": LONG_SETUP, "tests-head": "npm ci" }[receipt.id as string]
  // The short run also passed one variable with its value and one by name only.
  receiptsJson.receipts.find((receipt: { id: string }) => receipt.id === "tests-head").env = ["MODE=strict", "INHERITED_KEY"]
  // One run exits 1, as a probe that proves a failure does, so its citations show it before they open.
  receiptsJson.receipts.find((receipt: { id: string }) => receipt.id === "kept-state-head").exitCode = 1
  writeFileSync(receiptsPath, JSON.stringify(receiptsJson, null, 2) + "\n")

  // A visual reads the review through the public hooks.
  const entry = path.join(reviews, "acme-ledger-pr57", "index.tsx")
  writeFileSync(entry, readFileSync(entry, "utf8")
    .replace("import { definePacket }", "import { definePacket, useReview, useOptionalReview }")
    .replace("component: RollbackLab", "component: MeasuredLab") + `
    function ReviewCounts() {
      const review = useReview()
      const optional = useOptionalReview()
      return <span hidden data-counts={review.index.decisions.size + "/" + optional.index.traces.size} />
    }
    function MeasuredLab() {
      return <><ReviewCounts /><RollbackLab /></>
    }
  `)

  const built = lighttable(["build", "--dir", reviews, "--review", "acme-ledger-pr57", "--out", dist])
  assert.equal(built.code, 0, built.output)

  let server: Awaited<ReturnType<typeof preview>> | null = null
  let browser: ChildProcess | null = null
  let cdp: Cdp | null = null
  const tabs: Tab[] = []

  try {
    server = await preview({ configFile: false, root: work, base: "./", logLevel: "error", build: { outDir: dist }, preview: { host: "127.0.0.1", port: 0 } })
    const port = (server.httpServer.address() as { port: number }).port
    const baseUrl = `http://127.0.0.1:${port}/`

    browser = startChrome(profile)
    const activePort = await waitFor(
      async () => readFileSync(path.join(profile, "DevToolsActivePort"), "utf8").trim().split("\n"),
      { what: "Chrome DevTools port" },
    )
    cdp = await Cdp.connect(`ws://127.0.0.1:${activePort[0]}${activePort[1]}`)
    const tab = await Tab.open(cdp)
    tabs.push(tab)
    await tab.configure({ id: "desktop-light", width: 1440, height: 900, mobile: false, scheme: "light" })

    // 1. The rail holds the brief and its contents, then only the pages the reading flow cites; the top bar is calm.
    await tab.load(baseUrl + "#/")
    const rail = await tab.evaluate(() => [...document.querySelectorAll(".lt-rail a.lt-nav-link .lt-nav-label")].map((label) => label.textContent))
    assert.deepEqual(rail, ["Brief", "Architecture"])
    assert.deepEqual(
      await tab.evaluate(() => [...document.querySelectorAll(".lt-rail [data-contents-link]")].map((link) => link.textContent)),
      ["Key concepts", "How it works", "One store object, three repositories behind it", "How a failed transaction undoes its writes", "What moved, and what stayed the same", "Decisions", "Open questions"],
    )
    assert.equal(await tab.evaluate(() => document.querySelector("#prs-title")?.textContent?.trim()), "Key concepts")
    // The top bar holds search, the evidence drawer and the theme: no quiz and no feedback button. The badge counts 4 code hunks, 6 runs and 1 trace excerpt.
    assert.equal(await tab.evaluate(() => document.querySelectorAll("[data-quiz-button], [data-feedback-button]").length), 0)
    assert.equal(await tab.evaluate(() => document.querySelector("[data-evidence-count]")?.textContent?.trim()), "11")
    assert.equal(await tab.evaluate(() => document.querySelector("[data-pr-link]")?.getAttribute("href")), "https://github.com/acme/ledger/pull/57")
    assert.equal(await tab.evaluate(() => document.querySelector("[data-counts]")?.getAttribute("data-counts")), "3/1", "a visual reads decisions and traces through the public hooks")

    // The change brief and its judgment, then the example, primers, walkthrough, decisions and open questions, top to bottom.
    assert.ok(
      await tab.evaluate(() => {
        const order = ["[data-change-brief]", "[data-judgment]", "[data-brief-example]", "[data-primers]", "[data-walkthrough]", "[data-decisions]", "#br-questions"].map((sel) => document.querySelector(sel)!.getBoundingClientRect().top)
        return order.every((top, i) => i === 0 || top > order[i - 1]!)
      }),
      "brief, judgment, example, primers, walkthrough, decisions, open questions",
    )
    assert.match(String(await tab.evaluate(() => document.querySelector("[data-judgment]")?.textContent)), /^Ready for your judgment.*2 judgment calls.*2 open questions/)

    // A model check: a wrong pick says so in a status of its own, then why as its own sentence, then the reveal and its evidence; the right choice is marked.
    await tab.click('[data-model-check="kept-object"] [data-check-choice="zero"]')
    assert.equal(await tab.evaluate(() => document.querySelector('[data-model-check="kept-object"] [data-check-result]')?.getAttribute("data-check-result")), "miss")
    assert.deepEqual(
      await tab.evaluate(() => {
        const answer = document.querySelector('[data-model-check="kept-object"] [data-check-result]')!
        const status = answer.querySelector(".mc-status")
        return { status: status?.textContent, tone: status?.getAttribute("data-tone"), feedback: answer.querySelector(".mc-feedback")?.textContent, first: answer.firstElementChild === status }
      }),
      { status: "Not quite", tone: "bad", feedback: "The rollback swapped in a copy for callers that ask ctx.getState(). This repository never asks again.", first: true },
    )
    // A run that exited 1 says so on every chip that cites it; a passing run's chip carries no tag.
    const exitTags = () =>
      tab.evaluate(() =>
        [...document.querySelectorAll('[data-ref="receipt:kept-state-head"], [data-ref="receipt:rollback-head"]')].map((chip) => `${chip.getAttribute("data-ref")} ${chip.querySelector(".lt-cite-exit")?.textContent ?? "-"}`),
      )
    assert.deepEqual([...new Set(await exitTags())].sort(), ["receipt:kept-state-head exit 1", "receipt:rollback-head -"])
    assert.ok(await tab.evaluate(() => Boolean(document.querySelector('[data-model-check="kept-object"] [data-check-choice="one"][data-answer]'))))
    // Hiding the answer keeps the pick, so the reader can try again; revealing it again brings the marks back.
    const checkState = () =>
      tab.evaluate(() => {
        const card = document.querySelector('[data-model-check="kept-object"]')!
        return {
          answer: Boolean(card.querySelector("[data-check-result]")),
          marks: card.querySelectorAll("[data-mark]").length,
          picked: card.querySelector('[aria-pressed="true"]')?.getAttribute("data-check-choice"),
          toggle: card.querySelector("[data-check-reveal]")?.textContent,
        }
      })
    await tab.click('[data-model-check="kept-object"] [data-check-reveal]')
    assert.deepEqual(await checkState(), { answer: false, marks: 0, picked: "zero", toggle: "Reveal answer" })
    await tab.click('[data-model-check="kept-object"] [data-check-reveal]')
    assert.deepEqual(await checkState(), { answer: true, marks: 2, picked: "zero", toggle: "Hide answer" })
    // Its evidence chip opens the run in the evidence drawer.
    await tab.click('[data-model-check="kept-object"] [data-ref="receipt:kept-state-head"]')
    await waitFor(() => tab.evaluate(() => Boolean(document.querySelector("[data-evidence-drawer] .ev-log"))), { what: "the kept-state run in the evidence drawer" })
    // Its long setup folds under the command, which leads the drawer; opening the fold shows the whole setup.
    const setupFold = () =>
      tab.evaluate(() => {
        const fold = document.querySelector<HTMLDetailsElement>("[data-evidence-drawer] [data-receipt-setup]")
        const command = [...document.querySelectorAll<HTMLElement>("[data-evidence-drawer] .ev-command")].find((pre) => pre.textContent?.startsWith("$ "))
        const setup = fold?.querySelector<HTMLElement>(".ev-command")
        return {
          open: fold?.open,
          summary: fold?.querySelector("summary")?.textContent,
          commandFirst: Boolean(fold && command && command.compareDocumentPosition(fold) & Node.DOCUMENT_POSITION_FOLLOWING),
          setupShown: Boolean(setup?.checkVisibility()),
          setupText: setup?.textContent,
        }
      })
    assert.deepEqual(await setupFold(), { open: false, summary: "Show setup command", commandFirst: true, setupShown: false, setupText: LONG_SETUP })
    await tab.click("[data-evidence-drawer] [data-receipt-setup] summary")
    assert.deepEqual(await setupFold(), { open: true, summary: "Hide setup command", commandFirst: true, setupShown: true, setupText: LONG_SETUP })
    // The probe the run copied in folds under the command by the name the command uses; opening it shows its whole source.
    const probeFold = () =>
      tab.evaluate(() => {
        const fold = document.querySelector<HTMLDetailsElement>('[data-evidence-drawer] [data-probe-source="receipts/probes/kept-state-head-kept-state.mjs"]')
        const source = fold?.querySelector<HTMLElement>(".ev-log")
        return { open: fold?.open, summary: fold?.querySelector("summary")?.textContent, sourceShown: Boolean(source?.checkVisibility()), source: source?.textContent }
      })
    assert.deepEqual(await probeFold(), { open: false, summary: "Show probe sourcekept-state.mjs", sourceShown: false })
    await tab.click('[data-evidence-drawer] [data-probe-source] summary')
    await waitFor(async () => (await probeFold()).source !== undefined, { what: "the kept-state probe source" })
    const probeSource = readFileSync(path.join(reviews, "acme-ledger-pr57", "receipts", "probes", "kept-state-head-kept-state.mjs"), "utf8")
    assert.deepEqual(await probeFold(), { open: true, summary: "Hide probe sourcekept-state.mjs", sourceShown: true, source: probeSource })
    // A short setup and the run's variables stay inline above its command.
    await tab.click('[aria-label="All evidence"]')
    await tab.click('[data-evidence-item="tests-head"]')
    await waitFor(() => tab.evaluate(() => Boolean(document.querySelector('[data-evidence-drawer] [data-receipt-log="tests-head"]'))), { what: "the tests-head run in the evidence drawer" })
    assert.deepEqual(
      await tab.evaluate(() => [...document.querySelectorAll("[data-evidence-drawer] .ev-command")].map((pre) => pre.textContent)),
      ["set up: npm ci", "env: MODE=strict INHERITED_KEY", "$ node --test"],
    )
    await tab.click('[aria-label="Close evidence"]')

    // 2. A trace excerpt opens from a decision's citation, with its source, its digest and the quote marked.
    const traceChip = '[data-decision="flat-store"] [data-ref="trace:flat-store-choice"]'
    const chipTop = () => tab.evaluate((sel: string) => document.querySelector(sel)!.getBoundingClientRect().top, traceChip)
    await tab.evaluate((sel: string) => document.querySelector(sel)!.scrollIntoView({ block: "center" }), traceChip)
    const beforeDock = await chipTop()
    // The window scrolls by whole CSS pixels, so holding the chip in place can leave it up to a pixel from where it was.
    const stayedPut = async (what: string) => {
      const top = await chipTop()
      assert.ok(Math.abs(top - beforeDock) < 1, `the clicked citation stays put while the drawer ${what}: ${beforeDock} became ${top}`)
    }
    await tab.click(traceChip)
    await waitFor(() => tab.evaluate(() => Boolean(document.querySelector("[data-evidence-drawer] [data-trace-evidence] .ev-log mark"))), { what: "the trace excerpt in the drawer" })
    const trace = JSON.parse(readFileSync(path.join(reviews, "acme-ledger-pr57", "data", "traces.json"), "utf8")).traces[0]
    assert.equal(await tab.evaluate(() => document.querySelector("[data-evidence-drawer] [data-trace-evidence] mark")?.textContent), trace.excerpt)
    assert.equal(await tab.evaluate(() => document.querySelector("[data-evidence-drawer] [data-trace-digest]")?.getAttribute("title")), trace.sha256)
    // Docking the drawer narrows the reading column, and the chip the reader clicked stays where it was on screen.
    await stayedPut("docks")
    await tab.evaluate(() => document.querySelector<HTMLElement>('[aria-label="Close evidence"]')!.click())
    await tab.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))))
    await stayedPut("closes")

    // 3. Routine calls fold into one list; a call opens in place, and its code opens in the drawer.
    const routineOpen = () => tab.evaluate(() => [document.querySelector<HTMLDetailsElement>("[data-routine]")!.open, document.querySelector<HTMLDetailsElement>('[data-decision="rollback-holds"]')!.open])
    assert.deepEqual(await routineOpen(), [false, false])
    await tab.click("[data-routine-list]")
    await tab.click('[data-routine-toggle="rollback-holds"]')
    assert.deepEqual(await routineOpen(), [true, true])
    await tab.click('[data-decision="rollback-holds"] [data-ref="hunk:h57-journal-tx"]')
    await waitFor(() => tab.evaluate(() => Boolean(document.querySelector("[data-evidence-drawer] [data-code-viewer] [data-focus]"))), { what: "the cited line in the drawer" })
    await tab.evaluate(() => document.querySelector<HTMLElement>('[aria-label="Close evidence"]')!.click())

    // 4. A primer's citation of a folded routine call opens it and scrolls to it on the brief, with no route change.
    await tab.load(baseUrl + "#/")
    assert.deepEqual(await routineOpen(), [false, false])
    await tab.click('[data-primer="snapshot-rollback"] [data-ref="decision:rollback-holds"]')
    await waitFor(
      () => tab.evaluate(() => {
        const rect = document.querySelector('[data-decision="rollback-holds"]')!.getBoundingClientRect()
        return location.hash === "#/" && rect.height > 0 && rect.top >= 0 && rect.top < innerHeight / 2
      }),
      { what: "the routine call scrolled into view" },
    )
    assert.deepEqual(await routineOpen(), [true, true], "the citation opens the routine list and the call")

    // 5. Structural filter chips in FileTreeDiff filter pure moves out when focusing on Edited.
    await tab.load(baseUrl + "#/architecture/file-tree")
    await tab.click(".ftd-actions button")
    const allLeaves = await tab.evaluate(() => document.querySelectorAll(".ftd-node[data-leaf]").length)
    await tab.click('[data-struct-filter="moved"]')
    const movedLeaves = await tab.evaluate(() => document.querySelectorAll(".ftd-node[data-leaf]").length)
    await tab.click('[data-struct-filter="behavioral"]')
    const behavioralLeaves = await tab.evaluate(() => document.querySelectorAll(".ftd-node[data-leaf]").length)
    assert.equal(allLeaves, 19)
    assert.equal(movedLeaves, 10)
    assert.equal(behavioralLeaves, 18, "pure R100 router.js move is hidden in Focus: Edited")
    assert.deepEqual(tab.takeProblems().exceptions, [])
  } finally {
    // Each tab disposes the browser context it made; the rest of the teardown runs even if a close fails.
    try {
      for (const tab of tabs) await tab.close()
    } finally {
      cdp?.close()
      await stopProcess(browser)
      await server?.close()
      // Chrome's helper processes can still write the profile just after the browser exits; Node retries the removal with backoff.
      rmSync(work, { recursive: true, force: true, maxRetries: 5 })
    }
  }
})

test("browser e2e: a quote deep in a long trace opens in view, docked and in a phone's sheet, fresh and from the cache", async () => {
  const work = mkdtempSync(path.join(tmpdir(), "lighttable-e2e-long-trace-"))
  const reviews = path.join(work, "reviews")
  const dist = path.join(work, "dist")
  const packet = path.join(reviews, "acme-ledger-pr57")
  cpSync(path.join(ROOT, "examples", "demo", "acme-ledger-pr57"), packet, { recursive: true })
  // Sixty lines of the session before the quote put it well past the first screen of the drawer and of the sheet.
  const tracePath = path.join(packet, "traces", "flat-store-choice.md")
  const padded = Array.from({ length: 60 }, (_, i) => `Session line ${i + 1}: reading the store modules.`).join("\n") + "\n" + readFileSync(tracePath, "utf8")
  writeFileSync(tracePath, padded)
  const tracesPath = path.join(packet, "data", "traces.json")
  const traces = JSON.parse(readFileSync(tracesPath, "utf8"))
  traces.traces[0].sha256 = createHash("sha256").update(padded).digest("hex")
  writeFileSync(tracesPath, JSON.stringify(traces, null, 2) + "\n")
  const verified = lighttable(["verify", "--dir", reviews, "--review", "acme-ledger-pr57"])
  assert.equal(verified.code, 0, verified.output)
  const built = lighttable(["build", "--dir", reviews, "--review", "acme-ledger-pr57", "--out", dist])
  assert.equal(built.code, 0, built.output)

  let server: Awaited<ReturnType<typeof preview>> | null = null
  let browser: ChildProcess | null = null
  let cdp: Cdp | null = null
  const tabs: Tab[] = []
  try {
    server = await preview({ configFile: false, root: work, base: "./", logLevel: "error", build: { outDir: dist }, preview: { host: "127.0.0.1", port: 0 } })
    const baseUrl = `http://127.0.0.1:${(server.httpServer.address() as { port: number }).port}/`
    const profile = path.join(work, "chrome")
    browser = startChrome(profile)
    const port = await waitFor(async () => readFileSync(path.join(profile, "DevToolsActivePort"), "utf8").trim().split("\n"), { what: "Chrome DevTools port" })
    cdp = await Cdp.connect(`ws://127.0.0.1:${port[0]}${port[1]}`)
    const chip = '[data-decision="flat-store"] [data-ref="trace:flat-store-choice"]'
    // Where the mark sits: inside the drawer's visible body and the viewport, or the reason it is not.
    const placed = (tab: Tab) =>
      tab.evaluate(() => {
        const mark = document.querySelector("[data-evidence-drawer] [data-trace-evidence] mark")
        const body = document.querySelector("[data-evidence-drawer] .ev-body")
        if (!mark || !body) return "no mark"
        const m = mark.getBoundingClientRect()
        const b = body.getBoundingClientRect()
        const inside = m.top >= b.top - 0.5 && m.bottom <= b.bottom + 0.5 && m.top >= -0.5 && m.bottom <= innerHeight + 0.5
        return inside ? "in view" : `mark ${Math.round(m.top)}..${Math.round(m.bottom)} outside the body ${Math.round(b.top)}..${Math.round(b.bottom)} or the viewport 0..${innerHeight}`
      })
    const open = async (tab: Tab) => {
      await tab.evaluate((sel: string) => document.querySelector(sel)!.scrollIntoView({ block: "center" }), chip)
      await tab.click(chip)
      await waitFor(() => tab.evaluate(() => Boolean(document.querySelector("[data-evidence-drawer] [data-trace-evidence] mark"))), { what: "the marked quote" })
      // The drawer docks or the sheet slides in; the mark settles with it.
      await waitFor(async () => (await placed(tab)) === "in view", { what: "the quote in view", timeout: 3000 }).catch(() => undefined)
      return placed(tab)
    }
    for (const viewport of [
      { id: "desktop-light", width: 1440, height: 900, mobile: false, scheme: "light" },
      { id: "mobile-light", width: 390, height: 844, mobile: true, scheme: "light" },
    ] as const) {
      const tab = await Tab.open(cdp)
      tabs.push(tab)
      await tab.configure(viewport)
      await tab.load(baseUrl + "#/")
      assert.equal(await open(tab), "in view", `${viewport.id}: the quote on line 65 of the trace opens in view`)
      await tab.evaluate(() => document.querySelector<HTMLElement>('[data-evidence-drawer] [aria-label="Close evidence"]')!.click())
      await waitFor(() => tab.evaluate(() => !document.querySelector("[data-evidence-drawer] [data-trace-evidence]")), { what: "the drawer closed" })
      assert.equal(await open(tab), "in view", `${viewport.id}: reopened from the cache, the quote is in view again`)
      assert.deepEqual(tab.takeProblems().exceptions, [])
    }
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
