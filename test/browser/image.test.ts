import assert from "node:assert/strict"
import { copyFileSync, readFileSync, writeFileSync } from "node:fs"
import { createServer, type ServerResponse } from "node:http"
import type { AddressInfo } from "node:net"
import path from "node:path"
import { describe, test } from "node:test"
import { components, document as page, lighttable, ok, ROOT, write } from "../fixture.ts"
import { IMAGES, svg } from "../images.ts"
import { Tab, waitFor } from "./chrome.ts"
import { browser, CASES, opened, press, SHIFT, SHOTS } from "./session.ts"

/* Images in headless Chrome, from disk. */

const session = browser()
const LONG = "Orders settle in the background. ".repeat(6).trim()
const DRAWINGS = {
  "ink.svg": svg('viewBox="0 0 480 160" fill="none" stroke="#17202a" stroke-width="2"', '<rect x="8" y="40" width="140" height="80" rx="8"/><rect x="332" y="40" width="140" height="80" rx="8"/><path d="M148 80h176m-10-8 10 8-10 8"/>'),
  "points.svg": svg('width="72pt" height="36pt"', '<path d="M0 0h40v20H0z"/>'),
  "percent.svg": svg('width="100%" viewBox="0 0 200 50"', '<path d="M0 0h200v50H0z"/>'),
  "bare.svg": svg("", '<path d="M0 0h40v20H0z"/>'),
}

/** A document with a wide screenshot, a tall one, drawings, and every kind of file. */
function gallery(): string {
  const doc = page([
    "# Pictures", "Before the first.", '![The system map](shot.png "The map as a reader first sees it.")', `![A phone](tall.webp "${LONG}")`, '![Two boxes](ink.svg "Dark ink, no background")',
    "A small one ![dot](png.png) in a sentence, and [![linked](gif.gif)](https://a.example).", "| Kind | Picture |\n| --- | --- |\n| Cell | ![in a cell](jpg.jpg \"Seen on hover\") |\n| Drawing | ![drawn in a cell](percent.svg) |",
    ...Object.keys({ ...IMAGES, ...DRAWINGS }).map((name) => `![${name}](${name})`), '<img src="shot.png" alt="As HTML" />', "After the last.",
  ].join("\n\n"))
  write(doc, DRAWINGS)
  for (const [name, bytes] of Object.entries(IMAGES)) writeFileSync(path.join(doc, name), bytes)
  copyFileSync(path.join(ROOT, "docs/media/demo-hero-light.png"), path.join(doc, "shot.png"))
  copyFileSync(path.join(ROOT, "website/src/shots/map-mobile-dark.webp"), path.join(doc, "tall.webp"))
  return doc
}

const LIGHTBOX = "dialog.lt-lightbox[open]"
const shown = (tab: Tab) => tab.evaluate((selector) => {
  const dialog = document.querySelector(selector)
  const image = dialog?.querySelector("img")
  if (!dialog || !image?.complete) return null
  const { left, top, right, bottom, width, height } = image.getBoundingClientRect()
  return {
    alt: image.alt, caption: dialog.querySelector("figcaption")?.textContent, focus: document.activeElement?.getAttribute("aria-label"), width: Math.round(width), natural: [image.naturalWidth, image.naturalHeight],
    inside: left >= 0 && top >= 0 && right <= innerWidth && bottom <= innerHeight, // A drawing has a margin of paper, and fits whole inside it.
    whole: getComputedStyle(image).objectFit === "contain" || Math.abs(width / height - image.naturalWidth / image.naturalHeight) < 0.02,
  }
}, LIGHTBOX)
const lit = async (tab: Tab) => (await waitFor(() => shown(tab), { what: "the lightbox" }))!
const gone = (tab: Tab) => waitFor(() => tab.evaluate((selector) => !document.querySelector(selector), LIGHTBOX), { what: "the lightbox to close" })
/** Whether each picture in `inside` is on a light surface of its own. */
const onPaper = (tab: Tab, inside: string) => tab.evaluate((inside) => {
  const paper = document.createElement("canvas").getContext("2d")!
  const pictures = [...document.querySelectorAll(`${inside} .lt-picture`)]
  return pictures.length > 0 && pictures.every((picture) => {
    paper.clearRect(0, 0, 1, 1)
    paper.fillStyle = getComputedStyle(picture).backgroundColor
    paper.fillRect(0, 0, 1, 1)
    return paper.getImageData(0, 0, 1, 1).data.every((part) => part > 200)
  })
}, inside)
const zoomOf = (alt: string) => `.lt-zoom[aria-label="Enlarge: ${alt}"]`

