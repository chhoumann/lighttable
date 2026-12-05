import { spawn, type ChildProcess } from "node:child_process"
import { existsSync } from "node:fs"
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises"
import { createServer } from "node:net"
import { tmpdir } from "node:os"
import path from "node:path"
import { build, preview, type PreviewServer } from "vite"
import { UsageError, type ParsedArgs } from "./args"
import { appConfig } from "./app"
import { Cdp, sleep, Tab, waitFor, type Problems, type Viewport } from "./cdp"
import { requirePackets, reviewsDir } from "./reviews"

/*
  Builds the reviews, serves the build, drives the installed Google Chrome
  over the DevTools protocol, and captures the hub and every route of every
  review in light and dark, desktop and mobile, plus the interactive states.
  It checks console errors, failed requests, broken images, horizontal
  overflow, CodeViewer row stability, WCAG text contrast (form fields'
  values and placeholders included), canvas label, marker and node
  overlap, edges that cross a node they do not join, and canvases that
  open clipped by their frame or mostly empty, and writes
  <out>/report.json. It knows no review: the app publishes
  window.lighttable (src/app/qa.ts) with the reviews the build holds, which
  change maps and journeys each has, and each packet's own qaStates.
*/

const VIEWPORTS: Viewport[] = [
  { id: "desktop-light", width: 1440, height: 900, mobile: false, scheme: "light" },
  { id: "desktop-dark", width: 1440, height: 900, mobile: false, scheme: "dark" },
  { id: "mobile-light", width: 390, height: 844, mobile: true, scheme: "light" },
  { id: "mobile-dark", width: 390, height: 844, mobile: true, scheme: "dark" },
]

/** WCAG 2.x AA: 4.5:1 for body text, 3:1 for large text. */
const WCAG_NORMAL = 4.5
const WCAG_LARGE = 3
/** Row tops are fractional CSS pixels; half a pixel is below what a 2x capture can show moving. */
const SHIFT_TOLERANCE = 0.5
/** A canvas whose content spans under half its frame both across and down leaves three quarters of the frame empty. */
const MIN_FILL = 0.5

export const DEFAULT_QA_OUT = path.join(tmpdir(), "lighttable-qa")

function chromePath(): string {
  if (process.env.CHROME_PATH) return process.env.CHROME_PATH
  if (process.platform === "darwin") return "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome"
  if (process.platform === "win32") return path.join(process.env.PROGRAMFILES ?? "C:\\Program Files", "Google", "Chrome", "Application", "chrome.exe")
  return ["/usr/bin/google-chrome", "/usr/bin/google-chrome-stable", "/usr/bin/chromium", "/usr/bin/chromium-browser"].find((file) => existsSync(file)) ?? "/usr/bin/google-chrome"
}

function freePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const server = createServer()
    server.unref()
    server.on("error", reject)
    server.listen(0, "127.0.0.1", () => {
      const address = server.address()
      server.close(() => resolve(typeof address === "object" && address ? address.port : 0))
    })
  })
}

async function stop(child: ChildProcess | null) {
  if (!child || child.exitCode !== null) return
  const exited = new Promise((resolve) => child.once("exit", resolve))
  child.kill("SIGTERM")
  await Promise.race([exited, sleep(3000)])
  if (child.exitCode === null) child.kill("SIGKILL")
}

/* In-page checks. Each runs inside the page through Tab.evaluate, so it may use only its arguments. */

function checkOverflow() {
  const width = window.innerWidth
  const scrollWidth = document.documentElement.scrollWidth
  const offenders: string[] = []
  if (scrollWidth > width) {
    const clips = (el: Element) => {
      for (let node = el.parentElement; node; node = node.parentElement) {
        if (getComputedStyle(node).overflowX !== "visible") return true
      }
      return false
    }
    for (const el of document.body.querySelectorAll("*")) {
      const rect = el.getBoundingClientRect()
      if (rect.right > width + 0.5 && !clips(el)) offenders.push(`${el.tagName.toLowerCase()}.${[...el.classList].join(".")} right=${Math.round(rect.right)}`)
    }
  }
  return { innerWidth: width, scrollWidth, pass: scrollWidth <= width, offenders: offenders.slice(0, 12) }
}

