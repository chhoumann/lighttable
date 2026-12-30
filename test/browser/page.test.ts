import assert from "node:assert/strict"
import { spawn, type ChildProcess } from "node:child_process"
import path from "node:path"
import { after, before, describe, test } from "node:test"
import { pathToFileURL } from "node:url"
import { commit, components as newComponents, document as page, lighttable, newRepo, ok, ONE_SIDED, oneSided, readCaptureFile, ROOT, write } from "../fixture.ts"
import { Tab, waitFor } from "./chrome.ts"
import { browser, CASES, components, demo, opened, press, SHIFT, SHOTS, still } from "./session.ts"

/* The page with every component but the atlas ones, in headless Chrome. LIGHTTABLE_SHOTS=<dir> keeps a 2x screenshot of each state. */

const session = browser()
let url: string
let server: ChildProcess

before(async () => {
  server = spawn(process.execPath, [path.join(ROOT, "dist/cli.js"), "serve", "--dir", newComponents()])
  url = await new Promise((resolve, reject) => {
    let output = ""
    server.stdout!.on("data", (chunk) => {
      const match = /http:\S+/.exec(output += chunk)
      if (match) resolve(match[0])
    })
    server.on("close", () => reject(new Error(output)))
  })
})
after(() => void server?.kill("SIGINT"))

interface FrameState { height: number; overflow: string; tokens: Record<string, string>; scheme: string; ink: string; font: string; scrolls: boolean; content: number; origin: string; reached: boolean }

/** Reads the sandboxed frames from inside, over DevTools sessions of their own: the page itself cannot. */
async function frameStates(tab: Tab): Promise<FrameState[]> {
  const { targetInfos } = await session.cdp.send("Target.getTargets")
  const frames = targetInfos.filter((item: { type: string; browserContextId: string }) => item.type === "iframe" && item.browserContextId === tab.browserContextId)
  return Promise.all(frames.map(async ({ targetId }: { targetId: string }) => {
    const { sessionId } = await session.cdp.send("Target.attachToTarget", { targetId, flatten: true })
    const expression = `(() => { const style = getComputedStyle(document.documentElement); let reached = false; try { reached = Boolean(parent.document) } catch {}
      return { height: innerHeight, overflow: style.overflowY, tokens: Object.fromEntries(${JSON.stringify(TOKENS)}.map((name) => [name, style.getPropertyValue(name).trim()])), scheme: style.colorScheme, ink: getComputedStyle(document.body).color, font: [...document.fonts].map((face) => face.family + " " + face.status).join(),
        scrolls: document.documentElement.scrollHeight > innerHeight || document.documentElement.scrollWidth > innerWidth, content: Math.ceil(Math.max(document.body.scrollHeight, document.body.getBoundingClientRect().height)), origin: self.origin, reached } })()`
    const { result } = await session.cdp.send("Runtime.evaluate", { expression, returnByValue: true }, sessionId)
    await session.cdp.send("Target.detachFromTarget", { sessionId })
    return result.value as FrameState
  }))
}
const TOKENS = ["--background", "--foreground", "--card", "--muted", "--muted-foreground", "--border", "--accent", "--destructive", "--success", "--chart-1", "--chart-5"]

const pageState = (names: string[]) => {
  const root = document.documentElement
  const style = getComputedStyle(root)
  return { theme: root.dataset.theme, tokens: Object.fromEntries(names.map((name) => [name, style.getPropertyValue(name).trim()])), ink: getComputedStyle(document.body).color, overflow: root.scrollWidth - root.clientWidth, frames: [...document.querySelectorAll("iframe")].map((frame) => frame.getBoundingClientRect().height) }
}

