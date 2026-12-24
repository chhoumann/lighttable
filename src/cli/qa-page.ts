import type { Viewport } from "./cdp"
import { domSelector } from "../kit/anchors.ts"

/** WCAG 2.x AA: 4.5:1 for body text, 3:1 for large text. */
const WCAG_NORMAL = 4.5
const WCAG_LARGE = 3
/** A canvas whose content spans under half its frame both across and down leaves three quarters of the frame empty. */
const MIN_FILL = 0.5
/**
 * How far down the page, in screens, each part of the brief must begin. The brief opens on the first screen
 * everywhere: a reader sees what the change touches and the first line of what was broken without scrolling, so
 * nothing above it pushes it away. On a desktop the call's first line is on that screen too. A phone's narrow column
 * turns a brief of whole sentences into a screen of prose on its own, so there the call comes after a scroll, and
 * only the example's ceiling bounds it. The real example begins within two screens everywhere.
 */
const FOLD_SCREENS = {
  desktop: { brief: 1, judgment: 1, example: 2 },
  mobile: { brief: 1, judgment: null, example: 2 },
}

function checked<T extends object>(measurements: T, problems: string[]) {
  return { ...measurements, problems, pass: problems.length === 0 }
}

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
  const problems: string[] = []
  if (scrollWidth > width) {
    const widened = innerWidth > viewportWidth ? `, which Chrome widened to ${innerWidth}px` : ""
    problems.push(`overflow: page ${scrollWidth}px wide in a ${viewportWidth}px viewport${widened}${offenders[0] ? `, ${offenders[0]}` : ""}`)
  }
  return checked({ innerWidth, viewportWidth, scrollWidth, offenders: offenders.slice(0, 12) }, problems)
}

type Rgba = [number, number, number, number]

/** Computed sRGB already has byte channels. Let Chrome convert other color spaces, once per distinct color. */
export function colorReader() {
  const colors = new Map<string, Rgba>()
  let ctx: CanvasRenderingContext2D | undefined
  return (color: string): Rgba => {
    const cached = colors.get(color)
    if (cached) return cached
    const rgb = /^rgba?\((\d+),\s*(\d+),\s*(\d+)(?:,\s*([\d.]+))?\)$/.exec(color)
    let value: Rgba
    if (rgb) {
      value = [Number(rgb[1]), Number(rgb[2]), Number(rgb[3]), Number(rgb[4] ?? 1)]
    } else if (color === "transparent") {
      value = [0, 0, 0, 0]
    } else {
      if (!ctx) {
        const canvas = document.createElement("canvas")
        canvas.width = canvas.height = 1
        ctx = canvas.getContext("2d", { willReadFrequently: true })!
      }
      ctx.clearRect(0, 0, 1, 1)
      ctx.fillStyle = "rgba(0,0,0,0)"
      ctx.fillStyle = color
      ctx.fillRect(0, 0, 1, 1)
      const [r = 0, g = 0, b = 0, a = 0] = ctx.getImageData(0, 0, 1, 1).data
      value = [r, g, b, a / 255]
    }
    colors.set(color, value)
    return value
  }
}

export function over(top: Rgba, bottom: Rgba): Rgba {
  const remainder = bottom[3] * (1 - top[3])
  const a = top[3] + remainder
  if (a === 0) return [0, 0, 0, 0]
  const channel = (i: 0 | 1 | 2) => (top[i] * top[3] + bottom[i] * remainder) / a
  return [channel(0), channel(1), channel(2), a]
}

function luminance([r, g, b]: Rgba) {
  const linear = (v: number) => {
    const c = v / 255
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4
  }
  return 0.2126 * linear(r) + 0.7152 * linear(g) + 0.0722 * linear(b)
}

export function ratio(a: Rgba, b: Rgba) {
  const x = luminance(a)
  const y = luminance(b)
  return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05)
}

type Layer = { background: Rgba | null; opacity: number }

/** An opaque child hides even an unknown image background. Opacity still depends on every ancestor. */
export function layersFor(rgba: ReturnType<typeof colorReader>, base: Rgba, styleOf = getComputedStyle) {
  const cache = new WeakMap<Element, Layer>()
  function layer(el: Element): Layer {
    const cached = cache.get(el)
    if (cached) return cached
    // @pierre/diffs highlights code inside an open shadow root. Continue at its host.
    const parent = el.parentElement ?? (el.getRootNode() as ShadowRoot).host
    const under = parent ? layer(parent) : { background: base, opacity: 1 }
    const style = styleOf(el)
    const color = rgba(style.backgroundColor)
    let background = under.background
    if (style.backgroundImage !== "none" && !el.matches("html, body")) background = null
    else if (color[3] === 1) background = color
    else if (background && color[3] > 0) background = over(color, background)
    const result = { background, opacity: under.opacity * Number(style.opacity) }
    cache.set(el, result)
    return result
  }
  return layer
}

