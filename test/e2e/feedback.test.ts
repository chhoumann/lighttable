import assert from "node:assert/strict"
import type { ChildProcess } from "node:child_process"
import { cpSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import path from "node:path"
import { test } from "node:test"
import { preview } from "vite"
import { toStashFeedbackBatch } from "../../src/feedback.ts"
import { startChrome } from "../../src/cli/chrome.ts"
import { Cdp, sleep, Tab, waitFor } from "../../src/cli/cdp.ts"
import type { FeedbackBundle } from "../../src/types/feedback.ts"
import { CODEPATH_SLUG, makeCodepathPacket } from "../fixtures/make-codepath.ts"
import { FIXTURES, lighttable } from "../helpers.ts"

async function stopProcess(child: ChildProcess | null) {
  if (!child || child.exitCode !== null) return
  const done = new Promise((resolve) => child.once("exit", resolve))
  child.kill("SIGTERM")
  await Promise.race([done, sleep(2000)])
  if (child.exitCode === null) child.kill("SIGKILL")
}

const CTRL = 2

/** Selects the first `length` characters of an anchored element's first text, as a reader's drag would. */
function selectIn(tab: Tab, anchor: string, length: number) {
  return tab.evaluate(
    (name: string, count: number) => {
      const el = document.querySelector(`[data-lt-anchor="${name}"]`)!
      el.scrollIntoView({ block: "center" })
      const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT, { acceptNode: (node) => (node.textContent!.trim().length >= count ? NodeFilter.FILTER_ACCEPT : NodeFilter.FILTER_SKIP) })
      const text = walker.nextNode()!
      document.getSelection()!.setBaseAndExtent(text, 0, text, count)
      return text.textContent!.slice(0, count)
    },
    anchor,
    length,
  )
}

const shown = (tab: Tab, selector: string) => tab.evaluate((sel: string) => Boolean(document.querySelector(sel)?.checkVisibility({ visibilityProperty: true })), selector)
const text = (tab: Tab, selector: string) => tab.evaluate((sel: string) => document.querySelector(sel)?.textContent?.replace(/\s+/g, " ").trim() ?? null, selector)
/** The words of each child of an element, as a reader sees them side by side. */
const parts = (tab: Tab, selector: string) => tab.evaluate((sel: string) => [...(document.querySelector(sel)?.children ?? [])].map((child) => child.textContent!.trim()).filter(Boolean), selector)
const counts = (tab: Tab) => parts(tab, "[data-feedback-counts]")
const chip = (tab: Tab) => parts(tab, "[data-anchor-popover] [data-provenance]")

