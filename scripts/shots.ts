/*
  Takes every picture of the website and the README from the demo as it
  builds now, in both themes and at both sizes:

    npm run shots

  Each scene says what to bring into view and what to open first.
*/
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs"
import { spawnSync } from "node:child_process"
import { tmpdir } from "node:os"
import path from "node:path"
import { fileURLToPath, pathToFileURL } from "node:url"
import { Cdp, startChrome, stopProcess, Tab } from "../test/browser/chrome.ts"

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..")
const SHOTS = path.join(ROOT, "website/src/shots")

interface Scene {
  name: string
  /** What stands at the top of the picture. */
  at: string
  /** Clicked in turn, once it is in view. */
  click?: string[]
  /** The end of it stands at the foot of the picture instead. */
  end?: boolean
  /** Only this part. */
  part?: string
  /** Room around the part. */
  around?: number
  /** One picture serves every screen. */
  once?: boolean
}

const map = '[data-kind="map"]'
const SCENES: Scene[] = [
  { name: "map", at: map, click: [`${map} .lt-segments button:nth-child(3)`] },
  { name: "model", at: '[data-kind="model"]' },
  { name: "trust", at: '[data-kind="trust"]' },
  { name: "sequence", at: '[data-kind="sequence"]', end: true },
  { name: "states", at: '[data-kind="states"]' },
  { name: "schema", at: '[data-kind="schema"]', click: ['[data-kind="schema"] .lt-segments button:nth-child(2)'] },
  { name: "evidence", at: "#what-is-stored", click: ['.lt-cite[data-ref="lt:dash-facts#/workstreamTables"]'] },
  { name: "detail-part", at: map, click: [`${map} [data-node="hub"]`], part: `${map} .lt-inspector`, around: 18, once: true },
  { name: "detail-drawer", at: '[data-kind="trust"]', click: ['[data-kind="trust"] [data-ref="lt:ingress-auth"]'], part: ".lt-drawer" },
]

const work = mkdtempSync(path.join(tmpdir(), "lighttable-shots-"))
const built = spawnSync(process.execPath, [path.join(ROOT, "dist/cli.js"), "build", "--dir", path.join(ROOT, "examples/demo"), "--out", path.join(work, "demo")], { stdio: "inherit" })
if (built.status !== 0) process.exit(1)
const chrome = startChrome(path.join(work, "profile"))
const cdp = await Cdp.connectToProfile(path.join(work, "profile"))

/** Chrome draws at two pixels to one. */
async function picture(tab: Tab, file: string, clip: { x: number; y: number; width: number; height: number }, scale = 1) {
  const format = path.extname(file).slice(1)
  const { data } = await tab.send("Page.captureScreenshot", { format, ...(format === "webp" && { quality: 86 }), clip: { ...clip, scale } })
  writeFileSync(file, Buffer.from(data, "base64"))
}