function checkContrast() {
  // Focus, hover and each new state can change both colors and ancestors.
  const rgba = colorReader()
  const layer = layersFor(rgba, rgba(getComputedStyle(document.body).backgroundColor))
  const violations: { text: string; ratio: number; needed: number; color: string; selector: string }[] = []
  let checkedCount = 0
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
    // [data-faded]: what a map steps back while the pointer or focus isolates one neighborhood. Every other state checks it at full strength.
    if (el.closest("[hidden], [inert], [data-faded], :disabled, .lt-visually-hidden, script, style, noscript") || (el.getRootNode() as ShadowRoot).host?.closest("[hidden], [inert]")) continue
    const rect = el.getBoundingClientRect()
    if (rect.width < 2 || rect.height < 2) continue
    const style = getComputedStyle(el)
    if (style.visibility !== "visible" || style.display === "none") continue
    const alpha = layer(el).opacity
    if (alpha < 0.05) continue
    const bg = layer(el instanceof SVGElement ? (el.closest("svg")?.parentElement ?? el) : el).background
    if (!bg) {
      skipped++
      continue
    }
    const fg = rgba(el instanceof SVGElement ? style.fill : el.matches(":placeholder-shown") ? getComputedStyle(el, "::placeholder").color : style.color)
    const color = over([fg[0], fg[1], fg[2], fg[3] * alpha], bg)
    const size = parseFloat(style.fontSize)
    const isLarge = size >= 24 || (size >= 18.66 && Number(style.fontWeight) >= 700)
    const value = ratio(color, bg)
    checkedCount++
    if (value < (isLarge ? WCAG_LARGE : WCAG_NORMAL)) {
      const own = [...el.childNodes]
        .filter((node) => node.nodeType === 3)
        .map((node) => node.textContent?.trim() ?? "")
        .join(" ")
        .concat(fieldText(el))
        .slice(0, 60)
      violations.push({
        text: own || (el.textContent?.trim().slice(0, 60) ?? ""),
        ratio: Math.round(value * 100) / 100,
        needed: isLarge ? WCAG_LARGE : WCAG_NORMAL,
        color: `rgb(${fg.slice(0, 3).join(", ")})`,
        selector: `${el.tagName.toLowerCase()}.${[...el.classList].join(".")}`,
      })
    }
  }
  const problems = violations.map((v) => `contrast: ${v.selector} "${v.text}" ${v.ratio}:1, needs ${v.needed}:1`)
  return checked({ checked: checkedCount, skipped, violations, violationCount: violations.length }, problems)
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
  // The tag where a walk leaves a card for the Foundation Bar may cover that card's foot, and no other card.
  const tagsOnNodes: string[] = []
  for (const tag of rects("[data-trace-exit]")) for (const node of nodes) if (node.el.getAttribute("data-node-id") !== tag.el.getAttribute("data-trace-from") && hit(tag.r, node.r)) tagsOnNodes.push(`${text(tag.el)} on ${text(node.el, 40)}`)
  const problems = [
    ...tagsOnNodes.map((text) => `exit tag on another node: ${text}`),
    ...labelOverlaps.map((text) => `edge labels overlap: ${text}`),
    ...labelsOnNodes.map((text) => `edge label on a node: ${text}`),
    ...unmaskedLabels.map((text) => `edge label without a background: ${text}`),
    ...nodeOverlaps.map((text) => `nodes overlap: ${text}`),
    ...edgesThroughNodes.map((text) => `edge through a node: ${text}`),
    ...markerOverlaps.map((text) => `markers overlap: ${text}`),
  ]
  return checked({ edgeLabels: labels.length, labelOverlaps, labelsOnNodes, unmaskedLabels, nodeOverlaps, edgesThroughNodes, markers: markers.length, markerOverlaps }, problems)
}

/**
 * A canvas's opening view, right after it fits: every node and edge label
 * whole inside the frame, and the content spanning at least `MIN_FILL` of the
 * frame across or down, so the frame is not mostly empty dot grid. A
 * canvas may open emptier only when it could not have done better: its
 * drawing at the largest zoom it allows, in a frame no taller than its
 * minimum height.
 */
