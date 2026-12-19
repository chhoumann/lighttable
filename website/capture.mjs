import { startChrome } from "../src/cli/chrome.ts"
import { mkdir, mkdtemp, readFile, rm, stat, writeFile } from "node:fs/promises"
import { createServer } from "node:http"
import { tmpdir } from "node:os"
import path from "node:path"
import { fileURLToPath } from "node:url"
import { Cdp, Tab, waitFor } from "../src/cli/cdp.ts"

/*
  Recaptures the landing page's desktop and mobile demo screenshots, OG image,
  and README media PNGs from the built demo, so every image matches the current
  release:

    pnpm build:website && node website/capture.mjs

  Desktop website captures use 1360x900 at 2x (website/src/shots/<name>-<scheme>.webp).
  Mobile website captures use 390x600 at 2x (website/src/shots/<name>-mobile-<scheme>.webp),
  matching iPhone reading scale (~1:1 CSS pixels inside the mobile hero frame).
  README captures use 1360x900 at 2x (docs/media/<name>-<scheme>.png).
  og.png is a 1200x630 card: the site's wordmark and headline beside a
  framed crop of the light desktop brief that ends below its judgment.
  CHROME_PATH overrides the Chrome binary.
*/

const WEBSITE_DIR = path.dirname(fileURLToPath(import.meta.url))
const ROOT = path.resolve(WEBSITE_DIR, "..")
const SITE = path.join(WEBSITE_DIR, "dist")
const SRC = path.join(WEBSITE_DIR, "src")
const DOCS_MEDIA = path.join(ROOT, "docs", "media")
const DESKTOP_VIEWPORT = { width: 1360, height: 900 }
const MOBILE_VIEWPORT = { width: 390, height: 600 }
/** The Open Graph image size every network renders a large link card at. */
const OG = { width: 1200, height: 630 }

/** Scrolls the page so `selector` sits `offset` CSS px below the top of the viewport. */
const scrollTo = (tab, selector, offset) =>
  tab.evaluate((sel, px) => window.scrollBy(0, document.querySelector(sel).getBoundingClientRect().top - px), selector, offset)

/** Drags an empty spot inside a canvas by `(dx, dy)` CSS px, which pans its contents. */
async function pan(tab, selector, dx, dy, origin = { xOffset: 40, yRatio: 0.5 }) {
  const { x, y } = await tab.evaluate(
    (sel, xOffset, yRatio) => {
      const rect = document.querySelector(sel).getBoundingClientRect()
      return { x: rect.left + xOffset, y: rect.top + rect.height * yRatio }
    },
    selector,
    origin.xOffset,
    origin.yRatio,
  )
  const mouse = (type, toX, toY) => tab.send("Input.dispatchMouseEvent", { type, x: toX, y: toY, button: "left", buttons: 1, clickCount: 1 })
  await mouse("mousePressed", x, y)
  for (let step = 1; step <= 12; step++) await mouse("mouseMoved", x + (dx * step) / 12, y + (dy * step) / 12)
  await mouse("mouseReleased", x + dx, y + dy)
  await tab.send("Input.dispatchMouseEvent", { type: "mouseMoved", x: 1, y: 1 })
}

const CODEPATH_PAYLOAD = '[data-codepath][aria-label="From mirror entry to HTTP replay"]'

/** Wait for async Pele diagrams in PR #42 to finish laying out before scrolling below them. */
const waitForDiagrams = async (tab) => {
  await waitFor(() => tab.evaluate(() => Boolean(document.querySelector('[data-diagram="one-reversal-0"] .pele-node[data-id="tx"]'))), { what: "Pele diagram node tx" })
  await tab.settle()
}

const prepareCodepathDesktop = async (tab) => {
  await waitForDiagrams(tab)
  await scrollTo(tab, CODEPATH_PAYLOAD, 76)
  await tab.settle()
  await tab.click(`${CODEPATH_PAYLOAD} [data-lt-line="81"] [data-note-dot]`)
  await waitFor(() => tab.evaluate(() => Boolean(document.querySelector(".cv-popover [data-note-trace]"))), { what: "inline provenance card" })
  await tab.settle()
  await scrollTo(tab, CODEPATH_PAYLOAD, 76)
}

