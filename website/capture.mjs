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

  Names limit the run to those website shots, "og" (the site's card and
  GitHub's social preview), "readme-hero-light", "readme-hero-dark" or "readme".
  The website's come from /review/ and /map/: 1360x850 for a desktop and
  390x600 for a phone, all at 2x (website/src/shots/<name>[-mobile]-<scheme>.webp).
  map and map-all are one map twice, as it opens and with the references it
  folds shown. Showing them moves no other line, which the loupe relies on.
  The ask-*, matrix and checks shots are pieces of a page at the size the
  landing page shows them, 1 CSS px for 1 (CROPS).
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

/** Scrolls the page so `selector` sits `offset` CSS px below the top of the viewport. */
const scrollTo = (tab, selector, offset) =>
  tab.evaluate((sel, px) => window.scrollBy(0, document.querySelector(sel).getBoundingClientRect().top - px), selector, offset)

/** Wait for async Pele diagrams in change #42 to finish laying out before scrolling below them. */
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

const drawn = async (tab) => {
  await settled(tab, "[data-diagram] .pele-node", "the diagram")
  await tab.settle()
}

/** The narrowest window that still shows the rail beside the page. */
const RAIL_PAGE = 940

/** Pieces of a page the landing page shows at their own size: the element each starts at, `top` px above it, and its box on a desktop. */
const CROPS = [
  { name: "ask-learn", page: "review/", selector: "[data-primer]", width: 456, height: 357, mobileHeight: 384, top: 20 },
  { name: "checks", page: "map/", route: "#/checks", selector: '[data-check-section="runtime-cycles"]', width: 548, height: 360, top: 20 },
]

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
  { name: "map-all", page: "map/", prepare: (tab) => tab.click("[data-implied-toggle]") },
  {
    name: "flow",
    page: "map/",
    prepare: async (tab, mobile) => {
      if (mobile) await tab.click("[data-map-menu]")
      await tab.click("[data-flow]")
      // A phone's frame is short: the step before keeps the module it lights in it.
      for (let step = 1; step < (mobile ? 2 : 3); step++) await tab.click("[data-step-next]")
    },
  },
  {
    // The diagram's panel alone, inside its rounded corners: the tile it fills has the same color.
    name: "ask-how",
    page: "review/",
    viewports: { desktop: { width: 456, height: 900 }, mobile: { width: 390, height: 900 } },
    prepare: drawn,
    clip: (tab) =>
      tab.evaluate(() => {
        const box = document.querySelector("[data-diagram] .nd-host").getBoundingClientRect()
        return { x: box.left + 10, y: box.top + scrollY + 10, width: box.width - 20, height: box.height - 20, scale: 1 }
      }),
  },
  {
    // One call from its title to its options, with no margin: it stands on the page as it does in a review.
    name: "ask-call",
    page: "review/",
    viewports: { desktop: { width: 940, height: 900 }, mobile: { width: 390, height: 900 } },
    prepare: async (tab) => {
      await drawn(tab)
      await tab.click('[data-option-pick="third"]')
      await settled(tab, '[data-option="third"][data-picked]', "the picked option")
    },
    clip: (tab) =>
      tab.evaluate(() => {
        document.querySelector("[data-feedback-dock]")?.remove()
        const card = document.querySelector('[data-decision="fold-threshold"]').getBoundingClientRect()
        const options = document.querySelector('[data-decision-options="fold-threshold"]').getBoundingClientRect()
        return { x: card.left, y: card.top + scrollY, width: options.width, height: options.bottom - card.top, scale: 1 }
      }),
  },
  {
    // The whole grid: at its own size beside its names, and on a phone under them.
    name: "matrix",
    page: "map/",
    route: "#/matrix",
    viewports: { desktop: { width: 640, height: 900 }, mobile: { width: 358, height: 900 } },
    clip: (tab, mobile) =>
      tab.evaluate((narrow) => {
        const box = document.querySelector(".dsm-table").getBoundingClientRect()
        return { x: box.left - 16, y: box.top + scrollY - 12, width: narrow ? 358 : 548, height: narrow ? 668 : 360, scale: 1 }
      }, mobile),
  },
  ...CROPS.map(({ name, page, route, selector, width, height, mobileHeight = height, top = 0, prepare }) => ({
    name,
    page,
    route,
    // A wide piece is the page beside its rail, at the least width that has one; a narrow one, and every phone's, is a narrow page.
    viewports: { desktop: { width: width > 600 ? RAIL_PAGE : width, height: 900 }, mobile: { width: 358, height: 900 } },
    prepare,
    clip: (tab, mobile) =>
      tab.evaluate(
        (sel, w, h, above) => {
          const main = document.querySelector(".lt-main").getBoundingClientRect()
          const k = main.width / w
          return { x: main.left, y: Math.round(document.querySelector(sel).getBoundingClientRect().top + scrollY - above), width: main.width, height: h * k, scale: 1 / k }
        },
        selector,
        mobile ? 358 : width,
        mobile ? mobileHeight : height,
        top,
      ),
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

/** The social card, and the banner at the top of the README in each theme: one composition at two sizes. */
const CARDS = {
  og: { width: 1200, height: 630, scale: 1, scheme: "dark", inset: 64, top: 46, headline: 66, files: [path.join(SRC, "og.png"), path.join(DOCS_MEDIA, "social-preview.png")] },
  "readme-hero-light": { width: 1280, height: 700, scale: 2, scheme: "light", inset: 64, top: 48, headline: 68, radius: 20, files: [path.join(DOCS_MEDIA, "readme-hero-light.png")] },
  "readme-hero-dark": { width: 1280, height: 700, scale: 2, scheme: "dark", inset: 64, top: 48, headline: 68, radius: 20, files: [path.join(DOCS_MEDIA, "readme-hero-dark.png")] },
}

/** The landing page's mark, wordmark and headline, read from index.html, over the live map with the loupe on the references it folds. */
async function cardHtml({ width, height, scheme, inset, top, headline: size, radius = 0 }, { map, all, lens }) {
  const html = await readFile(path.join(SRC, "index.html"), "utf8")
  const mark = html.match(/<symbol id="mark" viewBox="0 0 16 16">([\s\S]*?)<\/symbol>/)[1]
  const headline = html.match(/<h1>([\s\S]*?)<\/h1>/)[1].trim()
  const image = (data, name) => `<img class="${name}" src="data:image/png;base64,${data}" alt="" />`
  return `<!doctype html>
<html data-theme="${scheme}">
<link rel="stylesheet" href="/styles.css" />
<style>
  html, body { width: ${width}px; height: ${height}px; overflow: hidden; background: transparent; }
  .card { height: 100%; box-sizing: border-box; padding: ${top}px ${inset}px 0; overflow: hidden; border-radius: ${radius}px; background: ${radius ? "var(--table)" : "linear-gradient(to bottom, var(--bg) 38%, var(--table))"}; }
  .card-brand { display: flex; align-items: center; gap: 14px; color: var(--ink); font-size: 28px; font-weight: 600; letter-spacing: -0.024em; }
  .card-brand svg { width: 30px; height: 30px; }
  .card-brand span { margin-left: auto; color: var(--ink-3); font-size: 24px; font-weight: 450; letter-spacing: -0.014em; }
  .card h1 { margin: 20px 0 0; max-width: 1080px; font-size: ${size}px; line-height: 1.04; letter-spacing: -0.044em; }
  .card-map { position: relative; margin-top: 32px; overflow: hidden; border-radius: 14px 14px 0 0; box-shadow: var(--frame-shadow); --at-x: ${lens.x}%; --at-y: ${lens.y}%; --r: ${lens.r}px; }
  .card-map img { display: block; width: 100%; }
</style>
<div class="card">
  <div class="card-brand"><svg viewBox="0 0 16 16" aria-hidden="true">${mark}</svg>lighttable<span>Verified review pages and repository maps</span></div>
  <h1>${headline}</h1>
  <div class="card-map">${image(map, "")}<div class="loupe-lens">${image(all, scheme === "dark" ? "shot-dark loupe-under" : "")}</div><span class="loupe-ring"></span></div>
</div>`
}

/** A card at its exact size: the map large enough to read in a feed, running off the bottom edge under the headline. */
async function captureCard(tab, site, name) {
  const card = CARDS[name]
  await open(tab, `${site}map/`, name, card.scheme, { width: 1360, height: 850 }, false)
  const wide = card.width - 2 * card.inset
  const { clip, lens } = await tab.evaluate(
    (width, height) => {
      const boxes = [...document.querySelectorAll(".am-node")].map((node) => node.getBoundingClientRect())
      const [from, , through] = boxes
      const right = Math.max(...boxes.map((box) => box.right))
      const clip = { x: from.left - 124, y: from.top - 62, width: right - from.left + 160, height: 0, scale: 2 }
      clip.height = (clip.width * height) / width
      // Over the gap under the first module, where the folded references leave it, and wide enough to hold both names beside it whole.
      const center = { x: from.left + 66, y: (from.bottom + through.top) / 2 - 6 }
      return { clip, lens: { x: ((center.x - clip.x) / clip.width) * 100, y: ((center.y - clip.y) / clip.height) * 100, r: (154 * width) / clip.width } }
    },
    wide,
    card.height - card.top - 224,
  )
  const shoot = async () => (await tab.send("Page.captureScreenshot", { format: "png", clip })).data
  const map = await shoot()
  await tab.click("[data-implied-toggle]")
  await tab.settle()
  const all = await shoot()
  await tab.send("Emulation.setDeviceMetricsOverride", { width: card.width, height: card.height, deviceScaleFactor: card.scale, mobile: false })
  await tab.send("Emulation.setDefaultBackgroundColorOverride", { color: { r: 0, g: 0, b: 0, a: 0 } })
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
  }, await cardHtml(card, { map, all, lens }))
  for (const file of card.files) await save(tab, file, { format: "png" })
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
        const clip = await shot.clip?.(tab, mobile)
        if (clip) {
          // In the window, under the sticky bar: a capture beyond the window resizes the page and moves what was measured.
          await tab.evaluate((y) => window.scrollTo({ top: y, behavior: "instant" }), clip.y - BELOW_BAR)
          await tab.settle()
        }
        await save(tab, path.join(SRC, "shots", `${shot.name}${mobile ? "-mobile" : ""}-${scheme}.webp`), { format: "webp", quality: 88, ...(clip && { clip }) })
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
for (const name of Object.keys(CARDS)) if (wanted(name)) jobs.push((tab, site) => captureCard(tab, site, name))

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