function checkCanvasFit() {
  const canvases = []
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
    const empty = fill < MIN_FILL && !atBest
    const label = frame.getAttribute("aria-label") ?? "canvas"
    const problems: string[] = []
    if (clipped.length) problems.push(`fit: ${label} opens clipped by its frame: ${clipped.join(", ")}`)
    if (empty) problems.push(`fit: ${label} opens mostly empty: content spans ${Math.round(fill * 100)}% of the frame at zoom ${zoom}, below its zoom limit or in a frame taller than its minimum`)
    canvases.push(checked({ label, clipped, fill, zoom: Math.round(zoom * 1000) / 1000, empty }, problems))
  }
  return checked({ canvases }, canvases.flatMap((c) => c.problems))
}

function checkMap() {
  const canvas = checkCanvas()
  const fit = checkCanvasFit()
  return { canvas, fit, problems: [...canvas.problems, ...fit.problems] }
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
 * After a click selects a node: the node is clear of its inspector, and
 * nothing the frame showed whole before the click left it, unless the canvas
 * already zoomed out to its minimum to keep it. The node is a card on the
 * canvas or, for a hub the system map folds, a pill under it, which is judged
 * against its map's frame.
 */
function checkSelection(before: string[]) {
  const selected = document.querySelector<HTMLElement>("[data-node-id][data-selected]")
  const frame = selected?.closest<HTMLElement>(".lt-canvas") ?? selected?.closest("[data-architecture-map]")?.querySelector<HTMLElement>(".lt-canvas")
  if (!selected || !frame) return checked({ selected: null, underInspector: false, pushedOut: [] as string[] }, ["selection: no node is selected"])
  const index = [...document.querySelectorAll(".lt-canvas")].indexOf(frame)
  const node = selected.getBoundingClientRect()
  const inspector = frame.parentElement?.querySelector(":scope > [data-inspector]")?.getBoundingClientRect()
  const underInspector = Boolean(inspector && node.left < inspector.right && inspector.left < node.right && node.top < inspector.bottom && inspector.top < node.bottom)
  const nowWhole = new Set(wholeOnCanvas())
  const pushedOut = before.filter((id) => id.startsWith(`${index}:`) && !nowWhole.has(id)).map((id) => id.slice(id.indexOf(":") + 1))
  const world = frame.querySelector(".lt-canvas-world")
  const atMinZoom = world ? new DOMMatrix(getComputedStyle(world).transform).a <= Number(frame.dataset.minZoom) + 0.001 : false
  const id = selected.getAttribute("data-node-id")
  const problems: string[] = []
  if (underInspector) problems.push(`selection: ${id} sits under its inspector`)
  if (pushedOut.length && !atMinZoom) problems.push(`selection: selecting ${id} pushed out of the frame ${pushedOut.join(", ")}`)
  return checked({ selected: id, underInspector, pushedOut }, problems)
}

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
  return { stripsCut: cut, problems: cut.map((label) => `strip: "${label}" is cut off by its strip`) }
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
  const pluralCounts = [...found]
  return { pluralCounts, problems: pluralCounts.map((text) => `count: "${text}"`) }
}

/** Row tops relative to their CodeViewer, so a drawer that scrolls or settles moves nothing; only rows that move inside the code do. */
function codeRows(scope: string) {
  return [...document.querySelectorAll(`${scope} [data-code-row]`)].map((row) => {
    const rect = row.getBoundingClientRect()
    const origin = row.closest("[data-code-viewer]")!.getBoundingClientRect()
    return { top: rect.top - origin.top, height: rect.height }
  })
}

/** Where an element's first line of text ends, in page pixels: the point a reader has read its opening words. */
function firstLineBottom(el: Element): number {
  const range = document.createRange()
  range.selectNodeContents(el)
  const line = [...range.getClientRects()].find((rect) => rect.height > 0) ?? el.getBoundingClientRect()
  return Math.round(line.bottom + scrollY)
}

/**
 * A codepath player as the reader sees it: the counter, the step, the hunk and the side its lines resolved on, the
 * text of each focused row, whether each sits inside the code's own scrollport, and where the page is scrolled.
 */