async function take(scheme: "light" | "dark", mobile: boolean) {
  const [width, height] = mobile ? [390, 600] : [1440, 900]
  const tab = await Tab.open(cdp)
  await tab.configure({ id: "", width, height, mobile, scheme })
  for (const scene of SCENES.filter(({ once }) => !once || !mobile)) {
    await tab.load(pathToFileURL(path.join(work, "demo/index.html")).href)
    for (const selector of scene.click ?? []) await tab.click(selector)
    // Clicking scrolls, and takes the pointer along. Neither belongs in the picture.
    const clip = await tab.evaluate(async (at, end, part, around) => {
      // Room around a part shows the page behind it, and nothing else.
      if (around) document.querySelector<HTMLElement>(`${at} > figcaption`)!.style.visibility = "hidden"
      const box = (selector: string) => document.querySelector(selector)!.getBoundingClientRect()
      scrollTo({ top: scrollY + (end ? box(at).bottom + 20 - innerHeight : box(at).top - 80), behavior: "instant" })
      await new Promise((resolve) => setTimeout(resolve, 500))
      const whole = part ? box(part) : { x: 0, y: 0, width: innerWidth, height: innerHeight }
      const clip = { x: whole.x - around, y: whole.y - around, width: whole.width + 2 * around, height: Math.min(whole.height + 2 * around, 760 + (part ? 0 : innerHeight)) }
      // The picture ends between two lines or rows, never through one.
      const top = part ? 0 : Math.max(document.querySelector(".lt-top")!.getBoundingClientRect().bottom, ...[...document.querySelectorAll(".lt-actors")].map((item) => item.getBoundingClientRect()).filter((item) => item.top < 60).map((item) => item.bottom))
      for (const item of document.querySelectorAll<HTMLElement | SVGElement>(".lt-article > :is(p, h2, h3, .lt-concept), .lt-grid-table tr, .lt-table tr, .lt-ideas > li, .lt-message, .lt-aside, .lt-step, .lt-step-when, .lt-card > button, .lt-card li, .lt-cards h5, .lt-table-note > *, .lt-legend, .lt-updates, .lt-rules > li, .lt-tables summary, .lt-standing > h4, .lt-row, .lt-rail li")) {
        if (item.closest(".lt-actors, .lt-top")) continue
        const { top: from, bottom: to } = item.getBoundingClientRect()
        if ((from < clip.y + clip.height && to > clip.y + clip.height - 10) || (!item.closest(".lt-drawer, .lt-rail") && from < top && to > top)) item.style.visibility = "hidden"
      }
      return { ...clip, y: clip.y + scrollY }
    }, scene.at, scene.end ?? false, scene.part ?? null, scene.around ?? 0)
    await tab.send("Input.dispatchMouseEvent", { type: "mouseMoved", x: 2, y: 2 })
    await tab.evaluate(() => new Promise((resolve) => setTimeout(resolve, 200)))
    await picture(tab, path.join(SHOTS, `${scene.name}-${mobile ? "mobile-" : ""}${scheme}.webp`), clip)
    if (scene.name === "map" && !mobile) await picture(tab, path.join(ROOT, `docs/media/demo-hero-${scheme}.png`), clip, 0.7)
  }
  await tab.close()
}

/** The card a shared link shows: the headline over the map. */
async function card() {
  const tab = await Tab.open(cdp)
  await tab.configure({ id: "", width: 1200, height: 630, mobile: false, scheme: "light" })
  const url = (file: string) => pathToFileURL(path.join(ROOT, file)).href
  const page = path.join(work, "card.html")
  writeFileSync(page, `<!doctype html><style>
    @font-face { font-family: Inter; font-weight: 100 900; src: url(${url("dist/app/fonts/inter-latin-opsz-normal.woff2")}) }
    body { margin: 0; height: 630px; overflow: hidden; background: oklch(0.974 0.004 248); color: oklch(0.21 0.018 248); font-family: Inter }
    header { display: flex; align-items: center; gap: 12px; margin: 48px 64px 0; font-size: 24px; font-weight: 600; letter-spacing: -0.022em }
    h1 { margin: 26px 64px 36px; font-size: 62px; font-weight: 600; line-height: 1.05; letter-spacing: -0.042em; text-wrap: balance }
    img { display: block; width: 1072px; margin: 0 64px; border-radius: 12px; box-shadow: 0 0 0 1px oklch(0.21 0.02 248 / 0.1), 0 24px 48px -24px oklch(0.21 0.02 248 / 0.2) }
  </style><header><svg width="24" height="24" viewBox="0 0 16 16"><path fill-rule="evenodd" d="M1 1h8v12H1zM10 5a5 5 0 1 0 0 10a5 5 0 0 0 0-10z"/><path opacity=".38" d="M9 5.1A5 5 0 0 0 6 13h3z"/></svg>lighttable</header>
  <h1>Understand the whole change before you ship it.</h1><img src="${url("website/src/shots/map-light.webp")}">`)
  await tab.send("Page.navigate", { url: pathToFileURL(page).href })
  await tab.evaluate(() => new Promise((resolve) => setTimeout(resolve, 600)))
  await picture(tab, path.join(ROOT, "website/src/og.png"), { x: 0, y: 0, width: 1200, height: 630 }, 0.5)
  await tab.close()
}

try {
  rmSync(SHOTS, { recursive: true, force: true })
  mkdirSync(SHOTS, { recursive: true })
  await Promise.all([take("light", false), take("dark", false), take("light", true), take("dark", true)])
  await card()
} finally {
  cdp.close()
  await stopProcess(chrome)
  rmSync(work, { recursive: true, force: true })
}
