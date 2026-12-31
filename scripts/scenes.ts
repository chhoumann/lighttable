import type { Tab } from "../test/browser/chrome.ts"

/*
  The pictures of the website, and what each has to show. `frame` brings one
  into view and refuses a picture that cuts through a line of text, leaves a
  hole at its foot, or lacks what its caption says.
*/

/** The two sizes a picture of the page is taken at. A phone's is one screen of it. */
export const SIZES = { wide: { width: 1440, height: 900 }, phone: { width: 390, height: 844 } }

export interface Scene {
  name: string
  /** What stands at the top of the picture. */
  at: string
  /** Clicked in turn, once it is in view. */
  click?: string[]
  /** Only this part, with this much room around it. */
  part?: string
  around?: number
  /** Taken at one size only. */
  only?: keyof typeof SIZES
  /** What the caption promises: the first `count` of these are in the picture, whole. */
  shows: { wide?: [selector: string, count: number][]; phone?: [selector: string, count: number][] }
}

const map = '[data-kind="map"]'
const states = '[data-kind="states"]'
const sequence = '[data-kind="sequence"]'
const judgeSequence = `#a-judge-decides-and-the-plan-moves-on ~ ${sequence}:not(#a-bot-logs-a-discovery ~ *)`
const steps = `${judgeSequence} :is(.lt-message, .lt-step)`
const run = ".lt-drawer[data-open] :is(.lt-claim, .lt-command, .lt-replay)"

export const SCENES: Scene[] = [
  { name: "map", at: map, shows: { wide: [[`${map} .lt-node`, 14], [`${map} .lt-legend`, 1]], phone: [[`${map} .lt-segments`, 1], [`${map} .lt-card`, 3]] } },
  { name: "model", at: '[data-kind="model"]', shows: { wide: [[".lt-ideas > li", 5], [".lt-settled tbody tr", 3]], phone: [[".lt-ideas > li", 3]] } },
  { name: "trust", at: '[data-kind="trust"]', shows: { wide: [[".lt-trust tbody tr:not(.lt-group)", 5]], phone: [[".lt-trust tbody tr:not(.lt-group)", 2]] } },
  { name: "sequence", at: judgeSequence, shows: { wide: [[steps, 11]], phone: [[steps, 10]] } },
  { name: "states", at: states, shows: { wide: [[`${states} .lt-map`, 1], [".lt-standing tbody tr", 7]], phone: [[`${states} .lt-card`, 4], [".lt-standing tbody tr", 1]] } },
  { name: "schema", at: '[data-kind="schema"]', shows: { wide: [[".lt-erd-table", 6], [".lt-erd-label", 6]], phone: [[".lt-erd-table", 2], ['[data-kind="schema"] .lt-segments', 1]] } },
  { name: "evidence", at: "#what-is-stored", click: ['.lt-cite[data-ref="lt:dash-facts#/workstreamTables"]'], shows: { wide: [[run, 3]], phone: [[run, 3]] } },
  { name: "detail-part", at: map, click: [`${map} [data-node="hub"]`], part: `${map} .lt-map-body`, around: 16, only: "wide", shows: { wide: [[`${map} .lt-node`, 14], [`${map} .lt-part`, 5]] } },
  { name: "detail-panel", at: map, click: [`${map} [data-node="hub"]`], part: `${map} .lt-inspector`, around: 16, only: "wide", shows: { wide: [[`${map} .lt-part`, 5]] } },
  { name: "detail-drawer", at: '[data-kind="trust"]', click: ['[data-kind="trust"] [data-ref="lt:ingress-auth"]'], part: ".lt-drawer", shows: { wide: [[".lt-facts", 2], [".lt-drawer .lt-row", 8]], phone: [[".lt-facts", 2], [".lt-drawer .lt-row", 5]] } },
]