const prepareCodepathMobile = async (tab) => {
  await waitForDiagrams(tab)
  await scrollTo(tab, CODEPATH_PAYLOAD, 58)
}

const prepareNodeDiffDesktop = async (tab) => {
  await waitForDiagrams(tab)
  await scrollTo(tab, '[data-walkthrough-section="one-reversal"]', 72)
  await tab.click('[data-diagram="one-reversal-0"] .pele-node[data-id="tx"]')
  await waitFor(() => tab.evaluate(() => Boolean(document.querySelector('[data-node-diff="tx"]'))), { what: "click-to-zoom NodeDiff" })
  await tab.settle()
  await scrollTo(tab, '[data-walkthrough-section="one-reversal"]', 72)
}

const prepareNodeDiffMobile = async (tab) => {
  await waitForDiagrams(tab)
  await scrollTo(tab, '[data-walkthrough-section="one-reversal"]', 60)
  await tab.click('[data-diagram="one-reversal-0"] .pele-node[data-id="tx"]')
  await waitFor(() => tab.evaluate(() => Boolean(document.querySelector('[data-node-diff="tx"]'))), { what: "click-to-zoom NodeDiff" })
  await tab.settle()
  await scrollTo(tab, '[data-node-diff="tx"]', 60)
}

const prepareDecisionsDesktop = async (tab) => {
  await waitForDiagrams(tab)
  await scrollTo(tab, '[data-decision="inline-webhook"]', 72)
  await tab.click('[data-decision-options="inline-webhook"] [data-option-pick="inline-with-fix"]')
  await waitFor(() => tab.evaluate(() => Boolean(document.querySelector("[data-feedback-dock]"))), { what: "draft feedback dock" })
  await tab.settle()
  await scrollTo(tab, '[data-decision-options="inline-webhook"]', 265)
}

const prepareDecisionsMobile = async (tab) => {
  await waitForDiagrams(tab)
  await scrollTo(tab, '[data-decision="inline-webhook"]', 60)
  await tab.click('[data-decision-options="inline-webhook"] [data-option-pick="inline-with-fix"]')
  await waitFor(() => tab.evaluate(() => Boolean(document.querySelector("[data-feedback-dock]"))), { what: "draft feedback dock" })
  await tab.settle()
  await scrollTo(tab, '[data-decision-options="inline-webhook"]', 64)
}

const prepareWalkthroughReadme = async (tab) => {
  await waitForDiagrams(tab)
  await scrollTo(tab, '[data-walkthrough-section="one-reversal"]', 72)
  await tab.click('[data-diagram="one-reversal-0"] .pele-node[data-id="req"]')
  await waitFor(() => tab.evaluate(() => Boolean(document.querySelector("[data-evidence-drawer] [data-code-viewer]"))), { what: "docked HTTP handler diff" })
  await tab.settle()
  await scrollTo(tab, '[data-walkthrough-section="one-reversal"]', 72)
}

const prepareProofDesktop = async (tab) => {
  await waitForDiagrams(tab)
  await scrollTo(tab, '[data-question="signing-key-default"]', 72)
  await tab.click('[data-question="signing-key-default"] [data-proof-chip]')
  await waitFor(() => tab.evaluate(() => Boolean(document.querySelector("[data-evidence-drawer] [data-probe-source] summary"))), { what: "probe source toggle" })
  await tab.click("[data-evidence-drawer] [data-probe-source] summary")
  await waitFor(() => tab.evaluate(() => Boolean(document.querySelector("[data-evidence-drawer] [data-probe-source][open]"))), { what: "expanded probe source" })
  await tab.settle()
  await scrollTo(tab, '[data-question="signing-key-default"]', 72)
}

