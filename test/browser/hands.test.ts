import assert from "node:assert/strict"
import { describe, test } from "node:test"
import { document as page } from "../fixture.ts"
import { waitFor, type Tab } from "./chrome.ts"
import { browser, CASES, components, demo, opened, press, still, until } from "./session.ts"

/* What a reader's hands and eyes need of every figure: controls that a hand does not hide, a page that scrolls under a finger, drags that hold, nothing that moves by itself, and no meaning in color alone. */

const session = browser()
const PHONE = CASES[2]
const TABLET = { ...PHONE, id: "a tablet", width: 1024, height: 768 }
const NARROW = { ...PHONE, id: "a large phone on its side", width: 700, height: 390 }

const chain = Array.from({ length: 9 }, (_, i) => `s${i}`)
/** A lifecycle too long for its page, so that its drawing moves and zooms. */
const LONG = `# Long\n\n<StateMachine title="Long" states={${JSON.stringify(chain.map((id) => ({ id, label: `A state called ${id}`, detail: `About ${id}` })))}} transitions={${JSON.stringify([...chain.slice(1).map((to, i) => ({ from: chain[i], to, on: "moves on" })), ...chain.slice(2).map((from) => ({ from, to: "s0", on: `sent back from ${from}` })), ...chain.slice(4).map((to) => ({ from: "s1", to, on: `skips to ${to}` }))])}} />\n\n${"More of the page.\n\n".repeat(40)}`

const mouse = (tab: Tab, type: string, x: number, y: number, buttons = 1) => tab.send("Input.dispatchMouseEvent", { type, x, y, button: type === "mouseMoved" && !buttons ? "none" : "left", buttons, clickCount: type === "mouseMoved" ? 0 : 1 })
const swipe = async (tab: Tab, x: number, y: number, dx: number, dy: number) => {
  await tab.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [{ x, y }] })
  for (let i = 1; i <= 10; i++) await tab.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: [{ x: x + (dx * i) / 10, y: y + (dy * i) / 10 }] })
  await tab.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] })
  await still(tab)
}
/** Clicks what is in the window where it is. `tab.click` scrolls it to the middle first. */
const clickAt = async (tab: Tab, selector: string) => {
  const { x, y } = await tab.evaluate((selector) => { const { left, top, width, height } = document.querySelector(selector)!.getBoundingClientRect(); return { x: left + width / 2, y: top + height / 2 } }, selector)
  await mouse(tab, "mousePressed", x, y)
  await mouse(tab, "mouseReleased", x, y, 0)
  await still(tab)
}
/** Scrolls until the end of an element is this far above the foot of the window. */
const endAt = async (tab: Tab, selector: string, above: number) => {
  await tab.evaluate((selector, above) => scrollBy({ top: document.querySelector(selector)!.getBoundingClientRect().bottom - innerHeight + above, behavior: "instant" }), selector, above)
  await still(tab)
}
const topOf = (tab: Tab, selector: string) => tab.evaluate((selector) => document.querySelector(selector)!.getBoundingClientRect().top, selector)

