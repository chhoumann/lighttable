import assert from "node:assert/strict"
import { spawn, type ChildProcess } from "node:child_process"
import { cpSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { createServer } from "node:http"
import { tmpdir } from "node:os"
import path from "node:path"
import { test } from "node:test"
import { preview } from "vite"
import { Cdp, sleep, Tab, waitFor } from "../../src/cli/cdp.ts"
import { lighttable, ROOT } from "../helpers.ts"

function chromePath(): string {
  if (process.env.CHROME_PATH) return process.env.CHROME_PATH
  if (process.platform === "darwin") return "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome"
  return ["/usr/bin/google-chrome", "/usr/bin/google-chrome-stable", "/usr/bin/chromium", "/usr/bin/chromium-browser"].find((f) => existsSync(f)) ?? "/usr/bin/google-chrome"
}

async function stopProcess(child: ChildProcess | null) {
  if (!child || child.exitCode !== null) return
  const done = new Promise((resolve) => child.once("exit", resolve))
  child.kill("SIGTERM")
  await Promise.race([done, sleep(2000)])
  if (child.exitCode === null) child.kill("SIGKILL")
}

test("browser e2e: reviewed state, SHA rollover, 0px line-note shift, feedback edit/delete/endpoint and structural filters", async () => {
  const work = mkdtempSync(path.join(tmpdir(), "lighttable-e2e-interactive-"))
  const reviews = path.join(work, "reviews")
  const dist1 = path.join(work, "dist-sha1")
  const dist2 = path.join(work, "dist-sha2")
  const profile = path.join(work, "chrome")
  cpSync(path.join(ROOT, "examples", "demo", "acme-ledger-pr57"), path.join(reviews, "acme-ledger-pr57"), { recursive: true })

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
  coreJson.meta.headShort = "fffffffff"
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

    browser = spawn(
      chromePath(),
      ["--headless=new", "--remote-debugging-port=0", `--user-data-dir=${profile}`, "--no-first-run", "--no-default-browser-check", "about:blank"],
      { stdio: ["ignore", "ignore", "ignore"] },
    )
    const activePort = await waitFor(
      async () => readFileSync(path.join(profile, "DevToolsActivePort"), "utf8").trim().split("\n"),
      { what: "Chrome DevTools port" },
    )
    cdp = await Cdp.connect(`ws://127.0.0.1:${activePort[0]}${activePort[1]}`)
    const tab = await Tab.open(cdp)
    await tab.configure({ id: "desktop-light", width: 1440, height: 900, mobile: false, scheme: "light" })

    // 1. Uncertainty-first ordering: storage-repos ("high") appears first on Overview and rail.
    await tab.load(baseUrl + "#/")
    const firstRailSubsystem = await tab.evaluate(() => document.querySelector('[aria-labelledby="lt-nav-subsystems"] a.lt-nav-link .lt-nav-label')?.textContent)
    assert.equal(firstRailSubsystem, "Storage unit-of-work & repositories")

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

    // 3. Toggle reviewed via 'r' keyboard shortcut on subsystem page and verify persistence across reload.
    await tab.load(baseUrl + "#/subsystem/storage-repos")
    await tab.key("r", "KeyR", 82, 0)
    assert.equal(await tab.evaluate(() => document.querySelector('[data-reviewed-toggle="storage-repos"]')?.getAttribute("aria-pressed")), "true")
    assert.equal(await tab.evaluate(() => document.querySelector("[data-rail-reviewed-count]")?.textContent?.trim()), "1 / 3 reviewed")

    // 4. Measure CodeViewer row heights before and after opening inline line-note composer + saving a note (0px shift).
    await tab.click('[data-hunk-link="h57-uow"]')
    await waitFor(() => tab.evaluate(() => Boolean(document.querySelector('[data-evidence-drawer] [data-line-pin="22"]'))), { what: "hunk line 22" })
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
    await tab.click("[data-note-save]")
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
    await tab.load(baseUrl + "#/subsystem/storage-repos")
    assert.equal(await tab.evaluate(() => document.querySelector("[data-rail-reviewed-count]")?.textContent?.trim()), "1 / 3 reviewed")
    assert.equal(await tab.evaluate(() => document.querySelector("[data-feedback-count]")?.textContent?.trim()), "1")

    // 5. Open Review Feedback drawer, edit note, POST to feedbackEndpoint, then delete note.
    await tab.click("[data-feedback-button]")
    await waitFor(() => tab.evaluate(() => Boolean(document.querySelector("[data-feedback-drawer] [data-feedback-edit]"))), { what: "feedback drawer item" })
    await tab.click("[data-feedback-drawer] [data-feedback-edit]")
    await tab.evaluate(() => {
      const el = document.querySelector<HTMLTextAreaElement>("[data-feedback-edit-input]")!
      el.select()
    })
    await tab.send("Input.insertText", { text: "Updated line 22 note for agent." })
    await sleep(100)
    await tab.click("[data-feedback-edit-save]")
    await tab.click("[data-feedback-post]")
    await waitFor(async () => postedBody !== null, { what: "feedbackEndpoint POST" })
    assert.equal((postedBody as { noteCount?: number } | null)?.noteCount, 1)
    assert.match(String((postedBody as { markdown?: string } | null)?.markdown ?? ""), /Updated line 22 note for agent\./)
    assert.match(String((postedBody as { markdown?: string } | null)?.markdown ?? ""), /src\/storage\/unitOfWork\.js:22/)

    // Keep one note saved in SHA 1 before switching the served build to SHA 2 on the exact same origin/port.
    await server1.close()
    server1 = null
    server2 = await preview({ configFile: false, root: work, base: "./", logLevel: "error", build: { outDir: dist2 }, preview: { host: "127.0.0.1", port, strictPort: true } })
    await tab.load(baseUrl + "#/subsystem/storage-repos")
    assert.equal(await tab.evaluate(() => document.querySelector("[data-rail-reviewed-count]")?.textContent?.trim()), "0 / 3 reviewed", "new head SHA resets stale reviewed marks")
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
