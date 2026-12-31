import assert from "node:assert/strict"
import { spawnSync } from "node:child_process"
import { createServer, type Server } from "node:http"
import { existsSync, readFileSync, statSync } from "node:fs"
import type { AddressInfo } from "node:net"
import path from "node:path"
import { after, before, describe, test } from "node:test"
import { ROOT } from "../fixture.ts"
import { Tab, waitFor } from "./chrome.ts"
import { frame, SCENES, SIZES } from "../../scripts/scenes.ts"
import { browser, CASES, press, SHOTS } from "./session.ts"

/* The website as it is deployed: the landing page, and the demo it leads to. */

const session = browser()
const SITE = path.join(ROOT, "website/dist")
const TYPES: Record<string, string> = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".svg": "image/svg+xml", ".webp": "image/webp", ".png": "image/png", ".woff2": "font/woff2" }
let server: Server
let url: string

before(async () => {
  const built = spawnSync(process.execPath, [path.join(ROOT, "website/build.mjs")], { encoding: "utf8" })
  assert.equal(built.status, 0, built.stderr)
  server = createServer((request, response) => {
    const asked = path.join(SITE, new URL(request.url!, "http://site").pathname)
    const file = existsSync(asked) && statSync(asked).isDirectory() ? path.join(asked, "index.html") : asked
    if (!existsSync(file)) return void response.writeHead(404).end()
    response.writeHead(200, { "content-type": TYPES[path.extname(file)] ?? "application/octet-stream" }).end(readFileSync(file))
  })
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve))
  url = `http://127.0.0.1:${(server.address() as AddressInfo).port}/`
})
after(() => void server?.close())