/** Each website shot opens a route in the demo hub, then `prepare` / `mobilePrepare` sets up its state and framing. */
const WEBSITE_SHOTS = [
  { name: "brief", route: "r/acme-ledger-pr42" },
  {
    name: "codepath",
    route: "r/acme-ledger-pr42",
    prepare: prepareCodepathDesktop,
    mobilePrepare: prepareCodepathMobile,
  },
  {
    name: "nodediff",
    route: "r/acme-ledger-pr42",
    prepare: prepareNodeDiffDesktop,
    mobilePrepare: prepareNodeDiffMobile,
  },
  {
    name: "decisions",
    route: "r/acme-ledger-pr42",
    prepare: prepareDecisionsDesktop,
    mobilePrepare: prepareDecisionsMobile,
  },
  {
    name: "proof",
    route: "r/acme-ledger-pr42",
    prepare: prepareProofDesktop,
    mobilePrepare: async (tab) => {
      await waitForDiagrams(tab)
      await scrollTo(tab, '[data-question="signing-key-default"]', 60)
      await tab.click('[data-question="signing-key-default"] [data-proof-chip]')
      await waitFor(() => tab.evaluate(() => Boolean(document.querySelector("[data-evidence-drawer] [data-probe-source] summary"))), { what: "probe source toggle" })
      await tab.settle()
      await tab.click("[data-evidence-drawer] [data-probe-source] summary")
      await waitFor(() => tab.evaluate(() => Boolean(document.querySelector("[data-evidence-drawer] [data-probe-source][open]"))), { what: "expanded probe source" })
    },
  },
  {
    name: "map",
    route: "r/acme-ledger-pr57/architecture",
    // One step out and a short pan fit all four layers of the map in the frame, below its toggles.
    prepare: async (tab) => {
      await tab.click('[aria-label="Zoom out"]')
      await tab.evaluate(() => window.scrollTo(0, 100))
      await pan(tab, ".lt-canvas", 0, -55)
    },
    mobilePrepare: async (tab) => {
      await waitFor(() => tab.evaluate(() => Boolean(document.querySelector(".lt-canvas [data-canvas-node]"))), { what: "system map nodes" })
      await scrollTo(tab, ".lt-canvas", 60)
      await tab.settle()
      // Frame the Entrypoint & Transport layer with Server Entrypoint, App Composition Root, HTTP Transport Layer, and curved edges whole.
      await tab.evaluate(() => window.scrollBy(0, 148))
    },
  },
]

/** Desktop PNGs referenced in README.md under docs/media/. */
const README_SHOTS = [
  { name: "brief", route: "r/acme-ledger-pr42" },
  {
    name: "primers",
    route: "r/acme-ledger-pr42",
    prepare: async (tab) => {
      await waitForDiagrams(tab)
      await scrollTo(tab, "[data-primers]", 68)
    },
  },
  {
    name: "walkthrough",
    route: "r/acme-ledger-pr42",
    prepare: prepareWalkthroughReadme,
  },
  {
    name: "decisions",
    route: "r/acme-ledger-pr42",
    prepare: prepareDecisionsDesktop,
  },
  {
    name: "evidence",
    route: "r/acme-ledger-pr42",
    prepare: prepareProofDesktop,
  },
  {
    name: "system-map",
    route: "r/acme-ledger-pr57",
    prepare: async (tab) => {
      await scrollTo(tab, '[data-walkthrough-section="one-front-desk"] [data-inline-map-key]', 76)
      await waitFor(() => tab.evaluate(() => Boolean(document.querySelector('[data-inline-map-key] [data-canvas-node]'))), { what: "inline system map nodes" })
    },
  },
  {
    name: "database",
    route: "r/acme-ledger-pr42/architecture/database",
    prepare: (tab) => scrollTo(tab, "[data-source-projection]", 255),
  },
  {
    name: "file-tree",
    route: "r/acme-ledger-pr57/architecture/file-tree",
    prepare: async (tab) => {
      await tab.click(".ftd-actions button")
      await scrollTo(tab, "[data-file-tree-diff]", 72)
    },
  },
]

const TYPES = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".svg": "image/svg+xml", ".png": "image/png", ".webp": "image/webp", ".woff2": "font/woff2", ".json": "application/json" }

