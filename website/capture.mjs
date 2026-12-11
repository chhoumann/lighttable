import { spawn } from "node:child_process"
import { mkdtemp, readFile, rm, stat, writeFile } from "node:fs/promises"
import { createServer } from "node:http"
import { tmpdir } from "node:os"
import path from "node:path"
import { fileURLToPath } from "node:url"
import { Cdp, Tab, waitFor } from "../src/cli/cdp.ts"

/*
  Recaptures the landing page's demo screenshots and OG image from the built
  demo, so they match the release that ships them:

    npm run build:website && node website/capture.mjs

  Each page is a 1360x900 viewport at 2x in light and dark, saved as
  website/src/shots/<name>-<scheme>.webp. og.png is the top of the light
  brief, scaled to 1200x630. CHROME_PATH overrides the Chrome binary.
*/

const WEBSITE_DIR = path.dirname(fileURLToPath(import.meta.url))
const DEMO = path.join(WEBSITE_DIR, "dist", "demo")
const SRC = path.join(WEBSITE_DIR, "src")
const VIEWPORT = { width: 1360, height: 900 }
const CHROME = process.env.CHROME_PATH ?? "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome"

/** Scrolls the page so `selector` sits `offset` CSS px below the top of the viewport. */
const scrollTo = (tab, selector, offset) =>
  tab.evaluate((sel, px) => window.scrollBy(0, document.querySelector(sel).getBoundingClientRect().top - px), selector, offset)

/** Drags an empty spot near the left edge of a canvas by `dy` CSS px, which pans its contents. */
async function pan(tab, selector, dy) {
  const { x, y } = await tab.evaluate((sel) => {
    const rect = document.querySelector(sel).getBoundingClientRect()
    return { x: rect.left + 40, y: rect.top + rect.height / 2 }
  }, selector)
  const mouse = (type, to) => tab.send("Input.dispatchMouseEvent", { type, x, y: to, button: "left", buttons: 1, clickCount: 1 })
  await mouse("mousePressed", y)
  for (let step = 1; step <= 10; step++) await mouse("mouseMoved", y + (dy * step) / 10)
  await mouse("mouseReleased", y + dy)
  await tab.send("Input.dispatchMouseEvent", { type: "mouseMoved", x: 1, y: 1 })
}

/** Each shot opens a route in the demo hub, then `prepare` sets up the state and scroll position it shows. */
const SHOTS = [
  { name: "brief", route: "r/acme-ledger-pr42" },
  {
    name: "walkthrough",
    route: "r/acme-ledger-pr42",
    // Show the Pele flow diagram with a linked code node opened in the evidence drawer.
    prepare: async (tab) => {
      await scrollTo(tab, '[data-walkthrough-section="one-reversal"]', 72)
      await waitFor(() => tab.evaluate(() => Boolean(document.querySelector('[data-diagram="one-reversal-0"] .pele-node[data-id="tx"]'))), { what: "Pele diagram node tx" })
      await tab.click('[data-diagram="one-reversal-0"] .pele-node[data-id="tx"]')
      await scrollTo(tab, '[data-walkthrough-section="one-reversal"]', 72)
    },
  },
  {
    name: "proof",
    route: "r/acme-ledger-pr42/finding/signing-key-default",
    prepare: async (tab) => {
      await tab.click('[data-finding="signing-key-default"] [data-open-receipt]')
      await tab.click("[data-evidence-drawer] [data-probe-source] summary")
      await scrollTo(tab, '[data-group="blocker"]', 72)
    },
  },
  {
    name: "schema",
    route: "r/acme-ledger-pr42/architecture/database",
    // The page title scrolls under the top bar, leaving the summary, its source link and the tables.
    prepare: (tab) => scrollTo(tab, "[data-source-projection]", 255),
  },
  {
    name: "map",
    route: "r/acme-ledger-pr57/architecture",
    // One step out and a short pan fit all four layers of the map in the frame, below its toggles.
    prepare: async (tab) => {
      await tab.click('[aria-label="Zoom out"]')
      await tab.evaluate(() => window.scrollTo(0, 100))
      await pan(tab, ".lt-canvas", -55)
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
  const args = ["--headless=new", "--remote-debugging-port=0", `--user-data-dir=${profile}`, "--no-first-run", "--no-default-browser-check", "--hide-scrollbars", "--force-color-profile=srgb", "about:blank"]
  const chrome = spawn(CHROME, args, { stdio: "ignore" })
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

async function capture(tab, base, shot, scheme) {
  await tab.configure({ id: scheme, ...VIEWPORT, mobile: false, scheme })
  await tab.load(`${base}#/${shot.route}`)
  await shot.prepare?.(tab)
  // Settling after the scroll lets the contents rail's highlight and a docking drawer finish moving.
  await tab.settle()
  const problems = tab.takeProblems()
  if (Object.values(problems).some((list) => list.length)) throw new Error(`${shot.name} (${scheme}) reported ${JSON.stringify(problems)}`)
}

const server = await serve(DEMO)
const base = `http://127.0.0.1:${server.address().port}/`
const chrome = await launchChrome()
try {
  const tab = await Tab.open(chrome.cdp)
  for (const shot of SHOTS) {
    for (const scheme of ["light", "dark"]) {
      await capture(tab, base, shot, scheme)
      const { data } = await tab.send("Page.captureScreenshot", { format: "webp", quality: 85 })
      const file = path.join(SRC, "shots", `${shot.name}-${scheme}.webp`)
      await writeFile(file, Buffer.from(data, "base64"))
      console.log(`${path.relative(process.cwd(), file)} ${(await stat(file)).size} bytes`)
    }
  }
  // og.png: the light brief's first 714 CSS px, the 1200x630 aspect at full width, rendered straight at 1200 px wide.
  await capture(tab, base, SHOTS[0], "light")
  const scale = 1200 / (VIEWPORT.width * 2)
  const { data } = await tab.send("Page.captureScreenshot", { format: "png", clip: { x: 0, y: 0, width: VIEWPORT.width, height: 630 / scale / 2, scale } })
  const og = path.join(SRC, "og.png")
  await writeFile(og, Buffer.from(data, "base64"))
  console.log(`${path.relative(process.cwd(), og)} ${(await stat(og)).size} bytes`)
} finally {
  await chrome.close()
  server.close()
}
