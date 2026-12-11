import { spawn, type ChildProcess } from "node:child_process"
import { existsSync } from "node:fs"
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises"
import { createServer } from "node:net"
import { tmpdir } from "node:os"
import path from "node:path"
import { build, preview, type PreviewServer } from "vite"
import { UsageError, type ParsedArgs } from "./args"
import { countOf } from "../kit/count"
import { appConfig } from "./app"
import { Cdp, sleep, Tab, waitFor, type Problems, type Viewport } from "./cdp"
import { requirePackets, reviewsDir } from "./reviews"

/*
  Builds the reviews, serves the build, drives the installed Google Chrome
  over the DevTools protocol, and captures the hub and every route of every
  review in light and dark, desktop and mobile, plus the interactive states.
  On the brief it checks the verdict ends within the first screen and the
  real example begins within the first desktop screen and the first two
  phone screens, so a reader meets the decision and concrete data before
  the walkthrough. It opens every inline visual and checks it renders with
  a size and nothing past its frame, checks pele drew every walkthrough
  diagram with no error and nothing past its frame and that a linked node
  opens what it cites, answers or reveals every model check,
  and opens the "Quiz me" drawer. Everywhere it checks console errors, failed
  requests, broken images, horizontal overflow, tabs and segments cut off
  by their strip, counts of one with a plural noun, CodeViewer row
  stability, WCAG text contrast (form fields' values and placeholders,
  text inside open shadow roots and every code note marker included), canvas label, marker and node overlap,
  edges that cross a node they do not join, canvases that open clipped by
  their frame or emptier than their zoom limits require, selections that
  push the drawing out of the frame or sit under the inspector, and, on a
  phone, that a finger on a canvas scrolls the page while two fingers zoom
  the drawing. It writes <out>/report.json. It knows no review: the app
  publishes window.lighttable (src/app/qa.ts) with the reviews the build
  holds, which findings, change maps and journeys each has, and each
  packet's own qaStates.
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
/** The verdict leads the brief, so it ends within the first screen everywhere. */
const VERDICT_SCREENS = { desktop: 1, mobile: 1 }
/** Screens a reader scrolls before the real example begins: one on a desktop, two on a phone, where the takeaway stacks above it. */
const EXAMPLE_SCREENS = { desktop: 1, mobile: 2 }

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