function serve(root) {
  const server = createServer(async (req, res) => {
    const pathname = decodeURIComponent(new URL(req.url, "http://localhost").pathname)
    const file = path.join(root, pathname.endsWith("/") ? `${pathname}index.html` : pathname)
    const body = await readFile(file).catch(() => null)
    res.writeHead(body ? 200 : 404, { "content-type": TYPES[path.extname(file)] ?? "application/octet-stream" })
    res.end(body ?? "Not found")
  })
  return new Promise((resolve) => server.listen(0, "127.0.0.1", () => resolve(server)))
}

async function launchChrome() {
  const profile = await mkdtemp(path.join(tmpdir(), "lighttable-capture-"))
  const chrome = startChrome(profile)
  const [port, wsPath] = await waitFor(async () => (await readFile(path.join(profile, "DevToolsActivePort"), "utf8")).trim().split("\n"), { what: "Chrome's DevTools port" })
  const cdp = await Cdp.connect(`ws://127.0.0.1:${port}${wsPath}`)
  return {
    cdp,
    close: async () => {
      cdp.close()
      chrome.kill()
      await new Promise((resolve) => chrome.once("exit", resolve))
      await rm(profile, { recursive: true, force: true })
    },
  }
}

async function capture(tab, base, shot, scheme, { viewport, mobile = false, prepare }) {
  await tab.configure({ id: scheme, ...viewport, mobile, scheme })
  await tab.load(`${base}#/${shot.route}`)
  await prepare?.(tab)
  // Settling after the scroll lets the contents rail's highlight and a docking drawer finish moving.
  await tab.settle()
  const problems = tab.takeProblems()
  if (Object.values(problems).some((list) => list.length)) throw new Error(`${shot.name} (${scheme}) reported ${JSON.stringify(problems)}`)
}

/** The card for links to the site: its mark, wordmark and hero headline, read from index.html, beside a framed preview. */
async function ogCard(preview, previewWidth) {
  const html = await readFile(path.join(SRC, "index.html"), "utf8")
  const mark = html.match(/<symbol id="mark" viewBox="0 0 16 16">([\s\S]*?)<\/symbol>/)[1]
  const headline = html.match(/<h1>([\s\S]*?)<\/h1>/)[1].trim()
  return `<!doctype html>
<link rel="stylesheet" href="/styles.css" />
<style>
  html, body { width: ${OG.width}px; height: ${OG.height}px; overflow: hidden; background: var(--bg-subtle); }
  .og { display: grid; grid-template-columns: 430px minmax(0, 1fr); align-items: center; gap: 48px; height: 100%; padding: 0 64px; font-family: var(--font-sans); color: var(--ink); }
  .og-brand { display: flex; align-items: center; gap: 10px; font-size: 26px; font-weight: 600; letter-spacing: -0.01em; }
  .og-brand svg { width: 28px; height: 28px; }
  .og h1 { margin: 30px 0 0; font-size: 52px; font-weight: 650; line-height: 1.06; letter-spacing: -0.03em; text-wrap: balance; }
  .og-frame { justify-self: end; overflow: hidden; border-radius: 14px; background: var(--bg); box-shadow: var(--frame-shadow); }
  .og-frame img { display: block; width: ${previewWidth}px; height: auto; }
</style>
<div class="og">
  <div>
    <div class="og-brand"><svg viewBox="0 0 16 16" aria-hidden="true">${mark}</svg>lighttable</div>
    <h1>${headline}</h1>
  </div>
  <div class="og-frame"><img src="data:image/png;base64,${preview}" alt="" /></div>
</div>`
}

/**
 * og.png: the light brief, cut below its judgment block so no row is sliced, framed beside the wordmark and headline,
 * rendered at exactly 1200x630.
 */
