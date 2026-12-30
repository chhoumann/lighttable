import assert from "node:assert/strict"
import path from "node:path"
import { describe, test } from "node:test"
import { document as page } from "../fixture.ts"
import { waitFor, type Tab, type Viewport } from "./chrome.ts"
import { browser, CASES, components, demo, opened, press, SHIFT, SHOTS, still } from "./session.ts"

/* Writing a note while the evidence it is about stays open, and what a note is filed under. */

const session = browser()
const [DESKTOP, PHONE] = [CASES[0], CASES[2]]
const VIEWPORTS: Viewport[] = [[1280, 720], [1440, 900], [1920, 1080], [1100, 800], [390, 844]].flatMap(([width, height]) =>
  (["light", "dark"] as const).map((scheme) => ({ id: `${width}x${height}-${scheme}`, width: width!, height: height!, mobile: width! < 640, scheme })))

const CLAIM = ".lt-article > p .lt-cite"
const COMPOSER = ".lt-feedback form"
const DRAWER = ".lt-drawer[data-open]"
const SUBMIT = `${COMPOSER} [type="submit"]`

const until = (what: string, check: () => Promise<unknown>) => waitFor(async () => Boolean(await check()), { what, timeout: 5000 })
const has = (tab: Tab, selector: string) => tab.evaluate((sel) => document.querySelector(sel) !== null, selector)
const shot = async (tab: Tab, name: string) => { if (SHOTS) await tab.screenshot(path.join(SHOTS, `notes-${name}.png`)) }

/** What of an element cannot be reached: a corner or its middle that is outside the window, or has something else on top. */
const unreachable = (tab: Tab, selectors: string[]) => tab.evaluate((selectors) => selectors.flatMap((selector) => {
  const item = document.querySelector(selector)
  if (!item) return [`${selector} is not there`]
  const { left, right, top, bottom } = item.getBoundingClientRect()
  if (left < 0 || top < 0 || right > document.documentElement.clientWidth || bottom > innerHeight) return [`${selector} is outside the window: ${[left, top, right, bottom].map(Math.round)}`]
  const points = [[left + 6, top + 6], [right - 6, top + 6], [(left + right) / 2, (top + bottom) / 2], [left + 6, bottom - 6], [right - 6, bottom - 6]] as const
  const covers = points.map(([x, y]) => document.elementFromPoint(x, y)).filter((hit) => !hit || !item.contains(hit))
  return covers.length ? [`${selector} is covered at ${covers.length} of 5 points by ${[...new Set(covers.map((hit) => hit?.closest(".lt-drawer, .lt-scrim, .lt-top, .lt-article")?.className ?? hit?.nodeName))]}`] : []
}), selectors)

/** The open notes and the open evidence share the window: both whole, both in reach, neither over the other. */
async function sideBySide(tab: Tab, when: string, controls: string[]) {
  await still(tab)
  assert.deepEqual(await unreachable(tab, [".lt-feedback > section", ...controls]), [], `${when}: nothing is over the notes`)
  assert.deepEqual(await unreachable(tab, [`${DRAWER} [aria-label="Close"]`, `${DRAWER} .lt-claim strong`]), [], `${when}: the evidence can still be read`)
  const seen = await tab.evaluate(() => {
    const [notes, drawer] = [".lt-feedback > section", ".lt-drawer"].map((sel) => document.querySelector(sel)!.getBoundingClientRect()) as [DOMRect, DOMRect]
    // Were the two ever to meet, the notes would be on top.
    const layer = (sel: string) => Number(getComputedStyle(document.querySelector(sel)!).zIndex)
    return { overlap: notes.right > drawer.left && notes.left < drawer.right && notes.bottom > drawer.top && notes.top < drawer.bottom, above: layer(".lt-top") > layer(".lt-drawer"), sideways: document.documentElement.scrollWidth - document.documentElement.clientWidth }
  })
  assert.deepEqual(seen, { overlap: false, above: true, sideways: 0 }, when)
}

const select = async (tab: Tab, selector: string) => {
  await still(tab)
  await tab.evaluate((sel) => getSelection()!.selectAllChildren(document.querySelector(sel)!), selector)
  await until("the offer to note the selection", () => has(tab, ".lt-selection-note"))
}
const offered = async (tab: Tab) => {
  assert.deepEqual(await unreachable(tab, [".lt-selection-note"]), [], "the offer to note the selection is in reach")
  await tab.click(".lt-selection-note")
}
const saved = (tab: Tab) => tab.evaluate(() => Object.entries(localStorage).filter(([key]) => key.startsWith("lighttable:notes:")).flatMap(([, value]) => JSON.parse(value) as { id: string; label: string; text: string }[]))
const draft = (tab: Tab) => tab.evaluate(() => document.querySelector<HTMLTextAreaElement>("#lt-note")?.value)

