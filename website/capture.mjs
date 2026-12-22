import { startChrome } from "../src/cli/chrome.ts"
import { mkdir, mkdtemp, readFile, rm, stat, writeFile } from "node:fs/promises"
import { createServer } from "node:http"
import { availableParallelism, tmpdir } from "node:os"
import path from "node:path"
import { fileURLToPath } from "node:url"
import { Cdp, Tab, waitFor } from "../src/cli/cdp.ts"

/*
  Recaptures the landing page's screenshots, its OG image, and the README's
  media PNGs from the built site, so every image matches the current release:

    pnpm build:website && node website/capture.mjs [name ...]

  Names limit the run to those website shots, "og" or "readme".
  The website's come from /review/ and /map/: 1360x850 for a desktop and
  390x600 for a phone, all at 2x (website/src/shots/<name>[-mobile]-<scheme>.webp).
  loupe-drawn and loupe-all are one map canvas twice, with the references it
  folds put away and shown; nothing else differs, which the loupe relies on.
  The README's come from /demo/ at 1360x900 (docs/media/<name>-<scheme>.png).
  CHROME_PATH overrides the Chrome binary.
*/

const WEBSITE_DIR = path.dirname(fileURLToPath(import.meta.url))
const ROOT = path.resolve(WEBSITE_DIR, "..")
const SITE = path.join(WEBSITE_DIR, "dist")
const SRC = path.join(WEBSITE_DIR, "src")
const DOCS_MEDIA = path.join(ROOT, "docs", "media")
const DESKTOP_VIEWPORT = { width: 1360, height: 850 }
const README_VIEWPORT = { width: 1360, height: 900 }
const MOBILE_VIEWPORT = { width: 390, height: 600 }
/** The Open Graph image size every network renders a large link card at. */
const OG = { width: 1200, height: 630 }

/** Scrolls the page so `selector` sits `offset` CSS px below the top of the viewport. */
const scrollTo = (tab, selector, offset) =>
  tab.evaluate((sel, px) => window.scrollBy(0, document.querySelector(sel).getBoundingClientRect().top - px), selector, offset)

/** Wait for async Pele diagrams in PR #42 to finish laying out before scrolling below them. */
const waitForDiagrams = async (tab) => {
  await waitFor(() => tab.evaluate(() => Boolean(document.querySelector('[data-diagram="one-reversal-0"] .pele-node[data-id="tx"]'))), { what: "Pele diagram node tx" })
  await tab.settle()
}

const prepareDecisionsReadme = async (tab) => {
  await waitForDiagrams(tab)
  await scrollTo(tab, '[data-decision="inline-webhook"]', 72)
  await tab.click('[data-decision-options="inline-webhook"] [data-option-pick="inline-with-fix"]')
  await waitFor(() => tab.evaluate(() => Boolean(document.querySelector("[data-feedback-dock]"))), { what: "draft feedback dock" })
  await tab.settle()
  await scrollTo(tab, '[data-decision-options="inline-webhook"]', 265)
}

const prepareWalkthroughReadme = async (tab) => {
  await waitForDiagrams(tab)
  await scrollTo(tab, '[data-walkthrough-section="one-reversal"]', 72)
  await tab.click('[data-diagram="one-reversal-0"] .pele-node[data-id="req"]')
  await waitFor(() => tab.evaluate(() => Boolean(document.querySelector("[data-evidence-drawer] [data-code-viewer]"))), { what: "docked HTTP handler diff" })
  await tab.settle()
  await scrollTo(tab, '[data-walkthrough-section="one-reversal"]', 72)
}

const prepareProofReadme = async (tab) => {
  await waitForDiagrams(tab)
  await scrollTo(tab, '[data-question="signing-key-default"]', 72)
  await tab.click('[data-question="signing-key-default"] [data-proof-chip]')
  await waitFor(() => tab.evaluate(() => Boolean(document.querySelector("[data-evidence-drawer] [data-probe-source] summary"))), { what: "probe source toggle" })
  await tab.click("[data-evidence-drawer] [data-probe-source] summary")
  await waitFor(() => tab.evaluate(() => Boolean(document.querySelector("[data-evidence-drawer] [data-probe-source][open]"))), { what: "expanded probe source" })
  await tab.settle()
  await scrollTo(tab, '[data-question="signing-key-default"]', 72)
}

const settled = (tab, selector, what) => waitFor(() => tab.evaluate((sel) => Boolean(document.querySelector(sel)), selector), { what })
/** Under the sticky bar with a little of the page's own room above it. */
const BELOW_BAR = 84