function checkContrast(normal: number, large: number) {
  const canvas = document.createElement("canvas")
  canvas.width = canvas.height = 1
  const ctx = canvas.getContext("2d", { willReadFrequently: true })!
  type Rgba = number[]
  const rgba = (color: string): Rgba => {
    ctx.clearRect(0, 0, 1, 1)
    ctx.fillStyle = "rgba(0,0,0,0)"
    ctx.fillStyle = color
    ctx.fillRect(0, 0, 1, 1)
    const [r = 0, g = 0, b = 0, a = 0] = ctx.getImageData(0, 0, 1, 1).data
    return [r, g, b, a / 255]
  }
  const over = (top: Rgba, bottom: Rgba): Rgba => {
    const a = top[3]! + bottom[3]! * (1 - top[3]!)
    if (a === 0) return [0, 0, 0, 0]
    return [0, 1, 2].map((i) => (top[i]! * top[3]! + bottom[i]! * bottom[3]! * (1 - top[3]!)) / a).concat(a)
  }
  const luminance = ([r = 0, g = 0, b = 0]: Rgba) => {
    const [R = 0, G = 0, B = 0] = [r, g, b].map((v) => {
      const c = v / 255
      return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4
    })
    return 0.2126 * R + 0.7152 * G + 0.0722 * B
  }
  const ratio = (a: Rgba, b: Rgba) => {
    const [hi = 0, lo = 0] = [luminance(a), luminance(b)].sort((x, y) => y - x)
    return (hi + 0.05) / (lo + 0.05)
  }
  const background = (el: Element) => {
    const layers: Rgba[] = []
    for (let node: Element | null = el; node; node = node.parentElement) {
      const style = getComputedStyle(node)
      if (style.backgroundImage !== "none" && !node.matches("html, body")) return null
      const color = rgba(style.backgroundColor)
      if (color[3]! > 0) layers.push(color)
      if (color[3]! >= 1) break
    }
    let result = rgba(getComputedStyle(document.body).backgroundColor)
    for (const layer of layers.reverse()) result = over(layer, result)
    return result
  }
  const opacity = (el: Element) => {
    let value = 1
    for (let node: Element | null = el; node; node = node.parentElement) value *= Number(getComputedStyle(node).opacity)
    return value
  }

  const violations: { text: string; ratio: number; needed: number; color: string; selector: string }[] = []
  let checked = 0
  let skipped = 0
  // A form field draws its value or placeholder itself, with no text node of its own.
  const fields = document.querySelectorAll<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>(
    'select, textarea, input:not([type="checkbox"], [type="radio"], [type="range"], [type="color"], [type="file"], [type="hidden"], [type="image"])',
  )
  const fieldText = (el: Element) =>
    el instanceof HTMLSelectElement ? (el.selectedOptions[0]?.text ?? "") : el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement ? el.value || el.placeholder : ""
  const candidates = new Set([
    ...[...document.querySelectorAll("body *")].filter(
      (el) => el instanceof SVGTextElement || [...el.childNodes].some((node) => node.nodeType === 3 && node.textContent?.trim()),
    ),
    ...[...fields].filter((el) => fieldText(el).trim()),
  ])
  for (const el of candidates) {
    if (el.closest("[hidden], [inert], :disabled, .lt-visually-hidden, script, style, noscript")) continue
    const rect = el.getBoundingClientRect()
    if (rect.width < 2 || rect.height < 2) continue
    const style = getComputedStyle(el)
    if (style.visibility !== "visible" || style.display === "none") continue
    const alpha = opacity(el)
    if (alpha < 0.05) continue
    const bg = background(el instanceof SVGElement ? (el.closest("svg")?.parentElement ?? el) : el)
    if (!bg) {
      skipped++
      continue
    }
    const fg = rgba(el instanceof SVGElement ? style.fill : el.matches(":placeholder-shown") ? getComputedStyle(el, "::placeholder").color : style.color)
    const color = over([fg[0]!, fg[1]!, fg[2]!, fg[3]! * alpha], bg)
    const size = parseFloat(style.fontSize)
    const isLarge = size >= 24 || (size >= 18.66 && Number(style.fontWeight) >= 700)
    const value = ratio(color, bg)
    checked++
    if (value < (isLarge ? large : normal)) {
      const own = [...el.childNodes]
        .filter((node) => node.nodeType === 3)
        .map((node) => node.textContent?.trim() ?? "")
        .join(" ")
        .concat(fieldText(el))
        .slice(0, 60)
      violations.push({
        text: own || (el.textContent?.trim().slice(0, 60) ?? ""),
        ratio: Math.round(value * 100) / 100,
        needed: isLarge ? large : normal,
        color: `rgb(${fg.slice(0, 3).join(", ")})`,
        selector: `${el.tagName.toLowerCase()}.${[...el.classList].join(".")}`,
      })
    }
  }
  return { checked, skipped, violations: violations.slice(0, 25), violationCount: violations.length, pass: violations.length === 0 }
}