/** Where the picture of a scene is on the page, in the document's own pixels. */
export async function frame(tab: Tab, scene: Scene, size: keyof typeof SIZES): Promise<{ x: number; y: number; width: number; height: number }> {
  for (const selector of scene.click ?? []) await tab.click(selector)
  // Clicking takes the pointer along, and what is under it lights up.
  await tab.send("Input.dispatchMouseEvent", { type: "mouseMoved", x: 2, y: 2 })
  const { clip, problems } = await tab.evaluate(async (at, part, around, shows) => {
    // Room around a part shows the page behind it, and nothing else.
    if (around) for (const above of document.querySelectorAll<HTMLElement>(`${at} > :is(figcaption, .lt-toolbar)`)) above.style.visibility = "hidden"
    const box = (item: Element | string) => (typeof item === "string" ? document.querySelector(item)! : item).getBoundingClientRect()
    scrollTo({ top: scrollY + box(at).top - 72, behavior: "instant" })
    await new Promise((resolve) => setTimeout(resolve, 700))
    const whole = part ? box(part) : { x: 0, y: 0, width: innerWidth, height: innerHeight }
    const clip = { x: whole.x - around, y: whole.y - around, width: whole.width + 2 * around, height: Math.min(whole.height + 2 * around, part === ".lt-drawer" ? 640 : Infinity) }
    // On a phone the controls of a figure stand over the foot of the page, and what is under them is not in the picture.
    const controls = part ? undefined : [...document.querySelectorAll(".lt-toolbar")].map((item) => box(item)).find(({ bottom }) => Math.abs(bottom - innerHeight) < 1)
    const foot = controls?.top ?? clip.y + clip.height
    const bars = part ? [] : [...document.querySelectorAll(".lt-top, .lt-actors")].map((item) => box(item)).filter(({ top }) => top < 60)
    const head = Math.max(clip.y, ...bars.map(({ bottom }) => bottom))
    const drawer = document.querySelector(".lt-drawer[data-open]")
    const cut = (item: Element, room: number) => { const { top, bottom } = box(item); return (top < foot && bottom > foot - room) || (!item.closest(".lt-drawer, .lt-rail, .lt-top, .lt-actors") && top < head - 1 && bottom > head + 1) }

    // The picture ends between two lines: what its edge would run through stays out of it, border and all.
    const units = ".lt-article > :is(p, h2, h3, .lt-concept), tr, .lt-ideas > li > *, .lt-message, .lt-aside, .lt-step, .lt-step-when, .lt-card > button, .lt-card li, .lt-cards h5, .lt-table-note > *, .lt-legend, .lt-updates h4, .lt-updates li, .lt-rules > li, .lt-table-detail > header, .lt-erd-name, .lt-erd-row, .lt-erd-more, .lt-erd-label, .lt-standing > h4, .lt-row, .lt-rail li, .lt-drawer :is(h3, p, dl > div)"
    for (const unit of document.querySelectorAll<HTMLElement | SVGElement>(units)) {
      const parts = unit.matches("tr") && getComputedStyle(unit).display !== "table-row" ? [...unit.children] as HTMLElement[] : [unit]
      // A card goes with its name, and a row with its lines.
      for (const item of parts) if (cut(item, 12)) for (const each of [item.matches(".lt-card > button, .lt-erd-name") ? item.parentElement! : item, ...item.querySelectorAll<HTMLElement>("th, td")]) {
        each.style.visibility = "hidden"
        each.style.borderColor = "transparent"
      }
    }

    // A band none of whose cards made it goes too, name and all.
    for (const band of document.querySelectorAll<HTMLElement>(".lt-cards section")) if (box(band).top < foot && ![...band.querySelectorAll<HTMLElement>(".lt-card")].some((card) => card.style.visibility !== "hidden" && box(card).top < foot)) band.style.visibility = "hidden"
    // Nor does it start on the last strip of a card.
    for (const card of document.querySelectorAll<HTMLElement>(".lt-card")) if (box(card).top < head - 1 && box(card).bottom > head) card.style.visibility = "hidden"

    const problems: string[] = []
    let last = 0
    for (const walker = document.createTreeWalker(document.querySelector(".lt-shell")!, NodeFilter.SHOW_TEXT); walker.nextNode();) {
      const text = walker.currentNode
      const parent = text.parentElement!
      if (!text.textContent!.trim() || !parent.checkVisibility({ visibilityProperty: true, opacityProperty: true }) || (parent.closest(".lt-drawer") !== null) !== (drawer !== null && parent.closest(".lt-drawer") === drawer)) continue
      // Behind an open drawer nothing is read.
      if (drawer && innerWidth < 700 && !parent.closest(".lt-drawer")) continue
      const range = document.createRange()
      range.selectNodeContents(text)
      for (const line of range.getClientRects()) {
        // A folded command hides the rest of itself.
        const fold = parent.closest("[data-folded]")
        if (line.width < 2 || (fold && line.top >= box(fold).bottom - 2) || line.right <= clip.x || line.left >= clip.x + clip.width || line.bottom <= clip.y || line.top >= foot) continue
        const inBar = parent.closest(".lt-top, .lt-actors, .lt-rail, .lt-drawer")
        if (controls && parent.closest(".lt-toolbar")) continue
        if (line.bottom > foot + 1 || (!inBar && line.top < head - 1 && line.bottom > head + 3)) problems.push(`cuts through "${text.textContent!.trim().slice(0, 50)}"`)
        else if (!parent.closest(".lt-rail")) last = Math.max(last, line.bottom)
      }
    }
    if (foot - last > 96) problems.push(`ends in ${Math.round(foot - last)}px of nothing`)
    for (const [selector, count] of shows) {
      const there = [...document.querySelectorAll(selector)].filter((item) => {
        const { top, bottom, width } = box(item)
        return width > 0 && top >= head - 1 && bottom <= (item.closest(".lt-toolbar") ? innerHeight : foot) + 1 && (item as HTMLElement).checkVisibility({ visibilityProperty: true })
      }).length
      if (there < count) problems.push(`shows ${there} of ${count} ${selector}`)
    }
    return { clip: { ...clip, y: clip.y + scrollY }, problems }
  }, scene.at, scene.part ?? null, scene.around ?? 0, scene.shows[size] ?? [])
  if (problems.length) throw new Error(`The ${size} picture of ${scene.name}:\n  ${problems.join("\n  ")}`)
  return clip
}