/** Each website shot opens a page of the site, then `prepare` sets up its state and framing for a desktop or a phone. */
const WEBSITE_SHOTS = [
  { name: "brief", page: "review/" },
  {
    name: "codepath",
    page: "review/",
    prepare: async (tab, mobile) => {
      await settled(tab, "[data-diagram] .pele-node", "the diagram above the codepath")
      await tab.settle()
      if (mobile) return scrollTo(tab, "[data-codepath]", 72)
      await scrollTo(tab, '[data-walkthrough-section="around"]', BELOW_BAR)
    },
  },
  {
    name: "nodediff",
    page: "review/",
    route: "#/architecture",
    prepare: async (tab) => {
      await settled(tab, '[data-node-id="graph"]', "the system map")
      await tab.click('[data-node-id="graph"]')
      await settled(tab, "[data-node-diff]", "the node's diff")
      await tab.settle()
      await scrollTo(tab, "[data-node-diff]", 72)
    },
  },
  {
    name: "decisions",
    page: "review/",
    prepare: async (tab, mobile) => {
      await settled(tab, "[data-diagram] .pele-node", "the diagram above the decisions")
      await tab.settle()
      await tab.click('[data-option-pick="toggle"]')
      await settled(tab, "[data-feedback-dock]", "the draft dock")
      await tab.settle()
      await scrollTo(tab, mobile ? "[data-decision-options]" : '[data-decision="hide-implied"]', BELOW_BAR)
    },
  },
  {
    name: "proof",
    page: "review/",
    prepare: async (tab, mobile) => {
      await settled(tab, "[data-diagram] .pele-node", "the diagram above the citation")
      await tab.settle()
      await tab.click('[data-walkthrough-section="around"] .lt-cite')
      await settled(tab, "[data-evidence-drawer] mark", "the run's highlighted line")
      await tab.settle()
      if (!mobile) await scrollTo(tab, '[data-walkthrough-section="around"]', BELOW_BAR)
    },
  },
  { name: "map", page: "map/" },
  ...["drawn", "all"].map((state) => ({
    name: `loupe-${state}`,
    page: "map/",
    clip: ".lt-canvas",
    // The canvas alone, at the frame the page gives it.
    viewports: { desktop: { width: 1368, height: 740 + 56 + 52 }, mobile: { width: 390, height: 844 } },
    prepare: async (tab) => {
      if (state === "all") await tab.click("[data-implied-toggle]")
      await tab.evaluate(() => {
        for (const control of document.querySelectorAll(".lt-canvas-tools, .rm:not([data-narrow]) .am-bar")) control.style.visibility = "hidden"
        window.scrollTo(0, 0)
      })
    },
  })),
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
    prepare: prepareDecisionsReadme,
  },
  {
    name: "evidence",
    route: "r/acme-ledger-pr42",
    prepare: prepareProofReadme,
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
  const cdp = await Cdp.connectToProfile(profile)
  return {
    cdp,
    close: async () => {
      cdp.close()
      chrome.kill()
      await new Promise((resolve) => chrome.once("exit", resolve))
      // Chrome can still be writing its profile as it exits.
      await rm(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 })
    },
  }
}

/** Opens a page in the given frame and scheme, sets it up, and fails if it logged an error or missed a request. */
async function open(tab, url, name, scheme, viewport, mobile, prepare) {
  await tab.configure({ id: scheme, ...viewport, mobile, scheme })
  await tab.load(url)
  await prepare?.(tab, mobile)
  // Settling after the scroll lets the contents rail's highlight and a docking drawer finish moving.
  await tab.settle()
  const problems = tab.takeProblems()
  if (Object.values(problems).some((list) => list.length)) throw new Error(`${name} (${scheme}) reported ${JSON.stringify(problems)}`)
}

async function save(tab, file, options) {
  const { data } = await tab.send("Page.captureScreenshot", options)
  await writeFile(file, Buffer.from(data, "base64"))
  console.log(`${path.relative(process.cwd(), file)} ${(await stat(file)).size} bytes`)
}

/** An element's box as a capture clip; on a narrow screen, where a map runs for screens, its top at the loupe's 390:620. */
const clipOf = (tab, selector, mobile) =>
  tab.evaluate(
    (sel, narrow) => {
      const box = document.querySelector(sel).getBoundingClientRect()
      return { x: box.left, y: box.top + scrollY, width: box.width, height: narrow ? Math.round((box.width * 620) / 390) : box.height, scale: 1 }
    },
    selector,
    mobile,
  )