function codepathState(scope: string) {
  const root = document.querySelector(scope)
  const viewer = root?.querySelector<HTMLElement>("[data-code-viewer]")
  const scroller = viewer?.querySelector(".cv-scroll")?.getBoundingClientRect()
  const focused = [...(viewer?.querySelectorAll(".cv-row[data-focus]") ?? [])]
  const video = root?.querySelector("video")
  let inside = Boolean(scroller)
  if (scroller && focused.length) {
    const rects = focused.map((row) => row.getBoundingClientRect())
    const [first, last] = [rects[0]!, rects.at(-1)!]
    // Center the whole range when it fits; when a step spans more lines than the scrollport shows, expose its first line.
    inside =
      last.bottom - first.top <= scroller.height + 0.5
        ? rects.every((rect) => rect.top >= scroller.top - 0.5 && rect.bottom <= scroller.bottom + 0.5)
        : first.top >= scroller.top - 0.5 && first.bottom <= scroller.bottom + 0.5 && last.bottom >= scroller.bottom - 0.5
  }
  return {
    count: root?.querySelector("[data-step-count]")?.textContent ?? null,
    step: root?.querySelector<HTMLElement>("[data-step]")?.dataset.step ?? null,
    hunk: viewer?.dataset.hunk ?? null,
    side: viewer?.dataset.focusSide ?? null,
    rows: focused.map((row) => row.querySelector(".cv-code")?.textContent ?? ""),
    inside,
    scenario: root?.querySelector<HTMLElement>("[data-scenario]")?.dataset.scenario ?? null,
    receipt: root?.querySelector<HTMLElement>("[data-step-receipt]")?.dataset.stepReceipt ?? null,
    video: video ? { ms: Math.round(video.currentTime * 1000), paused: video.paused, seeking: video.seeking, readyState: video.readyState, duration: Math.round(video.duration * 1000) } : null,
    windowY: Math.round(scrollY),
  }
}

/**
 * A flow running on the map in `scope`, as the reader sees it: its step, the node and edges it lights, the picture it
 * runs in, whether that node shows on screen clear of the flow's own controls, whether Previous, Next and the step's
 * own number are whole on screen with nothing over them, and whether the drawing has the stage's whole width. All null
 * once no flow runs.
 */
function flowState(scope: string) {
  const root = document.querySelector(scope)
  const map = root?.querySelector<HTMLElement>("[data-architecture-map]")
  const player = root?.querySelector("[data-trace-player]")
  const node = map?.querySelector<HTMLElement>("[data-trace-active]")
  const [box, controls] = [node?.getBoundingClientRect(), player?.getBoundingClientRect()]
  /** On screen, uncovered, and not cut off by the strip it scrolls in. */
  const reachable = (selector: string) => {
    const el = player?.querySelector(selector)
    if (!el) return false
    const r = el.getBoundingClientRect()
    const strip = el.closest(".st-track")?.getBoundingClientRect()
    const whole = r.top >= 0 && r.bottom <= innerHeight && r.left >= Math.max(0, strip?.left ?? 0) && r.right <= Math.min(innerWidth, strip?.right ?? Infinity)
    return whole && el.contains(document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2))
  }
  const stage = map?.querySelector<HTMLElement>(".lt-canvas-stage")
  const clear = box && controls ? box.right <= controls.left + 1 || box.top >= controls.bottom - 1 || box.left >= controls.right - 1 || box.bottom <= controls.top + 1 : null
  return {
    step: Number(player?.querySelector<HTMLElement>("[aria-current]")?.dataset.flowStep) || null,
    node: node?.dataset.nodeId ?? null,
    edges: [...(map?.querySelectorAll<SVGElement>("path[data-traced]") ?? [])].map((path) => path.dataset.edgePath!).sort(),
    mode: map?.dataset.mode ?? null,
    shown: box ? Boolean(clear && box.top >= -0.5 && box.bottom <= innerHeight + 0.5) : null,
    controls: player ? ["[data-step-previous]", "[data-step-next]", "[aria-current]"].every(reachable) : null,
    fullWidth: player && stage ? (stage.querySelector<HTMLElement>(".lt-canvas")?.offsetWidth ?? 0) >= stage.clientWidth - 1 : null,
  }
}