describe("the website", { concurrency: CASES.length }, () => {
  for (const viewport of CASES) {
    test(viewport.id, { timeout: 60_000 }, async () => {
      const tab = await Tab.open(session.cdp)
      const until = (what: string, check: () => Promise<unknown>) => waitFor(async () => Boolean(await check()), { what, timeout: 8000 })
      const whole = async (when: string) => assert.deepEqual([await tab.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth), tab.takeProblems()], [0, { consoleErrors: [], exceptions: [], failedRequests: [] }], when)
      try {
        await tab.configure(viewport)
        await tab.send("Page.navigate", { url })
        await until("the landing page", () => tab.evaluate(() => document.querySelector("[data-tabs][data-ready]") !== null))
        assert.equal(await tab.evaluate(() => document.querySelector("h1")!.textContent!.replace(/\s+/g, " ")), "Understand the whole change before you ship it.")
        assert.equal(await tab.evaluate(() => document.querySelectorAll("header").length), 1)
        assert.doesNotMatch(await tab.evaluate(() => document.documentElement.outerHTML), /checkout|Write in Markdown/i)

        // Each view shows its own picture, for this theme and this size, and leads to a place in the demo that exists.
        const views = await tab.evaluate(() => [...document.querySelectorAll<HTMLElement>("[data-tab]")].map((item) => [item.dataset.tab!, item.dataset.href!] as const))
        assert.deepEqual(views.map(([id]) => id), ["map", "model", "trust", "sequence", "states", "schema", "evidence"])
        for (const [id] of views) {
          await tab.evaluate((id) => document.getElementById(`tab-${id}`)!.click(), id)
          const seen = () => tab.evaluate((id) => {
            const image = [...document.querySelectorAll<HTMLImageElement>(`#panel-${id}[data-active] img`)].find((item) => item.checkVisibility())
            return image?.complete && image.naturalWidth ? [image.currentSrc.split("/").at(-1), image.naturalWidth, image.naturalHeight] : null
          }, id)
          await until(`the picture of ${id}`, seen)
          assert.deepEqual(await seen(), [`${id}-${viewport.mobile ? "mobile-" : ""}${viewport.scheme}.webp`, ...Object.values(SIZES[viewport.mobile ? "phone" : "wide"]).map((side) => side * 2)])
          assert.equal(await tab.evaluate((id) => document.querySelector(`[data-caption="${id}"]`)!.hasAttribute("data-active"), id), true)
        }
        // Every other picture has the size the page keeps for it, so nothing moves as it loads.
        const others = await tab.evaluate(async () => {
          const images = [...document.querySelectorAll<HTMLImageElement>(".feature-shot img")].filter((item) => item.checkVisibility())
          for (const image of images) image.loading = "eager"
          await Promise.all(images.map((image) => image.decode()))
          return images.map((image) => [image.currentSrc.split("/").at(-1), Math.abs(image.naturalWidth / image.naturalHeight - image.width / image.height) < 0.02, (() => { const source = [...image.parentElement!.querySelectorAll("source")].find((item) => matchMedia(item.media).matches) ?? image; return Math.abs(Number(source.getAttribute("width")) / Number(source.getAttribute("height")) - image.naturalWidth / image.naturalHeight) < 0.02 })()])
        })
        assert.equal(others.length, 2)
        for (const [name, drawn, declared] of others) assert.ok(drawn && declared, `${name} is ${drawn ? "declared" : "drawn"} at another shape than it has`)
        // What the page teaches in place is text, at a size to read.
        assert.ok(await tab.evaluate(() => parseFloat(getComputedStyle(document.querySelector(".concept p")!).fontSize) >= 14 && document.querySelector(".concept")!.checkVisibility()))
        // The words of a row in the footer stand on one line. An empty box stands on the line of the words beside it.
        assert.ok(await tab.evaluate(() => {
          const lines = [...document.querySelectorAll(".footer-row :is(.brand > span, .version, .footer-links a)")].map((item) => {
            const mark = document.createElement("span")
            mark.style.display = "inline-block"
            item.prepend(mark)
            const at = { top: item.getBoundingClientRect().top, line: mark.getBoundingClientRect().bottom }
            mark.remove()
            return at
          })
          return lines.every((a) => lines.every((b) => Math.abs(a.line - b.line) < 0.3 || Math.abs(a.line - b.line) > 15))
        }), "the footer's words share a baseline")
        await whole("the landing page")
        if (SHOTS) await tab.screenshot(path.join(SHOTS, `${viewport.id}-site.png`))

        const before = await tab.evaluate(() => getComputedStyle(document.body).backgroundColor)
        await tab.evaluate(() => (document.querySelector("[data-theme-toggle]") as HTMLElement).click())
        assert.notEqual(await tab.evaluate(() => getComputedStyle(document.body).backgroundColor), before)
        await tab.evaluate(() => (document.querySelector("[data-theme-toggle]") as HTMLElement).click())

        // The demo, from the button. The theme picked here holds there.
        await tab.evaluate(() => (document.querySelector(".button") as HTMLElement).click())
        await until("the demo", () => tab.evaluate(() => document.querySelector(".lt-article h1") !== null))
        assert.equal(await tab.evaluate(() => document.documentElement.dataset.theme), viewport.scheme)
        for (const [id, href] of views) assert.ok(await tab.evaluate((id) => document.getElementById(id) !== null, href.split("#")[1]!), `the view ${id} leads to ${href}`)
        const map = '[data-kind="map"]'
        for (const [n, changed] of [[1, 0], [2, 0], [3, 10], [4, 3]] as const) {
          await tab.click(`${map} .lt-segments button:nth-child(${n})`)
          assert.equal(await tab.evaluate((map) => document.querySelectorAll(`${map} .lt-node[data-change], ${map} .lt-card[data-change]`).length, map), changed)
        }
        await tab.click(`${map} [data-node="ingress"]`)
        await tab.click(`${map} section [data-part="Evidence"] .lt-ref`)
        await until("the drawer", () => tab.evaluate(() => document.querySelector(".lt-drawer[data-open]")?.textContent?.includes("hmac.New") ?? false))
        await press(tab, "Escape")
        await until("the drawer to close", () => tab.evaluate(() => document.querySelector(".lt-drawer[data-open]") === null))
        await whole("the demo")
      } finally {
        await tab.close()
      }
    })
  }

  for (const viewport of [CASES[0], CASES[2]]) {
    test(`a link into the demo lands on its target from a cold start: ${viewport.id}`, { timeout: 60_000 }, async () => {
      const tab = await Tab.open(session.cdp)
      try {
        await tab.configure(viewport)
        await tab.send("Page.navigate", { url })
        await waitFor(() => tab.evaluate(() => document.querySelector("[data-tabs][data-ready]") !== null), { what: "the landing page" })
        const links = await tab.evaluate(() => [...new Set([...document.querySelectorAll<HTMLElement>('a[href*="demo/#"], [data-href*="demo/#"]')].map((item) => (item.getAttribute("href") ?? item.dataset.href)!))])
        assert.ok(links.length >= 7, links.join())
        await tab.load(`${url}demo/`)
        const sections = await tab.evaluate(() => [...document.querySelectorAll<HTMLAnchorElement>(".lt-rail a")].map((item) => `./demo/${item.hash}`))
        const landed: Record<string, number> = {}
        for (const link of new Set([...links, ...sections])) {
          await tab.load(new URL(link, url).href)
          for (const when of ["", " after a reload"]) {
            if (when) await tab.reload()
            const at = await tab.evaluate((id) => {
              const { top } = document.getElementById(id)!.getBoundingClientRect()
              return { top, bar: document.querySelector(".lt-top")!.getBoundingClientRect().bottom, end: innerHeight + scrollY >= document.documentElement.scrollHeight - 2 }
            }, link.split("#")[1]!)
            landed[link + when] = Math.round(at.top * 10) / 10
            // A section at the foot of the page can rise no further.
            assert.ok(Math.abs(at.top - at.bar - 24) <= 2 || (at.end && at.top > at.bar && !links.includes(link)), `${link}${when} rests at ${at.top}, and the bar ends at ${at.bar}`)
          }
        }
        if (SHOTS) console.log(viewport.id, JSON.stringify(landed))
      } finally {
        await tab.close()
      }
    })
  }

  for (const viewport of [CASES[0], CASES[2]]) {
    test(`the page keeps room for a picture that is not asked for yet: ${viewport.id}`, async () => {
      const tab = await Tab.open(session.cdp)
      try {
        await tab.configure(viewport)
        await tab.send("Page.navigate", { url })
        await waitFor(() => tab.evaluate(() => document.querySelector("[data-tabs][data-ready]") !== null), { what: "the landing page" })
        const pictures = () => tab.evaluate(() => [...document.querySelectorAll<HTMLImageElement>(".feature-shot img")].filter((item) => item.checkVisibility()).map((item) => ({ loaded: item.complete && item.naturalWidth > 0, height: Math.round(item.getBoundingClientRect().height) })))
        const before = await pictures()
        assert.deepEqual(before.map(({ loaded }) => loaded).at(-1), false, "the last one waits until the reader is near")
        const height = await tab.evaluate(() => document.documentElement.scrollHeight)
        await tab.evaluate(() => document.querySelector(".feature-shot-drawer")!.scrollIntoView())
        await waitFor(async () => (await pictures()).every(({ loaded }) => loaded), { what: "the pictures" })
        assert.deepEqual((await pictures()).map((item) => item.height), before.map((item) => item.height))
        assert.equal(await tab.evaluate(() => document.documentElement.scrollHeight), height, "nothing moves as they load")
      } finally {
        await tab.close()
      }
    })
  }

  test("the field is drawn again for a screen of another density, and no control waits for a second tap", async () => {
    const tab = await Tab.open(session.cdp)
    try {
      const size = { width: 900, height: 700, mobile: false }
      // Chrome does not say so when an emulated screen changes, so the test does, to whoever asked about the old one.
      await tab.send("Page.addScriptToEvaluateOnNewDocument", { source: "const ask = matchMedia; window.asked = []; window.matchMedia = (query) => { const list = ask.call(window, query); if (query.includes('resolution')) asked.push(list); return list }" })
      await tab.send("Emulation.setDeviceMetricsOverride", { ...size, deviceScaleFactor: 2 })
      await tab.send("Page.navigate", { url })
      const field = () => tab.evaluate(() => { const field = document.querySelector<HTMLCanvasElement>("[data-field]")!; return [field.width / field.clientWidth, field.getContext("2d")!.getImageData(0, 0, field.width, field.height).data.some((value) => value > 0)] })
      await waitFor(async () => (await field()).join() === "2,true", { what: "the field", timeout: 8000 })
      // The question is about one ratio, so a second change shows that it was asked again.
      for (const [before, ratio] of [[2, 1], [1, 3]] as const) {
        await tab.send("Emulation.setDeviceMetricsOverride", { ...size, deviceScaleFactor: ratio })
        assert.equal(await tab.evaluate(() => { const list = (window as unknown as { asked: MediaQueryList[] }).asked.at(-1); list?.dispatchEvent(new Event("change")); return list?.media ?? null }), `(resolution: ${before}dppx)`)
        assert.deepEqual(await field(), [ratio, true], "it is drawn at once")
      }
      assert.deepEqual(await tab.evaluate(() => [...document.querySelectorAll("a, button")].filter((item) => getComputedStyle(item).touchAction !== "manipulation").length), 0)
    } finally {
      await tab.close()
    }
  })

  for (const size of ["wide", "phone"] as const) {
    test(`every picture ends between two lines and shows what its caption says: ${size}`, { timeout: 60_000 }, async () => {
      const tab = await Tab.open(session.cdp)
      try {
        await tab.configure({ id: size, ...SIZES[size], mobile: size === "phone", scheme: "light" })
        for (const scene of SCENES.filter(({ only }) => !only || only === size)) {
          await tab.load(`${url}demo/`)
          await frame(tab, scene, size)
        }
      } finally {
        await tab.close()
      }
    })
  }
})