function checkCanvas() {
  const rects = (sel: string) =>
    [...document.querySelectorAll(sel)].filter((el) => el.getClientRects().length).map((el) => ({ el, r: el.getBoundingClientRect() }))
  type Item = ReturnType<typeof rects>[number]
  const hit = (a: DOMRect, b: DOMRect) => a.left < b.right - 0.5 && b.left < a.right - 0.5 && a.top < b.bottom - 0.5 && b.top < a.bottom - 0.5
  const text = (el: Element, max = Infinity) => (el.textContent ?? "").trim().slice(0, max)
  const pairs = (items: Item[]) => {
    const found: string[] = []
    for (let i = 0; i < items.length; i++) for (let j = i + 1; j < items.length; j++) if (hit(items[i]!.r, items[j]!.r)) found.push(`${text(items[i]!.el)} x ${text(items[j]!.el)}`)
    return found
  }
  const labels = rects("[data-edge-label]")
  const nodes = rects("[data-canvas-node]")
  const markers = rects("[data-callout-marker]")
  const labelOverlaps = pairs(labels)
  const markerOverlaps = pairs(markers)
  const labelsOnNodes: string[] = []
  for (const label of labels) for (const node of nodes) if (hit(label.r, node.r)) labelsOnNodes.push(`${text(label.el)} on ${text(node.el, 40)}`)
  const unmaskedLabels = labels
    .filter(({ el }) => {
      const color = getComputedStyle(el).backgroundColor
      return color === "transparent" || /rgba\(.*,\s*0(\.\d+)?\)$/.test(color)
    })
    .map(({ el }) => text(el))
  const nodeOverlaps: string[] = []
  for (let i = 0; i < nodes.length; i++) for (let j = i + 1; j < nodes.length; j++) if (hit(nodes[i]!.r, nodes[j]!.r)) nodeOverlaps.push(`${text(nodes[i]!.el, 40)} x ${text(nodes[j]!.el, 40)}`)
  // An edge that names its two end nodes may touch no other node anywhere along its length.
  const edgesThroughNodes: string[] = []
  for (const route of document.querySelectorAll<SVGPathElement>("path[data-route-ends]")) {
    if (!route.getClientRects().length) continue
    const ends = route.getAttribute("data-route-ends")!.split(" ")
    const others = nodes.filter(({ el }) => !ends.includes(el.getAttribute("data-node-id") ?? ""))
    const matrix = route.getScreenCTM()
    if (!matrix) continue
    const length = route.getTotalLength()
    for (let at = 0; at <= length; at += 3) {
      const p = route.getPointAtLength(at)
      const x = matrix.a * p.x + matrix.c * p.y + matrix.e
      const y = matrix.b * p.x + matrix.d * p.y + matrix.f
      const crossed = others.find(({ r }) => x > r.left + 1 && x < r.right - 1 && y > r.top + 1 && y < r.bottom - 1)
      if (crossed) {
        edgesThroughNodes.push(`${ends.join(" -> ")} through ${crossed.el.getAttribute("data-node-id") ?? text(crossed.el, 40)}`)
        break
      }
    }
  }
  return {
    edgeLabels: labels.length,
    labelOverlaps,
    labelsOnNodes,
    unmaskedLabels,
    nodeOverlaps,
    edgesThroughNodes,
    markers: markers.length,
    markerOverlaps,
    pass: [labelOverlaps, labelsOnNodes, unmaskedLabels, nodeOverlaps, edgesThroughNodes, markerOverlaps].every((found) => found.length === 0),
  }
}

type CanvasResult = ReturnType<typeof checkCanvas>

/**
 * A canvas's opening view, right after it fits: every node and edge label
 * whole inside the frame, and the content spanning at least `minFill` of the
 * frame across or down, so the frame is not mostly empty dot grid.
 */
function checkCanvasFit(minFill: number) {
  const canvases: { label: string; clipped: string[]; fill: number; pass: boolean }[] = []
  for (const frame of document.querySelectorAll<HTMLElement>(".lt-canvas")) {
    if (!frame.getClientRects().length) continue
    const outer = frame.getBoundingClientRect()
    const left = outer.left + frame.clientLeft
    const top = outer.top + frame.clientTop
    const right = left + frame.clientWidth
    const bottom = top + frame.clientHeight
    const items = [...frame.querySelectorAll("[data-canvas-node], [data-edge-label]")]
      .filter((el) => el.getClientRects().length)
      .map((el) => ({ el, r: el.getBoundingClientRect() }))
    if (!items.length) continue
    const clipped = items
      .filter(({ r }) => r.left < left - 0.5 || r.top < top - 0.5 || r.right > right + 0.5 || r.bottom > bottom + 0.5)
      .map(({ el }) => (el.getAttribute("data-node-id") ?? el.textContent ?? "").trim().slice(0, 40))
    const across = Math.min(right, Math.max(...items.map(({ r }) => r.right))) - Math.max(left, Math.min(...items.map(({ r }) => r.left)))
    const down = Math.min(bottom, Math.max(...items.map(({ r }) => r.bottom))) - Math.max(top, Math.min(...items.map(({ r }) => r.top)))
    const fill = Math.round(Math.max(across / (right - left), down / (bottom - top)) * 100) / 100
    canvases.push({ label: frame.getAttribute("aria-label") ?? "canvas", clipped, fill, pass: clipped.length === 0 && fill >= minFill })
  }
  return { canvases, pass: canvases.every((canvas) => canvas.pass) }
}

type FitResult = ReturnType<typeof checkCanvasFit>