/** Whether a trace's marked quote shows inside the drawer's visible body and the viewport, or its first line when it is taller than both. */
function markPlacement() {
  const mark = document.querySelector("[data-evidence-drawer] [data-trace-evidence] mark")
  const body = document.querySelector("[data-evidence-drawer] .ev-body")
  if (!mark || !body) return { shown: false, why: "no marked quote in the drawer" }
  const b = body.getBoundingClientRect()
  const whole = mark.getBoundingClientRect()
  const m = whole.height > b.height ? mark.getClientRects()[0]! : whole
  const top = Math.max(b.top, 0)
  const bottom = Math.min(b.bottom, innerHeight)
  const shown = m.top >= top - 0.5 && m.bottom <= bottom + 0.5
  return { shown, why: shown ? "" : `mark ${Math.round(m.top)}..${Math.round(m.bottom)} outside ${Math.round(top)}..${Math.round(bottom)}` }
}

/** How many elements carry an anchor name, and how many the selector built for the first one matches: a note pinned there finds it again. */
function anchorSelector(name: string) {
  const all = document.querySelectorAll(`[data-lt-anchor="${name}"]`)
  const selector = all[0] ? domSelector(all[0]) : ""
  return { named: all.length, selector, matches: selector ? document.querySelectorAll(selector).length : 0 }
}

function checkFold(viewport: Viewport) {
  const before = document.querySelector('[data-change-brief] [data-lt-anchor="brief:before"]')
  const judgment = document.querySelector('[data-judgment] [data-lt-anchor="brief:judgment"]')
  const example = document.querySelector("[data-brief-example]")
  if (!before || !judgment) return null
  const screens = FOLD_SCREENS[viewport.mobile ? "mobile" : "desktop"]
  const briefLine = firstLineBottom(before)
  const briefLimit = viewport.height * screens.brief
  const judgmentLine = firstLineBottom(judgment)
  const judgmentLimit = screens.judgment === null ? null : viewport.height * screens.judgment
  const exampleTop = example ? Math.round(example.getBoundingClientRect().top + scrollY) : null
  const exampleLimit = viewport.height * screens.example
  const problems: string[] = []
  if (briefLine > briefLimit) problems.push(`fold: the brief's first line of what was broken ends ${briefLine}px down the page, past the ${briefLimit}px a reader sees before scrolling`)
  if (judgmentLimit !== null && judgmentLine > judgmentLimit) problems.push(`fold: the judgment's first line ends ${judgmentLine}px down the page, past the ${judgmentLimit}px a reader sees before scrolling`)
  if (exampleTop !== null && exampleTop > exampleLimit) problems.push(`fold: the example begins ${exampleTop}px down the page, past ${exampleLimit}px`)
  return checked({ briefLine, briefLimit, judgmentLine, judgmentLimit, exampleTop, exampleLimit }, problems)
}

function visualFrame(slot: string) {
  const frame = document.querySelector(`[data-visual="${CSS.escape(slot)}"] .wt-visual-frame`)
  const rect = frame?.getBoundingClientRect()
  const width = Math.round(rect?.width ?? 0)
  const height = Math.round(rect?.height ?? 0)
  const overflow = frame && rect ? Math.max(0, frame.scrollWidth - frame.clientWidth, rect.right - document.documentElement.clientWidth) : 0
  const overflowPx = Math.round(overflow)
  const problems: string[] = []
  if (!rect?.width || !rect.height || overflow > 0.5) problems.push(`visual: ${slot} renders ${width}x${height}px${overflowPx > 0 ? ` and runs ${overflowPx}px past its frame` : ""}`)
  return checked({ slot, width, height, overflowPx }, problems)
}

function diagramFrame(id: string) {
  const figure = document.querySelector(`[data-diagram="${CSS.escape(id)}"]`)
  const host = figure?.querySelector(".pd-host")
  const svg = host?.querySelector("svg")
  const error = Boolean(figure?.querySelector(".pd-error"))
  const problems: string[] = []
  if (error) problems.push(`diagram ${id} shows a render error`)
  if (!host || !svg) {
    if (!error) problems.push(`diagram ${id} draws no SVG`)
    return checked({ id, svg: false, nodes: 0, error, width: 0, height: 0, overflowPx: 0 }, problems)
  }
  const frame = host.getBoundingClientRect()
  const drawn = svg.getBoundingClientRect()
  const overflowPx = Math.max(0, host.scrollWidth - host.clientWidth, drawn.right - frame.right, frame.left - drawn.left, frame.right - document.documentElement.clientWidth)
  const nodes = svg.querySelectorAll(".pele-node").length
  const width = Math.round(drawn.width)
  const height = Math.round(drawn.height)
  if (!nodes) problems.push(`diagram ${id} draws no node`)
  if (!width || !height) problems.push(`diagram ${id} renders ${width}x${height}px`)
  if (overflowPx > 0.5) problems.push(`diagram ${id} runs ${Math.round(overflowPx)}px past its frame`)
  return checked({ id, svg: true, nodes, error, width, height, overflowPx: Math.round(overflowPx) }, problems)
}