async function captureOg(tab, base, site) {
  await capture(tab, base, WEBSITE_SHOTS[0], "light", { viewport: DESKTOP_VIEWPORT })
  const clip = await tab.evaluate(() => {
    const pad = 32
    const bar = document.querySelector(".lt-topbar").getBoundingClientRect()
    const page = document.querySelector("[data-brief]").getBoundingClientRect()
    const judgment = document.querySelector("[data-judgment]").getBoundingClientRect()
    return { x: page.left - pad, y: bar.bottom, width: page.width + 2 * pad, height: judgment.bottom + pad - bar.bottom, scale: 1 }
  })
  const { data: preview } = await tab.send("Page.captureScreenshot", { format: "png", clip })
  // The frame fills the column beside the text, or less when the crop would run past the card's top and bottom margins.
  const column = OG.width - 2 * 64 - 430 - 48
  const previewWidth = Math.floor(Math.min(column, ((OG.height - 2 * 56) * clip.width) / clip.height))
  await tab.send("Emulation.setDeviceMetricsOverride", { width: OG.width, height: OG.height, deviceScaleFactor: 1, mobile: false })
  tab.loaded = false
  await tab.send("Page.navigate", { url: `${site}404.html` })
  await waitFor(async () => tab.loaded, { what: "a page on the site's origin for the card" })
  await tab.evaluate(async (html) => {
    document.open()
    document.write(html)
    document.close()
    await document.fonts.load('650 52px "Inter Variable"')
    await document.fonts.ready
    await Promise.all([...document.images].map((image) => image.decode()))
  }, await ogCard(preview, previewWidth))
  const { data } = await tab.send("Page.captureScreenshot", { format: "png" })
  return Buffer.from(data, "base64")
}

const server = await serve(SITE)
const site = `http://127.0.0.1:${server.address().port}/`
const base = `${site}demo/`
const chrome = await launchChrome()
const tabs = []
try {
  await mkdir(DOCS_MEDIA, { recursive: true })
  const tab = await Tab.open(chrome.cdp)
  tabs.push(tab)
  await tab.send("Page.addScriptToEvaluateOnNewDocument", { source: "try { sessionStorage.clear(); } catch {}" })
  for (const shot of WEBSITE_SHOTS) {
    for (const scheme of ["light", "dark"]) {
      await capture(tab, base, shot, scheme, { viewport: DESKTOP_VIEWPORT, mobile: false, prepare: shot.prepare })
      const { data } = await tab.send("Page.captureScreenshot", { format: "webp", quality: 85 })
      const file = path.join(SRC, "shots", `${shot.name}-${scheme}.webp`)
      await writeFile(file, Buffer.from(data, "base64"))
      console.log(`${path.relative(process.cwd(), file)} ${(await stat(file)).size} bytes`)

      await capture(tab, base, shot, scheme, { viewport: MOBILE_VIEWPORT, mobile: true, prepare: shot.mobilePrepare })
      const mobileShot = await tab.send("Page.captureScreenshot", { format: "webp", quality: 85 })
      const mobileFile = path.join(SRC, "shots", `${shot.name}-mobile-${scheme}.webp`)
      await writeFile(mobileFile, Buffer.from(mobileShot.data, "base64"))
      console.log(`${path.relative(process.cwd(), mobileFile)} ${(await stat(mobileFile)).size} bytes`)
    }
  }
  for (const shot of README_SHOTS) {
    for (const scheme of ["light", "dark"]) {
      await capture(tab, base, shot, scheme, { viewport: DESKTOP_VIEWPORT, prepare: shot.prepare })
      const { data } = await tab.send("Page.captureScreenshot", { format: "png" })
      const file = path.join(DOCS_MEDIA, `${shot.name}-${scheme}.png`)
      await writeFile(file, Buffer.from(data, "base64"))
      console.log(`${path.relative(process.cwd(), file)} ${(await stat(file)).size} bytes`)
    }
  }
  const og = path.join(SRC, "og.png")
  await writeFile(og, await captureOg(tab, base, site))
  console.log(`${path.relative(process.cwd(), og)} ${(await stat(og)).size} bytes`)
} finally {
  // The tab disposes the browser context it made; Chrome and the server stop even if that close fails.
  try {
    for (const tab of tabs) await tab.close()
  } finally {
    await chrome.close()
    server.close()
  }
}