/** Names what is wrong with each canvas that fails the opening-view check. */
function fitProblems(fit: FitResult): string[] {
  return fit.canvases
    .filter((canvas) => !canvas.pass)
    .map((canvas) =>
      canvas.clipped.length
        ? `${canvas.label} opens clipped by its frame: ${canvas.clipped.join(", ")}`
        : `${canvas.label} opens mostly empty: content spans ${Math.round(canvas.fill * 100)}% of the frame`,
    )
}

/** Row tops relative to their CodeViewer, so a drawer that scrolls or settles moves nothing; only rows that move inside the code do. */
function codeRows(scope: string) {
  return [...document.querySelectorAll(`${scope} [data-code-row]`)].map((row) => {
    const rect = row.getBoundingClientRect()
    const origin = row.closest("[data-code-viewer]")!.getBoundingClientRect()
    return { top: rect.top - origin.top, height: rect.height }
  })
}

function brokenImages() {
  return [...document.images].filter((image) => image.complete && image.naturalWidth === 0).map((image) => image.currentSrc || image.src)
}

const settleFrames = () => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)))

/* Interactive states. Each returns extra checks; the loop captures the viewport after it. */

/** What src/app/qa.ts publishes for one review. */
interface ManifestReview {
  id: string
  base: string
  architectureTabs: string[]
  journey: { journeyId: string; screenId: string } | null
  hasEvidence: boolean
  annotatedHunk: string | null
  searchText: string
  database: { migration: string | null; table: string | null; inspectMigration: string | null } | null
  qaStates: { id: string; route: string; steps?: ({ click: string } | { scrollTo: string })[]; expect?: string }[]
}

interface Manifest {
  standalone: string | null
  reviews: ManifestReview[]
}

interface StateResult {
  pass?: boolean
  canvas?: CanvasResult
  fit?: FitResult
  brokenImages?: string[]
  rows?: number
  rowHeights?: number[]
  maxShiftPx?: number
  [flag: string]: unknown
}

interface Interaction {
  id: string
  route: string
  fullPage?: boolean
  run: (tab: Tab, viewport: Viewport) => Promise<StateResult>
}

function combineCanvases(canvases: Record<string, CanvasResult>): CanvasResult {
  const all = Object.values(canvases)
  return {
    edgeLabels: all.reduce((sum, c) => sum + c.edgeLabels, 0),
    labelOverlaps: all.flatMap((c) => c.labelOverlaps),
    labelsOnNodes: all.flatMap((c) => c.labelsOnNodes),
    unmaskedLabels: all.flatMap((c) => c.unmaskedLabels),
    nodeOverlaps: all.flatMap((c) => c.nodeOverlaps),
    edgesThroughNodes: all.flatMap((c) => c.edgesThroughNodes),
    markers: 0,
    markerOverlaps: [],
    pass: all.every((c) => c.pass),
  }
}

/** Focuses a canvas node first, which pans the canvas to it, so a click lands on it even when it starts outside the view. */
async function clickCanvasNode(tab: Tab, selector: string) {
  const found = await tab.evaluate((sel: string) => {
    const el = document.querySelector<HTMLElement>(sel)
    el?.focus()
    return Boolean(el)
  }, selector)
  if (!found) throw new Error(`Nothing matches ${selector}`)
  await tab.evaluate(settleFrames)
  await tab.click(selector)
}