test("browser e2e: anchors, option picks, pinned notes, the draft dock, the honest export, and a host transport", async () => {
  const work = mkdtempSync(path.join(tmpdir(), "lighttable-e2e-feedback-"))
  const reviews = path.join(work, "reviews")
  const dist = path.join(work, "dist")
  const downloads = path.join(work, "downloads")
  mkdirSync(downloads)
  cpSync(path.join(FIXTURES, "acme-shop-pr42"), path.join(reviews, "acme-shop-pr42"), { recursive: true })
  const built = lighttable(["build", "--dir", reviews, "--review", "acme-shop-pr42", "--out", dist])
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
    const tab = await Tab.open(cdp)
    tabs.push(tab)
    // The export is a download: let this run's land in the test's own folder, to compare with the receipt.
    await cdp.send("Browser.setDownloadBehavior", { behavior: "allow", downloadPath: downloads, browserContextId: tab.browserContextId })
    await tab.configure({ id: "desktop-light", width: 1440, height: 900, mobile: false, scheme: "light" })
    await tab.load(baseUrl + "#/")
    await waitFor(() => tab.evaluate(() => Boolean(document.querySelector('[data-lt-anchor="diagram:one-refund-1:node:O"]'))), { what: "the diagram's anchored nodes" })

    // 1. The anchor contract: every name in the selector-safe alphabet, one element per name outside media, a node's id and line.
    const anchors = await tab.evaluate(() => [...document.querySelectorAll("[data-lt-anchor]")].map((el) => el.getAttribute("data-lt-anchor")!))
    assert.deepEqual(anchors.filter((name) => !/^[a-zA-Z0-9._:-]+$/.test(name)), [])
    const repeated = anchors.filter((name, i) => !name.startsWith("media:") && anchors.indexOf(name) !== i)
    assert.deepEqual(repeated, [], "a non-media anchor names one element")
    for (const name of ["brief:touches", "brief:before", "brief:after", "brief:judgment", "decision:one-refund-wins", "decision:one-refund-wins:option:row-lock", "decision:one-refund-wins:option:no-lock", "decision:retry-same-id", "walkthrough:one-refund:block:0", "walkthrough:stored-data:block:2", "media:j1-01", "media:j1-03", "media:refund-recording.webm"]) {
      assert.ok(anchors.includes(name), `no element carries data-lt-anchor="${name}"`)
    }
    for (const kind of ["primer", "question"]) assert.ok(anchors.some((name) => name.startsWith(`${kind}:`)), `no ${kind} anchor`)
    assert.deepEqual(
      await tab.evaluate(() => {
        const node = document.querySelector('[data-lt-anchor="diagram:one-refund-1:node:O"]')!
        return [node.getAttribute("data-lt-node-id"), node.getAttribute("data-lt-line")]
      }),
      ["O", "3"],
    )

    // 2. At rest: no dock, and the judgment offers the call that waits.
    assert.equal(await tab.evaluate(() => document.querySelector("[data-feedback-dock]")), null)
    assert.equal(await text(tab, "[data-decide]"), "Decide this call")

    // 3. Options: side by side, recommended marked, a muted looping recording, a flattened specimen, trade-offs folded, no empty note.
    await tab.click("[data-decide]")
    const group = '[data-decision-options="one-refund-wins"]'
    // The jump scrolls smoothly; a click before it ends would land where the options were.
    let last: number | null = null
    await waitFor(
      async () => {
        const top = await tab.evaluate((sel: string) => Math.round(document.querySelector(sel)!.getBoundingClientRect().top), group)
        const still = top === last && top >= 0 && top < 900
        last = top
        return still
      },
      { what: "the options scrolled into view and at rest", interval: 250 },
    )
    assert.equal(await text(tab, `${group} [data-option="row-lock"] .dco-pill`), "Recommended")
    assert.deepEqual(
      await tab.evaluate((sel: string) => {
        const video = document.querySelector<HTMLVideoElement>(`${sel} [data-option="row-lock"] video`)!
        return [video.muted, video.loop, video.hasAttribute("playsinline")]
      }, group),
      [true, true, true],
    )
    assert.ok(await tab.evaluate((sel: string) => Boolean(document.querySelector(`${sel} [data-option="row-lock"] .ds`)) && !document.querySelector(`${sel} [data-option="row-lock"] .ds-head`), group), "the specimen sits flat in the option")
    assert.equal(await tab.evaluate((sel: string) => document.querySelectorAll(`${sel} details[open]`).length, group), 0)
    // Side by side, the cards share one bottom edge, with each card's trade-offs at its foot.
    assert.equal(await tab.evaluate((sel: string) => new Set([...document.querySelectorAll(`${sel} .dco`)].map((card) => Math.round(card.getBoundingClientRect().bottom))).size, group), 1)
    // The specimen's columns run past the narrow card: the frame fades its right edge until the table is scrolled to the end.
    const fade = `${group} [data-option="row-lock"] .ds-table-frame`
    assert.equal(await tab.evaluate((sel: string) => document.querySelector(sel)!.hasAttribute("data-more-right"), fade), true)
    await tab.evaluate((sel: string) => {
      const wrap = document.querySelector(`${sel} .ds-table-wrap`)!
      wrap.scrollLeft = wrap.scrollWidth
    }, fade)
    await waitFor(() => tab.evaluate((sel: string) => !document.querySelector(sel)!.hasAttribute("data-more-right"), fade), { what: "the fade to clear at the table's end" })
    assert.equal(await tab.evaluate((sel: string) => document.querySelectorAll(`${sel} textarea`).length, group), 0, "no note field before a pick")

    // 4. A pick drafts at once; 2 and the arrows switch it, N writes its note, and only the picked option has a field.
    await tab.click(`${group} [data-option-pick="row-lock"]`)
    const picked = () => tab.evaluate((sel: string) => document.querySelector(`${sel} [aria-checked="true"]`)?.getAttribute("data-option-pick") ?? null, group)
    assert.equal(await picked(), "row-lock")
    assert.deepEqual(await counts(tab), ["1 of 1 decided"])
    assert.equal(await tab.evaluate(() => document.querySelector("[data-decide]")), null, "the judgment stops asking once a draft exists")
    await tab.key("2", "Digit2", 50)
    assert.equal(await picked(), "no-lock")
    await tab.key("ArrowLeft", "ArrowLeft", 37)
    assert.equal(await picked(), "row-lock")
    await tab.key("n", "KeyN", 78)
    assert.ok(await tab.evaluate((sel: string) => document.activeElement === document.querySelector(`${sel} [data-option="row-lock"] [data-option-note]`), group), "N focuses the picked option's note")
    await tab.send("Input.insertText", { text: "Keep the lock." })
    assert.equal(await tab.evaluate((sel: string) => document.querySelectorAll(`${sel} textarea`).length, group), 1)

    // 5. A text claim: the pill, then a note added to the draft, which pins 1 on the paragraph.
    const quoted = await selectIn(tab, "walkthrough:one-refund:block:0", 18)
    await waitFor(() => shown(tab, "[data-anchor-pill]"), { what: "the Ask and Note pill" })
    await tab.click("[data-pill-note]")
    await waitFor(() => tab.evaluate(() => document.activeElement?.matches("[data-anchor-field]") ?? false), { what: "the note field" })
    assert.deepEqual(await chip(tab), [quoted.trim()])
    await tab.send("Input.insertText", { text: "Say which lock this is." })
    await tab.key("Enter", "Enter", 13, CTRL)
    await waitFor(() => tab.evaluate(() => !document.querySelector("[data-anchor-popover]")), { what: "the popover to close" })
    assert.equal(await text(tab, '[data-pin="1"]'), "1")
    assert.deepEqual(await counts(tab), ["1 of 1 decided", "1 note"])

    // 6. A linked node keeps its citation on a plain click; Alt-click offers the pill instead, and Escape gives focus back.
    const nodeS = '[data-lt-anchor="diagram:one-refund-1:node:S"]'
    await tab.evaluate((sel: string) => document.querySelector(sel)!.dispatchEvent(new MouseEvent("click", { bubbles: true, altKey: true })), nodeS)
    await waitFor(() => shown(tab, "[data-anchor-pill]"), { what: "the pill on an Alt-clicked node" })
    assert.equal(await tab.evaluate(() => document.querySelector("[data-evidence-drawer] [data-code-viewer]")), null, "Alt-click opens no citation")
    await tab.click("[data-pill-ask]")
    await waitFor(() => tab.evaluate(() => document.activeElement?.matches("[data-anchor-field]") ?? false), { what: "the question field" })
    assert.deepEqual(await chip(tab), ["S", "L2"])
    await tab.send("Input.insertText", { text: "Does the lock cover the provider call?" })
    await tab.click("[data-anchor-submit]")
    // No agent answers a static build: the question leaves as a bundle of one, exported, never claimed delivered.
    await waitFor(() => tab.evaluate(() => Boolean(document.querySelector("[data-ask-result]"))), { what: "the question's outcome" })
    assert.equal(await tab.evaluate(() => document.querySelector("[data-ask-result]")!.getAttribute("data-ask-result")), "exported")
    await tab.key("Escape", "Escape", 27)
    assert.equal(await tab.evaluate((sel: string) => document.activeElement === document.querySelector(sel), nodeS), true, "Escape returns focus to the node")
    await tab.evaluate((sel: string) => document.querySelector(sel)!.dispatchEvent(new MouseEvent("click", { bubbles: true })), nodeS)
    await waitFor(() => tab.evaluate(() => Boolean(document.querySelector("[data-evidence-drawer] [data-code-viewer]"))), { what: "the node's citation in the drawer" })
    await tab.evaluate(() => document.querySelector<HTMLElement>('[aria-label="Close evidence"]')!.click())

    // 7. A region dragged on the after screenshot, and a moment of the recording, each pinned.
    await tab.click('[data-annotate-media="media:j1-03"]')
    const box = await tab.evaluate(() => {
      const el = document.querySelector("[data-region-capture]")!
      el.scrollIntoView({ block: "center" })
      const rect = el.getBoundingClientRect()
      return { x: rect.left, y: rect.top, w: rect.width, h: rect.height }
    })
    const at = (fx: number, fy: number) => ({ x: box.x + fx * box.w, y: box.y + fy * box.h })
    await tab.send("Input.dispatchMouseEvent", { type: "mouseMoved", ...at(0.2, 0.3) })
    await tab.send("Input.dispatchMouseEvent", { type: "mousePressed", ...at(0.2, 0.3), button: "left", buttons: 1, clickCount: 1 })
    for (const step of [0.25, 0.5, 0.75, 1]) await tab.send("Input.dispatchMouseEvent", { type: "mouseMoved", ...at(0.2 + 0.4 * step, 0.3 + 0.3 * step), button: "left", buttons: 1 })
    await tab.send("Input.dispatchMouseEvent", { type: "mouseReleased", ...at(0.6, 0.6), button: "left", buttons: 0, clickCount: 1 })
    await waitFor(() => shown(tab, "[data-anchor-pill]"), { what: "the pill on a dragged region" })
    await tab.click("[data-pill-note]")
    await waitFor(() => tab.evaluate(() => document.activeElement?.matches("[data-anchor-field]") ?? false), { what: "the region's note field" })
    assert.deepEqual(await chip(tab), ["Region 2"])
    await tab.send("Input.insertText", { text: "The new total is hard to spot." })
    await tab.click("[data-anchor-submit]")
    await waitFor(() => tab.evaluate(() => Boolean(document.querySelector('[data-pin="2"]'))), { what: "pin 2" })
    assert.equal(await tab.evaluate(() => document.querySelectorAll(".ap-region").length), 1)

    await tab.click('[data-annotate-media="media:refund-recording.webm"]')
    await waitFor(() => shown(tab, "[data-anchor-pill]"), { what: "the pill on a recording's moment" })
    await tab.click("[data-pill-note]")
    await waitFor(() => tab.evaluate(() => document.activeElement?.matches("[data-anchor-field]") ?? false), { what: "the moment's note field" })
    assert.deepEqual(await chip(tab), ["0:00"])
    await tab.send("Input.insertText", { text: "Show the dialog closing too." })
    await tab.click("[data-anchor-submit]")
    await waitFor(() => tab.evaluate(() => Boolean(document.querySelector('[data-pin="3"]'))), { what: "pin 3" })
    assert.deepEqual(await counts(tab), ["1 of 1 decided", "3 notes"])

    // 8. Ctrl+Enter opens the tray; a removed note renumbers the pins; Escape closes it and gives focus back.
    await tab.key("Enter", "Enter", 13, CTRL)
    await waitFor(() => tab.evaluate(() => Boolean(document.querySelector("[data-feedback-tray][data-open]"))), { what: "the tray" })
    assert.equal(await tab.evaluate(() => document.querySelectorAll("[data-feedback-tray] [data-draft-item]").length), 4)
    await tab.evaluate(() => document.querySelectorAll<HTMLElement>('[data-draft-item="annotation"] [data-draft-remove]')[0]!.click())
    await waitFor(() => tab.evaluate(() => document.querySelectorAll("[data-feedback-tray] [data-draft-item]").length === 3), { what: "the note removed" })
    assert.equal(await tab.evaluate(() => document.querySelectorAll("[data-pin]").length), 2)
    await tab.key("Escape", "Escape", 27)
    assert.equal(await tab.evaluate(() => document.activeElement?.hasAttribute("data-feedback-review") ?? false), true)

    // A reload keeps the unsent draft, stored for this review and head: the pick, its note, and both pinned notes.
    const { head } = JSON.parse(readFileSync(path.join(FIXTURES, "acme-shop-pr42", "data", "review-core.json"), "utf8")).meta
    const stored = () => tab.evaluate(() => Object.keys(sessionStorage).filter((key) => key.startsWith("lighttable-draft:")))
    assert.deepEqual(await stored(), [`lighttable-draft:acme-shop-pr42:${head}`])
    await tab.load(baseUrl + "#/")
    assert.deepEqual(await counts(tab), ["1 of 1 decided", "2 notes"])
    assert.equal(await picked(), "row-lock")
    assert.equal(await tab.evaluate((sel: string) => document.querySelector<HTMLTextAreaElement>(`${sel} [data-option-note]`)?.value, group), "Keep the lock.")
    await waitFor(() => tab.evaluate(() => document.querySelectorAll("[data-pin]").length === 2), { what: "both pins back after the reload" })

    // 9. With no host, the bundle is saved and reported as exported, and the file holds exactly the payload the receipt shows.
    assert.equal(await text(tab, "[data-feedback-send] [data-on]"), "Export 3")
    // The question asked in step 6 went out as a bundle of one already; the draft's export is the next file.
    const earlier = new Set(readdirSync(downloads))
    assert.equal([...earlier].filter((name) => name.endsWith(".json")).length, 1)
    await tab.click("[data-feedback-send]")
    await waitFor(() => tab.evaluate(() => Boolean(document.querySelector("[data-feedback-receipt]"))), { what: "the receipt" })
    assert.equal(await tab.evaluate(() => document.querySelector("[data-feedback-receipt]")!.getAttribute("data-feedback-receipt")), "exported")
    assert.equal(await tab.evaluate(() => document.querySelector("[data-feedback-dock]")), null)
    assert.deepEqual(await stored(), [], "the export clears the stored draft")
    await tab.click("[data-receipt-payload-toggle]")
    const toggleState = () => tab.evaluate(() => {
      const toggle = document.querySelector("[data-receipt-payload-toggle]")!
      return [toggle.getAttribute("aria-expanded"), toggle.querySelector("[data-on]")!.textContent, Boolean(document.querySelector("[data-receipt-payload]"))]
    })
    assert.deepEqual(await toggleState(), ["true", "Hide payload", true])
    const shownPayload = JSON.parse((await tab.evaluate(() => document.querySelector("[data-receipt-payload]")!.textContent))!) as FeedbackBundle
    const file = (await waitFor(async () => readdirSync(downloads).find((name) => name.endsWith(".json") && !earlier.has(name)) ?? null, { what: "the exported file" }))!
    assert.match(file, /^lighttable-feedback-acme-shop-pr42-[0-9a-f]{8}\.json$/)
    const saved = JSON.parse(readFileSync(path.join(downloads, file), "utf8")) as FeedbackBundle
    assert.deepEqual(saved, shownPayload)
    // The payload's own Close button folds it and gives focus back to the toggle.
    await tab.click("[data-receipt-payload-close]")
    assert.deepEqual(await toggleState(), ["false", "View payload", false])
    assert.equal(await tab.evaluate(() => document.activeElement?.hasAttribute("data-receipt-payload-toggle") ?? false), true)
    assert.equal(saved.schemaVersion, 1)
    assert.equal(saved.reviewId, "acme-shop-pr42")
    const [decision, region, moment] = saved.items
    assert.deepEqual([decision!.kind, decision!.optionId, decision!.note, decision!.anchor.ltAnchor], ["decision", "row-lock", "Keep the lock.", "decision:one-refund-wins:option:row-lock"])
    assert.equal(region!.path, "screens/j1-03-refund-sent.png")
    assert.equal(region!.anchor.imageRegion!.length, 4)
    assert.ok(region!.anchor.imageRegion!.every((n) => n >= 0 && n <= 1) && region!.anchor.imageRegion![2]! > 0.3 && region!.anchor.imageRegion![3]! > 0.2, `region ${region!.anchor.imageRegion}`)
    assert.equal(moment!.anchor.videoTimestampMs, 0)
    for (const item of saved.items) assert.equal(await tab.evaluate((sel: string) => document.querySelectorAll(sel).length, item.anchor.domSelector), 1, `${item.anchor.domSelector} matches one element`)
    // The same bundle maps onto one Stash batch: the region stays a region and the first frame stays a moment.
    const batch = toStashFeedbackBatch(saved, "rev-1")
    assert.deepEqual(batch.body.items.map((item) => Object.keys(item.target ?? {})[0]), ["dom_anchor", "image_rect", "video_time"])
    assert.deepEqual(batch.body.items[2]!.target, { video_time: 0 })
    assert.deepEqual(tab.takeProblems(), { consoleErrors: [], exceptions: [], failedRequests: [] })
    await tab.load(baseUrl + "#/")
    assert.equal(await tab.evaluate(() => document.querySelector("[data-feedback-dock]")), null, "an exported draft does not come back on reload")

    // 10. A host's transport, injected before the app loads, sends instead, answers questions, and reports its own delivery.
    await tab.send("Page.addScriptToEvaluateOnNewDocument", {
      source: `window.__LIGHTTABLE_TRANSPORT__ = {
        name: "stash-host",
        submitBundle: async (bundle) => { window.__sent = bundle; return { status: "delivered", transport: "stash-host", deliveryId: "dlv-42", payload: bundle } },
        askQuestion: async (request) => ({ status: "answered", answer: "Yes: the lock is held across the provider call for " + request.anchor.ltAnchor + "." }),
      }`,
    })
    await tab.load(baseUrl + "#/")
    await tab.click(`${group} [data-option-pick="no-lock"]`)
    assert.equal(await text(tab, "[data-feedback-send] [data-on]"), "Send 1")
    await selectIn(tab, "brief:judgment", 12)
    await waitFor(() => shown(tab, "[data-anchor-pill]"), { what: "the pill on the judgment" })
    await tab.click("[data-pill-ask]")
    await waitFor(() => tab.evaluate(() => document.activeElement?.matches("[data-anchor-field]") ?? false), { what: "the question field" })
    await tab.send("Input.insertText", { text: "Is the lock held across the provider call?" })
    await tab.click("[data-anchor-submit]")
    await waitFor(() => tab.evaluate(() => Boolean(document.querySelector('[data-ask-result="answered"]'))), { what: "the agent's answer" })
    assert.equal(await text(tab, ".ap-answer"), "Yes: the lock is held across the provider call for brief:judgment.")
    await tab.click("[data-attach]")
    assert.deepEqual(await counts(tab), ["1 of 1 decided", "1 note"])
    await tab.click("[data-feedback-send]")
    await waitFor(() => tab.evaluate(() => Boolean(document.querySelector("[data-feedback-receipt]"))), { what: "the host's receipt" })
    assert.equal(await text(tab, "[data-feedback-receipt] .fd-status"), "Delivered")
    await tab.click("[data-receipt-payload-toggle]")
    assert.equal(await text(tab, ".fd-delivery code"), "dlv-42")
    const sent = await tab.evaluate(() => (window as unknown as { __sent: FeedbackBundle }).__sent)
    assert.deepEqual(sent.items.map((item) => [item.kind, item.anchor.ltAnchor]), [["decision", "decision:one-refund-wins:option:no-lock"], ["question", "brief:judgment"]])
    assert.match(sent.items[1]!.note, /^Is the lock held across the provider call\?\n\nAgent: Yes: /)
    assert.equal(readdirSync(downloads).filter((name) => name.endsWith(".json")).length, 2, "the host's send saved no file")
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

test("browser e2e: a code selection pins its side and lines, and a linked note's card leads to the agent session and back", async () => {
  const work = mkdtempSync(path.join(tmpdir(), "lighttable-e2e-line-feedback-"))
  const { reviews, head } = makeCodepathPacket(work)
  const dist = path.join(work, "dist")
  const built = lighttable(["build", "--dir", reviews, "--out", dist])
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
    const tab = await Tab.open(cdp)
    tabs.push(tab)
    await tab.configure({ id: "desktop-light", width: 1440, height: 900, mobile: false, scheme: "light" })
    await tab.load(baseUrl + `#/r/${CODEPATH_SLUG}`)
    const player = '[data-lt-anchor="walkthrough:wire:block:0"] [data-codepath]'
    await waitFor(() => tab.evaluate((sel: string) => Boolean(document.querySelector(`${sel} [data-note-dot]`)), player), { what: "the backend codepath's code" })

    // Selects text from the start of one code row to the end of another, as a drag would, then pins a note on it.
    const pin = async (from: string, to: string, note: string) => {
      await tab.evaluate(
        (scope: string, a: string, b: string) => {
          const row = (name: string) => document.querySelector(`${scope} [data-lt-anchor="${name}"] .cv-code`)!
          const first = document.createTreeWalker(row(a), NodeFilter.SHOW_TEXT).nextNode()!
          const walker = document.createTreeWalker(row(b), NodeFilter.SHOW_TEXT)
          let last = walker.nextNode()!
          for (let next = walker.nextNode(); next; next = walker.nextNode()) last = next
          row(a).scrollIntoView({ block: "center" })
          document.getSelection()!.setBaseAndExtent(first, 0, last, last.textContent!.length)
        },
        player,
        from,
        to,
      )
      await waitFor(() => shown(tab, "[data-anchor-pill]"), { what: `the pill on ${from}` })
      await tab.click("[data-pill-note]")
      await waitFor(() => tab.evaluate(() => document.activeElement?.matches("[data-anchor-field]") ?? false), { what: "the note field" })
      await tab.send("Input.insertText", { text: note })
      await tab.key("Enter", "Enter", 13, CTRL)
      await waitFor(() => tab.evaluate(() => !document.querySelector("[data-anchor-popover]")), { what: "the popover to close" })
    }
    await pin("hunk:refunds-handler:old:5", "hunk:refunds-handler:old:5", "Say what the old answer carried.")
    await pin("hunk:refunds-handler:new:4", "hunk:refunds-handler:new:5", "Name the amount left in the error.")
    const drafted = await tab.evaluate((key: string) => {
      const items = JSON.parse(sessionStorage.getItem(key) ?? "[]") as { anchor: { ltAnchor: string; domSelector: string; lineRange?: [number, number] } }[]
      return items.map(({ anchor }) => ({ ltAnchor: anchor.ltAnchor, lineRange: anchor.lineRange, matches: document.querySelectorAll(anchor.domSelector).length }))
    }, `lighttable-draft:${CODEPATH_SLUG}:${head}`)
    assert.deepEqual(drafted, [
      { ltAnchor: "hunk:refunds-handler:old:5", lineRange: [5, 5], matches: 1 },
      { ltAnchor: "hunk:refunds-handler:new:4", lineRange: [4, 5], matches: 1 },
    ])

    // The note's dot opens its card, which is its own anchor; the agent session opens with the quote in view; closing gives focus back to the dot.
    const dot = `${player} [data-lt-anchor="note:refunds-handler:new:4"]`
    await tab.evaluate((sel: string) => document.querySelector(sel)!.scrollIntoView({ block: "center" }), dot)
    const rowsBefore = await tab.evaluate((sel: string) => [...document.querySelectorAll(`${sel} .cv-row`)].map((row) => row.getBoundingClientRect().top), player)
    await tab.click(dot)
    await waitFor(() => tab.evaluate(() => Boolean(document.querySelector('[data-lt-anchor="note:refunds-handler:new:4:card"]'))), { what: "the note's card" })
    assert.deepEqual(await parts(tab, "[data-note-card] .cv-popover-title"), ["Invariant", "Lines 4-6"])
    assert.deepEqual(await tab.evaluate(() => [...document.querySelectorAll("[data-note-card] .cv-popover-links .lt-button")].map((button) => button.textContent)), ["View in agent session", "One refund sent twice", "Refuse a refund larger than what is left"])
    const rowsAfter = await tab.evaluate((sel: string) => [...document.querySelectorAll(`${sel} .cv-row`)].map((row) => row.getBoundingClientRect().top), player)
    assert.deepEqual(rowsAfter, rowsBefore, "the card moves no line")
    assert.equal(await tab.evaluate((sel: string) => document.querySelectorAll(`${sel} .cv-row[data-in-note]`).length, player), 3, "the card marks its three lines")
    await tab.click("[data-note-trace]")
    await waitFor(
      () =>
        tab.evaluate(() => {
          const mark = document.querySelector("[data-evidence-drawer] [data-trace-evidence] mark")?.getBoundingClientRect()
          const body = document.querySelector("[data-evidence-drawer] .ev-body")?.getBoundingClientRect()
          return Boolean(mark && body && mark.top >= body.top && mark.bottom <= body.bottom && mark.bottom <= innerHeight)
        }),
      { what: "the linked quote in view in the drawer" },
    )
    assert.equal(await tab.evaluate(() => document.querySelectorAll('[data-lt-anchor="trace:why-clamp:excerpt"]').length), 1)
    await tab.evaluate(() => document.querySelector<HTMLElement>('[data-evidence-drawer] [aria-label="Close evidence"]')!.click())
    await waitFor(() => tab.evaluate((sel: string) => document.activeElement === document.querySelector(sel), dot), { what: "focus back on the note's dot" })
    assert.deepEqual(tab.takeProblems().exceptions, [])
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