describe("notes beside the evidence", { concurrency: 4 }, () => {
  for (const viewport of VIEWPORTS) {
    test(`a note is written with the evidence open, whichever opened first: ${viewport.id}`, async () => {
      await opened(session, demo(), async (tab) => {
        // The evidence first, then a note on the paragraph that cites it.
        await tab.click(CLAIM)
        await until("the evidence", () => has(tab, DRAWER))
        await select(tab, `.lt-article > p:has(.lt-cite)`)
        await offered(tab)
        await until("the note field", () => has(tab, COMPOSER))
        await sideBySide(tab, "a note on selected text", ["#lt-note", SUBMIT, `${COMPOSER} button:last-child`])
        await shot(tab, `${viewport.id}-composer`)
        await tab.send("Input.insertText", { text: "Say how the 120 was counted" })
        await tab.click(SUBMIT)
        assert.deepEqual((await saved(tab)).map(({ text }) => text), ["Say how the 120 was counted"], "Submit saves the note")

        // The saved note, then the panel from the bar.
        await sideBySide(tab, "the saved note", [".lt-feedback li .lt-icon", ".lt-feedback section > div:last-child"])
        await tab.click(".lt-feedback > button")
        assert.equal(await has(tab, ".lt-feedback > section"), false)
        assert.equal(await has(tab, DRAWER), true, "closing the notes leaves the evidence open")
        await tab.click(".lt-feedback > button")
        await sideBySide(tab, "the panel from the bar", [".lt-feedback li .lt-icon", ".lt-feedback section > div:last-child"])
        await shot(tab, `${viewport.id}-panel`)

        await tab.click(".lt-feedback li .lt-icon")
        assert.deepEqual(await saved(tab), [], "a note is deleted beside the evidence")

        // A note first, then the evidence for what it says.
        await tab.click(`${DRAWER} [aria-label="Close"]`)
        await until("the evidence to close", async () => !(await has(tab, DRAWER)))
        await tab.click(".lt-feedback > button")
        await select(tab, ".lt-article h1")
        await offered(tab)
        await until("the note field", () => has(tab, COMPOSER))
        await tab.send("Input.insertText", { text: "Is this right?" })
        await tab.click(CLAIM)
        await until("the evidence", () => has(tab, DRAWER))
        assert.equal(await draft(tab), "Is this right?", "the draft waits while its evidence opens")
        await sideBySide(tab, "a note begun before the evidence", ["#lt-note", SUBMIT])
        await tab.click(SUBMIT)
        assert.deepEqual((await saved(tab)).map(({ text }) => text), ["Is this right?"])
        // The evidence covers a phone's page, so there the bar offers nothing that would act on it unseen.
        await tab.click(viewport.mobile ? ".lt-menu" : `${DRAWER} [aria-label="Close"]`)
        await until("the evidence to close", async () => !(await has(tab, DRAWER)))
        assert.equal(await has(tab, ".lt-rail[data-open]"), false)
        assert.deepEqual(await unreachable(tab, [".lt-feedback > section"]), [], "the notes stay")
      }, viewport)
    })
  }

  test("a draft belongs to its passage, and ends when it is cancelled", async () => {
    await opened(session, page("# One\n\nThe first passage.\n\n## Two\n\nThe second passage."), async (tab) => {
      const [first, second] = [".lt-article > p", ".lt-article > h2 + p"]
      const begin = async (passage: string, text: string) => {
        await select(tab, passage)
        await tab.click(".lt-selection-note")
        await until("the note field", () => tab.evaluate(() => document.activeElement?.id === "lt-note"))
        assert.equal(await draft(tab), "", `a note on ${passage} starts empty`)
        await tab.send("Input.insertText", { text })
        assert.equal(await draft(tab), text)
      }
      await begin(first, "cancelled")
      await tab.click(`${COMPOSER} button:last-child`)
      await begin(second, "closed by Escape")
      await press(tab, "Escape")
      await begin(first, "left for another passage")
      await begin(second, "kept")
      await tab.click(SUBMIT)
      assert.deepEqual((await saved(tab)).map(({ id, text }) => [id, text]), [["two", "kept"]])
    })
  })

  for (const viewport of VIEWPORTS.filter(({ id }) => /^(1280x720|390x844)-light/.test(id))) {
    test(`the offer to note a selection stays in the window at its edges: ${viewport.id}`, async () => {
      await opened(session, page(`# Edges\n\n${"Some words before it. ".repeat(12)}\n\n**A short passage.**\n\n${"More words after it. ".repeat(300)}`), async (tab) => {
        const passage = ".lt-article p strong"
        const place = () => tab.evaluate((sel) => {
          const [offer, quote] = [".lt-selection-note", sel].map((item) => document.querySelector(item)!.getBoundingClientRect()) as [DOMRect, DOMRect]
          return { in: offer.left >= 8 && offer.top >= 8 && offer.right <= innerWidth - 8 && offer.bottom <= innerHeight - 8, over: offer.bottom <= quote.top, under: offer.top >= quote.bottom }
        }, passage)
        const rest = (below: number) => tab.evaluate((sel, below) => {
          document.querySelector<HTMLElement>(".lt-article")!.style.paddingTop = "2000px"
          scrollBy({ top: document.querySelector(sel)!.getBoundingClientRect().bottom - innerHeight + below, behavior: "instant" })
        }, passage, below)
        await rest(300)
        await select(tab, passage)
        assert.deepEqual(await place(), { in: true, over: false, under: true }, "under the selection where there is room")
        await tab.evaluate(() => getSelection()!.removeAllRanges())
        await rest(4)
        await select(tab, passage)
        assert.deepEqual(await place(), { in: true, over: true, under: false }, "over a selection that ends at the foot of the window")
        await shot(tab, `${viewport.id}-edge`)
        await offered(tab)
        await until("the note field", () => has(tab, COMPOSER))
        await tab.click(`${COMPOSER} button:last-child`)
        // One that begins above the window and ends below it has room on neither side.
        await tab.evaluate(() => scrollBy({ top: 400, behavior: "instant" }))
        await select(tab, ".lt-article > p:last-child")
        await tab.evaluate(() => { scrollBy({ top: 600, behavior: "instant" }); getSelection()!.removeAllRanges() })
        await select(tab, ".lt-article > p:last-child")
        assert.deepEqual(await unreachable(tab, [".lt-selection-note"]), [], "inside the window for a selection taller than it")
      }, viewport)
    })
  }

  for (const viewport of [DESKTOP, PHONE]) {
    test(`a note on a figure is filed under the figure: ${viewport.id}`, async () => {
      await opened(session, components(), async (tab) => {
        const figure = await tab.evaluate(() => document.querySelector('[data-kind="chart"]')!.id)
        const title = "Deliveries by the attempt that succeeded"
        for (const part of [".lt-figure-title", ".lt-legend"]) {
          await tab.evaluate((sel) => document.querySelector(sel)!.scrollIntoView({ block: "center" }), `#${figure} ${part}`)
          await select(tab, `#${figure} ${part}`)
          await tab.click(".lt-selection-note")
          await until("the note field", () => has(tab, COMPOSER))
          await tab.click(SUBMIT)
        }
        assert.deepEqual((await saved(tab)).map(({ id, label }) => [id, label]), [[figure, title], [figure, title]])
        assert.deepEqual(await tab.evaluate(() => { const link = document.querySelector(".lt-feedback li a")!; return [link.textContent, link.getAttribute("href")] }), [title, `#${figure}`])
      }, viewport)
    })

    test(`a bar whose evidence is closed by hand is not left lit: ${viewport.id}`, async () => {
      await opened(session, components(), async (tab) => {
        const bar = '.lt-mark[data-bar="third"]'
        const lit = () => tab.evaluate(() => ({ tips: document.querySelectorAll(".lt-tip").length, dimmed: document.querySelectorAll(".lt-mark[data-dim]").length }))
        const hand = async (selector: string) => {
          if (!viewport.mobile) return tab.click(selector)
          await still(tab)
          const [x, y] = await tab.evaluate((sel) => {
            const item = document.querySelector(sel)!
            item.scrollIntoView({ block: "center" })
            const { left, top, width, height } = item.getBoundingClientRect()
            return [left + width / 2, top + height / 2]
          }, selector)
          await tab.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [{ x, y }] })
          await tab.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] })
        }
        await hand(`${bar} rect:last-of-type`)
        await until("the evidence", () => has(tab, DRAWER))
        await still(tab)
        await hand(`${DRAWER} [aria-label="Close"]`)
        await until("the evidence to close", async () => !(await has(tab, DRAWER)))
        await still(tab)
        assert.equal(await tab.evaluate((sel) => document.activeElement === document.querySelector(sel), bar), true, "focus is back on the bar")
        assert.deepEqual(await lit(), { tips: 0, dimmed: 0 }, "no tooltip and no dimming linger")
        // The keyboard still lights the bar it is on.
        await press(tab, "Tab")
        await press(tab, "Tab", SHIFT)
        const { tips, dimmed } = await lit()
        assert.ok(tips === 1 && dimmed > 0, `the keyboard lights its bar: ${tips} tooltips, ${dimmed} dimmed`)
        await press(tab, "Tab")
        await press(tab, "Escape")
      }, viewport)
    })
  }
})