/** The states worth capturing for one review, from what its manifest says it has. Routes are relative to the review. */
function interactionsFor(review: ManifestReview, { standalone }: Manifest): Interaction[] {
  const states: Interaction[] = []
  const add = (id: string, route: string, run: Interaction["run"], options: { fullPage?: boolean } = {}) => states.push({ id, route, run, ...options })
  const tabs = review.architectureTabs

  if (!standalone) {
    add("switcher", "", async (tab, viewport) => {
      if (viewport.mobile) await tab.click(".lt-menu-button")
      await tab.click("[data-review-switcher]")
      return { switcher: await tab.evaluate(() => document.querySelectorAll("[data-review-switcher-list] [data-review-link]").length > 0) }
    })
  }
  if (review.hasEvidence) {
    add("evidence-index", "", async (tab) => {
      await tab.click("[data-evidence-button]")
      return { drawerOpen: await tab.evaluate(() => Boolean(document.querySelector("[data-evidence-drawer]"))) }
    })
  }
  const annotatedHunk = review.annotatedHunk
  if (annotatedHunk) {
    add("code-note", "", async (tab) => {
      await tab.click("[data-evidence-button]")
      await waitFor(() => tab.evaluate((id: string) => Boolean(document.querySelector(`[data-evidence-drawer] [data-evidence-item="${id}"]`)), annotatedHunk), {
        what: "evidence drawer item",
      })
      await sleep(220)
      await tab.click(`[data-evidence-drawer] [data-evidence-item="${annotatedHunk}"]`)
      const scope = "[data-evidence-drawer]"
      await waitFor(() => tab.evaluate((s: string) => Boolean(document.querySelector(`${s} [data-annotated]`)), scope), { what: "annotated code line in drawer" })
      await tab.settle()
      const before = await tab.evaluate(codeRows, scope)
      await tab.hover(`${scope} [data-annotated]`)
      const hovered = await tab.evaluate(codeRows, scope)
      await tab.click(`${scope} [data-note-dot]`)
      const after = await tab.evaluate(codeRows, scope)
      const popover = await tab.evaluate(() => Boolean(document.querySelector(".cv-popover[data-open]")))
      const shifts = before
        .map((row, index) => Math.max(Math.abs((hovered[index]?.top ?? NaN) - row.top), Math.abs((after[index]?.top ?? NaN) - row.top)))
        .map((delta) => (Number.isNaN(delta) ? Infinity : delta))
      const maxShift = Math.max(0, ...shifts)
      const heights = [...new Set(before.map((row) => Math.round(row.height * 100) / 100))]
      return {
        rows: before.length,
        rowHeights: heights,
        popoverOpen: popover,
        maxShiftPx: Math.round(maxShift * 1000) / 1000,
        pass: before.length > 0 && popover && maxShift <= SHIFT_TOLERANCE && heights.length === 1,
      }
    })
  }
  if (tabs.includes("system")) {
    for (const mode of ["diff", "after", "before"]) {
      add(`architecture-${mode}`, "architecture", async (tab) => {
        await tab.click(`[data-mode-option="${mode}"]`)
        return { canvas: await tab.evaluate(checkCanvas), fit: await tab.evaluate(checkCanvasFit, MIN_FILL) }
      })
    }
    add("architecture-node", "architecture", async (tab) => {
      await tab.click('.am-node:is([data-status="modified"], [data-status="added"])')
      return { inspector: await tab.evaluate(() => document.querySelector("[data-inspector-kind]")?.getAttribute("data-inspector-kind") ?? null) }
    })
  }
  if (tabs.includes("database") && review.database) {
    const { migration, table, inspectMigration } = review.database
    const attr = (name: string, value: string) => `[${name}=${JSON.stringify(value)}]`
    const erdShown = () => document.querySelector("[data-erd]")?.scrollIntoView({ block: "start" })
    add(
      "architecture-database",
      "architecture/database",
      async (tab) => ({
        canvas: await tab.evaluate(checkCanvas),
        fit: await tab.evaluate(checkCanvasFit, MIN_FILL),
        pass: await tab.evaluate(() => document.querySelectorAll("[data-erd-table]").length > 0),
      }),
      { fullPage: true },
    )
    for (const mode of ["after", "before"]) {
      add(`architecture-database-${mode}`, "architecture/database", async (tab) => {
        await tab.click(attr("data-erd-mode", mode))
        await tab.settle()
        await tab.evaluate(erdShown)
        return { canvas: await tab.evaluate(checkCanvas), fit: await tab.evaluate(checkCanvasFit, MIN_FILL) }
      })
    }
    if (migration) {
      add("architecture-database-migration", "architecture/database", async (tab) => {
        await tab.click(attr("data-migration-step", migration))
        await tab.settle()
        const shown = await tab.evaluate(() => Boolean(document.querySelector("[data-migration-detail]") && document.querySelector("[data-erd-focus]")))
        await tab.evaluate(erdShown)
        return { canvas: await tab.evaluate(checkCanvas), pass: shown }
      })
    }
    if (table) {
      add("architecture-database-table", "architecture/database", async (tab) => {
        await clickCanvasNode(tab, attr("data-erd-table", table))
        const inspector = await tab.evaluate(() => document.querySelector("[data-inspector-kind]")?.getAttribute("data-inspector-kind") ?? null)
        return { inspector, canvas: await tab.evaluate(checkCanvas), pass: inspector === "table" }
      })
    }
    if (inspectMigration) {
      add("architecture-database-inspect", `architecture/database/${inspectMigration}`, async (tab) => {
        await tab.click("[data-migration-inspect]")
        await tab.settle()
        return { drawerOpen: await tab.evaluate(() => Boolean(document.querySelector("[data-evidence-drawer] [data-code-viewer]"))) }
      })
    }
  }
  if (tabs.includes("ui-flow")) {
    add("architecture-ui-flow", "architecture/ui-flow", async (tab) => {
      await tab.settle()
      const flowTabs = await tab.evaluate(() => [...document.querySelectorAll("[data-flow-tab]")].map((el) => el.getAttribute("data-flow-tab") ?? ""))
      const canvases: Record<string, CanvasResult> = {}
      const fits: FitResult[] = []
      if (flowTabs.length === 0) {
        canvases.only = await tab.evaluate(checkCanvas)
        fits.push(await tab.evaluate(checkCanvasFit, MIN_FILL))
      }
      for (const flowId of flowTabs) {
        await tab.click(`[data-flow-tab="${flowId}"]`)
        await tab.settle()
        canvases[flowId] = await tab.evaluate(checkCanvas)
        fits.push(await tab.evaluate(checkCanvasFit, MIN_FILL))
      }
      if (flowTabs[0]) {
        await tab.click(`[data-flow-tab="${flowTabs[0]}"]`)
        await tab.settle()
      }
      const nodes = await tab.evaluate(() => document.querySelectorAll("[data-component-flow] [data-canvas-node]").length)
      const fit = { canvases: fits.flatMap((item) => item.canvases), pass: fits.every((item) => item.pass) }
      return { flows: Math.max(1, flowTabs.length), canvas: combineCanvases(canvases), fit, pass: nodes > 0 }
    })
  }
  if (tabs.includes("side-effects")) {
    add("architecture-side-effects", "architecture/side-effects", async (tab) => {
      await tab.settle()
      const steps = await tab.evaluate(() => document.querySelectorAll(".rse-step").length)
      const exits = await tab.evaluate(() => document.querySelectorAll(".rse-exit").length)
      return { steps, exits, pass: steps > 0 }
    })
  }
  if (tabs.includes("file-tree")) {
    add("architecture-file-tree", "architecture/file-tree", async (tab) => {
      await tab.settle()
      const rows = await tab.evaluate(() => document.querySelectorAll(".ftd-node").length)
      return { rows, pass: rows > 0 }
    })
  }
  const journey = review.journey
  if (journey) {
    add("journey-canvas", "journeys", async (tab) => {
      await tab.click('[data-mode-option="canvas"]')
      return { canvas: await tab.evaluate(checkCanvas), fit: await tab.evaluate(checkCanvasFit, MIN_FILL) }
    })
    add("journey-walkthrough", "journeys", async (tab) => {
      await tab.click('[data-mode-option="walkthrough"]')
      await tab.settle()
      return { canvas: await tab.evaluate(checkCanvas), brokenImages: await tab.evaluate(brokenImages) }
    })
    add("journey-lightbox", `journeys/${journey.journeyId}/${journey.screenId}`, async (tab) => {
      await tab.click('.jc-walk-inspector [aria-label="Actual size"]')
      return { lightbox: await tab.evaluate(() => Boolean(document.querySelector("[data-lightbox][data-open]"))) }
    })
  }
  add("command-palette", "", async (tab) => {
    await tab.key("k", "KeyK", 75, 4)
    await tab.send("Input.insertText", { text: review.searchText })
    await sleep(250)
    return { palette: await tab.evaluate(() => Boolean(document.querySelector("[data-command-palette][data-open]"))) }
  })
  for (const state of review.qaStates) {
    add(state.id, state.route, async (tab) => {
      for (const step of state.steps ?? []) {
        if ("click" in step) await tab.click(step.click)
        else {
          const found = await tab.evaluate((sel: string) => {
            const el = document.querySelector(sel)
            el?.scrollIntoView({ block: "start" })
            return Boolean(el)
          }, step.scrollTo)
          if (!found) throw new Error(`Nothing matches ${step.scrollTo}`)
          await sleep(160)
        }
      }
      return state.expect ? { expected: await tab.evaluate((sel: string) => Boolean(document.querySelector(sel)), state.expect) } : {}
    })
  }
  return states
}