function checkImages() {
  const brokenImages = [...document.images].filter((image) => image.complete && image.naturalWidth === 0).map((image) => image.currentSrc || image.src)
  return { brokenImages, problems: brokenImages.map((src) => `broken image: ${src}`) }
}

function checkPage(viewport: Viewport) {
  const map = checkMap()
  const images = checkImages()
  const fold = checkFold(viewport)
  return { ...map, ...images, fold, problems: [...map.problems, ...images.problems, ...(fold?.problems ?? [])] }
}

function checkCommon(viewport: Viewport) {
  const overflow = checkOverflow(viewport.width)
  const strips = checkStrips()
  const counts = checkCounts()
  const hasCanvas = viewport.mobile && [...document.querySelectorAll(".lt-canvas")].some((el) => el.getClientRects().length)
  return { overflow, stripsCut: strips.stripsCut, pluralCounts: counts.pluralCounts, hasCanvas, problems: [...overflow.problems, ...strips.problems, ...counts.problems] }
}

function touchStart() {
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
}

function touchView() {
  const frame = [...document.querySelectorAll<HTMLElement>(".lt-canvas")].find((el) => el.getClientRects().length)!
  return { scrollY, transform: getComputedStyle(frame.querySelector(".lt-canvas-world")!).transform }
}

type TouchView = { scrollY: number; transform: string }

export function touchResult(canvas: string, fingerPx: number, before: TouchView, pinched: TouchView, swiped: TouchView) {
  const zoomOf = (transform: string) => Number(transform.match(/matrix\(([^,]+)/)?.[1] ?? NaN)
  const scrolled = (swiped.scrollY - pinched.scrollY) * -Math.sign(fingerPx)
  const touch = {
    canvas,
    swipe: { fingerPx, pageScrolledPx: Math.round(scrolled), drawingMoved: swiped.transform !== pinched.transform },
    pinch: { zoomBefore: zoomOf(before.transform), zoomAfter: zoomOf(pinched.transform), pageScrolledPx: Math.round(pinched.scrollY - before.scrollY) },
  }
  const problems: string[] = []
  if (scrolled <= 0) problems.push(`touch: a finger swiped ${Math.abs(touch.swipe.fingerPx)}px on ${touch.canvas} and the page did not scroll`)
  if (touch.swipe.drawingMoved) problems.push(`touch: a one-finger swipe moved the drawing of ${touch.canvas}`)
  if (!Number.isFinite(touch.pinch.zoomBefore) || !Number.isFinite(touch.pinch.zoomAfter)) {
    problems.push(`touch: cannot read pinch zoom on ${canvas} from "${before.transform}" to "${pinched.transform}"`)
  } else if (touch.pinch.zoomAfter <= touch.pinch.zoomBefore) problems.push(`touch: two fingers spread on ${touch.canvas} and its zoom stayed ${touch.pinch.zoomBefore}`)
  if (touch.pinch.pageScrolledPx !== 0) problems.push(`touch: two fingers on ${touch.canvas} scrolled the page ${touch.pinch.pageScrolledPx}px`)
  return checked(touch, problems)
}

const settleFrames = () => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)))

/** A drawer can still be sliding after its content has loaded. Ignore looping visuals inside it. */
/**
 * Whether every dialog's clock-driven animations have finished. A phone's sheet also runs scroll-driven animations,
 * which follow the sheet's scroll position and run for as long as it is open, so they never count as moving.
 */
function dialogsAtRest() {
  return [...document.querySelectorAll('[role="dialog"]')].every((dialog) =>
    dialog
      .getAnimations()
      .every((animation) => animation.playState !== "running" || !(animation.timeline instanceof DocumentTimeline) || animation.effect?.getComputedTiming().endTime === Infinity),
  )
}

const probes = {
  checkCommon, checkPage, checkContrast, checkCanvas, checkMap, checkImages, wholeOnCanvas, checkSelection,
  visualFrame, diagramFrame, codeRows, settleFrames, dialogsAtRest, touchStart, touchView, touchResult,
  codepathState, flowState, markPlacement, anchorSelector,
}

export type QaPage = typeof probes

declare global {
  interface Window {
    __ltqa: QaPage
  }
}

if (typeof window !== "undefined") window.__ltqa = probes