describe("images", { concurrency: 2 }, () => {
  for (const viewport of CASES) {
    test(`each loads at the size the build read, whole and within the page: ${viewport.id}`, async () => {
      await opened(session, gallery(), async (tab) => {
        const images = await tab.evaluate(() => [...document.querySelectorAll<HTMLImageElement>(".lt-article img")].map((image) => {
          const { width, height } = image.getBoundingClientRect()
          return { name: image.alt, loaded: image.complete && image.naturalWidth > 0, given: [image.getAttribute("width"), image.getAttribute("height")].map(Number), natural: [image.naturalWidth, image.naturalHeight], stretched: Math.abs(width / height / (image.naturalWidth / image.naturalHeight) - 1) > 0.03, drawn: [Math.round(width), Math.round(height)] }
        }))
        assert.equal(images.length, 8 + Object.keys(IMAGES).length + Object.keys(DRAWINGS).length)
        assert.deepEqual(await tab.evaluate(() => [...document.querySelectorAll<HTMLImageElement>(".lt-article img")].filter((image) => image.referrerPolicy !== "no-referrer").map((image) => image.alt)), ["As HTML"], "no host of a Markdown image learns who reads the page")
        for (const { name, loaded, given, natural, stretched, drawn } of images) {
          assert.ok(loaded, `${name} loads`)
          // Chrome calls any drawing that has only a shape 300 pixels wide, and the build takes the size from its viewBox.
          const box = { "Two boxes": [480, 160], "ink.svg": [480, 160], "percent.svg": [200, 50], "drawn in a cell": [200, 50] }[name]
          assert.deepEqual(given, box ?? natural, `${name} has its own size`)
          assert.ok(!stretched, `${name} keeps its shape: ${drawn}`)
          assert.ok(name === "As HTML" || drawn[1]! <= 640, `${name} leaves room for the text: ${drawn}`)
        }
        assert.equal(await tab.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth), 0)
        assert.deepEqual(await tab.evaluate((selector) => { const { padding, backgroundColor } = getComputedStyle(document.querySelector(selector)!); return [padding, backgroundColor === getComputedStyle(document.querySelector(`${selector} img`)!).backgroundColor] }, zoomOf("drawn in a cell")), ["4px", true], "ink in a line keeps off the edge of its paper")
        assert.equal(await tab.evaluate(() => document.querySelectorAll("p figure, a button, a.lt-zoom").length), 0)
        assert.deepEqual(await tab.evaluate(() => [...document.querySelectorAll<HTMLButtonElement>(".lt-zoom[title]")].map((zoom) => zoom.title)), ["Seen on hover"], "a title is a caption or a tooltip, never both")
        assert.ok(await onPaper(tab, ".lt-article"), "a drawing in dark ink lies on light paper in both themes")
        if (SHOTS) for (const [name, alt] of [["wide", "The system map"], ["tall", "A phone"], ["drawing", "Two boxes"], ["inline", "dot"]] as const) {
          await tab.evaluate((selector) => document.querySelector(selector)!.scrollIntoView({ block: "center", behavior: "instant" }), zoomOf(alt))
          await tab.settle()
          await tab.screenshot(path.join(SHOTS, `${viewport.id}-image-${name}.png`))
        }
      }, viewport)
    })

    test(`a click opens it whole with its caption, and Escape, the button and the backdrop close it: ${viewport.id}`, async () => {
      await opened(session, gallery(), async (tab) => {
        for (const [alt, caption] of [["The system map", "The map as a reader first sees it."], ["A phone", LONG], ["Two boxes", "Dark ink, no background"], ["dot", undefined]] as const) {
          const focused = () => tab.evaluate(() => document.activeElement?.getAttribute("aria-label"))
          const before = await tab.evaluate(() => scrollY)
          for (const close of ["Escape", "button", "backdrop"]) {
            await tab.click(zoomOf(alt))
            const seen = await lit(tab)
            assert.ok(await onPaper(tab, LIGHTBOX), `${alt} lies on light paper when it is enlarged`)
            if (caption) {
              await tab.evaluate((selector) => document.querySelector<HTMLElement>(`${selector} figcaption`)!.click(), LIGHTBOX)
              assert.ok(await shown(tab), "a caption can be clicked, as to select it")
            }
            assert.deepEqual([seen.alt, seen.caption, seen.focus, seen.inside, seen.whole], [alt, caption, "Close", true, true], `${alt}: ${JSON.stringify(seen)}`)
            if (SHOTS && close === "Escape") await tab.screenshot(path.join(SHOTS, `${viewport.id}-lightbox-${alt.replaceAll(" ", "-").toLowerCase()}.png`))
            if (close === "Escape") await press(tab, "Escape")
            else if (close === "button") await tab.click(`${LIGHTBOX} [aria-label="Close"]`)
            else for (const type of ["mousePressed", "mouseReleased"]) await tab.send("Input.dispatchMouseEvent", { type, x: 6, y: viewport.height / 2, button: "left", clickCount: 1 })
            await gone(tab)
            assert.equal(await focused(), `Enlarge: ${alt}`, `${close} gives the focus back`)
          }
          assert.ok(Math.abs((await tab.evaluate(() => scrollY)) - before) < viewport.height * 3)
        }
      }, viewport)
    })
  }

  test("a drawing takes the room there is, and a screenshot opens at every pixel it has", async () => {
    await opened(session, gallery(), async (tab) => {
      await tab.click(zoomOf("Two boxes"))
      assert.ok((await lit(tab)).width > 1300)
      assert.equal(await tab.evaluate((selector) => document.querySelector<HTMLImageElement>(`${selector} img`)!.referrerPolicy, LIGHTBOX), "no-referrer", "nor when it is enlarged")
      await press(tab, "Escape")
      await gone(tab)
      // The screen of these tests has two pixels to one of CSS.
      await tab.send("Emulation.setDeviceMetricsOverride", { width: 800, height: 600, deviceScaleFactor: 0, mobile: false })
      await tab.click(zoomOf("The system map"))
      const { width, natural } = await lit(tab)
      assert.ok(width <= 752 && width * 2 < natural[0]!)
      await waitFor(() => tab.evaluate((selector) => !document.querySelector<HTMLButtonElement>(`${selector} [aria-label="Full size"]`)!.disabled, LIGHTBOX), { what: "the full size" })
      await press(tab, "Tab")
      await press(tab, "Enter")
      assert.equal((await lit(tab)).width, natural[0]! / 2)
      assert.ok(await tab.evaluate((selector) => { const box = document.querySelector(selector)!; return box.scrollWidth > box.clientWidth }, LIGHTBOX), "and scrolls")
      await press(tab, "Enter")
      assert.equal((await lit(tab)).width, width)
      await press(tab, "Tab", SHIFT)
      await press(tab, "Enter")
      await gone(tab)
    })
  })

  test("the way to every pixel comes and goes with the size of the window", async () => {
    await opened(session, gallery(), async (tab) => {
      const resize = (width: number, height: number) => tab.send("Emulation.setDeviceMetricsOverride", { width, height, deviceScaleFactor: 0, mobile: false })
      const full = (selector: string) => tab.evaluate((selector) => { const button = document.querySelector<HTMLButtonElement>(selector)!; return [!button.disabled, button.ariaPressed] }, selector)
      const button = `${LIGHTBOX} [aria-label="Full size"]`
      const until = (offered: boolean) => waitFor(async () => (await full(button))[0] === offered, { what: `the full size ${offered ? "on" : "off"} offer` })
      await tab.click(zoomOf("The system map"))
      await lit(tab)
      await until(false)
      await resize(700, 900)
      await until(true)
      await tab.click(button)
      const { width, natural } = await lit(tab)
      assert.equal(width, natural[0]! / 2)
      await resize(1440, 900)
      await tab.still()
      assert.deepEqual(await full(button), [true, "true"], "the way back stays open")
      await tab.click(button)
      await until(false)
    })
  })

  for (const viewport of CASES.slice(0, 2)) test(`an image that links to evidence is ringed under the pointer, and nothing shows behind it: ${viewport.id}`, async () => {
    const doc = page('Before.\n\nThe shape of it: [![ink](ink.svg)](lt:one) and [![shot](shot.png)](lt:one) and [words](lt:one) and [![web](shot.png)](https://a.example).')
    write(doc, { "ink.svg": svg('viewBox="0 0 120 40" fill="none" stroke="#17202a"', '<rect x=".5" y=".5" width="119" height="39"/>') })
    copyFileSync(path.join(ROOT, "docs/media/demo-hero-light.png"), path.join(doc, "shot.png"))
    ok(await lighttable(["capture", "--dir", doc, "--id", "one", "--", process.execPath, "-e", "console.log(1)"]))
    await opened(session, doc, async (tab) => {
      const point = async (alt: string) => {
        const { x, y } = await tab.evaluate((alt) => { const image = document.querySelector(`img[alt="${alt}"]`)!; image.scrollIntoView({ block: "center", behavior: "instant" }); const box = image.getBoundingClientRect(); return { x: box.left + box.width / 2, y: box.top + box.height / 2 } }, alt)
        await tab.send("Input.dispatchMouseEvent", { type: "mouseMoved", x, y })
        await tab.still()
        return tab.evaluate((alt) => {
          const image = document.querySelector(`img[alt="${alt}"]`)!
          const [own, around] = [getComputedStyle(image), getComputedStyle(image.parentElement!)]
          return { hovered: image.matches(":hover"), ring: `${own.outlineWidth} ${own.outlineStyle}`, radius: own.borderRadius, align: own.verticalAlign, behind: [around.backgroundColor, around.boxShadow] }
        }, alt)
      }
      for (const alt of ["ink", "shot", "web"]) {
        assert.deepEqual(await point(alt), { hovered: true, ring: "2px solid", radius: "4px", align: "middle", behind: ["rgba(0, 0, 0, 0)", "none"] }, alt)
        if (SHOTS) await tab.screenshot(path.join(SHOTS, `${viewport.id}-linked-${alt}.png`))
      }
      await tab.click('img[alt="ink"]')
      assert.ok(await tab.evaluate(() => document.querySelector(".lt-drawer[data-open]") !== null), "and opens the evidence")
    }, viewport)
  })

  test("Escape closes the image and leaves the drawer behind it open", async () => {
    const doc = components()
    writeFileSync(path.join(doc, "shot.png"), IMAGES["png.png"])
    writeFileSync(path.join(doc, "index.mdx"), `![shot](shot.png)\n\n${readFileSync(path.join(doc, "index.mdx"), "utf8").replace(/^---[\s\S]*?\n---\n/, "")}`)
    await opened(session, doc, async (tab) => {
      const drawer = () => tab.evaluate(() => document.querySelector(".lt-drawer[data-open]") !== null)
      await tab.click(".lt-cite")
      assert.ok(await drawer())
      await tab.click(zoomOf("shot"))
      await lit(tab)
      await press(tab, "Escape")
      await gone(tab)
      assert.ok(await drawer())
    })
  })

  test("nothing moves when the images arrive", async () => {
    const doc = gallery()
    ok(await lighttable(["build", "--dir", doc]))
    const held: (() => void)[] = []
    const types: Record<string, string> = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".svg": "image/svg+xml" }
    const server = createServer((request, response: ServerResponse) => {
      const file = path.join(doc, "dist", request.url === "/" ? "index.html" : request.url!)
      const send = () => void response.writeHead(200, { "content-type": types[path.extname(file)] ?? "application/octet-stream" }).end(readFileSync(file))
      if (request.url!.startsWith("/media/")) held.push(send)
      else send()
    })
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve))
    try {
      await Tab.use(session.cdp, async (tab) => {
        await tab.configure(CASES[0])
        await tab.send("Page.navigate", { url: `http://127.0.0.1:${(server.address() as AddressInfo).port}/` })
        await tab.settle()
        const places = () => tab.evaluate(() => [...document.querySelectorAll(".lt-article > *")].map((item) => { const { top, height } = item.getBoundingClientRect(); return [Math.round(top), Math.round(height)] }))
        const loaded = () => tab.evaluate(() => [...document.images].filter((image) => image.complete && image.naturalWidth).length)
        const before = await places()
        assert.equal(await loaded(), 0)
        // Chrome asks for a few at a time.
        await waitFor(async () => (held.splice(0).forEach((send) => send()), (await loaded()) === (await tab.evaluate(() => document.images.length))), { what: "the images" })
        assert.deepEqual(await places(), before)
        assert.deepEqual(tab.takeProblems(), { consoleErrors: [], exceptions: [], failedRequests: [] })
      })
    } finally {
      server.closeAllConnections()
      server.close()
    }
  })
})