describe("pages of their own", { concurrency: 4 }, () => {
  test("a page opened straight from disk works, with no server and no errors", async () => {
    const built = newComponents()
    ok(await lighttable(["build", "--dir", built]))
    const tab = await Tab.open(session.cdp)
    try {
      await tab.configure({ ...CASES[0] })
      await tab.load(pathToFileURL(path.join(built, "dist/index.html")).href)
      assert.equal(await tab.evaluate(() => document.querySelectorAll(".lt-figure").length), 8)
      assert.deepEqual(tab.takeProblems(), { consoleErrors: [], exceptions: [], failedRequests: [] })
    } finally {
      await tab.close()
    }
  })

  test("a frame sized by the window's height settles, and hides nothing", async () => {
    const doc = page(["<Html>\n<section style=\"height: 100vh\">a</section><p>after</p>\n</Html>", "<Html>\n<p>plain</p>\n</Html>", "<Html>\n<style>body { min-height: 100vh }</style><p>x</p>\n</Html>", "<Html>\n<p id=\"p\">grows</p><script>setTimeout(() => { p.style.height = '700px' }, 700)</script>\n</Html>"].join("\n\n"))
    await opened(session, doc, async (tab) => {
      const heights = () => tab.evaluate(() => [...document.querySelectorAll("iframe")].map((frame) => frame.getBoundingClientRect().height))
      const seen: number[][] = []
      for (let i = 0; i < 8; i++) {
        await new Promise((resolve) => setTimeout(resolve, 500))
        seen.push(await heights())
      }
      assert.deepEqual(seen.at(-1), seen.at(-4), "every frame settles")
      const [hero, plain, tall, late] = seen.at(-1)!
      assert.ok(hero! >= 900 && hero! < 1100, `100vh and a paragraph: ${hero}`)
      assert.ok(plain! < 80, `a paragraph: ${plain}`)
      assert.ok(tall! <= 910, `a page as tall as the window: ${tall}`)
      assert.ok(late! > 700 && late! < 800, `content that grew on its own: ${late}`)
      const frames = await frameStates(tab)
      assert.ok(frames.every((frame) => frame.content <= frame.height || frame.overflow === "auto"), "what does not fit can be scrolled to")
    })
  })

  test("a map too large to read whole moves and zooms", async () => {
    const nodes = Array.from({ length: 24 }, (_, i) => ({ id: `service-${i}` }))
    const edges = nodes.slice(1).map(({ id }, i) => ({ from: `service-${i % 3 ? i : Math.floor(i / 3)}`, to: id }))
    await opened(session, page(`<SystemMap nodes={${JSON.stringify(nodes)}} edges={${JSON.stringify(edges)}} />`), async (tab) => {
      const zoomed = () => tab.evaluate(() => document.querySelector(".lt-map svg g[transform]")!.getAttribute("transform"))
      const home = await zoomed()
      await tab.click('.lt-map-tools [aria-label="Zoom in"]')
      assert.notEqual(await zoomed(), home)
      await tab.click('.lt-map-tools [aria-label="Reset the view"]')
      assert.equal(await zoomed(), home)
    })
  })

  test("a hash that is not an address leaves the page standing", async () => {
    await opened(session, page("# Here\n\n## There"), async (tab, address) => {
      await tab.load(`${address}#100%`)
      assert.equal(await tab.evaluate(() => document.querySelector("h1")?.textContent), "Here")
    })
  })

  // What the reader sees of a source: its lines, all with a height, and how many carry a highlighter's color.
  const evidence = (tab: Tab, inside: string) => tab.evaluate((sel) => {
    const rows = [...document.querySelectorAll(`${sel} .lt-row`)]
    return { page: document.querySelectorAll(".lt-article h1, .lt-article h2").length, rows: rows.length, hidden: rows.filter((row) => !row.checkVisibility() || row.getBoundingClientRect().height < 10).length, text: rows.map((row) => row.textContent).join("\n"), colors: document.querySelectorAll(`${sel} .lt-code [class^="hljs-"]`).length }
  }, inside)
  const DRAWER = ".lt-drawer[data-open] .lt-evidence"
  const closeDrawer = async (tab: Tab) => {
    await tab.click('.lt-drawer[data-open] [aria-label="Close"]')
    assert.equal(await tab.evaluate(() => document.querySelector(".lt-drawer[data-open]")), null)
  }

  test("every verified edge and every node of a captured map opens its evidence", async () => {
    await opened(session, components(), async (tab) => {
      const { edges, nodes, headings } = await tab.evaluate(() => ({
        edges: [...document.querySelectorAll('.lt-edge[data-edge="verified"]')].map((edge) => edge.getAttribute("aria-label")!),
        nodes: [...document.querySelectorAll(".lt-node")].map((node) => node.getAttribute("data-node")!),
        headings: document.querySelectorAll(".lt-article h1, .lt-article h2").length,
      }))
      assert.deepEqual([edges.length, nodes.length], [3, 8])
      assert.ok(edges.includes("consumer to retry, sends through, verified") && nodes.includes("consumer"))
      for (const selector of [...edges.map((label) => `.lt-edge[aria-label="${label}"] .lt-hit`), ...nodes.map((id) => `.lt-node[data-node="${id}"] rect`)]) {
        await tab.click(selector)
        // An arrow is its evidence. A box says what it is first, and cites from there.
        if (selector.startsWith(".lt-node")) await tab.click(".lt-inspector [data-part='Evidence'] .lt-ref")
        const seen = await evidence(tab, DRAWER)
        assert.deepEqual(tab.problems, { consoleErrors: [], exceptions: [], failedRequests: [] }, selector)
        assert.deepEqual([seen.page, seen.hidden], [headings, 0], `${selector} leaves the page standing`)
        assert.ok(seen.rows > 0 && seen.text.trim(), `${selector} shows its evidence`)
        if (/consumer to retry|"consumer"/.test(selector)) {
          assert.match(await tab.evaluate((sel) => document.querySelector(sel)!.textContent!, DRAWER), /src\/queue\/consume\.ts/, `${selector} cites the consumer's own code`)
          assert.ok(seen.colors > 0, `${selector} shows it highlighted`)
        }
        await closeDrawer(tab)
      }
    })
  })

  test("on paper nothing floats, and the last page ends with the document", async () => {
    for (const doc of [demo(), components()]) await opened(session, doc, async (tab) => {
      await tab.evaluate(() => scrollTo(0, 5000))
      await tab.send("Emulation.setEmulatedMedia", { media: "print" })
      // An A4 page upright, one on its side, and an A3 one, which has room for the contents.
      for (const width of [718, 1047, 1512]) {
        await tab.send("Emulation.setDeviceMetricsOverride", { width, height: 1000, deviceScaleFactor: 0, mobile: false })
        assert.deepEqual(await tab.evaluate(() => {
          const floats = [...document.querySelectorAll("body *")].filter((item) => item.checkVisibility({ visibilityProperty: true }) && /fixed|sticky/.test(getComputedStyle(item).position) && !item.closest(".lt-lines")).map((item) => item.className)
          const below = document.documentElement.scrollHeight - document.querySelector(".lt-article")!.getBoundingClientRect().bottom - scrollY
          return { floats, below: Math.abs(below) <= 1 ? 0 : below }
        }), { floats: [], below: 0 }, `${width} pixels`)
      }
      // A page is laid out for paper in one go, so no script draws a figure again for it.
      await tab.send("Page.addScriptToEvaluateOnNewDocument", { source: "window.ResizeObserver = class { observe() {} disconnect() {} unobserve() {} }" })
      await tab.send("Emulation.setEmulatedMedia", { media: "screen" })
      await tab.configure(CASES[0])
      await tab.reload()
      await tab.send("Emulation.setEmulatedMedia", { media: "print" })
      await tab.send("Emulation.setDeviceMetricsOverride", { width: 718, height: 1000, deviceScaleFactor: 0, mobile: false })
      assert.deepEqual(await tab.evaluate(() => [...document.querySelectorAll(".lt-map, .lt-lanes, .lt-erd")].flatMap((item) => {
        const page = document.querySelector(".lt-article")!.getBoundingClientRect()
        const { left, right } = (item.matches(".lt-lanes") ? item : item.firstElementChild!).getBoundingClientRect()
        const beside = item.closest(".lt-map-body")?.querySelector("nav")?.checkVisibility()
        return right > page.right + 1 || left < page.left - 1 || beside ? [`${item.className} from ${left} to ${right} on a page from ${page.left} to ${page.right}`] : []
      })), [], "every drawing is whole")
    })
  })

  test("a finger has 44 pixels to hit, with nothing in the way", async () => {
    for (const doc of [demo(), components()]) await opened(session, doc, async (tab) => {
      assert.deepEqual(await tab.evaluate(async () => {
        const missed: string[] = []
        for (const item of document.querySelectorAll<HTMLElement>(".lt-segments button, button.lt-hunk-header, .lt-source, .lt-files summary, .lt-migrations button, .lt-ref, .lt-table td > .lt-cite:only-child, .lt-brand")) {
          // A word in a sentence is as tall as its line.
          if (!item.checkVisibility() || (item.matches("td > *") && item.textContent !== item.parentElement!.textContent)) continue
          if (!item.closest(".lt-top")) item.scrollIntoView({ block: "center", behavior: "instant" })
          // A name on two lines is hit on either.
          const { left, width, top, height } = item.getBoundingClientRect()
          const reach = Math.max(height, 44) / 2 - 1
          for (const y of [-reach, 0, reach]) {
            const hit = document.elementFromPoint(left + Math.min(width / 2, 20), top + height / 2 + y)
            if (!hit || !item.contains(hit)) { missed.push(`${item.className || item.localName} "${item.textContent!.slice(0, 24)}" at ${y}`); break }
          }
        }
        return missed
      }), [])
    }, CASES[2])
  })

  for (const viewport of CASES) {
    test(`the drawer takes focus as it opens, and only the keyboard draws a ring: ${viewport.id}`, async () => {
      await opened(session, components(), async (tab) => {
        const focused = (selector: string) => tab.evaluate((sel) => {
          const [element, active] = [document.querySelector(sel)!, document.activeElement!]
          const { outlineStyle, outlineWidth } = getComputedStyle(element)
          return { active: active === element ? "it" : active.getAttribute("aria-label") ?? active.tagName, outline: outlineStyle === "none" ? "none" : `${outlineWidth} ${outlineStyle}` }
        }, selector)
        const [quiet, ring] = [{ active: "it", outline: "none" }, { active: "it", outline: "2px solid" }]
        const close = '.lt-drawer[data-open] [aria-label="Close"]'
        for (const motion of ["no-preference", "reduce"]) {
          await tab.send("Emulation.setEmulatedMedia", { features: [{ name: "prefers-color-scheme", value: viewport.scheme }, { name: "prefers-reduced-motion", value: motion }] })
          for (const [name, target, inside] of [viewport.mobile ? ["edge", 'button.lt-card-link[data-edge="verified"]', ""] : ["edge", '.lt-edge[aria-label="consumer to retry, sends through, verified"]', " .lt-hit"], ["claim", '.lt-cite[data-ref="lt:budget"]', " span"], ["bar", '.lt-mark[data-bar="third"]', ""]] as const) {
            const when = `${name}, motion ${motion}`
            await still(tab)
            await tab.click(target + inside)
            assert.deepEqual(await focused(close), quiet, `a click moves focus into the drawer: ${when}`)
            await still(tab)
            await closeDrawer(tab)
            if (SHOTS) await tab.screenshot(path.join(SHOTS, `${viewport.id}-closed-${name}-${motion}.png`))
            assert.deepEqual(await focused(target), quiet, `closing by mouse leaves no outline: ${when}`)
            await press(tab, "Tab")
            assert.notEqual((await focused(target)).active, "it")
            await press(tab, "Tab", SHIFT)
            assert.deepEqual(await focused(target), ring, `Tab draws the ring: ${when}`)
            await press(tab, "Enter")
            await waitFor(() => tab.evaluate((sel) => document.querySelector(sel) !== null, close), { what: "the drawer" })
            assert.deepEqual(await focused(close), ring, `Enter moves focus into the drawer: ${when}`)
            await press(tab, "Escape")
            await waitFor(() => tab.evaluate((sel) => document.querySelector(sel) === null, close), { what: "the drawer to close" })
            assert.deepEqual(await focused(target), ring, `Escape gives the ring back: ${when}`)
          }
        }
      }, viewport)
    })
  }

  test("every file a page does not discuss opens on its lines, and its hunk in the drawer", async () => {
    await opened(session, components(), async (tab) => {
      const [files, headings] = await tab.evaluate(() => [[...document.querySelectorAll('[data-kind="undiscussed"] summary')].map((item) => item.textContent!), document.querySelectorAll(".lt-article h1, .lt-article h2").length] as const)
      assert.equal(files.length, 5)
      assert.ok(files.includes("run-tests.mjs+6-0"), "one of them is a file the change adds")
      for (let i = 1; i <= files.length; i++) {
        const file = `[data-kind="undiscussed"] details:nth-child(${i})`
        await tab.click(`${file} summary`)
        const seen = await evidence(tab, file)
        assert.deepEqual(tab.problems, { consoleErrors: [], exceptions: [], failedRequests: [] }, file)
        assert.deepEqual([seen.page, seen.hidden], [headings, 0], `${file} leaves the page standing`)
        assert.ok(seen.rows > 0 && seen.colors > 0, `${file} shows its lines, highlighted`)
        await tab.click(`${file} .lt-hunk-header`)
        assert.equal((await evidence(tab, DRAWER)).text, seen.text, `the drawer shows the hunk of ${file}`)
        await closeDrawer(tab)
      }
    })
  })

  test("a hunk that only adds or only removes lines opens in both views, and a file without lines says why", async () => {
    const { repo, first } = newRepo(ONE_SIDED.before)
    const second = oneSided(repo)
    const doc = page("")
    // Two captures of one change: a diff that is shown whole leaves no file of its own undiscussed.
    await Promise.all(["change", "shown"].map(async (id) => ok(await lighttable(["capture", "--dir", doc, "--id", id, "--kind", "git-diff", "--repo", repo, "--base", first, "--head", second]))))
    const { files } = readCaptureFile(doc, "change", "git-diff")
    write(doc, { "index.mdx": `# Files\n\n<UndiscussedFiles capture="change" />\n\n<Diff capture="shown" />\n\n${files.map((_, i) => `[file ${i}](lt:shown#/files/${i})`).join(" ")}\n` })
    await opened(session, doc, async (tab) => {
      const at = (path: string) => files.findIndex((file) => file.path === path)
      const inFile = (kind: string, i: number) => `[data-kind="${kind}"] details:nth-child(${i + 1})`
      const quiet = (inside: string) => tab.evaluate((sel) => document.querySelector(`${sel} > .lt-quiet`)?.textContent, inside)
      for (const [i, file] of files.entries()) {
        await tab.click(`${inFile("undiscussed", i)} summary`)
        await tab.click(`.lt-cite[data-ref="lt:shown#/files/${i}"]`)
        for (const inside of [inFile("undiscussed", i), inFile("diff", i), DRAWER]) {
          const { page, rows, hidden, colors } = await evidence(tab, inside)
          assert.deepEqual([page, hidden], [1, 0])
          assert.ok(file.hunks.length ? rows > 0 && colors > 0 : rows === 0 && await quiet(inside), `${file.path} in ${inside}`)
        }
        await closeDrawer(tab)
      }
      await tab.click('[data-kind="diff"] .lt-segments button:nth-child(2)')
      // Each row of a split view as the kinds of its two sides.
      const sides = (path: string) => tab.evaluate((sel) => [...document.querySelectorAll(`${sel} .lt-row`)].map((row) => [...row.querySelectorAll(".lt-side")].map((side) => side.getAttribute("data-kind")).join()), inFile("diff", at(path)))
      assert.deepEqual(await sides("new.ts"), Array(3).fill("none,add"))
      assert.deepEqual(await sides("deleted.ts"), Array(3).fill("del,none"))
      assert.deepEqual((await sides("inserted.ts")).filter((kinds) => kinds !== "context,context"), ["none,add"])
      assert.deepEqual((await sides("removed.ts")).filter((kinds) => kinds !== "context,context"), ["del,none"])
      if (SHOTS) await tab.screenshot(path.join(SHOTS, "one-sided-split.png"))
    })
  })

  test("notes on two diffs from one capture name their file and lead back to it", async () => {
    const { repo, first } = newRepo({ "a.ts": "1\n", "b.ts": "1\n" })
    commit(repo, { "a.ts": "2\n", "b.ts": "2\n" })
    const doc = page('<Diff capture="change" file="a.ts" />\n\n<Diff capture="change" file="b.ts" />')
    ok(await lighttable(["capture", "--dir", doc, "--id", "change", "--kind", "git-diff", "--repo", repo, "--base", first]))
    await opened(session, doc, async (tab) => {
      const ids = await tab.evaluate(() => [...document.querySelectorAll("figure")].map((figure) => figure.id))
      assert.deepEqual(ids, ["diff-change-a-ts", "diff-change-b-ts"])
      await tab.evaluate(() => (document.querySelectorAll(".lt-note-button")[1] as HTMLElement).click())
      await waitFor(() => tab.evaluate(() => document.activeElement?.id === "lt-note"), { what: "the note field" })
      await tab.send("Input.insertText", { text: "Why?" })
      await tab.click('.lt-feedback [type="submit"]')
      await waitFor(() => tab.evaluate(() => document.querySelector(".lt-feedback li a") !== null), { what: "the note" })
      assert.deepEqual(await tab.evaluate(() => { const link = document.querySelector(".lt-feedback li a")!; return [link.textContent, link.getAttribute("href")] }), ["b.ts", "#diff-change-b-ts"])
      assert.ok(await tab.evaluate(() => Object.keys(localStorage).some((key) => key.includes(location.pathname))), "kept under this page's own address")
    })
  })
})

describe("the page", { concurrency: CASES.length }, () => {
  for (const viewport of CASES) {
    test(viewport.id, { timeout: 60_000 }, async () => {
      const tab = await Tab.open(session.cdp)
      const escape = () => press(tab, "Escape")
      const center = (selector: string) => tab.evaluate((sel) => document.querySelector(sel)!.scrollIntoView({ block: "center" }), selector)
      const show = async (selector: string) => {
        await still(tab)
        await center(selector)
      }
      const drawer = () => tab.evaluate(() => document.querySelector(".lt-drawer[data-open]")?.textContent ?? null)
      const noOverflow = async (when: string) => assert.equal((await tab.evaluate(pageState, [])).overflow, 0, `${when} overflows sideways`)
      const until = (what: string, check: () => Promise<unknown>) => waitFor(async () => Boolean(await check()), { what, timeout: 5000 })
      const shot = async (name: string) => {
        if (!SHOTS) return
        await still(tab)
        await tab.screenshot(path.join(SHOTS, `${viewport.id}-${name}.png`))
      }
      // A smooth scroll that starts while another is running can lose to it.
      const settled = () => tab.evaluate(async () => {
        for (let last = -1; last !== scrollY; await new Promise((resolve) => setTimeout(resolve, 120))) last = scrollY
      })
      try {
        await tab.configure(viewport)
        await tab.load(url)

        // Every frame has its height before anyone scrolls to it: the first is five screens down.
        await until("the frames to report their heights", async () => (await tab.evaluate(pageState, [])).frames.every((height) => height > 20))
        assert.equal(await tab.evaluate(() => scrollY), 0)
        assert.ok(await tab.evaluate(() => document.querySelector("iframe")!.getBoundingClientRect().top > innerHeight * 3))
        await noOverflow("the page")
        await shot("page")
        assert.deepEqual(await tab.evaluate(() => [...document.querySelectorAll(".lt-figure")].map((item) => item.getAttribute("data-kind"))), ["waterfall", "chart", "chart", "diff", "code", "undiscussed", "map", "schema"])
        // All of it starts at one edge, and is as wide as its kind is read, where the window has the room.
        const { lefts, widths, canvas } = await tab.evaluate(() => {
          const box = (item: Element) => item.getBoundingClientRect()
          const [article, parts] = [document.querySelector(".lt-article")!, [...document.querySelectorAll(".lt-article > *")]]
          const widest = (selector: string) => Math.max(...parts.filter((item) => item.matches(selector)).map((item) => Math.round(box(item).width)))
          return { lefts: parts.map((item) => Math.round(box(item).left - box(article).left)), canvas: Math.round(box(article).width), widths: ["p", ".lt-callout, .lt-html, .lt-figure:not([data-wide])", "[data-wide='table']", "[data-wide='canvas']"].map(widest) }
        })
        assert.deepEqual([...new Set(lefts)], [0], "one edge on the left")
        assert.deepEqual(widths, [660, 704, 960, 1160].map((width) => Math.min(width, canvas)))
        assert.equal(canvas, viewport.mobile ? 354 : 1160)

        // One bar, once: with the page scrolled, nothing else spans its top, and the chrome names the document a single time.
        await tab.evaluate(() => scrollTo(0, 1200))
        await settled()
        assert.deepEqual(await tab.evaluate((title) => {
          const bars = [...document.querySelectorAll(".lt-shell *")].filter((item) => {
            const { top, width } = item.getBoundingClientRect()
            return ["sticky", "fixed"].includes(getComputedStyle(item).position) && item.checkVisibility({ visibilityProperty: true, opacityProperty: true }) && top < 120 && width > innerWidth * 0.6
          })
          const named = [...document.querySelectorAll(".lt-shell *")].filter((item) => !item.closest(".lt-article") && !item.children.length && item.textContent === title)
          return [bars.map((item) => item.className), named.length]
        }, "Every other component"), [["lt-top"], 1])
        await tab.evaluate(() => scrollTo(0, 0))

        // A value that moved reads as a sentence does. Nothing is struck out, and no widget asks for a decision.
        assert.deepEqual(await tab.evaluate(() => [...document.querySelectorAll(".lt-article p:first-of-type .lt-cite")].map((item) => item.textContent)), ["5 (from 3)", "3,000 (from 600)", "The budget check (stale)", "the retry tests (stale)"])
        assert.equal(await tab.evaluate(() => [...document.querySelectorAll(".lt-article *")].filter((item) => getComputedStyle(item).textDecorationLine.includes("line-through")).length), 0)
        assert.doesNotMatch(await tab.evaluate(() => document.querySelector("main")!.textContent!), /Decision/)

        // A claim opens its source; Escape closes it with the page where it was and the claim in focus.
        const open = async (name: string, selector: string, expected: RegExp[], inside?: () => Promise<void>) => {
          await center(selector)
          const place = () => tab.evaluate((sel) => document.querySelector(sel)!.getBoundingClientRect().top, selector)
          const inPlace = async (when: string) => until(`${selector} ${when}`, async () => Math.abs(await place() - before) < 2)
          const before = await place()
          await tab.click(selector)
          await until(`the drawer for ${selector}`, drawer)
          await still(tab)
          const text = (await drawer())!
          for (const pattern of expected) assert.match(text, pattern)
          await inPlace("to stay where it was clicked")
          if (!viewport.mobile) assert.ok(await tab.evaluate(() => document.querySelector(".lt-article")!.getBoundingClientRect().right <= document.querySelector(".lt-drawer")!.getBoundingClientRect().left), "the drawer covers nothing")
          await noOverflow("the open drawer")
          await inside?.()
          await shot(name)
          await escape()
          await until("the drawer to close", async () => (await drawer()) === null)
          await still(tab)
          await inPlace("to stay as the drawer closes")
          assert.ok(await tab.evaluate((sel) => document.activeElement === document.querySelector(sel), selector), "focus returns to what opened it")
        }
        await open("drawer-stale", '.lt-cite[data-ref="lt:budget"]', [/node --input-type=module/, /[0-9a-f]{64}/, /stale/, /Original exit 0Replayed exit 1/, /over budget by 1000 ms/, /Setup, run in the export first/], async () => {
          // A ten-line command and a six-line setup leave the facts and the evidence on the first screen.
          const seen = await tab.evaluate(() => {
            const body = document.querySelector(".lt-drawer-body")!.getBoundingClientRect()
            const bottom = (selector: string) => document.querySelector(`.lt-drawer ${selector}`)!.getBoundingClientRect().bottom
            return { fold: body.bottom, exit: bottom('[data-fact="Exit code"]'), source: bottom('[data-fact="Source"]'), sha: bottom('[data-fact="SHA-256"]'), evidence: bottom(".lt-compare .lt-row"), setup: document.querySelector<HTMLDetailsElement>(".lt-drawer .lt-more")!.open }
          })
          for (const key of ["exit", "source", "sha", "evidence"] as const) assert.ok(seen[key] <= seen.fold, `${key} is below the fold`)
          assert.equal(seen.setup, false)
          const height = () => tab.evaluate(() => document.querySelector(".lt-command pre")!.getBoundingClientRect().height)
          const folded = await height()
          await tab.click(".lt-command .lt-link")
          assert.ok(await height() > folded + 60, "the whole command unfolds")
          await tab.click(".lt-command .lt-link")
          assert.equal(await height(), folded)
        })
        await open("drawer-changed", '.lt-cite[data-ref="lt:policy#/retries"]', [/scripts\/policy\.mjs/, /\/retries5\(from 3\)/])
        await open("drawer-no-tests", '.lt-cite[data-ref="lt:tests"]', [/ran no tests, so it proves nothing/])
        await open("drawer-span", '.lt-span[data-span="c3"]', [/trace\.json/, /[0-9a-f]{64}/, /did not answer/])
        await open("drawer-bar", '.lt-mark[data-bar="third"]', [/latency\.json/, /"third": 6/])
        await open("drawer-hunk", ".lt-hunk-header", [/@@ -1,16 \+1,19 @@/, /jitter/])
        await tab.click('[data-node="retry"]')
        await tab.click(".lt-inspector [data-part='Evidence'] .lt-ref")
        await until("the drawer from the panel", drawer)
        assert.match((await drawer())!, /src\/delivery\/policy\.ts#L1-L18.*worstCaseMs/)
        await shot("drawer-node")
        await escape()
        await until("the drawer to close", async () => (await drawer()) === null)
        await escape()
        assert.equal(await tab.evaluate(() => document.activeElement?.getAttribute("data-node")), "retry", "a second Escape closes the panel, back at its box")

        // Edges: solid only with evidence, never behind a box, and each one can be clicked where it is drawn.
        await show('[data-kind="map"]')
        assert.deepEqual(await tab.evaluate(() => [...document.querySelectorAll(".lt-edge, .lt-card-link")].map((edge) => edge.getAttribute("data-edge")).sort()), [...Array(6).fill("author-drawn"), ...Array(3).fill("verified")])
        const edges = await tab.evaluate(() => {
          const boxes = [...document.querySelectorAll(".lt-node")].map((node) => ({ id: node.getAttribute("data-node"), box: node.querySelector("rect")!.getBoundingClientRect() }))
          return [...document.querySelectorAll<SVGGElement>(".lt-edge")].map((edge) => {
            const line = edge.querySelector<SVGPathElement>(".lt-hit")!
            const [name, ends] = [edge.getAttribute("aria-label")!, edge.getAttribute("aria-label")!.split(",")[0]!.split(" to ")]
            const matrix = line.getScreenCTM()!
            const points = Array.from({ length: 41 }, (_, i) => line.getPointAtLength((line.getTotalLength() * i) / 40).matrixTransform(matrix))
            const behind = boxes.filter(({ id, box }) => !ends.includes(id!) && points.some((at) => at.x > box.left && at.x < box.right && at.y > box.top && at.y < box.bottom)).map(({ id }) => id)
            const own = points.filter((at) => document.elementFromPoint(at.x, at.y)?.closest(".lt-edge") === edge).length
            return { name, behind, own }
          })
        })
        for (const edge of edges) {
          assert.deepEqual(edge.behind, [], `${edge.name} runs behind a box`)
          assert.ok(edge.own >= 20, `${edge.name} answers at ${edge.own} of 41 points along it`)
        }
        await shot("map")

        // The assumption: without time-matched logs there are fewer spans, and the count says so.
        const spans = () => tab.evaluate(() => [document.querySelectorAll(".lt-waterfall li:not([data-off])").length, parseInt(document.querySelector('[data-stat="spans"]')!.textContent!), document.querySelector(".lt-waterfall ol")!.getBoundingClientRect().height] as const)
        const all = await spans()
        assert.deepEqual(all.slice(0, 2), [8, 8])
        await show('[data-kind="waterfall"]')
        await shot("waterfall")
        await tab.click(".lt-toggles input")
        await still(tab)
        const fewer = await spans()
        assert.deepEqual(fewer.slice(0, 2), [6, 6])
        assert.ok(fewer[2] < all[2] - 40, "the removed rows fold away")

        await show('[data-kind="diff"]')
        await shot("diff-unified")
        await tab.click(".lt-segments button:nth-child(2)")
        await until("the split diff", () => tab.evaluate(() => document.querySelector('[data-kind="diff"] .lt-lines')!.getAttribute("data-view") === "split"))
        await noOverflow("the split diff")
        await shot("diff-split")
        assert.ok(await tab.evaluate(() => document.querySelectorAll('[data-kind="diff"] .lt-code mark').length > 3 && document.querySelectorAll('[data-kind="diff"] .hljs-keyword').length > 5))

        // The bar counts what moved, and each count walks its claims and wraps around.
        assert.deepEqual(await tab.evaluate(() => [...document.querySelectorAll(".lt-top .lt-jump")].map((item) => item.getAttribute("aria-label"))), ["Next stale claim, 3 stale", "Next changed claim, 4 changed"])
        const jump = async (index: number, selector: string) => {
          await settled()
          await tab.evaluate(() => scrollTo(0, 1e6))
          await tab.evaluate((at) => document.querySelectorAll<HTMLElement>(".lt-jump")[at]!.click(), index)
          await until(`the jump to ${selector}`, () => tab.evaluate((sel) => { const { top, bottom } = document.querySelector(sel)!.getBoundingClientRect(); return top > 60 && bottom < innerHeight }, selector))
        }
        await jump(0, '.lt-cite[data-ref="lt:budget"]')
        await jump(0, '.lt-cite[data-ref="lt:tests"]')
        await jump(1, '.lt-cite[data-ref="lt:policy#/retries"]')
        await settled()

        // The contents follow the reader. On a phone they wait behind a button.
        const current = () => tab.evaluate(() => document.querySelector('.lt-rail [aria-current="location"]')?.textContent)
        for (const [id, text] of [["charts", "Charts"], ["a-captured-map", "A captured map"]] as const) {
          await tab.evaluate((at) => { document.getElementById(at)!.scrollIntoView() }, id)
          await until(`"${text}" to be current`, async () => (await current()) === text)
        }
        // Every heading a link leads to stops in full view below the bar.
        for (const drawerOpen of viewport.mobile ? [false] : [false, true]) {
          if (drawerOpen) await tab.evaluate(() => (document.querySelector('.lt-top [aria-label^="Evidence"]') as HTMLElement).click())
          await still(tab)
          const ids = await tab.evaluate(() => [...document.querySelectorAll<HTMLAnchorElement>(".lt-rail li a")].map((link) => link.hash.slice(1)))
          assert.ok(ids.length > 4)
          for (const id of ids) {
            await tab.evaluate((at) => document.querySelector<HTMLElement>(`.lt-rail a[href="#${at}"]`)!.click(), id)
            const [heading, bars, bottom] = await tab.evaluate((at) => [document.getElementById(at)!.getBoundingClientRect().top, document.querySelector(".lt-top")!.getBoundingClientRect().bottom, document.documentElement.scrollHeight - scrollY - innerHeight], id)
            assert.ok(heading! >= bars! + 16 && (heading! <= bars! + 40 || bottom! < 2), `#${id} stops at ${heading}, the bar ends at ${bars}`)
          }
          if (drawerOpen) await escape()
        }
        const rail = () => tab.evaluate(() => { const { left } = document.querySelector(".lt-rail")!.getBoundingClientRect(); return left >= 0 })
        assert.equal(await rail(), !viewport.mobile)
        if (viewport.mobile) {
          await tab.click(".lt-menu")
          await until("the contents to open", rail)
          await shot("contents")
          await escape()
          await until("the contents to close", async () => !(await rail()))
        }

        // The author's HTML follows the theme live, fits its content, and has no way out of its sandbox.
        await show(".lt-html")
        for (const flip of [false, true]) {
          if (flip) await tab.click("[data-theme-toggle]")
          const theme = flip === (viewport.scheme === "light") ? "dark" : "light"
          await until(`the ${theme} theme`, async () => (await tab.evaluate(pageState, [])).theme === theme)
          const outer = await tab.evaluate(pageState, TOKENS)
          assert.ok(Object.values(outer.tokens).every(Boolean), "every token has a value")
          await until(`the frames' ${theme} tokens`, async () => (await frameStates(tab)).every((frame) => frame.tokens["--background"] === outer.tokens["--background"] && !frame.scrolls))
          const inner = await frameStates(tab)
          assert.equal(inner.length, 2)
          for (const frame of inner) {
            assert.deepEqual([frame.tokens, frame.ink, frame.scheme, frame.origin, frame.reached], [outer.tokens, outer.ink, theme, "null", false])
            assert.match(frame.font, /Inter Variable loaded/, "the page hands its fonts in")
          }
          const heights = (await tab.evaluate(pageState, [])).frames
          assert.deepEqual(heights.map(Math.round).sort(), inner.map((frame) => frame.content).sort(), "each frame is as tall as its content")
          if (!flip) await shot("html")
          await noOverflow(`the ${theme} theme`)
        }

        // Back to the theme this run is named for.
        await tab.click("[data-theme-toggle]")
        await until("the first theme", async () => (await tab.evaluate(pageState, [])).theme === viewport.scheme)

        // A note on a heading lands in this browser's list and leaves as Markdown.
        await tab.evaluate(() => (document.querySelector("h2 .lt-note-button") as HTMLElement).click())
        await until("the note field", () => tab.evaluate(() => document.activeElement?.id === "lt-note"))
        await tab.send("Input.insertText", { text: "Say which receiver was slow" })
        await tab.click('.lt-feedback [type="submit"]')
        await until("the note to be saved", () => tab.evaluate(() => Object.entries(localStorage).some(([key, value]) => key.startsWith("lighttable:notes:") && value.includes("a-trace") && value.includes("Say which receiver was slow"))))
        // And one on selected text.
        await escape()
        await tab.evaluate(() => { document.querySelector(".lt-article p")!.scrollIntoView({ block: "center" }); getSelection()!.selectAllChildren(document.querySelector(".lt-article p")!) })
        await until("the offer to note the selection", () => tab.evaluate(() => document.querySelector(".lt-selection-note") !== null))
        await tab.click(".lt-selection-note")
        await until("the quote", () => tab.evaluate(() => document.querySelector(".lt-feedback form blockquote")?.textContent?.startsWith("A delivery is attempted up to 5 (from 3) times before") ?? false))
        await tab.click('.lt-feedback [type="submit"]')
        await until("both notes", () => tab.evaluate(() => document.querySelectorAll(".lt-feedback li").length === 2))
        assert.equal((await tab.evaluate(pageState, [])).theme, viewport.scheme)
        await shot("notes")
        await noOverflow("the notes")
        await tab.evaluate(() => { document.execCommand = () => true; Object.defineProperty(navigator, "clipboard", { value: { writeText: async (text: string) => void (document.body.dataset.copied = text) } }) })
        await tab.evaluate(() => ([...document.querySelectorAll(".lt-feedback .lt-button")].find((item) => item.textContent === "Copy Markdown") as HTMLElement).click())
        await until("the Markdown", () => tab.evaluate(() => /^## Critique: Every other component\n\n- \*\*A trace\*\* \(#a-trace\)/.test(document.body.dataset.copied ?? "")))
        await tab.load(url)
        assert.equal(await tab.evaluate(() => document.querySelector(".lt-feedback small")?.textContent), "2", "notes outlive a reload")

        assert.deepEqual(tab.takeProblems(), { consoleErrors: [], exceptions: [], failedRequests: [] })
      } finally {
        await tab.close()
      }
    })
  }
})
