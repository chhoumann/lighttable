import assert from "node:assert/strict"
import type { ChildProcess } from "node:child_process"
import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { createServer } from "node:http"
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

test("browser e2e: reviewed findings, SHA rollover, 0px line-note shift, feedback edit/delete/endpoint and structural filters", async () => {
  const work = mkdtempSync(path.join(tmpdir(), "lighttable-e2e-interactive-"))
  const reviews = path.join(work, "reviews")
  const dist1 = path.join(work, "dist-sha1")
  const dist2 = path.join(work, "dist-sha2")
  const profile = path.join(work, "chrome")
  cpSync(path.join(ROOT, "examples", "demo", "acme-ledger-pr57"), path.join(reviews, "acme-ledger-pr57"), { recursive: true })
  // One run set up with a long command and one with a short one, so the drawer shows both.
  const LONG_SETUP = "pnpm install --frozen-lockfile --prefer-offline --ignore-scripts && node probes/link-deps.mjs --workspace packages"
  const receiptsPath = path.join(reviews, "acme-ledger-pr57", "data", "receipts.json")
  const receiptsJson = JSON.parse(readFileSync(receiptsPath, "utf8"))
  for (const receipt of receiptsJson.receipts) receipt.setup = { "kept-state-head": LONG_SETUP, "tests-head": "npm ci" }[receipt.id as string]
  writeFileSync(receiptsPath, JSON.stringify(receiptsJson, null, 2) + "\n")

  const walkthroughPath = path.join(reviews, "acme-ledger-pr57", "data", "walkthrough.json")
  writeFileSync(walkthroughPath, readFileSync(walkthroughPath, "utf8").replace("(hunk:h57-uow)", "(hunk:h57-uow#22)"))

  // A plain visual should stay put while a child using the public hooks receives each update.
  const entry = path.join(reviews, "acme-ledger-pr57", "index.tsx")
  writeFileSync(entry, readFileSync(entry, "utf8")
    .replace("import { definePacket }", "import { definePacket, useReview, useOptionalReview }")
    .replace("component: RollbackLab", "component: MeasuredLab") + `
    let renders = 0
    function ReviewCounts() {
      const review = useReview()
      const optional = useOptionalReview()
      return <span hidden data-counts={review.reviewedCount + "/" + optional.notes.length} />
    }
    function MeasuredLab() {
      return <><span hidden data-renders={++renders} /><ReviewCounts /><RollbackLab /></>
    }
  `)

  // Configure feedbackEndpoint via HTTP receiver.
  let postedBody: Record<string, unknown> | null = null
  const receiver = createServer((req, res) => {
    res.setHeader("Access-Control-Allow-Origin", "*")
    res.setHeader("Access-Control-Allow-Headers", "content-type")
    if (req.method === "OPTIONS") {
      res.writeHead(204)
      res.end()
      return
    }
    let body = ""
    req.on("data", (chunk) => (body += chunk))
    req.on("end", () => {
      postedBody = JSON.parse(body)
      res.writeHead(200, { "content-type": "application/json" })
      res.end(JSON.stringify({ ok: true }))
    })
  })
  await new Promise<void>((resolve) => receiver.listen(0, "127.0.0.1", resolve))
  const receiverPort = (receiver.address() as { port: number }).port
  const endpointUrl = `http://127.0.0.1:${receiverPort}/feedback`

  // Build SHA 1 site.
  const b1 = lighttable(["build", "--dir", reviews, "--review", "acme-ledger-pr57", "--out", dist1])
  assert.equal(b1.code, 0, b1.output)

  // Advance head SHA and build SHA 2 site into dist2 (served on the same origin after reload to verify SHA scoping).
  const corePath = path.join(reviews, "acme-ledger-pr57", "data", "review-core.json")
  const coreJson = JSON.parse(readFileSync(corePath, "utf8"))
  coreJson.meta.head = "ffffffffffffffffffffffffffffffffffffffff"
  writeFileSync(corePath, JSON.stringify(coreJson, null, 2) + "\n")
  const b2 = lighttable(["build", "--dir", reviews, "--review", "acme-ledger-pr57", "--out", dist2])
  assert.equal(b2.code, 0, b2.output)

  let server1: Awaited<ReturnType<typeof preview>> | null = null
  let server2: Awaited<ReturnType<typeof preview>> | null = null
  let browser: ChildProcess | null = null
  let cdp: Cdp | null = null

  try {
    server1 = await preview({ configFile: false, root: work, base: "./", logLevel: "error", build: { outDir: dist1 }, preview: { host: "127.0.0.1", port: 0 } })
    const port = (server1.httpServer.address() as { port: number }).port
    const baseUrl = `http://127.0.0.1:${port}/?feedbackEndpoint=${encodeURIComponent(endpointUrl)}`

    browser = startChrome(profile)
    const activePort = await waitFor(
      async () => readFileSync(path.join(profile, "DevToolsActivePort"), "utf8").trim().split("\n"),
      { what: "Chrome DevTools port" },
    )
    cdp = await Cdp.connect(`ws://127.0.0.1:${activePort[0]}${activePort[1]}`)
    const tab = await Tab.open(cdp)
    await tab.configure({ id: "desktop-light", width: 1440, height: 900, mobile: false, scheme: "light" })

    // 1. The rail holds the brief, then only the pages a finding cites.
    await tab.load(baseUrl + "#/")
    const rail = await tab.evaluate(() => [...document.querySelectorAll(".lt-rail a.lt-nav-link .lt-nav-label")].map((label) => label.textContent))
    assert.deepEqual(rail, ["Brief", "Architecture"])
    // The evidence badge counts the drawer's items: 4 code hunks and 6 runs.
    assert.equal(await tab.evaluate(() => document.querySelector("[data-evidence-count]")?.textContent?.trim()), "10")

    // The walkthrough sits between the first screen and the findings, in the packet's order.
    assert.deepEqual(
      await tab.evaluate(() => [...document.querySelectorAll("[data-walkthrough-section]")].map((section) => section.getAttribute("data-walkthrough-section"))),
      ["one-front-desk", "rollback", "moves", "tradeoffs"],
    )
    assert.ok(
      await tab.evaluate(() => {
        const order = ["[data-verdict]", "[data-brief-example]", "[data-walkthrough]", "#br-findings"].map((sel) => document.querySelector(sel)!.getBoundingClientRect().top)
        return order.every((top, i) => i === 0 || top > order[i - 1]!)
      }),
      "verdict, example, walkthrough, findings, top to bottom",
    )

    // A model check: a wrong pick says so, names why, and shows the reveal and its evidence; the right choice is marked.
    await tab.click('[data-model-check="kept-object"] [data-check-choice="zero"]')
    assert.equal(await tab.evaluate(() => document.querySelector('[data-model-check="kept-object"] [data-check-result]')?.getAttribute("data-check-result")), "miss")
    assert.match(String(await tab.evaluate(() => document.querySelector('[data-model-check="kept-object"] .wt-check-verdict')?.textContent)), /^Not quite\. The rollback swapped in a copy/)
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
    // Its evidence link opens the run in the evidence drawer.
    await tab.click('[data-model-check="kept-object"] [data-see="receipt:kept-state-head"]')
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
    assert.ok(
      await tab.evaluate(() => {
        const pre = document.querySelector<HTMLElement>("[data-evidence-drawer] [data-probe-source] .ev-log")!
        return pre.scrollWidth <= pre.clientWidth
      }),
      "the probe source wraps instead of scrolling sideways",
    )
    // A short setup stays inline above its command.
    await tab.click('[aria-label="All evidence"]')
    await tab.click('[data-evidence-item="tests-head"]')
    await waitFor(() => tab.evaluate(() => Boolean(document.querySelector('[data-evidence-drawer] [data-receipt-log="tests-head"]'))), { what: "the tests-head run in the evidence drawer" })
    assert.deepEqual(
      await tab.evaluate(() => [...document.querySelectorAll("[data-evidence-drawer] .ev-command")].map((pre) => pre.textContent)),
      ["set up: npm ci", "$ node --test"],
    )
    assert.equal(await tab.evaluate(() => document.querySelector("[data-evidence-drawer] [data-receipt-setup]")), null)
    await tab.click('[aria-label="Close evidence"]')

    // Docking the drawer narrows the reading column; the finding whose log the reader opened stays where it was on screen, and closing keeps it there.
    await tab.click("[data-checks-toggle]")
    await tab.click('[data-finding-toggle="tests-pass"]')
    const lastLog = "tests-head"
    const fullLog = `[data-finding="tests-pass"] [data-open-receipt="${lastLog}"]`
    const logTop = () => tab.evaluate((sel: string) => Math.round(document.querySelector(sel)!.getBoundingClientRect().top), fullLog)
    await tab.evaluate((sel: string) => document.querySelector(sel)!.scrollIntoView({ block: "center" }), fullLog)
    const beforeDock = await logTop()
    await tab.click(fullLog)
    await waitFor(() => tab.evaluate((id: string) => Boolean(document.querySelector(`[data-evidence-drawer] [data-receipt-log="${id}"]`)), lastLog), { what: "the finding's run in the docked drawer" })
    assert.equal(await logTop(), beforeDock, "the clicked Full log stays put while the drawer docks")
    // The close button is in view, so it is clicked where it is: tab.click would first scroll the page to center it.
    assert.ok(await tab.evaluate(() => {
      const rect = document.querySelector('[aria-label="Close evidence"]')!.getBoundingClientRect()
      return rect.top >= 0 && rect.bottom <= innerHeight
    }), "the docked drawer's close button is in view")
    await tab.evaluate(() => document.querySelector<HTMLElement>('[aria-label="Close evidence"]')!.click())
    await tab.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))))
    assert.equal(await logTop(), beforeDock, "the clicked Full log stays put while the drawer closes")
    await tab.click('[data-finding-toggle="tests-pass"]')
    await tab.click("[data-checks-toggle]")

    // Quiz me: the drawer lists the four pillars, and the prompt it copies holds the Socratic rules.
    await tab.click("[data-quiz-button]")
    await waitFor(() => tab.evaluate(() => Boolean(document.querySelector("[data-quiz-drawer] [data-quiz-prompt]"))), { what: "the quiz drawer" })
    assert.equal(await tab.evaluate(() => document.querySelectorAll("[data-quiz-drawer] [data-quiz-pillar]").length), 4)
    const prompt = String(await tab.evaluate(() => document.querySelector("[data-quiz-drawer] [data-quiz-prompt]")?.textContent))
    assert.match(prompt, /Ask exactly one question at a time/)
    assert.match(prompt, /`resume from:`/)
    assert.match(prompt, /Unverified assumption: \*\*The reversals work still fits on top\*\*/)
    await tab.evaluate(() => {
      Object.defineProperty(navigator, "clipboard", { value: undefined })
    })
    await tab.click("[data-quiz-copy]")
    assert.deepEqual(tab.takeProblems().exceptions, [], "a page without clipboard access can still use the quiz")
    assert.equal(await tab.evaluate(() => document.querySelector("[data-quiz-copy]")?.textContent), "Copy tutor prompt")
    await tab.key("Escape", "Escape", 27)

    // 2. Structural filter chips in FileTreeDiff filter pure moves out when focusing on Edited.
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

    // 3. Mark a finding reviewed on the brief.
    await tab.load(baseUrl + "#/")
    const visualState = () => tab.evaluate(() => ({
      renders: document.querySelector("[data-renders]")?.getAttribute("data-renders"),
      counts: document.querySelector("[data-counts]")?.getAttribute("data-counts"),
    }))
    const beforeMark = await visualState()
    assert.equal(beforeMark.counts, "0/0")
    await tab.click('[data-reviewed-toggle="status-codes-in-core"]')
    assert.deepEqual(await visualState(), { ...beforeMark, counts: "1/0" }, "marking a finding updates public hooks without rerendering the walkthrough visual")
    assert.equal(await tab.evaluate(() => document.querySelector('[data-reviewed-toggle="status-codes-in-core"]')?.getAttribute("aria-pressed")), "true")
    assert.equal(await tab.evaluate(() => document.querySelector("[data-reviewed-count]")?.textContent?.trim()), "1 of 4 findings reviewed")

    // Closing a deep link should clear the route while leaving the reader at the finding.
    await tab.load(baseUrl + "#/finding/rollback-holds")
    await tab.click('[data-finding-toggle="rollback-holds"]')
    await tab.settle()
    assert.ok(await tab.evaluate(() => {
      const row = document.querySelector('[data-finding="rollback-holds"]')
      if (!row || location.hash !== "#/") return false
      const rect = row.getBoundingClientRect()
      return !row.hasAttribute("data-open") && rect.top < innerHeight && rect.bottom > 0
    }), "closing the routed finding keeps the collapsed row in view")

    // 4. Open a finding by its route, follow its code link into the drawer, and measure CodeViewer rows around a line note (0px shift).
    await tab.load(baseUrl + "#/finding/rollback-holds")
    assert.ok(await tab.evaluate(() => Boolean(document.querySelector('[data-finding="rollback-holds"][data-open]'))), "the routed finding opens in place")
    await tab.click('[data-see="hunk:h57-uow"]')
    await waitFor(() => tab.evaluate(() => Boolean(document.querySelector('[data-evidence-drawer] [data-line-pin="22"]'))), { what: "hunk line 22" })
    await tab.settle()
    // Following a second citation in this hunk should move focus without replacing the viewer.
    await tab.evaluate(() => {
      document.querySelector("[data-evidence-drawer] [data-code-viewer]")!.setAttribute("data-original-viewer", "")
      document.querySelector<HTMLElement>('[data-ref="hunk:h57-uow"]')!.click()
    })
    await waitFor(() => tab.evaluate(() => Boolean(document.querySelector('[data-focus] [data-line-pin="22"]'))), { what: "the second citation to focus line 22" })
    assert.ok(await tab.evaluate(() => document.querySelector("[data-evidence-drawer] [data-code-viewer]")?.hasAttribute("data-original-viewer")), "jumping to a line in the same hunk keeps the mounted CodeViewer")
    await tab.settle()
    const rowsBefore = await tab.evaluate(() =>
      [...document.querySelectorAll("[data-evidence-drawer] [data-code-row]")].map((row) => {
        const r = row.getBoundingClientRect()
        const o = row.closest("[data-code-viewer]")!.getBoundingClientRect()
        return { top: r.top - o.top, height: Math.round(r.height * 100) / 100 }
      }),
    )
    await tab.click('[data-evidence-drawer] [data-line-pin="22"]')
    const rowsComposerOpen = await tab.evaluate(() =>
      [...document.querySelectorAll("[data-evidence-drawer] [data-code-row]")].map((row) => {
        const r = row.getBoundingClientRect()
        const o = row.closest("[data-code-viewer]")!.getBoundingClientRect()
        return { top: r.top - o.top, height: Math.round(r.height * 100) / 100 }
      }),
    )
    await tab.click("[data-note-input]")
    await tab.send("Input.insertText", { text: "Initial line 22 note." })
    await sleep(120)
    const beforeSave = await visualState()
    await tab.click("[data-note-save]")
    assert.deepEqual(await visualState(), { ...beforeSave, counts: "1/1" }, "saving a note updates public hooks without rerendering the walkthrough visual")
    const rowsAfterSave = await tab.evaluate(() =>
      [...document.querySelectorAll("[data-evidence-drawer] [data-code-row]")].map((row) => {
        const r = row.getBoundingClientRect()
        const o = row.closest("[data-code-viewer]")!.getBoundingClientRect()
        return { top: r.top - o.top, height: Math.round(r.height * 100) / 100 }
      }),
    )
    const maxShift = Math.max(
      ...rowsBefore.map((b, i) =>
        Math.max(Math.abs((rowsComposerOpen[i]?.top ?? NaN) - b.top), Math.abs((rowsAfterSave[i]?.top ?? NaN) - b.top)),
      ),
    )
    assert.ok(maxShift <= 0.5, `expected 0px shift on line-note pin, got ${maxShift}px`)
    assert.equal(new Set(rowsAfterSave.map((r) => r.height)).size, 1, "all CodeViewer rows keep one uniform height")

    // Reload at same SHA: reviewed mark and note count persist.
    await tab.load(baseUrl + "#/")
    assert.equal(await tab.evaluate(() => document.querySelector("[data-reviewed-count]")?.textContent?.trim()), "1 of 4 findings reviewed")
    assert.equal(await tab.evaluate(() => document.querySelector("[data-feedback-count]")?.textContent?.trim()), "1")

    // 5. Open Review Feedback drawer, edit note, POST to feedbackEndpoint, then delete note.
    await tab.click("[data-feedback-button]")
    // While the drawer slides in, Delete can move under the position measured for Edit.
    await waitFor(() => tab.evaluate(() => {
      const drawer = document.querySelector("[data-feedback-drawer]")
      return Boolean(drawer?.querySelector("[data-feedback-edit]") && drawer.getAnimations().every((animation) => animation.playState === "finished"))
    }), { what: "the feedback drawer to finish opening" })
    await tab.click("[data-feedback-drawer] [data-feedback-edit]")
    await tab.click("[data-feedback-edit-input]")
    await tab.send("Input.insertText", { text: "Discard this." })
    await tab.click('.fbd-edit-actions [data-variant="ghost"]')
    await tab.click("[data-feedback-drawer] [data-feedback-edit]")
    assert.equal(await tab.evaluate(() => document.querySelector<HTMLTextAreaElement>("[data-feedback-edit-input]")!.value), "Initial line 22 note.", "Cancel discards unsaved edits")
    await tab.evaluate(() => {
      const el = document.querySelector<HTMLTextAreaElement>("[data-feedback-edit-input]")!
      el.select()
    })
    await tab.send("Input.insertText", { text: "Updated line 22 note for agent." })
    await sleep(100)
    await tab.click("[data-feedback-edit-save]")
    assert.equal(await tab.evaluate(() => document.querySelector("[data-feedback-post]")?.getAttribute("title")), endpointUrl)
    await tab.click("[data-feedback-post]")
    await waitFor(async () => postedBody !== null, { what: "feedbackEndpoint POST" })
    assert.equal((postedBody as { noteCount?: number } | null)?.noteCount, 1)
    assert.match(String((postedBody as { markdown?: string } | null)?.markdown ?? ""), /Updated line 22 note for agent\./)
    assert.match(String((postedBody as { markdown?: string } | null)?.markdown ?? ""), /src\/storage\/unitOfWork\.js:22/)

    // Keep one note saved in SHA 1 before switching the served build to SHA 2 on the exact same origin/port.
    await server1.close()
    server1 = null
    server2 = await preview({ configFile: false, root: work, base: "./", logLevel: "error", build: { outDir: dist2 }, preview: { host: "127.0.0.1", port, strictPort: true } })
    await tab.load(baseUrl + "#/")
    assert.equal(await tab.evaluate(() => document.querySelector("[data-reviewed-count]")?.textContent?.trim()), "0 of 4 findings reviewed", "new head SHA resets stale reviewed marks")
    assert.equal(await tab.evaluate(() => document.querySelector("[data-feedback-count]")), null, "new head SHA hides stale notes")
  } finally {
    cdp?.close()
    await stopProcess(browser)
    await server1?.close()
    await server2?.close()
    await new Promise<void>((resolve) => receiver.close(() => resolve()))
    rmSync(work, { recursive: true, force: true })
  }
})