/** A phone's layout viewport grows to fit a line too wide for it, so innerWidth can match the overflow; the configured width cannot. */
function checkOverflow(viewportWidth: number) {
  const width = Math.min(window.innerWidth, viewportWidth)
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
  return { innerWidth: window.innerWidth, viewportWidth, scrollWidth, pass: scrollWidth <= width, offenders: offenders.slice(0, 12) }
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
  // Code that @pierre/diffs highlights renders in an open shadow root, so the walk up from it continues at its host.
  const parentOf = (node: Element): Element | null => node.parentElement ?? ((node.getRootNode() as ShadowRoot).host || null)
  const background = (el: Element) => {
    const layers: Rgba[] = []
    for (let node: Element | null = el; node; node = parentOf(node)) {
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
    for (let node: Element | null = el; node; node = parentOf(node)) value *= Number(getComputedStyle(node).opacity)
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
  const within = (root: Document | ShadowRoot | Element): Element[] => [...root.querySelectorAll("*")].flatMap((el) => [el, ...(el.shadowRoot ? within(el.shadowRoot) : [])])
  const candidates = new Set([
    ...within(document.body).filter(
      (el) => el instanceof SVGTextElement || [...el.childNodes].some((node) => node.nodeType === 3 && node.textContent?.trim()),
    ),
    ...[...fields].filter((el) => fieldText(el).trim()),
  ])
  for (const el of candidates) {
    if (el.closest("[hidden], [inert], :disabled, .lt-visually-hidden, script, style, noscript") || (el.getRootNode() as ShadowRoot).host?.closest("[hidden], [inert]")) continue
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

type ContrastResult = ReturnType<typeof checkContrast>

/** Several contrast checks of one capture as one: every check counted, each violation once. */
function mergeContrast(results: ContrastResult[]): ContrastResult {
  const violations = [...new Map(results.flatMap((result) => result.violations).map((v) => [JSON.stringify(v), v])).values()]
  return {
    checked: results.reduce((sum, result) => sum + result.checked, 0),
    skipped: results.reduce((sum, result) => sum + result.skipped, 0),
    violations: violations.slice(0, 25),
    violationCount: Math.max(violations.length, ...results.map((result) => result.violationCount)),
    pass: results.every((result) => result.pass),
  }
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
 * frame across or down, so the frame is not mostly empty dot grid. A
 * canvas may open emptier only when it could not have done better: its
 * drawing at the largest zoom it allows, in a frame no taller than its
 * minimum height.
 */
function checkCanvasFit(minFill: number) {
  const canvases: { label: string; clipped: string[]; fill: number; zoom: number; empty: boolean; pass: boolean }[] = []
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
    const world = frame.querySelector(".lt-canvas-world")
    const zoom = world ? new DOMMatrix(getComputedStyle(world).transform).a : NaN
    const atBest = zoom >= Number(frame.dataset.maxZoom) - 0.001 && frame.offsetHeight <= parseFloat(getComputedStyle(frame).minHeight) + 1
    const empty = fill < minFill && !atBest
    canvases.push({ label: frame.getAttribute("aria-label") ?? "canvas", clipped, fill, zoom: Math.round(zoom * 1000) / 1000, empty, pass: clipped.length === 0 && !empty })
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
        : `${canvas.label} opens mostly empty: content spans ${Math.round(canvas.fill * 100)}% of the frame at zoom ${canvas.zoom}, below its zoom limit or in a frame taller than its minimum`,
    )
}

/** The canvas nodes and edge labels each frame shows whole now, as "<frame index>:<node id or text>". */
function wholeOnCanvas() {
  return [...document.querySelectorAll<HTMLElement>(".lt-canvas")].flatMap((frame, index) => {
    const outer = frame.getBoundingClientRect()
    const left = outer.left + frame.clientLeft
    const top = outer.top + frame.clientTop
    return [...frame.querySelectorAll("[data-canvas-node], [data-edge-label]")]
      .filter((el) => {
        const r = el.getBoundingClientRect()
        return r.width > 0 && r.left >= left - 0.5 && r.top >= top - 0.5 && r.right <= left + frame.clientWidth + 0.5 && r.bottom <= top + frame.clientHeight + 0.5
      })
      .map((el) => `${index}:${(el.getAttribute("data-node-id") ?? el.textContent ?? "").trim().slice(0, 40)}`)
  })
}

/**
 * After a click selects a canvas node: the node is clear of its inspector,
 * and nothing the frame showed whole before the click left it, unless the
 * canvas already zoomed out to its minimum to keep it.
 */
function checkSelection(before: string[]) {
  const selected = document.querySelector<HTMLElement>("[data-canvas-node][data-selected]")
  const frame = selected?.closest<HTMLElement>(".lt-canvas")
  if (!selected || !frame) return { selected: null, underInspector: false, pushedOut: [] as string[], pass: false }
  const index = [...document.querySelectorAll(".lt-canvas")].indexOf(frame)
  const node = selected.getBoundingClientRect()
  const inspector = frame.parentElement?.querySelector(":scope > [data-inspector]")?.getBoundingClientRect()
  const underInspector = Boolean(inspector && node.left < inspector.right && inspector.left < node.right && node.top < inspector.bottom && inspector.top < node.bottom)
  const outer = frame.getBoundingClientRect()
  const left = outer.left + frame.clientLeft
  const top = outer.top + frame.clientTop
  const nowWhole = new Set(
    [...frame.querySelectorAll("[data-canvas-node], [data-edge-label]")]
      .filter((el) => {
        const r = el.getBoundingClientRect()
        return r.width > 0 && r.left >= left - 0.5 && r.top >= top - 0.5 && r.right <= left + frame.clientWidth + 0.5 && r.bottom <= top + frame.clientHeight + 0.5
      })
      .map((el) => `${index}:${(el.getAttribute("data-node-id") ?? el.textContent ?? "").trim().slice(0, 40)}`),
  )
  const pushedOut = before.filter((id) => id.startsWith(`${index}:`) && !nowWhole.has(id)).map((id) => id.slice(id.indexOf(":") + 1))
  const world = frame.querySelector(".lt-canvas-world")
  const atMinZoom = world ? new DOMMatrix(getComputedStyle(world).transform).a <= Number(frame.dataset.minZoom) + 0.001 : false
  return { selected: selected.getAttribute("data-node-id"), underInspector, pushedOut, pass: !underInspector && (pushedOut.length === 0 || atMinZoom) }
}

type SelectionResult = ReturnType<typeof checkSelection>

/** Tabs and segments a strip cuts off or hides at rest: a reader cannot tell they are there, or what they say. */
function checkStrips() {
  const cut: string[] = []
  for (const strip of document.querySelectorAll<HTMLElement>('[role="tablist"], [role="radiogroup"]')) {
    if (!strip.getClientRects().length || strip.closest("[hidden], [inert]")) continue
    const outer = strip.getBoundingClientRect()
    const left = outer.left + strip.clientLeft
    const right = left + strip.clientWidth
    for (const control of strip.querySelectorAll<HTMLElement>('[role="tab"], [role="radio"]')) {
      const r = control.getBoundingClientRect()
      if (r.width > 0 && (r.left < left - 0.5 || r.right > right + 0.5)) cut.push((control.textContent ?? "").trim().slice(0, 40))
    }
  }
  return cut
}

/** A count of one with a plural noun, as in "1 files" or "1 of 1 decisions". An ordinal ("step 1 runs") is left alone. */
function checkCounts() {
  const found = new Set<string>()
  for (const el of document.querySelectorAll("body *")) {
    if (el.closest("code, pre, [data-code-viewer], script, style, [hidden]")) continue
    if (![...el.childNodes].some((node) => node.nodeType === 3 && node.textContent?.trim())) continue
    const text = (el.textContent ?? "").replace(/\s+/g, " ").trim()
    for (const match of text.matchAll(/(?:^|[·(:,;]\s*|\bof )1 ((?:[a-z]+ )?[a-z]+[^isu\W]s)\b/g)) found.add(`1 ${match[1]}`)
  }
  return [...found]
}

/** Row tops relative to their CodeViewer, so a drawer that scrolls or settles moves nothing; only rows that move inside the code do. */
function codeRows(scope: string) {
  return [...document.querySelectorAll(`${scope} [data-code-row]`)].map((row) => {
    const rect = row.getBoundingClientRect()
    const origin = row.closest("[data-code-viewer]")!.getBoundingClientRect()
    return { top: rect.top - origin.top, height: rect.height }
  })
}

/** Where the brief's verdict ends and its example begins, in page pixels from the top, or null on a page without them. */
function briefFold() {
  const verdict = document.querySelector("[data-verdict]")
  const example = document.querySelector("[data-brief-example]")
  if (!verdict) return null
  return {
    verdictBottom: Math.round(verdict.getBoundingClientRect().bottom + window.scrollY),
    exampleTop: example ? Math.round(example.getBoundingClientRect().top + window.scrollY) : null,
  }
}

/** Each inline visual's frame: its size, and whether its content runs wider than it. */
function visualFrames(slots: string[]) {
  return slots.map((slot) => {
    const frame = document.querySelector(`[data-visual="${CSS.escape(slot)}"] .wt-visual-frame`)
    if (!frame) return { slot, width: 0, height: 0, overflowPx: 0, pass: false }
    const rect = frame.getBoundingClientRect()
    const overflowPx = Math.max(0, frame.scrollWidth - frame.clientWidth, rect.right - document.documentElement.clientWidth)
    return { slot, width: Math.round(rect.width), height: Math.round(rect.height), overflowPx: Math.round(overflowPx), pass: rect.width > 0 && rect.height > 0 && overflowPx <= 0.5 }
  })
}

/** Each walkthrough diagram: whether pele drew its SVG, how many nodes, whether it shows an error, and how far it runs past its frame. */
function diagramFrames(ids: string[]) {
  return ids.map((id) => {
    const figure = document.querySelector(`[data-diagram="${CSS.escape(id)}"]`)
    const host = figure?.querySelector(".pd-host")
    const svg = host?.querySelector("svg")
    const error = Boolean(figure?.querySelector(".pd-error"))
    if (!host || !svg) return { id, svg: false, nodes: 0, error, width: 0, height: 0, overflowPx: 0, pass: false }
    const frame = host.getBoundingClientRect()
    const drawn = svg.getBoundingClientRect()
    const overflowPx = Math.max(0, host.scrollWidth - host.clientWidth, drawn.right - frame.right, frame.left - drawn.left, frame.right - document.documentElement.clientWidth)
    const nodes = svg.querySelectorAll(".pele-node").length
    const width = Math.round(drawn.width)
    const height = Math.round(drawn.height)
    return { id, svg: true, nodes, error, width, height, overflowPx: Math.round(overflowPx), pass: nodes > 0 && !error && width > 0 && height > 0 && overflowPx <= 0.5 }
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
  findings: { executed: string | null; staticWitness: string | null; projection: string | null }
  hasAreas: boolean
  hasConfirmed: boolean
  database: { migration: string | null; table: string | null; inspectMigration: string | null } | null
  visuals: string[]
  /** Each walkthrough diagram's data-diagram key, and the first node it links. */
  diagrams: { id: string; linked: string | null }[]
  /** The first stored comparison the walkthrough cites inline. */
  projectionCite: string | null
  /** The stored comparison each drawn structure was mapped from. */
  sourceProjections: { system: string | null; database: string | null }
  modelChecks: { id: string; choices: number }[]
  hasQuiz: boolean
  qaStates: { id: string; route: string; steps?: ({ click: string } | { scrollTo: string } | { fill: string; value: string })[]; expect?: string }[]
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
  /** Contrast checked inside the state, on top of the check after it. */
  contrast?: ContrastResult
  visuals?: ReturnType<typeof visualFrames>
  diagrams?: ReturnType<typeof diagramFrames>
  /** The linked diagram node qa clicked, and whether it opened the evidence drawer or another page. */
  nodeLink?: { diagram: string; node: string; opened: boolean }
  selection?: SelectionResult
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

/** Waits until `selector` stops moving, since a phone's evidence sheet is still sliding up when its content loads. */
async function atRest(tab: Tab, selector: string, what: string): Promise<void> {
  let top: number | null = null
  await waitFor(
    async () => {
      const now = await tab.evaluate((sel: string) => document.querySelector(sel)?.getBoundingClientRect().top ?? null, selector)
      const still = now !== null && now === top
      top = now
      return still
    },
    { what: `${what} at rest` },
  )
}

/** Waits until the evidence drawer shows stored comparison `id` loaded and at rest, and counts its rule pills. */
async function projectionShown(tab: Tab, id: string): Promise<number> {
  await atRest(tab, `[data-evidence-drawer] [data-projection-evidence=${JSON.stringify(id)}] [data-projection-toggle]`, `projection ${id} in the evidence drawer`)
  return tab.evaluate(() => document.querySelectorAll("[data-evidence-drawer] [data-rule-status]").length)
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

  const { executed, staticWitness, projection } = review.findings
  if (executed) {
    add("brief-finding-executed", `finding/${executed}`, async (tab) => {
      const receipt = await tab.evaluate((id: string) => Boolean(document.querySelector(`[data-finding="${id}"] [data-receipt]`)), executed)
      await tab.click(`[data-finding="${executed}"] [data-open-receipt]`)
      await waitFor(() => tab.evaluate(() => Boolean(document.querySelector("[data-evidence-drawer] .ev-log"))), { what: "the run log in the evidence drawer" })
      const marked = await tab.evaluate(() => Boolean(document.querySelector("[data-evidence-drawer] .ev-log mark")))
      // A run that copied in a probe shows its source too, so contrast and overflow cover it.
      if (await tab.evaluate(() => Boolean(document.querySelector("[data-evidence-drawer] [data-probe-source]")))) {
        await atRest(tab, "[data-evidence-drawer] [data-probe-source] summary", "the probe source toggle")
        await tab.click("[data-evidence-drawer] [data-probe-source] summary")
        await waitFor(() => tab.evaluate(() => Boolean(document.querySelector("[data-evidence-drawer] [data-probe-source] .ev-log"))), { what: "the probe source in the evidence drawer" })
      }
      return { receipt, drawerOpen: true, excerptMarked: marked }
    })
  }
  if (staticWitness) {
    add("brief-finding-static", `finding/${staticWitness}`, async (tab) => {
      await tab.click(`[data-finding="${staticWitness}"] [data-open-witness]`)
      await waitFor(() => tab.evaluate(() => Boolean(document.querySelector("[data-evidence-drawer] [data-code-viewer]"))), { what: "the quoted code in the evidence drawer" })
      return { drawerOpen: true }
    })
  }
  if (projection) {
    // The extracted changes open too, so their rows are captured and contrast-checked.
    add("brief-finding-projection", `finding/${projection}`, async (tab) => {
      const proofId = await tab.evaluate((id: string) => document.querySelector(`[data-finding="${id}"] [data-open-projection]`)?.getAttribute("data-open-projection") ?? "", projection)
      await tab.click(`[data-finding="${projection}"] [data-open-projection]`)
      const rules = await projectionShown(tab, proofId)
      await tab.click("[data-evidence-drawer] [data-projection-toggle]")
      await waitFor(() => tab.evaluate(() => document.querySelectorAll("[data-evidence-drawer] [data-change-status]").length > 0), { what: "the extracted change rows" })
      const rows = await tab.evaluate(() => document.querySelectorAll("[data-evidence-drawer] [data-change-status]").length)
      // Clicking inside the docked drawer can scroll the page, so the finding and its proof come back into view.
      await tab.evaluate((id: string) => document.querySelector(`[data-finding="${id}"]`)?.scrollIntoView({ block: "start" }), projection)
      return { drawerOpen: true, rows, rules, pass: rows > 0 }
    })
  }
  if (review.projectionCite) {
    const id = review.projectionCite
    add("walkthrough-projection-cite", "", async (tab) => {
      const cite = `[data-ref="projection:${id}"]`
      await tab.click(cite)
      const rules = await projectionShown(tab, id)
      await tab.evaluate((sel: string) => document.querySelector(sel)?.scrollIntoView({ block: "center" }), cite)
      return { drawerOpen: true, rules }
    })
  }
  for (const view of ["system", "database"] as const) {
    const id = review.sourceProjections[view]
    if (!id || !tabs.includes(view)) continue
    add(`architecture-${view}-source`, `architecture/${view}`, async (tab) => {
      await tab.click(`[data-source-projection="${id}"]`)
      const rules = await projectionShown(tab, id)
      return { drawerOpen: true, rules }
    })
  }
  if (review.hasAreas) {
    add("brief-areas-open", "", async (tab) => {
      await tab.click('[data-fold-toggle="areas"]')
      const rows = await tab.evaluate(() => document.querySelectorAll("[data-areas] [data-area]").length)
      await tab.evaluate(() => document.querySelector("[data-fold='areas']")?.scrollIntoView({ block: "start" }))
      return { rows, pass: rows > 0 }
    })
  }
  if (review.hasConfirmed) {
    add("brief-checks-open", "", async (tab) => {
      await tab.click("[data-checks-toggle]")
      const shown = await tab.evaluate(() => document.querySelectorAll('[data-group="confirmed"] [data-finding]').length)
      await tab.evaluate(() => document.querySelector('[data-group="confirmed"]')?.scrollIntoView({ block: "start" }))
      return { shown, pass: shown > 0 }
    })
  }

  if (review.visuals.length) {
    add("walkthrough-visuals", "", async (tab) => {
      const visuals = []
      for (const slot of review.visuals) {
        await tab.evaluate((s: string) => document.querySelector(`[data-visual="${CSS.escape(s)}"]`)?.scrollIntoView({ block: "start" }), slot)
        await tab.settle()
        visuals.push(...(await tab.evaluate(visualFrames, [slot])))
      }
      await tab.evaluate((s: string) => document.querySelector(`[data-visual="${CSS.escape(s)}"]`)?.scrollIntoView({ block: "start" }), review.visuals[0]!)
      await tab.settle()
      return { visuals, pass: visuals.every((visual) => visual.pass) }
    })
  }
  if (review.diagrams.length) {
    add("walkthrough-diagrams", "", async (tab) => {
      const diagrams = []
      for (const { id } of review.diagrams) {
        const scope = `[data-diagram="${id}"]`
        await tab.evaluate((sel: string) => document.querySelector(sel)?.scrollIntoView({ block: "start" }), scope)
        await waitFor(() => tab.evaluate((sel: string) => Boolean(document.querySelector(`${sel} .pd-host svg, ${sel} .pd-error`)), scope), { what: `diagram ${id} drawn or its error shown` })
        await tab.settle()
        diagrams.push(...(await tab.evaluate(diagramFrames, [id])))
      }
      // The first linked node, clicked: it opens the evidence drawer or moves to the page its ref names.
      const first = review.diagrams.find((diagram) => diagram.linked !== null)
      let nodeLink: StateResult["nodeLink"]
      if (first) {
        const hash = await tab.evaluate(() => location.hash)
        await tab.click(`[data-diagram="${first.id}"] .pele-node[data-id="${first.linked}"]`)
        const opened = await tab.evaluate((before: string) => Boolean(document.querySelector("[data-evidence-drawer]")) || location.hash !== before, hash)
        nodeLink = { diagram: first.id, node: first.linked!, opened }
      } else {
        await tab.evaluate((sel: string) => document.querySelector(sel)?.scrollIntoView({ block: "start" }), `[data-diagram="${review.diagrams[0]!.id}"]`)
        await tab.settle()
      }
      return { diagrams, nodeLink, pass: diagrams.every((diagram) => diagram.pass) && (nodeLink?.opened ?? true) }
    })
  }
  if (review.modelChecks.length) {
    add("model-checks-revealed", "", async (tab) => {
      // Each check answered a different way, so a right answer, a wrong one and a plain reveal all get measured.
      for (const [i, check] of review.modelChecks.entries()) {
        const scope = `[data-model-check="${check.id}"]`
        await tab.evaluate((sel: string) => document.querySelector(sel)?.scrollIntoView({ block: "center" }), scope)
        if (check.choices > 0) await tab.click(`${scope} [data-check-choice]:nth-of-type(${(i % check.choices) + 1})`)
        else await tab.click(`${scope} [data-check-reveal]`)
      }
      const revealed = await tab.evaluate(() => [...document.querySelectorAll("[data-model-check]")].every((card) => card.hasAttribute("data-check-revealed") && card.querySelector("[data-check-result]")))
      await tab.evaluate((sel: string) => document.querySelector(sel)?.scrollIntoView({ block: "start" }), `[data-model-check="${review.modelChecks[0]!.id}"]`)
      await tab.settle()
      return { revealed, checks: review.modelChecks.length }
    })
  }
  if (review.hasQuiz) {
    add("quiz-drawer", "", async (tab) => {
      await tab.click("[data-quiz-button]")
      await waitFor(() => tab.evaluate(() => Boolean(document.querySelector("[data-quiz-drawer] [data-quiz-prompt]"))), { what: "the quiz drawer" })
      await tab.settle()
      const pillars = await tab.evaluate(() => document.querySelectorAll("[data-quiz-drawer] [data-quiz-pillar]").length)
      const prompt = await tab.evaluate(() => document.querySelector("[data-quiz-drawer] [data-quiz-prompt]")?.textContent?.length ?? 0)
      return { quizOpen: pillars > 0 && prompt > 0, pillars }
    })
  }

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
      // Every other note marker lit in turn, by focusing its note under the code, so contrast sees each kind's colors.
      // This runs before a note opens: on a phone an open note is a sheet that keeps focus to itself.
      const noteCount = await tab.evaluate((s: string) => document.querySelectorAll(`${s} .cv-note`).length, scope)
      // Focusing a note scrolls the drawer (measured on a phone), so the pointer leaves the code first, or a row that scrolls
      // under it would take the hover from the focused note, and every scroll goes back where it was afterwards.
      await tab.send("Input.dispatchMouseEvent", { type: "mouseMoved", x: 1, y: 1 })
      await tab.evaluate(() => {
        ;(window as unknown as { ltScrolls: [Element, number, number][] }).ltScrolls = [...document.querySelectorAll("*")].map((el) => [el, el.scrollTop, el.scrollLeft])
      })
      const markers: ContrastResult[] = []
      let markersShown = true
      for (let index = 1; index < noteCount; index++) {
        await tab.evaluate((s: string, i: number) => document.querySelectorAll<HTMLElement>(`${s} .cv-note`)[i]?.focus({ preventScroll: true }), scope, index)
        await tab.evaluate(settleFrames)
        markersShown &&= await tab.evaluate(
          (s: string, i: number) => Boolean(document.querySelectorAll(`${s} [data-annotated]`)[i]?.matches("[data-active]:has([data-note-dot])")),
          scope,
          index,
        )
        markers.push(await tab.evaluate(checkContrast, WCAG_NORMAL, WCAG_LARGE))
      }
      await tab.evaluate(() => {
        ;(document.activeElement as HTMLElement | null)?.blur()
        for (const [el, top, left] of (window as unknown as { ltScrolls: [Element, number, number][] }).ltScrolls) {
          if (el.scrollTop !== top) el.scrollTop = top
          if (el.scrollLeft !== left) el.scrollLeft = left
        }
      })
      await tab.settle()
      // The first marker, open: the capture shows it, and the contrast check after the state measures it.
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
        markers: noteCount,
        markersShown,
        contrast: markers.length ? mergeContrast(markers) : undefined,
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
      const before = await tab.evaluate(wholeOnCanvas)
      await tab.click('.am-node:is([data-status="modified"], [data-status="added"])')
      const selection = await tab.evaluate(checkSelection, before)
      return { inspector: await tab.evaluate(() => document.querySelector("[data-inspector-kind]")?.getAttribute("data-inspector-kind") ?? null), selection, pass: selection.pass }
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
        const before = await tab.evaluate(wholeOnCanvas)
        await clickCanvasNode(tab, attr("data-erd-table", table))
        const inspector = await tab.evaluate(() => document.querySelector("[data-inspector-kind]")?.getAttribute("data-inspector-kind") ?? null)
        const selection = await tab.evaluate(checkSelection, before)
        return { inspector, selection, canvas: await tab.evaluate(checkCanvas), pass: inspector === "table" && selection.pass }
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
        else if ("fill" in step) {
          await tab.click(step.fill)
          await tab.send("Input.insertText", { text: step.value })
          await sleep(160)
        } else {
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

/**
 * On a phone a finger that lands on a canvas scrolls the page past it, and
 * two fingers spread on it zoom the drawing instead of the page. Real touch
 * input over the DevTools protocol, on the first canvas the page shows at
 * rest; a canvas under an overlay, or a page too short to scroll, is skipped.
 */
async function checkTouch(tab: Tab) {
  const start = await tab.evaluate(() => {
    const frame = [...document.querySelectorAll<HTMLElement>(".lt-canvas")].find((el) => el.getClientRects().length)
    if (!frame) return null
    // The frame's top a quarter of the way down the screen, so a thumb lands on it with page left to scroll either way.
    window.scrollBy(0, frame.getBoundingClientRect().top - innerHeight / 4)
    const r = frame.getBoundingClientRect()
    const top = Math.max(r.top, 0)
    const point = { x: r.left + r.width / 2, y: top + (Math.min(r.bottom, innerHeight) - top) / 2 }
    const hit = document.elementFromPoint(point.x, point.y)
    return {
      label: frame.getAttribute("aria-label") ?? "canvas",
      point,
      onCanvas: Boolean(hit && frame.contains(hit)),
      below: document.documentElement.scrollHeight - innerHeight - scrollY,
      above: scrollY,
      screen: innerHeight,
    }
  })
  if (!start?.onCanvas) return null
  // A third of the screen: a reading swipe, short enough to start on the canvas and end on the screen.
  const distance = Math.round(start.screen / 3)
  const up = start.below >= distance
  if (!up && start.above < distance) return null
  const view = () =>
    tab.evaluate(() => {
      const frame = [...document.querySelectorAll<HTMLElement>(".lt-canvas")].find((el) => el.getClientRects().length)!
      return { scrollY, transform: getComputedStyle(frame.querySelector(".lt-canvas-world")!).transform }
    })
  const zoomOf = (transform: string) => Number(transform.match(/matrix\(([^,]+)/)?.[1] ?? NaN)
  const { x, y } = start.point
  const before = await view()
  await tab.touch([
    { from: { x: x - 20, y }, to: { x: x - 80, y } },
    { from: { x: x + 20, y }, to: { x: x + 80, y } },
  ])
  const pinched = await view()
  await tab.touch([{ from: { x, y }, to: { x, y: up ? y - distance : y + distance } }])
  const swiped = await view()
  const scrolled = (swiped.scrollY - pinched.scrollY) * (up ? 1 : -1)
  const result = {
    canvas: start.label,
    swipe: { fingerPx: up ? -distance : distance, pageScrolledPx: Math.round(scrolled), drawingMoved: swiped.transform !== pinched.transform },
    pinch: { zoomBefore: zoomOf(before.transform), zoomAfter: zoomOf(pinched.transform), pageScrolledPx: Math.round(pinched.scrollY - before.scrollY) },
  }
  return { ...result, pass: scrolled > 0 && !result.swipe.drawingMoved && result.pinch.zoomAfter > result.pinch.zoomBefore && result.pinch.pageScrolledPx === 0 }
}

type TouchResult = NonNullable<Awaited<ReturnType<typeof checkTouch>>>

/** checkTouch in a tab of its own: Chrome drops touch input in a tab that has already loaded a page now and then (measured in Chrome 158), never in a fresh one. */
async function touchInFreshTab(cdp: Cdp, viewport: Viewport, url: string) {
  const tab = await Tab.open(cdp)
  try {
    await tab.configure(viewport)
    await tab.load(url)
    return await checkTouch(tab)
  } finally {
    await cdp.send("Target.closeTarget", { targetId: tab.targetId })
  }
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
  contrast: ContrastResult | null
  canvas?: CanvasResult
  fit?: FitResult
  brokenImages?: string[]
  /** Tabs and segments cut off by their strip. */
  stripsCut: string[]
  /** Counts of one with a plural noun. */
  pluralCounts: string[]
  /** Phones only: touch on the first canvas in view. */
  touch?: TouchResult | null
  /** The brief only: where the verdict ends and the example begins, and the most each may. */
  fold?: { verdictBottom: number; verdictLimit: number; exampleTop: number | null; exampleLimit: number; pass: boolean } | null
  pass: boolean
}

/**
 * Checks every capture takes after its screenshot, a page and a state alike.
 * On a phone, the first capture of each route that shows a canvas also tries
 * touch on that route at rest.
 */
async function commonChecks(tab: Tab, viewport: Viewport, url: string, touched: Set<string>) {
  const checks = { overflow: await tab.evaluate(checkOverflow, viewport.width), stripsCut: await tab.evaluate(checkStrips), pluralCounts: await tab.evaluate(checkCounts) }
  if (!viewport.mobile || touched.has(url) || !(await tab.evaluate(() => [...document.querySelectorAll(".lt-canvas")].some((el) => el.getClientRects().length)))) return checks
  touched.add(url)
  return { ...checks, touch: await touchInFreshTab(tab.cdp, viewport, url) }
}

const FLAGS = ["drawerOpen", "popoverOpen", "markersShown", "lightbox", "palette", "switcher", "expected", "receipt", "excerptMarked", "revealed", "quizOpen"]

/** Each gate a capture fails, with the element or value that fails it. */
function reasons(capture: Capture): string[] {
  const { problems, overflow, contrast, result } = capture
  const out: string[] = []
  if (capture.error) out.push(`error: ${capture.error}`)
  out.push(...problems.exceptions.map((text) => `exception: ${text}`), ...problems.consoleErrors.map((text) => `console error: ${text}`), ...problems.failedRequests.map((text) => `failed request: ${text}`))
  if (!overflow.pass) {
    const widened = overflow.innerWidth > overflow.viewportWidth ? `, which Chrome widened to ${overflow.innerWidth}px` : ""
    out.push(`overflow: page ${overflow.scrollWidth}px wide in a ${overflow.viewportWidth}px viewport${widened}${overflow.offenders[0] ? `, ${overflow.offenders[0]}` : ""}`)
  }
  if (contrast && !contrast.pass) {
    out.push(...contrast.violations.slice(0, 3).map((v) => `contrast: ${v.selector} "${v.text}" ${v.ratio}:1, needs ${v.needed}:1`))
    if (contrast.violationCount > 3) out.push(`contrast: ${contrast.violationCount - 3} more`)
  }
  out.push(...(capture.brokenImages ?? result?.brokenImages ?? []).map((src) => `broken image: ${src}`))
  const canvas = capture.canvas ?? result?.canvas
  if (canvas) {
    out.push(
      ...canvas.labelOverlaps.map((text) => `edge labels overlap: ${text}`),
      ...canvas.labelsOnNodes.map((text) => `edge label on a node: ${text}`),
      ...canvas.unmaskedLabels.map((text) => `edge label without a background: ${text}`),
      ...canvas.nodeOverlaps.map((text) => `nodes overlap: ${text}`),
      ...canvas.edgesThroughNodes.map((text) => `edge through a node: ${text}`),
      ...canvas.markerOverlaps.map((text) => `markers overlap: ${text}`),
    )
  }
  const fit = capture.fit ?? result?.fit
  if (fit) out.push(...fitProblems(fit).map((text) => `fit: ${text}`))
  const selection = result?.selection
  if (selection && !selection.pass) {
    if (!selection.selected) out.push("selection: no canvas node is selected")
    if (selection.underInspector) out.push(`selection: ${selection.selected} sits under its inspector`)
    if (selection.pushedOut.length) out.push(`selection: selecting ${selection.selected} pushed out of the frame ${selection.pushedOut.join(", ")}`)
  }
  const fold = capture.fold
  if (fold && fold.verdictBottom > fold.verdictLimit) out.push(`fold: the verdict ends ${fold.verdictBottom}px down the page, past the ${fold.verdictLimit}px a reader sees before scrolling`)
  if (fold && fold.exampleTop !== null && fold.exampleTop > fold.exampleLimit) out.push(`fold: the example begins ${fold.exampleTop}px down the page, past ${fold.exampleLimit}px`)
  for (const visual of result?.visuals ?? []) {
    if (!visual.pass) out.push(`visual: ${visual.slot} renders ${visual.width}x${visual.height}px${visual.overflowPx > 0 ? ` and runs ${visual.overflowPx}px past its frame` : ""}`)
  }
  for (const diagram of result?.diagrams ?? []) {
    if (diagram.error) out.push(`diagram ${diagram.id} shows a render error`)
    else if (!diagram.svg) out.push(`diagram ${diagram.id} draws no SVG`)
    if (diagram.svg && diagram.nodes === 0) out.push(`diagram ${diagram.id} draws no node`)
    if (diagram.overflowPx > 0.5) out.push(`diagram ${diagram.id} runs ${diagram.overflowPx}px past its frame`)
  }
  if (result?.nodeLink && !result.nodeLink.opened) out.push(`diagram ${result.nodeLink.diagram} node "${result.nodeLink.node}" opens nothing`)
  out.push(...capture.stripsCut.map((label) => `strip: "${label}" is cut off by its strip`))
  out.push(...capture.pluralCounts.map((text) => `count: "${text}"`))
  const touch = capture.touch
  if (touch && !touch.pass) {
    if (touch.swipe.pageScrolledPx <= 0) out.push(`touch: a finger swiped ${Math.abs(touch.swipe.fingerPx)}px on ${touch.canvas} and the page did not scroll`)
    if (touch.swipe.drawingMoved) out.push(`touch: a one-finger swipe moved the drawing of ${touch.canvas}`)
    if (touch.pinch.zoomAfter <= touch.pinch.zoomBefore) out.push(`touch: two fingers spread on ${touch.canvas} and its zoom stayed ${touch.pinch.zoomBefore}`)
    if (touch.pinch.pageScrolledPx !== 0) out.push(`touch: two fingers on ${touch.canvas} scrolled the page ${touch.pinch.pageScrolledPx}px`)
  }
  if (result && capture.id === "code-note" && result.pass === false) {
    out.push(`code rows: ${result.rows} rows, heights ${result.rowHeights?.join("/")}px, max shift ${result.maxShiftPx}px (at most ${SHIFT_TOLERANCE}px)`)
  }
  out.push(...FLAGS.filter((key) => result && key in result && result[key] === false).map((key) => `state: ${key} is false`))
  if (!out.length && result?.pass === false) out.push("state: its own check failed")
  if (!out.length && !result && capture.id) out.push("state: it returned no result")
  return out
}

function logCapture(capture: Capture, viewport: Viewport, label: string, detail: string) {
  const text = capture.pass ? detail : reasons(capture).join("; ")
  console.log(`${capture.pass ? "PASS" : "FAIL"}  ${viewport.id.padEnd(13)} ${label}  ${text}`.trimEnd())
}

const commonPass = (checks: { overflow: { pass: boolean }; stripsCut: string[]; pluralCounts: string[]; touch?: TouchResult | null }) =>
  checks.overflow.pass && !checks.stripsCut.length && !checks.pluralCounts.length && (checks.touch?.pass ?? true)

async function capturePage(tab: Tab, report: Report, touched: Set<string>, { viewport, review, hash, file, url }: { viewport: Viewport; review: string | null; hash: string; file: string; url: string }) {
  const shot = await tab.screenshot(file, { fullPage: true })
  const contrast = await tab.evaluate(checkContrast, WCAG_NORMAL, WCAG_LARGE)
  const canvas = await tab.evaluate(checkCanvas)
  const fit = await tab.evaluate(checkCanvasFit, MIN_FILL)
  const broken = await tab.evaluate(brokenImages)
  const measured = await tab.evaluate(briefFold)
  const form = viewport.mobile ? "mobile" : "desktop"
  const verdictLimit = viewport.height * VERDICT_SCREENS[form]
  const exampleLimit = viewport.height * EXAMPLE_SCREENS[form]
  const fold = measured && {
    ...measured,
    verdictLimit,
    exampleLimit,
    pass: measured.verdictBottom <= verdictLimit && (measured.exampleTop === null || measured.exampleTop <= exampleLimit),
  }
  const checks = await commonChecks(tab, viewport, url, touched)
  const problems = tab.takeProblems()
  const pass = problemCount(problems) === 0 && commonPass(checks) && contrast.pass && canvas.pass && fit.pass && broken.length === 0 && (fold?.pass ?? true)
  const capture: Capture = { config: viewport.id, review, route: hash, screenshot: shot.file, truncated: shot.truncated, problems, contrast, canvas, fit, brokenImages: broken, fold, ...checks, pass }
  report.pages.push(capture)
  logCapture(
    capture,
    viewport,
    hash.padEnd(44),
    `contrast ${contrast.checked - contrast.violationCount}/${contrast.checked}  overflow ${checks.overflow.scrollWidth}/${checks.overflow.viewportWidth}  problems ${problemCount(problems)}${fold ? `  verdict ends ${fold.verdictBottom}/${fold.verdictLimit}px, example ${fold.exampleTop}/${fold.exampleLimit}px` : ""}`,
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
    await tab.evaluate(() => {
      try {
        localStorage.clear()
      } catch {
        // Ignore restricted storage contexts.
      }
    })
    const manifest = await tab.evaluate(() => (window as unknown as { lighttable?: Manifest }).lighttable ?? null)
    if (!manifest) throw new Error("The app published no window.lighttable manifest.")
    report.standalone = manifest.standalone
    report.reviews = manifest.reviews.map((review) => review.id)
    tab.takeProblems()
    const touched = new Set<string>()

    if (!manifest.standalone) {
      await tab.load(base + "#/")
      await capturePage(tab, report, touched, { viewport, review: null, hash: "#/", file: path.join(out, `${viewport.id}--hub.png`), url: base + "#/" })
    }

    for (const review of manifest.reviews) {
      if (!railRoutes.has(review.id)) {
        await tab.load(base + hashFor(review, ""))
        const links = await tab.evaluate(() => [...document.querySelectorAll("a.lt-nav-link")].map((link) => link.getAttribute("href") ?? ""))
        if (links.length) railRoutes.set(review.id, links)
        tab.takeProblems()
      }
      for (const hash of railRoutes.get(review.id) ?? [hashFor(review, "")]) {
        const id = hash.replace(/^#\/?/, "").replace(/^r\/[^/]+\/?/, "").replace(/\//g, "-") || "brief"
        await tab.load(base + hash)
        await capturePage(tab, report, touched, { viewport, review: review.id, hash, file: path.join(out, `${viewport.id}--${review.id}--${id}.png`), url: base + hash })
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
        const after = interaction.id === "architecture-node" ? null : await tab.evaluate(checkContrast, WCAG_NORMAL, WCAG_LARGE)
        const contrast = after && result?.contrast ? mergeContrast([after, result.contrast]) : after
        const checks = await commonChecks(tab, viewport, base + hashFor(review, interaction.route), touched)
        const problems = tab.takeProblems()
        const ownPass = result ? result.pass !== false && (!result.canvas || result.canvas.pass) && (!result.fit || result.fit.pass) && !result.brokenImages?.length : false
        const flagged = FLAGS.some((key) => result && key in result && result[key] === false)
        const pass = !error && ownPass && !flagged && commonPass(checks) && (contrast?.pass ?? true) && problemCount(problems) === 0
        const capture: Capture = { config: viewport.id, review: review.id, id: interaction.id, screenshot: shot.file, error, result, contrast, problems, ...checks, pass }
        report.interactions.push(capture)
        const detail =
          interaction.id === "code-note" && result
            ? `rows ${result.rows} height ${result.rowHeights?.join("/")}px max shift ${result.maxShiftPx}px, ${countOf(Number(result.markers), "note marker")}`
            : result?.fit
              ? `fill ${result.fit.canvases.map((canvas) => canvas.fill).join("/")}`
              : result?.visuals
                ? result.visuals.map((visual) => `${visual.slot} ${visual.width}x${visual.height}px`).join(", ")
                : result?.diagrams
                  ? result.diagrams.map((diagram) => `${diagram.id} ${diagram.nodes} nodes ${diagram.width}x${diagram.height}px`).join(", ")
                  : ""
        logCapture(capture, viewport, `${review.id} state:${interaction.id.padEnd(28)}`, detail)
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
    consoleErrors: sum((item) => item.problems.consoleErrors.length),
    exceptions: sum((item) => item.problems.exceptions.length),
    failedRequests: sum((item) => item.problems.failedRequests.length),
    brokenImages: sum((item) => (item.brokenImages ?? item.result?.brokenImages ?? []).length),
    overflowFailures: all.filter((item) => !item.overflow.pass).length,
    stripsCut: sum((item) => item.stripsCut.length),
    pluralCounts: sum((item) => item.pluralCounts.length),
    contrastChecked: sum((item) => item.contrast?.checked ?? 0),
    contrastViolations: sum((item) => item.contrast?.violationCount ?? 0),
    contrastSkipped: sum((item) => item.contrast?.skipped ?? 0),
    codeViewerMaxShiftPx: codeNotes.length ? Math.max(0, ...codeNotes.map((item) => item.result?.maxShiftPx ?? Infinity)) : null,
    edgeLabelOverlaps: sum((item) => canvasOf(item)?.labelOverlaps.length ?? 0),
    labelsOnNodes: sum((item) => canvasOf(item)?.labelsOnNodes.length ?? 0),
    unmaskedLabels: sum((item) => canvasOf(item)?.unmaskedLabels.length ?? 0),
    markerOverlaps: sum((item) => canvasOf(item)?.markerOverlaps.length ?? 0),
    nodeOverlaps: sum((item) => canvasOf(item)?.nodeOverlaps.length ?? 0),
    edgesThroughNodes: sum((item) => canvasOf(item)?.edgesThroughNodes.length ?? 0),
    canvasesOpenClipped: sum((item) => fitOf(item)?.canvases.filter((canvas) => canvas.clipped.length).length ?? 0),
    canvasesOpenEmpty: sum((item) => fitOf(item)?.canvases.filter((canvas) => canvas.empty).length ?? 0),
    selectionsPushOut: all.filter((item) => item.result?.selection && !item.result.selection.pass).length,
    touchChecked: all.filter((item) => item.touch).length,
    touchTraps: all.filter((item) => item.touch && !item.touch.pass).length,
    briefsChecked: report.pages.filter((item) => item.fold).length,
    verdictBelowFold: report.pages.filter((item) => item.fold && item.fold.verdictBottom > item.fold.verdictLimit).length,
    exampleBelowFold: report.pages.filter((item) => item.fold && item.fold.exampleTop !== null && item.fold.exampleTop > item.fold.exampleLimit).length,
    visualsChecked: sum((item) => item.result?.visuals?.length ?? 0),
    visualsBroken: sum((item) => item.result?.visuals?.filter((visual) => !visual.pass).length ?? 0),
    diagramsChecked: sum((item) => item.result?.diagrams?.length ?? 0),
    diagramsBroken: sum((item) => (item.result?.diagrams?.filter((diagram) => !diagram.pass).length ?? 0) + (item.result?.nodeLink?.opened === false ? 1 : 0)),
    modelCheckStates: all.filter((item) => item.id === "model-checks-revealed").length,
    quizDrawerStates: all.filter((item) => item.id === "quiz-drawer").length,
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