const problemCount = (problems: Problems) => problems.consoleErrors.length + problems.exceptions.length + problems.failedRequests.length

interface Session {
  base: string
  cdp: Cdp
  chrome: string
  close: () => Promise<void>
}

/** Builds the reviews into a temp dir, serves it and launches Chrome. close() undoes all three, even after a failure. */
async function openSession(dir: string, only: string | undefined): Promise<Session> {
  const chrome = chromePath()
  if (!existsSync(chrome)) throw new UsageError(`Google Chrome not found at ${chrome}. Install Google Chrome, or set CHROME_PATH to the Chrome or Chromium executable.`)
  const work = await mkdtemp(path.join(tmpdir(), "lighttable-qa-"))
  const outDir = path.join(work, "dist")
  const profile = path.join(work, "chrome")
  let server: PreviewServer | null = null
  let browser: ChildProcess | null = null
  let cdp: Cdp | null = null
  const close = async () => {
    cdp?.close()
    await stop(browser)
    await server?.close()
    await rm(work, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 })
  }
  try {
    console.log(`Building ${only ? `${only} alone` : "the hub"} ...`)
    await build(appConfig({ dir, only, outDir }))
    const port = await freePort()
    server = await preview({ ...appConfig({ dir, only, outDir }), preview: { host: "127.0.0.1", port, strictPort: true, open: false } })
    const base = `http://127.0.0.1:${port}/`
    await waitFor(async () => (await fetch(base)).ok, { what: `the preview server on ${base}` })
    await mkdir(profile)
    browser = spawn(
      chrome,
      [
        "--headless=new",
        "--remote-debugging-port=0",
        `--user-data-dir=${profile}`,
        "--no-first-run",
        "--no-default-browser-check",
        "--disable-extensions",
        "--hide-scrollbars",
        "--force-color-profile=srgb",
        "about:blank",
      ],
      { stdio: ["ignore", "ignore", "ignore"] },
    )
    const activePort = await waitFor(async () => (await readFile(path.join(profile, "DevToolsActivePort"), "utf8")).trim().split("\n"), { what: "Chrome's DevTools port" })
    cdp = await Cdp.connect(`ws://127.0.0.1:${activePort[0]}${activePort[1]}`)
    const version = (await cdp.send("Browser.getVersion")).product as string
    return { base, cdp, chrome: version, close }
  } catch (error) {
    await close()
    throw error
  }
}

