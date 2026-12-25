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
  /** Only this part, and only from the desktop. */
  part?: string
  /** Where in the part the picture ends, with some room around all of it. */
  until?: string
}

const map = '[data-kind="map"]'
const CONCEPT = "#conceptcallout-why-bind-a-verdict-to-a-revision"
const SCENES: Scene[] = [
  { name: "map", at: map, click: [`${map} .lt-segments button:nth-child(3)`] },
  { name: "model", at: "#the-mission-room-in-one-page + figure .lt-model-title" },
  { name: "trust", at: '[data-kind="trust"]' },
  { name: "sequence", at: '[data-kind="sequence"]' },
  { name: "states", at: '[data-kind="states"]' },
  { name: "schema", at: '[data-kind="schema"]', click: ['[data-kind="schema"] .lt-segments button:nth-child(2)'] },
  { name: "evidence", at: "#what-is-stored", click: ['.lt-cite[data-ref="lt:dash-facts#/workstreamTables"]'] },
  { name: "detail-part", at: map, click: [`${map} [data-node="hub"]`], part: `${map} .lt-inspector`, until: `${map} [data-part="Evidence"]` },
  { name: "detail-concept", at: CONCEPT, part: CONCEPT },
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
  for (const scene of SCENES.filter(({ part }) => !part || !mobile)) {
    await tab.load(pathToFileURL(path.join(work, "demo/index.html")).href)
    for (const selector of scene.click ?? []) await tab.click(selector)
    // Clicking scrolls, and takes the pointer along. Neither belongs in the picture.
    const clip = await tab.evaluate(async (at, part, until) => {
      const top = (selector: string) => document.querySelector(selector)!.getBoundingClientRect().top
      scrollTo({ top: scrollY + top(at) - 80, behavior: "instant" })
      await new Promise((resolve) => setTimeout(resolve, 500))
      if (!part) return { x: 0, y: scrollY, width: innerWidth, height: innerHeight }
      const box = document.querySelector(part)!.getBoundingClientRect()
      if (!until) return { x: box.x, y: box.y + scrollY, width: box.width, height: Math.min(box.height, 760) }
      return { x: box.x - 10, y: box.y - 6 + scrollY, width: box.width + 20, height: document.querySelector(until)!.getBoundingClientRect().bottom - box.y + 26 }
    }, scene.at, scene.part ?? null, scene.until ?? null)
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