/** The card for links to the site: its mark, wordmark and headline, read from index.html, over the whole-repo map. */
async function ogCard(preview) {
  const html = await readFile(path.join(SRC, "index.html"), "utf8")
  const mark = html.match(/<symbol id="mark" viewBox="0 0 16 16">([\s\S]*?)<\/symbol>/)[1]
  const headline = html.match(/<h1>([\s\S]*?)<\/h1>/)[1].trim()
  return `<!doctype html>
<html data-theme="dark">
<link rel="stylesheet" href="/styles.css" />
<style>
  html, body { width: ${OG.width}px; height: ${OG.height}px; overflow: hidden; }
  .og { position: relative; height: 100%; padding: 56px 64px 0; background: linear-gradient(to bottom, var(--bg) 40%, var(--table)); }
  .og-brand { display: flex; align-items: center; gap: 14px; font-size: 28px; font-weight: 600; letter-spacing: -0.024em; }
  .og-brand svg { width: 30px; height: 30px; }
  .og h1 { margin: 30px 0 0; max-width: 1040px; font-size: 66px; line-height: 1.04; letter-spacing: -0.044em; }
  .og img { display: block; width: ${OG.width - 128}px; margin-top: 48px; border-radius: 12px 12px 0 0; box-shadow: var(--frame-shadow); }
</style>
<div class="og">
  <div class="og-brand"><svg viewBox="0 0 16 16" aria-hidden="true">${mark}</svg>lighttable</div>
  <h1>${headline}</h1>
  <img src="data:image/png;base64,${preview}" alt="" />
</div>`
}

/** og.png, rendered at exactly 1200x630: the dark map running off the card's bottom edge under the headline. */
async function captureOg(tab, site) {
  await open(tab, `${site}map/`, "og", "dark", { width: 1360, height: 850 }, false)
  const { data: preview } = await tab.send("Page.captureScreenshot", { format: "png" })
  await tab.send("Emulation.setDeviceMetricsOverride", { width: OG.width, height: OG.height, deviceScaleFactor: 1, mobile: false })
  tab.loaded = false
  await tab.send("Page.navigate", { url: `${site}404.html` })
  await waitFor(async () => tab.loaded, { what: "a page on the site's origin for the card" })
  await tab.evaluate(async (html) => {
    document.open()
    document.write(html)
    document.close()
    await document.fonts.load('600 66px "Inter Variable"')
    await document.fonts.ready
    await Promise.all([...document.images].map((image) => image.decode()))
  }, await ogCard(preview))
  await save(tab, path.join(SRC, "og.png"), { format: "png" })
}

const only = process.argv.slice(2)
const wanted = (name) => !only.length || only.includes(name)
const jobs = []
for (const shot of WEBSITE_SHOTS.filter((shot) => wanted(shot.name))) {
  for (const scheme of ["light", "dark"]) {
    for (const mobile of [false, true]) {
      jobs.push(async (tab, site) => {
        const viewport = shot.viewports?.[mobile ? "mobile" : "desktop"] ?? (mobile ? MOBILE_VIEWPORT : DESKTOP_VIEWPORT)
        await open(tab, `${site}${shot.page}${shot.route ?? ""}`, shot.name, scheme, viewport, mobile, shot.prepare)
        const clip = shot.clip && (await clipOf(tab, shot.clip, mobile))
        await save(tab, path.join(SRC, "shots", `${shot.name}${mobile ? "-mobile" : ""}-${scheme}.webp`), { format: "webp", quality: 88, ...(clip && { clip, captureBeyondViewport: mobile }) })
      })
    }
  }
}
if (wanted("readme")) {
  for (const shot of README_SHOTS) {
    for (const scheme of ["light", "dark"]) {
      jobs.push(async (tab, site) => {
        await open(tab, `${site}demo/#/${shot.route}`, shot.name, scheme, README_VIEWPORT, false, shot.prepare)
        await save(tab, path.join(DOCS_MEDIA, `${shot.name}-${scheme}.png`), { format: "png" })
      })
    }
  }
}
if (wanted("og")) jobs.push(captureOg)

const server = await serve(SITE)
const site = `http://127.0.0.1:${server.address().port}/`
const chrome = await launchChrome()
try {
  await mkdir(DOCS_MEDIA, { recursive: true })
  await mkdir(path.join(SRC, "shots"), { recursive: true })
  // Each worker opens its shots in a tab, and so a browser context, of its own: no draft or theme carries from one to the next.
  const worker = async () => {
    for (let job; (job = jobs.shift()); ) {
      const tab = await Tab.open(chrome.cdp)
      try {
        await job(tab, site)
      } finally {
        await tab.close()
      }
    }
  }
  await Promise.all(Array.from({ length: availableParallelism() }, worker))
} finally {
  await chrome.close()
  server.close()
}