const hashFor = (review: ManifestReview, route: string) => "#/" + [review.base, route].filter(Boolean).join("/")

interface Report {
  startedAt: string
  base: string
  out: string
  chrome: string
  standalone: string | null
  reviews: string[]
  pages: Capture[]
  interactions: Capture[]
  summary?: Record<string, unknown>
  pass?: boolean
}

interface Capture {
  config: string
  review: string | null
  route?: string
  id?: string
  screenshot: string
  truncated?: boolean
  error?: string
  result?: StateResult
  problems: Problems
  overflow: ReturnType<typeof checkOverflow>
  contrast: ReturnType<typeof checkContrast> | null
  canvas?: CanvasResult
  fit?: FitResult
  brokenImages?: string[]
  pass: boolean
}

async function capturePage(tab: Tab, report: Report, { viewport, review, hash, file }: { viewport: Viewport; review: string | null; hash: string; file: string }) {
  const shot = await tab.screenshot(file, { fullPage: true })
  const overflow = await tab.evaluate(checkOverflow)
  const contrast = await tab.evaluate(checkContrast, WCAG_NORMAL, WCAG_LARGE)
  const canvas = await tab.evaluate(checkCanvas)
  const fit = await tab.evaluate(checkCanvasFit, MIN_FILL)
  const broken = await tab.evaluate(brokenImages)
  const problems = tab.takeProblems()
  const pass = problemCount(problems) === 0 && overflow.pass && contrast.pass && canvas.pass && fit.pass && broken.length === 0
  report.pages.push({ config: viewport.id, review, route: hash, screenshot: shot.file, truncated: shot.truncated, problems, overflow, contrast, canvas, fit, brokenImages: broken, pass })
  console.log(
    `${pass ? "PASS" : "FAIL"}  ${viewport.id.padEnd(13)} ${hash.padEnd(44)} contrast ${contrast.checked - contrast.violationCount}/${contrast.checked}  overflow ${overflow.scrollWidth}/${overflow.innerWidth}  problems ${problemCount(problems)}  ${fitProblems(fit).join("; ")}`.trimEnd(),
  )
}