describe("hands", { concurrency: 4 }, () => {
  for (const viewport of [{ ...PHONE, id: "320px", width: 320 }, PHONE, { ...CASES[0], id: "a narrow window", width: 760 }, TABLET]) {
    test(`the controls of a figure stand below what they change, and stay in reach: ${viewport.id}`, async () => {
      const seen: string[] = []
      for (const doc of [demo(), components()]) await opened(session, doc, async (tab) => {
        await still(tab)
        seen.push(...await tab.evaluate(async () => {
          const VISUAL: Record<string, string> = { map: ".lt-cards, .lt-drawing", schema: ".lt-erd", diff: ".lt-hunk", waterfall: ".lt-panel" }
          const settled = () => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)))
          const kinds: string[] = []
          for (const controls of document.querySelectorAll<HTMLElement>(".lt-toolbar, .lt-migrations")) {
            const figure = controls.closest("figure")!
            const kind = figure.dataset.kind!
            const visual = [...figure.querySelectorAll(VISUAL[kind]!)].at(-1)!
            const box = (item: Element) => item.getBoundingClientRect()
            scrollBy({ top: box(visual).bottom - innerHeight / 2, behavior: "instant" })
            await settled()
            const [at, drawn] = [box(controls), box(visual)]
            if (at.top < drawn.bottom) throw new Error(`${kind}: ${controls.className} starts ${drawn.bottom - at.top}px above the end of what it changes`)
            if (at.top > drawn.bottom + 200) throw new Error(`${kind}: ${controls.className} is ${at.top - drawn.bottom}px away`)
            for (const button of controls.querySelectorAll("button")) if (button.scrollWidth > button.clientWidth || box(button).right > innerWidth) throw new Error(`${kind}: "${button.textContent}" is cut`)
            if (controls.matches(".lt-toolbar") && drawn.height > innerHeight) {
              // From the first line of a long figure, its controls are already at the foot of the window.
              scrollBy({ top: box(visual).top - 60, behavior: "instant" })
              await settled()
              if (Math.abs(box(controls).bottom - innerHeight) > 1) throw new Error(`${kind}: its controls are out of reach`)
              const { left, top } = box(controls.querySelector("button, input")!)
              if (!controls.contains(document.elementFromPoint(left + 8, top + 8))) throw new Error(`${kind}: something covers its controls`)
            }
            kinds.push(`${kind} ${controls.className}`)
          }
          if (document.documentElement.scrollWidth > document.documentElement.clientWidth) throw new Error("the page is wider than its window")
          return kinds
        }))
      }, viewport)
      assert.deepEqual(seen, ["map lt-toolbar", "schema lt-toolbar", "schema lt-migrations", "waterfall lt-toolbar", "diff lt-toolbar", "schema lt-toolbar", "schema lt-migrations"])
    })
  }

  test("the zoom buttons of a drawing stand below it on a touchscreen, and over its corner for a mouse", async () => {
    const doc = page(LONG)
    const boxes = (tab: Tab) => tab.evaluate(() => {
      const [drawing, tools] = [".lt-map", ".lt-map-tools"].map((item) => document.querySelector(item)!.getBoundingClientRect())
      const { width, height } = document.querySelector(".lt-map-tools button")!.getBoundingClientRect()
      return { below: tools!.top >= drawing!.bottom, inside: tools!.top > drawing!.top && tools!.bottom < drawing!.bottom && tools!.right < drawing!.right, size: [width, height] }
    })
    await opened(session, doc, async (tab) => assert.deepEqual(await boxes(tab), { below: true, inside: false, size: [44, 44] }), NARROW)
    await opened(session, doc, async (tab) => assert.deepEqual(await boxes(tab), { below: false, inside: true, size: [30, 30] }), { ...CASES[0], width: 800 })
  })

  test("a control stays under the finger when the figure above it gets shorter", async () => {
    const button = (kind: string, name: string) => `[data-kind="${kind}"] .lt-toolbar :is(button:nth-child(${name}), input)`
    await opened(session, demo(), async (tab) => {
      for (const kind of ["map", "schema"]) {
        const drawing = kind === "map" ? '[data-kind="map"] .lt-map-body' : '[data-kind="schema"] .lt-erd'
        await endAt(tab, drawing, 300)
        const tall = await tab.evaluate((drawing) => document.querySelector(drawing)!.getBoundingClientRect().height, drawing)
        const before = await topOf(tab, `[data-kind="${kind}"] .lt-toolbar`)
        await clickAt(tab, button(kind, "1"))
        assert.equal(await tab.evaluate((selector) => document.querySelector(selector)!.getAttribute("aria-pressed"), button(kind, "1")), "true")
        // A map on a phone is a list, and what is not there yet is not in it. The boxes of a schema keep their places.
        if (kind === "map") assert.ok(await tab.evaluate((drawing) => document.querySelector(drawing)!.getBoundingClientRect().height, drawing) < tall - 40)
        assert.ok(Math.abs(await topOf(tab, `[data-kind="${kind}"] .lt-toolbar`) - before) <= 1, `${kind}: the controls moved from ${before} to ${await topOf(tab, `[data-kind="${kind}"] .lt-toolbar`)}`)
      }
    }, PHONE)
    await opened(session, components(), async (tab) => {
      await endAt(tab, '[data-kind="waterfall"]', 300)
      const before = await topOf(tab, '[data-kind="waterfall"] .lt-toolbar')
      await clickAt(tab, '[data-kind="waterfall"] input')
      assert.match(await tab.evaluate(() => document.querySelector('[data-stat="spans"]')!.textContent!), /^6 of 8/)
      assert.ok(Math.abs(await topOf(tab, '[data-kind="waterfall"] .lt-toolbar') - before) <= 1, "the switch moved")
    }, PHONE)
  })

  test("the panel of a part stands on the controls of its map, not over them", async () => {
    await opened(session, demo(), async (tab) => {
      await tab.click('[data-node="api"]')
      await still(tab)
      const [panel, controls] = await tab.evaluate(() => ["section.lt-inspector", '[data-kind="map"] .lt-toolbar'].map((item) => document.querySelector(item)!.getBoundingClientRect().toJSON() as DOMRect))
      assert.ok(panel!.bottom <= controls!.top + 1 && controls!.top - panel!.bottom < 24, `${panel!.bottom} ${controls!.top}`)
      // It is a part of the page: a finger on it scrolls its text, and then the page.
      await tab.evaluate(() => document.querySelector(".lt-inspector-body")!.scrollTo(0, 1e5))
      const from = await tab.evaluate(() => scrollY)
      await swipe(tab, 195, panel!.bottom - 60, 0, -200)
      assert.ok(await tab.evaluate(() => scrollY) > from + 100, "the panel holds the page")
    }, PHONE)
  })

  test("the controls of a figure stand on the evidence along the foot of the window, not under it", async () => {
    await opened(session, demo(), async (tab) => {
      await tab.click(".lt-cite")
      await still(tab)
      const [controls, evidence] = await tab.evaluate(() => {
        const map = document.querySelector('[data-kind="map"]')!
        scrollBy({ top: map.getBoundingClientRect().top - 60, behavior: "instant" })
        return new Promise<number[]>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve([map.querySelector(".lt-toolbar")!.getBoundingClientRect().bottom, document.querySelector(".lt-drawer[data-open]")!.getBoundingClientRect().top]))))
      })
      assert.ok(Math.abs(controls! - evidence!) <= 1, `controls end at ${controls}, evidence starts at ${evidence}`)
    }, { ...CASES[0], id: "a narrow window", width: 700, height: 800 })
  })

  for (const viewport of [TABLET, { ...CASES[0], id: "a narrow window", width: 700, height: 800 }]) {
    test(`the name of a picked part and the way to close it are in view: ${viewport.id}`, async () => {
      await opened(session, demo(), async (tab) => {
        for (const id of ["api", "web", "lead"]) {
          await tab.click(`[data-node="${id}"]`)
          await still(tab)
          assert.deepEqual(await tab.evaluate(() => {
            const [bar, controls] = [document.querySelector(".lt-top")!.getBoundingClientRect(), document.querySelector('[data-kind="map"] .lt-toolbar')!.getBoundingClientRect()]
            return ["h4", ".lt-inspector-meta", '[aria-label="Close details"]'].filter((selector) => {
              const { left, top, right, bottom } = document.querySelector(`section.lt-inspector ${selector}`)!.getBoundingClientRect()
              return top < bar.bottom || bottom > controls.top || document.elementFromPoint((left + right) / 2, (top + bottom) / 2)?.closest("section.lt-inspector") == null
            })
          }), [], id)
          await press(tab, "Escape")
        }
      }, viewport)
    })
  }

  for (const viewport of [{ ...CASES[0], id: "a narrow window", width: 700, height: 800 }, PHONE, TABLET]) {
    test(`what the keyboard reaches is never under the controls, and they hold the page still: ${viewport.id}`, async () => {
      for (const [doc, kinds] of [[demo(), ["map", "schema"]], [components(), ["waterfall", "diff"]]] as const) await opened(session, doc, async (tab) => {
        for (const kind of kinds) {
          await tab.evaluate((kind) => {
            const figure = document.querySelector<HTMLElement>(`[data-kind="${kind}"]`)!
            figure.tabIndex = -1
            scrollBy({ top: figure.getBoundingClientRect().top - 60, behavior: "instant" })
            figure.focus({ preventScroll: true })
          }, kind)
          const [hidden, moved]: [string[], string[]] = [[], []]
          let controls = 0
          let from = await tab.evaluate(() => scrollY)
          let stops = 0
          for (; stops < 80; stops++) {
            await press(tab, "Tab")
            const at = await tab.evaluate((kind) => new Promise<{ inside: boolean; name: string; under: number; isControl: boolean; y: number }>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => {
              const [figure, item] = [document.querySelector(`[data-kind="${kind}"]`)!, document.activeElement!]
              const controls = figure.querySelector(".lt-toolbar")!
              const [box, bar] = [item.getBoundingClientRect(), controls.getBoundingClientRect()]
              // What comes after the controls stands below them.
              const isUnder = !controls.contains(item) && box.bottom > bar.top + 1 && box.top < bar.bottom - 1
              resolve({ inside: figure.contains(item), name: item.getAttribute("aria-label") ?? item.textContent!.slice(0, 40), under: isUnder ? Math.round(box.bottom - bar.top) : 0, isControl: controls.contains(item), y: scrollY })
            }))), kind)
            if (!at.inside) break
            if (at.under) hidden.push(`${at.name}: ${at.under}px`)
            if (at.isControl) controls++
            if (at.isControl && Math.abs(at.y - from) > 1) moved.push(`${at.name}: ${Math.round(at.y - from)}px`)
            from = at.y
          }
          assert.ok(stops > 2, `${kind} has ${stops} stops`)
          assert.ok(controls > 0, `${kind} has controls to stop at`)
          assert.deepEqual({ hidden, moved }, { hidden: [], moved: [] }, kind)
        }
      }, viewport)
    })
  }

  test("a double tap on a control never zooms, and two fingers always do", async () => {
    for (const doc of [demo(), components(), page(LONG)]) await opened(session, doc, async (tab) => {
      assert.deepEqual(await tab.evaluate(() => {
        for (const fold of document.querySelectorAll("details")) fold.open = true
        const wrong = [...document.querySelectorAll('button, a, summary, label, input, [role="button"]')].filter((item) => getComputedStyle(item).touchAction !== "manipulation").map((item) => item.outerHTML.slice(0, 80))
        // A finger gets what every element from the one it is on up to the page allows.
        const pinch = [...document.querySelectorAll(".lt-article *")].filter((item) => !/auto|manipulation|pinch-zoom/.test(getComputedStyle(item).touchAction)).map((item) => item.outerHTML.slice(0, 80))
        return { wrong, pinch }
      }), { wrong: [], pinch: [] })
    }, NARROW)
  })

  for (const viewport of [PHONE, NARROW]) {
    test(`a finger that goes up scrolls the page, wherever it starts: ${viewport.id}`, async () => {
      const seen = new Set<string>()
      for (const doc of [demo(), components(), page(LONG)]) await opened(session, doc, async (tab) => {
        for (const selector of [".lt-cards", ".lt-map > svg", ".lt-erd", ".lt-steps", ".lt-sequence", ".lt-panel", ".lt-chart", ".lt-lines-scroll", ".lt-html iframe", ".lt-grid-table", ".lt-migrations", ".lt-toolbar"]) {
          const at = await tab.evaluate((selector) => {
            const item = document.querySelector(selector)
            if (!item) return null
            scrollTo({ top: scrollY + item.getBoundingClientRect().top - innerHeight / 2, behavior: "instant" })
            const { left, top, width, height } = item.getBoundingClientRect()
            return { x: left + Math.min(width / 2, 150), y: Math.min(top + height / 2, innerHeight - 20), from: scrollY }
          }, selector)
          if (!at) continue
          await swipe(tab, at.x, at.y, 0, -120)
          assert.ok(await tab.evaluate(() => scrollY) >= at.from + 60, `${selector} holds the page`)
          seen.add(selector)
        }
        // Code that is long enough to scroll by itself still leaves some of the page to swipe.
        assert.deepEqual(await tab.evaluate(() => [...document.querySelectorAll(".lt-lines-scroll")].filter((item) => parseFloat(getComputedStyle(item).maxHeight) > innerHeight * 0.8).length), 0)
      }, viewport)
      assert.ok(seen.size >= 10, [...seen].join())
    })
  }

  test("a drag holds the pointer from the first moment, goes on outside the drawing, and is no click", async () => {
    await opened(session, page(LONG), async (tab) => {
      const moved = () => tab.evaluate(() => document.querySelector(".lt-map > svg > g")!.getAttribute("transform"))
      const { x, y, edge } = await tab.evaluate(() => {
        const list = ((window as unknown as { held: string[] }).held = [])
        const capture = Element.prototype.setPointerCapture
        Element.prototype.setPointerCapture = function (id) { (list as string[]).push(`${event!.type} ${this.closest("[data-node]")?.getAttribute("data-node")}`); capture.call(this, id) }
        const box = document.querySelector('[data-node="s0"]')!.getBoundingClientRect()
        return { x: box.left + box.width / 2, y: box.top + box.height / 2, edge: document.querySelector(".lt-map")!.getBoundingClientRect().left }
      })
      const held = () => tab.evaluate(() => (window as unknown as { held: string[] }).held)
      const home = await moved()
      await mouse(tab, "mouseMoved", x, y, 0)
      await mouse(tab, "mousePressed", x, y)
      assert.deepEqual(await held(), ["pointerdown s0"], "the pointer is held before it moves")
      await mouse(tab, "mouseMoved", x - 40, y)
      const inside = await moved()
      assert.notEqual(inside, home)
      await mouse(tab, "mouseMoved", edge - 15, y)
      assert.notEqual(await moved(), inside, "the drawing follows a pointer that has left it")
      await mouse(tab, "mouseReleased", edge - 15, y, 0)
      const rest = await moved()
      assert.equal(await tab.evaluate(() => document.querySelector("section.lt-inspector")), null, "a drag opens nothing")
      await mouse(tab, "mouseMoved", x, y, 0)
      assert.equal(await moved(), rest, "it is let go")
      await tab.evaluate(() => document.querySelector<HTMLElement>('[aria-label="Reset the view"]')!.click())
      await clickAt(tab, '[data-node="s0"]')
      assert.match(await tab.evaluate(() => document.querySelector("section.lt-inspector")!.textContent!), /About s0/, "a click still reaches the part it is on")
    }, { ...CASES[0], width: 800 })
  })

  test("a finger that goes sideways moves the drawing, one that goes up scrolls the page, and neither opens a part", async () => {
    await opened(session, page(LONG), async (tab) => {
      const moved = () => tab.evaluate(() => document.querySelector(".lt-map > svg > g")!.getAttribute("transform"))
      const { x, y } = await tab.evaluate(() => {
        const node = document.querySelector('[data-node="s0"]')!
        scrollBy({ top: node.getBoundingClientRect().top - 200, behavior: "instant" })
        const box = node.getBoundingClientRect()
        return { x: box.left + box.width / 2, y: box.top + box.height / 2 }
      })
      const home = await moved()
      const from = await tab.evaluate(() => scrollY)
      await swipe(tab, x, y, 0, -100)
      assert.ok(await tab.evaluate(() => scrollY) > from + 50)
      assert.equal(await moved(), home)
      await tab.evaluate((from) => scrollTo({ top: from, behavior: "instant" }), from)
      await swipe(tab, x, y, -100, 0)
      assert.equal(await tab.evaluate(() => scrollY), from)
      assert.notEqual(await moved(), home)
      assert.equal(await tab.evaluate(() => document.querySelector("section.lt-inspector")), null)
      // The browser took the first finger to scroll. The key that comes next still opens the part.
      await tab.evaluate(() => document.querySelector<SVGElement>('[data-node="s0"]')!.focus())
      await press(tab, "Enter")
      assert.match(await tab.evaluate(() => document.querySelector("section.lt-inspector")!.textContent!), /About s0/)
    }, NARROW)
  })

  test("a click that is no part of a drag always counts", async () => {
    await opened(session, page(LONG), async (tab) => {
      const about = () => tab.evaluate(() => document.querySelector("section.lt-inspector h4")?.textContent ?? null)
      const { x, y } = await tab.evaluate(() => {
        const node = document.querySelector('[data-node="s0"]')!
        scrollBy({ top: node.getBoundingClientRect().top - 200, behavior: "instant" })
        const box = node.getBoundingClientRect()
        return { x: box.left + box.width / 2, y: box.top + box.height / 2 }
      })
      await swipe(tab, x, y, -100, 0)
      assert.equal(await about(), null, "the drag itself opens nothing")
      // A screen reader sends a click with no pointer before it.
      await tab.evaluate(() => void document.querySelector('[data-node="s1"]')!.dispatchEvent(new MouseEvent("click", { bubbles: true })))
      assert.equal(await about(), "A state called s1")
    }, NARROW)
  })

  test("a pointer that a script made up breaks nothing", async () => {
    await opened(session, page(LONG), async (tab) => {
      await tab.evaluate(() => {
        for (const type of ["pointerdown", "pointerup", "click"]) document.querySelector('[data-node="s0"]')!.dispatchEvent(new PointerEvent(type, { bubbles: true, isPrimary: true, pointerId: 77, buttons: 1 }))
      })
      assert.equal(await tab.evaluate(() => document.querySelector("section.lt-inspector h4")?.textContent), "A state called s0")
      assert.deepEqual(tab.problems.exceptions, [])
    }, NARROW)
  })

  for (const viewport of [CASES[0], PHONE]) {
    test(`nothing moves by itself, from the first paint to the last line: ${viewport.id}`, async () => {
      for (const doc of [demo(), components()]) await opened(session, doc, async (tab, address) => {
        const { identifier } = await tab.send("Page.addScriptToEvaluateOnNewDocument", { source: "window.shifts = []; new PerformanceObserver((list) => { for (const item of list.getEntries()) if (!item.hadRecentInput) shifts.push(`${item.value} ${item.sources.map(({ node }) => node?.parentElement?.outerHTML.slice(0, 80))}`) }).observe({ type: 'layout-shift', buffered: true })" })
        await tab.load(address)
        // Only its own content knows how tall a frame of author HTML is. A reader who gets there before it says so sees the text below move, once.
        await until("the height of every frame", () => tab.evaluate(() => [...document.querySelectorAll<HTMLElement>(".lt-html > div")].every((frame) => frame.offsetHeight > 0)))
        assert.deepEqual(await tab.evaluate(async () => {
          for (let y = 0; y < document.documentElement.scrollHeight; y += innerHeight * 0.7) {
            scrollTo({ top: y, behavior: "instant" })
            await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => setTimeout(resolve, 30))))
          }
          return (window as unknown as { shifts: string[] }).shifts
        }), [])
        await tab.send("Page.removeScriptToEvaluateOnNewDocument", { identifier })
        // Every drawing and picture has its size before what is in it is drawn.
        assert.deepEqual(await tab.evaluate(() => [...document.querySelectorAll<HTMLElement>(".lt-map, .lt-erd > div, .lt-sequence, .lt-chart > svg, .lt-html > div, .lt-zoom img")].filter((item) => !item.style.height && !item.getAttribute("height")).map((item) => item.className)), [])
      }, viewport)
    })
  }

  test("an endless animation waits while it is out of sight, and never stops listening to its author", async () => {
    const doc = page(`# Motion

\`\`\`html live
<style>
  @keyframes turn { to { transform: rotate(1turn) } }
  .endless { width: 40px; height: 40px; background: var(--primary); animation: turn 60s linear infinite }
  .once { animation: turn 60s linear }
  .stop .endless { animation-play-state: paused }
</style>
<div class="endless">A</div><div class="once">B</div><div class="script">C</div><div class="still">D</div><div class="late">E</div>
<script>
  const loop = (name, rate) => { document.querySelector("." + name).animate({ opacity: [1, 0.5] }, { duration: 60000, iterations: Infinity }).playbackRate = rate }
  loop("script", 2)
  loop("still", 0)
  addEventListener("message", ({ data }) => {
    if ("stop" in data) document.body.classList.toggle("stop", data.stop)
    if (data.late) loop("late", 1)
    if (data.ask) parent.postMessage({ times: Object.fromEntries(["endless", "once", "script", "still", "late"].map((name) => [name, document.querySelector("." + name).getAnimations()[0]?.currentTime ?? null])) }, "*")
  })
</script>
\`\`\`

${"More of the page.\n\n".repeat(80)}`)
    await opened(session, doc, async (tab) => {
      const tell = (message: object) => tab.evaluate((message) => document.querySelector("iframe")!.contentWindow!.postMessage(message, "*"), message)
      const times = () => tab.evaluate(() => new Promise<Record<string, number>>((resolve) => {
        const heard = (event: MessageEvent) => { if (event.data.times) { removeEventListener("message", heard); resolve(event.data.times) } }
        addEventListener("message", heard)
        document.querySelector("iframe")!.contentWindow!.postMessage({ ask: true }, "*")
      }))
      const wait = (ms: number) => tab.evaluate((ms) => new Promise((resolve) => setTimeout(resolve, ms)), ms)
      /** What goes on, once what was just done has reached the frame. */
      const moving = async () => {
        await wait(150)
        const before = await times()
        await wait(300)
        const after = await times()
        return Object.keys(after).filter((name) => after[name] !== before[name])
      }
      const go = (top: number) => tab.evaluate((top) => { scrollTo({ top, behavior: "instant" }); return new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))) }, top)
      const listens = async (when: string) => {
        await tell({ stop: true })
        assert.deepEqual(await moving(), ["once", "script"], `${when}: the author stops it`)
        await tell({ stop: false })
        assert.deepEqual(await moving(), ["endless", "once", "script"], `${when}: and lets it go`)
      }
      await listens("before it was ever out of sight")

      await go(3000)
      assert.deepEqual(await moving(), ["once"], "out of sight")
      const stopped = await times()
      await tell({ late: true })
      await wait(1200)
      assert.deepEqual(await moving(), ["once"], "one that began out of sight waits too")
      const back = performance.now()
      await go(0)
      await waitFor(async () => (await times()).endless! > stopped.endless!, { what: "the animation to go on", timeout: 4000 })
      const [now, elapsed] = [await times(), performance.now() - back]
      assert.ok(now.endless! > stopped.endless! && now.endless! - stopped.endless! <= elapsed, `it went on by ${now.endless! - stopped.endless!} ms in ${elapsed} ms`)
      assert.ok(now.script! - stopped.script! <= 2 * elapsed, `the other went on by ${now.script! - stopped.script!} ms in ${elapsed} ms at twice the speed`)
      assert.deepEqual(await moving(), ["endless", "once", "script", "late"])

      await tell({ stop: true })
      assert.deepEqual(await moving(), ["once", "script", "late"], "back in sight: the author stops it")
      await go(3000)
      await wait(150)
      await go(0)
      assert.deepEqual(await moving(), ["once", "script", "late"], "stopped by its author, it is still so when it comes back")
      await go(3000)
      await wait(150)
      await tell({ stop: false })
      assert.deepEqual(await moving(), ["once"], "let go out of sight, it waits")
      await go(0)
      assert.deepEqual(await moving(), ["endless", "once", "script", "late"])
    })
  })

  test("what a color says is also said without it", async () => {
    await opened(session, demo(), async (tab) => {
      // A message that is turned down ends in a cross.
      assert.deepEqual(await tab.evaluate(() => [...document.querySelectorAll(".lt-message")].filter((step) => {
        const end = document.getElementById(step.querySelector(".lt-line")!.getAttribute("marker-end")!.slice(5, -1))!
        const isCross = end.querySelector("path")!.getAttribute("fill") === "none"
        return isCross !== step.hasAttribute("data-refused") || step.getAttribute("aria-label")!.endsWith(", refused") !== step.hasAttribute("data-refused")
      }).length), 0)
      assert.ok(await tab.evaluate(() => document.querySelectorAll(".lt-message[data-refused]").length) > 0)
    })
    await opened(session, demo(), async (tab) => {
      assert.deepEqual(await tab.evaluate(() => [...document.querySelectorAll(".lt-step")].filter((step) => (step.querySelector('.lt-step-label > [aria-label="Refused:"]') !== null) !== step.hasAttribute("data-refused")).length), 0)
    }, PHONE)
    for (const viewport of [CASES[0], PHONE]) await opened(session, components(), async (tab) => {
      // What a replay made of the evidence is in the words of an arrow and of a box.
      const said = await tab.evaluate(() => [...document.querySelectorAll('[data-kind="map"] :is(.lt-edge, .lt-node, .lt-card-link, .lt-card > button)')].filter((part) => ["stale", "changed"].includes(part.getAttribute("data-claim")!)).map((part) => part.textContent!.includes(`(${part.getAttribute("data-claim")})`)))
      assert.deepEqual(said, [true, true, true])
      // The foreign keys of a schema carry the sign of their change.
      const keys = await tab.evaluate(() => [...document.querySelectorAll("[data-kind='schema'] :is(.lt-erd-label, .lt-erd-tie)")].map((key) => [key.getAttribute("data-change"), key.querySelector(".lt-erd-sign")?.textContent ?? null]))
      assert.deepEqual(keys.map(([, sign]) => sign), keys.map(([change]) => ({ added: "+", modified: "~", removed: "-" })[change!] ?? null))
      assert.equal(new Set(keys.map(([change]) => change)).size, 4)
      // Each series of a chart has a texture of its own, in its bars as in its legend.
      const looks = (selector: string) => tab.evaluate((selector) => [...new Set([...document.querySelectorAll('[data-kind="chart"]')[0]!.querySelectorAll(selector)].map((item) => { const fill = item.querySelector('rect[fill^="url"]')?.getAttribute("fill"); return fill ? document.getElementById(fill.slice(5, -1))!.querySelector("path")!.getAttribute("d") : "plain" }))], selector)
      assert.equal((await looks(".lt-mark")).length, 3)
      assert.deepEqual(await looks(".lt-mark"), await looks(".lt-legend li"))
    }, viewport)
  })

  test("an arrow with no words still shows that it changed", async () => {
    const doc = page(`# Map\n\n<SystemMap title="Two" nodes={[{ id: "a" }, { id: "b" }, { id: "c" }]} edges={[{ from: "a", to: "b", change: "added" }, { from: "a", to: "c" }, { from: "b", to: "c", change: "removed" }]} />`)
    await opened(session, doc, async (tab) => {
      const signs = () => tab.evaluate(() => [...document.querySelectorAll(".lt-edge")].map((edge) => `${edge.getAttribute("data-change")} ${edge.querySelector("text")?.textContent ?? ""}`))
      assert.deepEqual(await signs(), ["added +", "null ", "removed -"])
      await tab.click(".lt-segments button:nth-child(2)")
      assert.deepEqual(await signs(), ["null ", "null "], "the system as it is now has nothing marked")
    })
  })
})