/** Visits every page and state in every viewport, then writes report.json and prints the summary. Returns whether all passed. */
async function runLoop(session: Session, out: string): Promise<boolean> {
  const { base, cdp } = session
  const report: Report = { startedAt: new Date().toISOString(), base, out, chrome: session.chrome, standalone: null, reviews: [], pages: [], interactions: [] }
  const railRoutes = new Map<string, string[]>()

  for (const viewport of VIEWPORTS) {
    const tab = await Tab.open(cdp)
    await tab.configure(viewport)
    await tab.load(base)
    const manifest = await tab.evaluate(() => (window as unknown as { lighttable?: Manifest }).lighttable ?? null)
    if (!manifest) throw new Error("The app published no window.lighttable manifest.")
    report.standalone = manifest.standalone
    report.reviews = manifest.reviews.map((review) => review.id)
    tab.takeProblems()

    if (!manifest.standalone) {
      await tab.load(base + "#/")
      await capturePage(tab, report, { viewport, review: null, hash: "#/", file: path.join(out, `${viewport.id}--hub.png`) })
    }

    for (const review of manifest.reviews) {
      if (!railRoutes.has(review.id)) {
        await tab.load(base + hashFor(review, ""))
        const links = await tab.evaluate(() => [...document.querySelectorAll("a.lt-nav-link")].map((link) => link.getAttribute("href") ?? ""))
        if (links.length) railRoutes.set(review.id, links)
        tab.takeProblems()
      }
      for (const hash of railRoutes.get(review.id) ?? [hashFor(review, "")]) {
        const id = hash.replace(/^#\/?/, "").replace(/^r\/[^/]+\/?/, "").replace(/\//g, "-") || "overview"
        await tab.load(base + hash)
        await capturePage(tab, report, { viewport, review: review.id, hash, file: path.join(out, `${viewport.id}--${review.id}--${id}.png`) })
      }

      for (const interaction of interactionsFor(review, manifest)) {
        let result: StateResult | undefined
        let error: string | undefined
        await tab.load(base + hashFor(review, interaction.route))
        tab.takeProblems()
        try {
          result = await interaction.run(tab, viewport)
        } catch (cause) {
          error = String((cause as Error).message ?? cause)
        }
        const shot = await tab.screenshot(path.join(out, `${viewport.id}--${review.id}--state-${interaction.id}.png`), { fullPage: Boolean(interaction.fullPage) })
        const overflow = await tab.evaluate(checkOverflow)
        const contrast = interaction.id === "architecture-node" ? null : await tab.evaluate(checkContrast, WCAG_NORMAL, WCAG_LARGE)
        const problems = tab.takeProblems()
        const ownPass = result ? result.pass !== false && (!result.canvas || result.canvas.pass) && (!result.fit || result.fit.pass) && !result.brokenImages?.length : false
        const flags = ["drawerOpen", "popoverOpen", "lightbox", "palette", "switcher", "expected"].filter((key) => result && key in result && result[key] === false)
        const pass = !error && ownPass && flags.length === 0 && overflow.pass && (contrast?.pass ?? true) && problemCount(problems) === 0
        report.interactions.push({ config: viewport.id, review: review.id, id: interaction.id, screenshot: shot.file, error, result, overflow, contrast, problems, pass })
        const detail =
          interaction.id === "code-note" && result
            ? `rows ${result.rows} height ${result.rowHeights?.join("/")}px max shift ${result.maxShiftPx}px`
            : flags.length
              ? `failed: ${flags.join(", ")}`
              : result?.fit
                ? fitProblems(result.fit).join("; ")
                : ""
        console.log(`${pass ? "PASS" : "FAIL"}  ${viewport.id.padEnd(13)} ${review.id} state:${interaction.id.padEnd(28)} ${error ?? detail}`)
      }
    }
    await cdp.send("Target.closeTarget", { targetId: tab.targetId })
  }

  const all = [...report.pages, ...report.interactions]
  const codeNotes = report.interactions.filter((item) => item.id === "code-note")
  const canvasOf = (item: Capture) => item.canvas ?? item.result?.canvas
  const fitOf = (item: Capture) => item.fit ?? item.result?.fit
  const sum = (count: (item: Capture) => number) => all.reduce((total, item) => total + count(item), 0)
  report.summary = {
    reviews: report.reviews,
    standalone: report.standalone,
    screenshots: all.length,
    passed: all.filter((item) => item.pass).length,
    failed: all.filter((item) => !item.pass).map((item) => `${item.config} ${item.route ?? `${item.review} state:${item.id}`}`),
    consoleErrors: sum((item) => item.problems.consoleErrors.length + item.problems.exceptions.length),
    failedRequests: sum((item) => item.problems.failedRequests.length),
    brokenImages: sum((item) => (item.brokenImages ?? item.result?.brokenImages ?? []).length),
    overflowFailures: all.filter((item) => !item.overflow.pass).length,
    contrastChecked: sum((item) => item.contrast?.checked ?? 0),
    contrastViolations: sum((item) => item.contrast?.violationCount ?? 0),
    contrastSkipped: sum((item) => item.contrast?.skipped ?? 0),
    codeViewerMaxShiftPx: codeNotes.length ? Math.max(0, ...codeNotes.map((item) => item.result?.maxShiftPx ?? Infinity)) : null,
    edgeLabelOverlaps: sum((item) => canvasOf(item)?.labelOverlaps.length ?? 0),
    labelsOnNodes: sum((item) => canvasOf(item)?.labelsOnNodes.length ?? 0),
    markerOverlaps: sum((item) => canvasOf(item)?.markerOverlaps.length ?? 0),
    nodeOverlaps: sum((item) => canvasOf(item)?.nodeOverlaps.length ?? 0),
    edgesThroughNodes: sum((item) => canvasOf(item)?.edgesThroughNodes.length ?? 0),
    canvasesOpenClipped: sum((item) => fitOf(item)?.canvases.filter((canvas) => canvas.clipped.length).length ?? 0),
    canvasesOpenEmpty: sum((item) => fitOf(item)?.canvases.filter((canvas) => canvas.fill < MIN_FILL).length ?? 0),
  }
  report.pass = (report.summary.failed as string[]).length === 0
  await writeFile(path.join(out, "report.json"), JSON.stringify(report, null, 2))
  console.log(`\n${report.pass ? "QA PASS" : "QA FAIL"}: ${report.summary.passed}/${report.summary.screenshots} captures pass`)
  console.log(JSON.stringify({ ...report.summary, failed: (report.summary.failed as string[]).slice(0, 20) }, null, 2))
  console.log(`Report: ${path.join(out, "report.json")}`)
  return report.pass
}

export async function qa(args: ParsedArgs): Promise<number> {
  if (args.has("all") && args.has("review")) throw new UsageError("Pass --review <slug> or --all, not both.")
  const dir = reviewsDir(args)
  const only = args.get("review")
  requirePackets(dir, only)
  const out = path.resolve(args.get("out") ?? DEFAULT_QA_OUT)
  await mkdir(out, { recursive: true })
  const session = await openSession(dir, only)
  try {
    return (await runLoop(session, out)) ? 0 : 1
  } finally {
    await session.close()
  }
}
