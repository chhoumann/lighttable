import type { ChildProcess } from "node:child_process"
import { existsSync } from "node:fs"
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises"
import type { AddressInfo } from "node:net"
import { tmpdir } from "node:os"
import path from "node:path"
import { build, preview, type PreviewServer } from "vite"
import type { QaPage } from "./qa-page"
import type { QaManifest } from "../app/qa"
import { chromePath, startChrome, stopProcess } from "./chrome"
import { UsageError, type ParsedArgs } from "./args"
import { countOf } from "../kit/count"
import { appConfig } from "./app"
import { Cdp, sleep, Tab, waitFor, type Problems, type Viewport } from "./cdp"
import { requirePackets, reviewsDir } from "./reviews"

/*
  Builds the reviews, serves the build, drives the installed Google Chrome
  over the DevTools protocol, and captures the hub and every route of every
  review in light and dark, desktop and mobile, plus the interactive states.
  On the brief it checks the first line of what was broken is on the first
  screen everywhere, the judgment's first line is on the first desktop
  screen, and the real example begins within the first two screens, so a
  reader meets the change, the call and concrete data before the primers
  and decisions. It opens every inline visual and checks it renders with
  a size and nothing past its frame, checks pele drew every walkthrough
  diagram with no error and nothing past its frame and that a linked node
  opens what it cites, answers or reveals every model check, opens the
  routine decisions, a trace excerpt and each open question's proof, and
  captures every inline map. Everywhere it checks console errors, failed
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
  holds, which open questions, change maps and journeys each has, and each
  packet's own qaStates.
*/

const VIEWPORTS: Viewport[] = [
  { id: "desktop-light", width: 1440, height: 900, mobile: false, scheme: "light" },
  { id: "desktop-dark", width: 1440, height: 900, mobile: false, scheme: "dark" },
  { id: "mobile-light", width: 390, height: 844, mobile: true, scheme: "light" },
  { id: "mobile-dark", width: 390, height: 844, mobile: true, scheme: "dark" },
]

/**
 * A capture mostly waits for frames and transitions, so two tabs a viewport overlap those waits: measured, eight tabs use
 * the CPU four did. Past that, Chrome's one browser thread and a tab's 200 MB cost more than the overlap returns.
 */
const TABS_PER_VIEWPORT = 2

/** Row tops are fractional CSS pixels; half a pixel is below what a 2x capture can show moving. */
const SHIFT_TOLERANCE = 0.5

/** scripts/build.ts embeds the browser bundle in the CLI. */
declare const __QA_PAGE__: string

export const DEFAULT_QA_OUT = path.join(tmpdir(), "lighttable-qa")

type ContrastResult = ReturnType<QaPage["checkContrast"]>
type PageResult = ReturnType<QaPage["checkPage"]>

/** Several contrast checks of one capture as one: every check counted, each violation once. */
function mergeContrast(results: ContrastResult[]): ContrastResult {
  const violations = [...new Map(results.flatMap((result) => result.violations).map((v) => [JSON.stringify(v), v])).values()]
  const problems = [...new Set(results.flatMap((result) => result.problems))]
  return {
    checked: results.reduce((sum, result) => sum + result.checked, 0),
    skipped: results.reduce((sum, result) => sum + result.skipped, 0),
    violations,
    violationCount: violations.length,
    problems,
    pass: problems.length === 0,
  }
}

/* Interactive states. Each returns extra checks; the loop captures the viewport after it. */

type Manifest = QaManifest
type ManifestReview = QaManifest["reviews"][number]

interface StateResult {
  problems: string[]
  canvas?: PageResult["canvas"]
  fit?: PageResult["fit"]
  brokenImages?: string[]
  rows?: number
  rowHeights?: number[]
  maxShiftPx?: number
  /** Contrast checked inside the state, on top of the check after it. */
  contrast?: ContrastResult
  visuals?: ReturnType<QaPage["visualFrame"]>[]
  diagrams?: ReturnType<QaPage["diagramFrame"]>[]
  /** The linked diagram node qa clicked, and whether it opened the evidence drawer or another page. */
  nodeLink?: { diagram: string; node: string; opened: boolean }
  selection?: ReturnType<QaPage["checkSelection"]>
  [flag: string]: unknown
}

function flags<T extends Record<string, boolean>>(values: T) {
  const problems = Object.keys(values).filter((key) => !values[key]).map((key) => `state: ${key} is false`)
  return { ...values, problems }
}

interface Interaction {
  id: string
  route: string
  fullPage?: boolean
  run: (tab: Tab, viewport: Viewport) => Promise<StateResult>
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
/** A system map node by id: its card on the canvas, or its pill when it folds into the Foundation Bar. */
const mapNode = (id: string) => `[data-architecture-map] [data-node-id=${JSON.stringify(id)}]`

async function clickCanvasNode(tab: Tab, selector: string) {
  const found = await tab.evaluate((sel: string) => {
    const el = document.querySelector<HTMLElement>(sel)
    el?.focus()
    return Boolean(el)
  }, selector)
  if (!found) throw new Error(`Nothing matches ${selector}`)
  await tab.evaluate(() => window.__ltqa.settleFrames())
  await tab.click(selector)
}

/** A codepath step as the manifest says it must show. */
type CodepathStep = ManifestReview["codepaths"][number]["steps"][number]

/** Where a player's step departs from what the packet says it shows, or from a page that must not move. */
function stepProblems(state: ReturnType<QaPage["codepathState"]>, step: CodepathStep, index: number, total: number, windowY: number): string[] {
  const problems: string[] = []
  const at = `codepath step ${step.id}`
  if (state.count !== `${index + 1}/${total}`) problems.push(`${at}: the counter reads ${state.count}, not ${index + 1}/${total}`)
  if (state.step !== step.id) problems.push(`${at}: the player shows step ${state.step}`)
  if (state.hunk !== step.hunkId) problems.push(`${at}: the code shows hunk ${state.hunk}, not ${step.hunkId}`)
  if (state.side !== step.side) problems.push(`${at}: its lines resolved on side ${state.side}, not ${step.side}`)
  if (JSON.stringify(state.rows) !== JSON.stringify(step.rows)) problems.push(`${at}: marks ${JSON.stringify(state.rows)}, not ${JSON.stringify(step.rows)}`)
  if (!state.inside) problems.push(`${at}: its marked lines sit outside the code's scrollport`)
  if (Math.abs(state.windowY - windowY) > 1) problems.push(`${at}: stepping moved the page from ${windowY}px to ${state.windowY}px`)
  if (step.kind === "payload" && state.scenario !== step.scenarioId) problems.push(`${at}: shows scenario ${state.scenario}, not ${step.scenarioId}`)
  if (step.receiptId && state.receipt !== step.receiptId) problems.push(`${at}: offers run ${state.receipt}, not ${step.receiptId}`)
  return problems
}

/** Selects a text inside the first element `selector` matches, as a reader's drag would, and waits for the Ask and Note pill. */
async function selectText(tab: Tab, selector: string): Promise<boolean> {
  const found = await tab.evaluate((sel: string) => {
    const el = document.querySelector(sel)
    const text = el && document.createTreeWalker(el, NodeFilter.SHOW_TEXT, { acceptNode: (node) => (node.textContent!.trim() ? NodeFilter.FILTER_ACCEPT : NodeFilter.FILTER_SKIP) }).nextNode()
    if (!text?.textContent) return false
    document.getSelection()!.setBaseAndExtent(text, 0, text, Math.min(text.textContent.length, 16))
    return true
  }, selector)
  if (!found) return false
  await waitFor(() => tab.evaluate(() => Boolean(document.querySelector("[data-anchor-pill]")?.checkVisibility({ visibilityProperty: true }))), { what: "the Ask and Note pill" })
  return true
}

/** A name that must be one element, found again by the selector a note pinned to it keeps. */
async function anchorProblems(tab: Tab, name: string): Promise<string[]> {
  const found = await tab.evaluate((n: string) => window.__ltqa.anchorSelector(n), name)
  return found.named >= 1 && found.matches === 1 ? [] : [`anchor ${name}: ${found.named} named, its selector "${found.selector}" matches ${found.matches}`]
}

/** The states worth capturing for one review, from what its manifest says it has. Routes are relative to the review. */
function interactionsFor(review: ManifestReview, { standalone }: Manifest): Interaction[] {
  const states: Interaction[] = []
  const add = (id: string, route: string, run: Interaction["run"], options: { fullPage?: boolean } = {}) => states.push({ id, route, run, ...options })
  const tabs = review.architectureTabs

  const { executed, staticWitness, projection } = review.questions
  if (executed) {
    add("question-proof-executed", "", async (tab) => {
      const chip = `[data-question="${executed}"] [data-proof-chip="executed"]`
      await tab.evaluate((sel: string) => document.querySelector(sel)?.scrollIntoView({ block: "center" }), chip)
      await tab.click(chip)
      await waitFor(() => tab.evaluate(() => Boolean(document.querySelector("[data-evidence-drawer] .ev-log"))), { what: "the run log in the evidence drawer" })
      const marked = await tab.evaluate(() => Boolean(document.querySelector("[data-evidence-drawer] .ev-log mark")))
      // A run that copied in a probe shows its source too, so contrast and overflow cover it.
      if (await tab.evaluate(() => Boolean(document.querySelector("[data-evidence-drawer] [data-probe-source]")))) {
        await atRest(tab, "[data-evidence-drawer] [data-probe-source] summary", "the probe source toggle")
        await tab.click("[data-evidence-drawer] [data-probe-source] summary")
        await waitFor(() => tab.evaluate(() => Boolean(document.querySelector("[data-evidence-drawer] [data-probe-source] .ev-log"))), { what: "the probe source in the evidence drawer" })
      }
      return flags({ drawerOpen: true, excerptMarked: marked })
    })
  }
  if (staticWitness) {
    add("question-proof-static", "", async (tab) => {
      const chip = `[data-question="${staticWitness}"] [data-proof-chip="static-witness"]`
      await tab.evaluate((sel: string) => document.querySelector(sel)?.scrollIntoView({ block: "center" }), chip)
      await tab.click(chip)
      await waitFor(() => tab.evaluate(() => Boolean(document.querySelector("[data-evidence-drawer] [data-code-viewer], [data-evidence-drawer] .ev-anchor"))), { what: "the quoted code in the evidence drawer" })
      return flags({ drawerOpen: true })
    })
  }
  if (projection) {
    // The extracted changes open too, so their rows are captured and contrast-checked.
    add("question-proof-projection", "", async (tab) => {
      const chip = `[data-question="${projection}"] [data-proof-chip="projection"]`
      await tab.evaluate((sel: string) => document.querySelector(sel)?.scrollIntoView({ block: "center" }), chip)
      await tab.click(chip)
      await waitFor(() => tab.evaluate(() => Boolean(document.querySelector("[data-evidence-drawer] [data-projection-evidence]"))), { what: "the extraction in the evidence drawer" })
      const id = await tab.evaluate(() => document.querySelector("[data-evidence-drawer] [data-projection-evidence]")?.getAttribute("data-projection-evidence") ?? "")
      const rules = await projectionShown(tab, id)
      await tab.click("[data-evidence-drawer] [data-projection-toggle]")
      await waitFor(() => tab.evaluate(() => document.querySelectorAll("[data-evidence-drawer] [data-change-status]").length > 0), { what: "the extracted change rows" })
      const rows = await tab.evaluate(() => document.querySelectorAll("[data-evidence-drawer] [data-change-status]").length)
      return { drawerOpen: true, rows, rules, problems: rows ? [] : ["state: no extracted change rows"] }
    })
  }
  if (review.trace) {
    const id = review.trace
    add("trace-excerpt", "", async (tab) => {
      const cite = `[data-ref="trace:${id}"]`
      // A routine call keeps its citations folded; open the folds around the excerpt's first citation so it shows.
      await tab.evaluate((sel: string) => {
        for (let fold = document.querySelector(sel); fold; fold = fold.parentElement) if (fold instanceof HTMLDetailsElement) fold.open = true
        document.querySelector(sel)?.scrollIntoView({ block: "center" })
      }, cite)
      await tab.settle()
      await tab.click(cite)
      await waitFor(() => tab.evaluate(() => Boolean(document.querySelector("[data-evidence-drawer] [data-trace-evidence] .ev-log"))), { what: "the trace excerpt in the evidence drawer" })
      await atRest(tab, "[data-evidence-drawer] [data-trace-evidence]", "the trace excerpt")
      const marked = await tab.evaluate(() => Boolean(document.querySelector("[data-evidence-drawer] [data-trace-evidence] mark")))
      return flags({ drawerOpen: true, excerptMarked: marked })
    })
  }
  if (review.primers.length) {
    add("primers", "", async (tab) => {
      await tab.evaluate(() => document.querySelector("[data-primers]")?.scrollIntoView({ block: "start" }))
      await tab.settle()
      const shown = await tab.evaluate(() => document.querySelectorAll("[data-primers] [data-primer]").length)
      return { primers: shown, problems: shown === review.primers.length ? [] : [`state: ${shown} of ${review.primers.length} primers shown`] }
    })
  }
  if (review.judgments.length) {
    add("decisions", "", async (tab) => {
      await tab.evaluate(() => document.querySelector("[data-decisions]")?.scrollIntoView({ block: "start" }))
      await tab.settle()
      const shown = await tab.evaluate(() => document.querySelectorAll('[data-decisions] [data-decision-kind="judgment"]').length)
      return { judgments: shown, problems: shown === review.judgments.length ? [] : [`state: ${shown} of ${review.judgments.length} judgment calls shown`] }
    })
  }
  if (review.routine.length) {
    add("decisions-routine-open", "", async (tab) => {
      await tab.evaluate(() => document.querySelector("[data-routine-list]")?.scrollIntoView({ block: "center" }))
      await tab.click("[data-routine-list]")
      await tab.click(`[data-routine-toggle="${review.routine[0]}"]`)
      await tab.settle()
      await tab.evaluate(() => document.querySelector("[data-routine]")?.scrollIntoView({ block: "start" }))
      const opened = await tab.evaluate((id: string) => Boolean(document.querySelector<HTMLDetailsElement>(`[data-decision="${id}"]`)?.open), review.routine[0]!)
      return flags({ opened })
    })
  }
  if (review.options.length) {
    const { id, options } = review.options[0]!
    const group = `[data-decision-options="${id}"]`
    // The options at rest: side by side, nothing picked, and no dock over the page.
    add("decision-options", "", async (tab) => {
      await tab.evaluate((sel: string) => document.querySelector(sel)?.scrollIntoView({ block: "center" }), group)
      await tab.settle()
      const shown = await tab.evaluate((sel: string) => document.querySelectorAll(`${sel} [data-option]`).length, group)
      const docked = await tab.evaluate(() => Boolean(document.querySelector("[data-feedback-dock]")))
      return { options: shown, problems: [...(shown === options.length ? [] : [`state: ${shown} of ${options.length} options shown`]), ...(docked ? ["state: a dock shows with nothing drafted"] : [])] }
    })
    // A pick with a note, and the dock's tray open over the page.
    add("feedback-draft", "", async (tab) => {
      await tab.click(`${group} [data-option-pick="${options[0]}"]`)
      await tab.click(`${group} [data-option-add-note]`)
      await tab.send("Input.insertText", { text: "Fine for now; revisit before the next release." })
      await tab.click("[data-feedback-review]")
      await atRest(tab, "[data-feedback-tray][data-open]", "the draft tray")
      const picked = await tab.evaluate((sel: string) => document.querySelector(`${sel} [aria-checked="true"]`)?.getAttribute("data-option-pick") ?? null, group)
      const listed = await tab.evaluate(() => document.querySelectorAll("[data-feedback-tray] [data-draft-item]").length)
      return flags({ picked: picked === options[0], listed: listed === 1 })
    })
    // Sent with no host transport: exported, never stored or delivered, with the exact payload one click away.
    add("feedback-receipt", "", async (tab) => {
      await tab.click(`${group} [data-option-pick="${options[0]}"]`)
      await tab.click("[data-feedback-send]")
      await waitFor(() => tab.evaluate(() => Boolean(document.querySelector("[data-feedback-receipt]"))), { what: "the feedback receipt" })
      await tab.click("[data-receipt-payload-toggle]")
      const status = await tab.evaluate(() => document.querySelector("[data-feedback-receipt]")?.getAttribute("data-feedback-receipt"))
      const payload = await tab.evaluate(() => Boolean(document.querySelector("[data-receipt-payload]")?.textContent?.includes('"schemaVersion": 1')))
      return flags({ exported: status === "exported", payload })
    })
  }
  // Selected text in an anchored part of the brief offers the pill; its Note opens the popover on that quote.
  const quotable = review.quotable
  if (quotable) add("anchor-popover", "", async (tab) => {
    await tab.evaluate((name: string) => {
      const target = document.querySelector(`[data-lt-anchor="${name}"]`)
      if (!target) return
      const walker = document.createTreeWalker(target, NodeFilter.SHOW_TEXT, { acceptNode: (node) => (node.textContent!.trim() ? NodeFilter.FILTER_ACCEPT : NodeFilter.FILTER_SKIP) })
      const text = walker.nextNode()
      if (!text?.textContent) return
      target.scrollIntoView({ block: "center" })
      document.getSelection()?.setBaseAndExtent(text, 0, text, Math.min(text.textContent.length, 24))
    }, quotable)
    await waitFor(() => tab.evaluate(() => Boolean(document.querySelector("[data-anchor-pill]")?.checkVisibility({ visibilityProperty: true }))), { what: "the Ask and Note pill" })
    await tab.click("[data-pill-note]")
    await waitFor(() => tab.evaluate(() => Boolean(document.querySelector("[data-anchor-popover]"))), { what: "the note popover" })
    const quote = await tab.evaluate(() => document.querySelector("[data-anchor-popover] [data-provenance]")?.textContent ?? "")
    return flags({ quoted: quote.length > 0 })
  })
  if (review.inlineMaps.length) {
    // Each map the walkthrough draws inline, brought into view in turn so it lays out, then the first one captured.
    add("inline-maps", "", async (tab) => {
      const maps = []
      for (const { id, kind } of review.inlineMaps) {
        const scope = `[data-inline-map-key="${id}"]`
        await tab.evaluate((sel: string) => document.querySelector(sel)?.scrollIntoView({ block: "start" }), scope)
        await tab.settle()
        // A journey opened at a screen shows its guided view, one screen at a time, instead of the canvas.
        maps.push({ id, kind, drawn: await tab.evaluate((sel: string) => document.querySelectorAll(`${sel} [data-canvas-node], ${sel} .jc-stage :is(img, video)`).length, scope) })
      }
      await tab.evaluate((sel: string) => document.querySelector(sel)?.scrollIntoView({ block: "start" }), `[data-inline-map-key="${review.inlineMaps[0]!.id}"]`)
      await tab.settle()
      const map = await tab.evaluate(() => window.__ltqa.checkMap())
      return { ...map, maps, problems: [...map.problems, ...maps.filter((item) => item.drawn === 0).map((item) => `inline ${item.kind} ${item.id} draws nothing`)] }
    })
  }
  if (review.projectionCite) {
    const id = review.projectionCite
    // The extracted changes open too, so their rows are captured and contrast-checked.
    add("walkthrough-projection-cite", "", async (tab) => {
      const cite = `[data-ref="projection:${id}"]`
      await tab.click(cite)
      const rules = await projectionShown(tab, id)
      await tab.click("[data-evidence-drawer] [data-projection-toggle]")
      await waitFor(() => tab.evaluate(() => document.querySelectorAll("[data-evidence-drawer] [data-change-status]").length > 0), { what: "the extracted change rows" })
      const rows = await tab.evaluate(() => document.querySelectorAll("[data-evidence-drawer] [data-change-status]").length)
      await tab.evaluate((sel: string) => document.querySelector(sel)?.scrollIntoView({ block: "center" }), cite)
      return { drawerOpen: true, rows, rules, problems: rows ? [] : ["state: no extracted change rows"] }
    })
  }
  for (const view of ["system", "database"] as const) {
    const id = review.sourceProjections[view]
    if (!id || !tabs.includes(view)) continue
    add(`architecture-${view}-source`, `architecture/${view}`, async (tab) => {
      await tab.click(`[data-source-projection="${id}"]`)
      const rules = await projectionShown(tab, id)
      return { drawerOpen: true, rules, problems: [] }
    })
  }
  if (review.hasAreas) {
    add("brief-areas-open", "", async (tab) => {
      await tab.click('[data-fold-toggle="areas"]')
      const rows = await tab.evaluate(() => document.querySelectorAll("[data-areas] [data-area]").length)
      await tab.evaluate(() => document.querySelector("[data-fold='areas']")?.scrollIntoView({ block: "start" }))
      return { rows, problems: rows ? [] : ["state: no area rows"] }
    })
  }

  if (review.visuals.length) {
    add("walkthrough-visuals", "", async (tab) => {
      const visuals = []
      for (const slot of review.visuals) {
        await tab.evaluate((s: string) => document.querySelector(`[data-visual="${CSS.escape(s)}"]`)?.scrollIntoView({ block: "start" }), slot)
        await tab.settle()
        visuals.push(await tab.evaluate((s: string) => window.__ltqa.visualFrame(s), slot))
      }
      await tab.evaluate((s: string) => document.querySelector(`[data-visual="${CSS.escape(s)}"]`)?.scrollIntoView({ block: "start" }), review.visuals[0]!)
      await tab.settle()
      return { visuals, problems: visuals.flatMap((v) => v.problems) }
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
        diagrams.push(await tab.evaluate((s: string) => window.__ltqa.diagramFrame(s), id))
      }
      // The first linked node, clicked: it opens the evidence drawer or moves to the page its ref names.
      const first = review.diagrams.find((diagram) => diagram.linked !== null)
      let nodeLink: StateResult["nodeLink"]
      if (first) {
        const hash = await tab.evaluate(() => location.hash)
        await tab.click(`[data-diagram="${first.id}"] .pele-node[data-id="${first.linked}"]`)
        const opened = await tab.evaluate((before: string) => Boolean(document.querySelector("[data-evidence-drawer]")) || location.hash !== before, hash)
        nodeLink = { diagram: first.id, node: first.linked!, opened }
        // On a phone the sheet slides in under the pointer, which would light whichever note lands there.
        await tab.send("Input.dispatchMouseEvent", { type: "mouseMoved", x: 1, y: 1 })
      } else {
        await tab.evaluate((sel: string) => document.querySelector(sel)?.scrollIntoView({ block: "start" }), `[data-diagram="${review.diagrams[0]!.id}"]`)
        await tab.settle()
      }
      const problems = diagrams.flatMap((diagram) => diagram.problems)
      if (nodeLink && !nodeLink.opened) problems.push(`diagram ${nodeLink.diagram} node "${nodeLink.node}" opens nothing`)
      return { diagrams, nodeLink, problems }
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
      return { ...flags({ revealed }), checks: review.modelChecks.length }
    })
  }
  if (!standalone) {
    add("switcher", "", async (tab, viewport) => {
      if (viewport.mobile) await tab.click(".lt-menu-button")
      await tab.click("[data-review-switcher]")
      return flags({ switcher: await tab.evaluate(() => document.querySelectorAll("[data-review-switcher-list] [data-review-link]").length > 0) })
    })
  }
  if (review.hasEvidence) {
    add("evidence-index", "", async (tab) => {
      await tab.click("[data-evidence-button]")
      return flags({ drawerOpen: await tab.evaluate(() => Boolean(document.querySelector("[data-evidence-drawer]"))) })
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
      const before = await tab.evaluate((s: string) => window.__ltqa.codeRows(s), scope)
      await tab.hover(`${scope} [data-annotated]`)
      const hovered = await tab.evaluate((s: string) => window.__ltqa.codeRows(s), scope)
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
        await tab.evaluate(() => window.__ltqa.settleFrames())
        markersShown &&= await tab.evaluate(
          (s: string, i: number) => Boolean(document.querySelectorAll(`${s} [data-annotated]`)[i]?.matches("[data-active]:has([data-note-dot])")),
          scope,
          index,
        )
        markers.push(await tab.evaluate(() => window.__ltqa.checkContrast()))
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
      const after = await tab.evaluate((s: string) => window.__ltqa.codeRows(s), scope)
      const popover = await tab.evaluate(() => Boolean(document.querySelector(".cv-popover[data-open]")))
      const shifts = before
        .map((row, index) => Math.max(Math.abs((hovered[index]?.top ?? NaN) - row.top), Math.abs((after[index]?.top ?? NaN) - row.top)))
        .map((delta) => (Number.isNaN(delta) ? Infinity : delta))
      const maxShift = Math.max(0, ...shifts)
      const heights = [...new Set(before.map((row) => Math.round(row.height * 100) / 100))]
      const maxShiftPx = Math.round(maxShift * 1000) / 1000
      const state = flags({ popoverOpen: popover, markersShown })
      if (!before.length || maxShift > SHIFT_TOLERANCE || heights.length !== 1) {
        state.problems.push(`code rows: ${before.length} rows, heights ${heights.join("/")}px, max shift ${maxShiftPx}px (at most ${SHIFT_TOLERANCE}px)`)
      }
      return {
        ...state,
        rows: before.length,
        rowHeights: heights,
        maxShiftPx,
        markers: noteCount,
        contrast: markers.length ? mergeContrast(markers) : undefined,
      }
    })
  }
  if (tabs.includes("system")) {
    for (const mode of ["diff", "after", "before"]) {
      add(`architecture-${mode}`, "architecture", async (tab) => {
        await tab.click(`[data-mode-option="${mode}"]`)
        return tab.evaluate(() => window.__ltqa.checkMap())
      })
    }
    add("architecture-node", "architecture", async (tab) => {
      const before = await tab.evaluate(() => window.__ltqa.wholeOnCanvas())
      // A node that opens its changes keeps its inspector behind its Details button. Either may be a card or a hub folded into the Foundation Bar.
      const changed = review.zoom.changedNode
      await tab.click(changed?.mapped ? `[data-node-details="${changed.id}"]` : mapNode(changed?.id ?? ""))
      const selection = await tab.evaluate((items: string[]) => window.__ltqa.checkSelection(items), before)
      return { inspector: await tab.evaluate(() => document.querySelector("[data-inspector-kind]")?.getAttribute("data-inspector-kind") ?? null), selection, problems: selection.problems }
    })
  }
  if (tabs.includes("database") && review.database) {
    const { migration, table, inspectMigration } = review.database
    const attr = (name: string, value: string) => `[${name}=${JSON.stringify(value)}]`
    const erdShown = () => document.querySelector("[data-erd]")?.scrollIntoView({ block: "start" })
    add(
      "architecture-database",
      "architecture/database",
      (tab) => tab.evaluate(() => {
        const map = window.__ltqa.checkMap()
        if (!document.querySelector("[data-erd-table]")) map.problems.push("state: no database table")
        return map
      }),
      { fullPage: true },
    )
    for (const mode of ["after", "before"]) {
      add(`architecture-database-${mode}`, "architecture/database", async (tab) => {
        await tab.click(attr("data-erd-mode", mode))
        await tab.settle()
        await tab.evaluate(erdShown)
        return tab.evaluate(() => window.__ltqa.checkMap())
      })
    }
    if (migration) {
      add("architecture-database-migration", "architecture/database", async (tab) => {
        await tab.click(attr("data-migration-step", migration))
        await tab.settle()
        const shown = await tab.evaluate(() => Boolean(document.querySelector("[data-migration-detail]") && document.querySelector("[data-erd-focus]")))
        await tab.evaluate(erdShown)
        const canvas = await tab.evaluate(() => window.__ltqa.checkCanvas())
        return { canvas, problems: shown ? canvas.problems : [...canvas.problems, "state: migration detail or focus missing"] }
      })
    }
    if (table) {
      add("architecture-database-table", "architecture/database", async (tab) => {
        const before = await tab.evaluate(() => window.__ltqa.wholeOnCanvas())
        await clickCanvasNode(tab, attr("data-erd-table", table))
        const inspector = await tab.evaluate(() => document.querySelector("[data-inspector-kind]")?.getAttribute("data-inspector-kind") ?? null)
        const selection = await tab.evaluate((items: string[]) => window.__ltqa.checkSelection(items), before)
        const canvas = await tab.evaluate(() => window.__ltqa.checkCanvas())
        const problems = [...canvas.problems, ...selection.problems]
        if (inspector !== "table") problems.push("state: table inspector missing")
        return { inspector, selection, canvas, problems }
      })
    }
    if (inspectMigration) {
      add("architecture-database-inspect", `architecture/database/${inspectMigration}`, async (tab) => {
        await tab.click("[data-migration-inspect]")
        await tab.settle()
        return flags({ drawerOpen: await tab.evaluate(() => Boolean(document.querySelector("[data-evidence-drawer] [data-code-viewer]"))) })
      })
    }
  }
  if (tabs.includes("file-tree")) {
    add("architecture-file-tree", "architecture/file-tree", async (tab) => {
      await tab.settle()
      const rows = await tab.evaluate(() => document.querySelectorAll(".ftd-node").length)
      return { rows, problems: rows ? [] : ["state: no file tree rows"] }
    })
  }
  const journey = review.journey
  if (journey) {
    add("journey-canvas", "journeys", async (tab) => {
      await tab.click('[data-mode-option="canvas"]')
      return tab.evaluate(() => window.__ltqa.checkMap())
    })
    add("journey-walkthrough", "journeys", async (tab) => {
      await tab.click('[data-mode-option="walkthrough"]')
      await tab.settle()
      return tab.evaluate(() => {
        const canvas = window.__ltqa.checkCanvas()
        const images = window.__ltqa.checkImages()
        return { canvas, brokenImages: images.brokenImages, problems: [...canvas.problems, ...images.problems] }
      })
    })
    add("journey-lightbox", `journeys/${journey.journeyId}/${journey.screenId}`, async (tab) => {
      await tab.click('.jc-walk-inspector [aria-label="Actual size"]')
      return flags({ lightbox: await tab.evaluate(() => Boolean(document.querySelector("[data-lightbox][data-open]"))) })
    })
  }
  const { zoom } = review
  if (tabs.includes("system") && zoom.system.length) {
    const node = zoom.system[0]!
    // `before` reads the map once the node is focused and centered, as the click finds it.
    const zoomInto = async (tab: Tab, before?: () => Promise<unknown>) => {
      const target = mapNode(node.id)
      await tab.evaluate((sel: string) => {
        const el = document.querySelector<HTMLElement>(sel)!
        el.focus()
        el.scrollIntoView({ block: "center", inline: "nearest" })
      }, target)
      await tab.evaluate(() => window.__ltqa.settleFrames())
      await before?.()
      await tab.click(target)
      await waitFor(() => tab.evaluate(() => Boolean(document.querySelector("[data-node-diff] [data-node-diff-counts]"))), { what: `node ${node.id}'s changes` })
      const counts = await tab.evaluate(() => document.querySelector<HTMLElement>("[data-node-diff-counts]")!.dataset.nodeDiffCounts)
      return counts === node.counts ? [] : [`node ${node.id}: its detail counts files, additions and deletions "${counts}", not "${node.counts}"`]
    }
    add("system-zoom", "architecture", async (tab) => {
      const problems = await zoomInto(tab)
      const focused = await tab.evaluate(() => document.activeElement?.hasAttribute("data-node-diff-back") ?? false)
      return { problems: [...problems, ...(focused ? [] : ["system-zoom: the breadcrumb's back button is not focused"]), ...(await anchorProblems(tab, `diff:system:${node.id}`))] }
    })
    if (zoom.hasContext) {
      add("system-zoom-changed", "architecture", async (tab) => {
        await tab.click('[data-scope-option="changed"]')
        return { problems: await zoomInto(tab) }
      })
    }
    // Back restores the mode, the selection with its inspector, the view, the page and the node's focus.
    add("zoom-back", "architecture", async (tab) => {
      await tab.click('[data-mode-option="after"]')
      await tab.click(`[data-node-details="${node.id}"]`)
      // On a phone the page scrolls to the inspector under the map; the view to come back to is the one it comes to rest at.
      await atRest(tab, "html", "the page scroll")
      const read = () =>
        tab.evaluate(() => ({
          mode: document.querySelector<HTMLElement>("[data-architecture-map]")?.dataset.mode,
          selected: document.querySelector<HTMLElement>("[data-architecture-map] [data-node-id][data-selected]")?.dataset.nodeId ?? null,
          inspector: Boolean(document.querySelector("[data-inspector-kind]")),
          view: getComputedStyle(document.querySelector(".lt-canvas-world")!).transform,
          windowY: Math.round(scrollY),
        }))
      let before: Awaited<ReturnType<typeof read>> | undefined
      const problems = await zoomInto(tab, async () => (before = await read()))
      await tab.key("Escape", "Escape", 27)
      await waitFor(() => tab.evaluate(() => !document.querySelector("[data-node-diff]")), { what: "the map back" })
      const after = await read()
      const focused = await tab.evaluate((sel: string) => document.activeElement === document.querySelector(sel), mapNode(node.id))
      if (JSON.stringify(after) !== JSON.stringify(before)) problems.push(`zoom-back: the map came back as ${JSON.stringify(after)}, not ${JSON.stringify(before)}`)
      if (!focused) problems.push(`zoom-back: node ${node.id} lost focus`)
      return { problems }
    })
  }
  if (zoom.diagram) {
    const { diagram, node, counts } = zoom.diagram
    const scope = `[data-diagram="${diagram}"]`
    const zoomDiagram = async (tab: Tab) => {
      await tab.evaluate((sel: string) => document.querySelector(sel)?.scrollIntoView({ block: "center" }), scope)
      await waitFor(() => tab.evaluate((sel: string) => Boolean(document.querySelector(`${sel} .pele-node[data-id]`)), scope), { what: `diagram ${diagram} drawn` })
      await tab.click(`${scope} .pele-node[data-id="${node}"]`)
      await waitFor(() => tab.evaluate((sel: string) => Boolean(document.querySelector(`${sel} [data-node-diff-counts]`)), scope), { what: `node ${node}'s changes` })
      const shown = await tab.evaluate((sel: string) => document.querySelector<HTMLElement>(`${sel} [data-node-diff-counts]`)!.dataset.nodeDiffCounts, scope)
      return shown === counts ? [] : [`diagram ${diagram} node ${node}: its detail counts "${shown}", not "${counts}"`]
    }
    add("diagram-zoom", "", async (tab) => ({ problems: await zoomDiagram(tab) }))
    // A code line inside a node's detail is its own anchor, found again inside that detail on the brief, where notes are pinned.
    add("node-feedback", "", async (tab) => {
      const problems = await zoomDiagram(tab)
      const row = await tab.evaluate((sel: string) => document.querySelector(`${sel} [data-node-diff] .cv-row[data-lt-anchor]`)?.getAttribute("data-lt-anchor") ?? null, scope)
      if (!row) return { problems: [...problems, "node-feedback: no anchored code line in the detail"] }
      const pill = await selectText(tab, `${scope} [data-node-diff] [data-lt-anchor="${row}"] .cv-code`)
      return { problems: [...problems, ...(pill ? [] : ["node-feedback: no text to select"]), ...(await anchorProblems(tab, row))] }
    })
  }

  const { map } = review
  if (map && tabs.includes("system")) {
    const page = "[data-flow-scope]"
    /** Waits until the flow in `scope` stands whole at `step`, its node on screen clear of the controls, the controls in reach and the drawing at full width, or says how it differs. */
    const atStep = async (tab: Tab, scope: string, flow: (typeof map.flows)[number], step: number): Promise<string[]> => {
      const { node, edges } = flow.steps[step]!
      const want = JSON.stringify({ step: step + 1, node, edges, mode: flow.picture, shown: true, controls: true, fullWidth: true })
      let state = ""
      return waitFor(async () => (state = JSON.stringify(await tab.evaluate((sel: string) => window.__ltqa.flowState(sel), scope))) === want, { what: "the flow's step", timeout: 5000 }).then(
        () => [],
        () => [`flow ${flow.id} step ${step + 1}: the map shows ${state}, not ${want}`],
      )
    }
    const pick = (flow: string, scope = page) => `${scope} [data-flow="${flow}"]`
    const goTo = async (tab: Tab, scope: string, flow: (typeof map.flows)[number], step: number) => {
      if (step > 0) await tab.click(`${scope} [data-flow-step="${step + 1}"]`)
      const problems = await atStep(tab, scope, flow, step)
      await atRest(tab, "html", "the page scroll")
      return [...problems, ...(await tab.evaluate(() => window.__ltqa.checkMap())).problems]
    }
    const [first] = map.flows
    if (first) {
      for (const [name, step] of [["first", 0], ["middle", first.middle], ["last", first.steps.length - 1]] as const) {
        add(`flow-${name}`, "architecture", async (tab) => {
          await tab.click(pick(first.id))
          return { problems: await goTo(tab, page, first, step) }
        })
      }
      // Exit puts the flow away and gives back the picture the reader left.
      add("flow-exit", "architecture", async (tab) => {
        const before = await tab.evaluate((sel: string) => document.querySelector<HTMLElement>(`${sel} [data-architecture-map]`)!.dataset.mode, page)
        await tab.click(pick(first.id))
        const problems = await goTo(tab, page, first, 1)
        await tab.click(`${page} [data-flow-exit]`)
        const state = await tab.evaluate((sel: string) => window.__ltqa.flowState(sel), page)
        const left = { step: null, node: null, edges: [], mode: before, shown: null, controls: null, fullWidth: null }
        if (JSON.stringify(state) !== JSON.stringify(left)) problems.push(`flow-exit: the map kept ${JSON.stringify(state)}`)
        return { problems }
      })
    }
    // A path the change removed runs on the Before map.
    const old = map.flows.find((flow) => flow.picture === "before")
    if (old) {
      add("flow-before", "architecture", async (tab) => {
        await tab.click(pick(old.id))
        return { problems: await goTo(tab, page, old, old.steps.length - 1) }
      })
    }
    const inline = map.inline && map.flows.find((flow) => flow.id === map.inline!.flow)
    if (inline) {
      // The flow a walkthrough block opens waits at its first step without moving the page, and steps from there.
      add("flow-inline", "", async (tab) => {
        const scope = `[data-inline-map-key="${map.inline!.map}"] [data-flow-scope]`
        const { scrollY, step } = await tab.evaluate((sel: string) => ({ scrollY: window.scrollY, step: window.__ltqa.flowState(sel).step }), scope)
        const problems = scrollY === 0 && step === 1 ? [] : [`flow-inline: the page opened at step ${step}, scrolled ${scrollY}px`]
        await tab.evaluate((sel: string) => document.querySelector(sel)?.scrollIntoView({ block: "start" }), scope)
        await tab.click(`${scope} [data-step-next]`)
        problems.push(...(await atStep(tab, scope, inline, 1)))
        await atRest(tab, "html", "the page scroll")
        return { problems: [...problems, ...(await tab.evaluate(() => window.__ltqa.checkMap())).problems] }
      })
    }
    const zoomed = map.flows.find((flow) => flow.zoom !== null)
    if (zoomed) {
      const open = async (tab: Tab) => {
        await tab.click(pick(zoomed.id))
        const problems = await goTo(tab, page, zoomed, zoomed.zoom!)
        await tab.click(mapNode(zoomed.steps[zoomed.zoom!]!.node))
        await waitFor(() => tab.evaluate(() => Boolean(document.querySelector("[data-node-diff] [data-node-diff-counts]"))), { what: "the step's changes" })
        // The detail grows out of its node for a fifth of a second.
        await sleep(260)
        // The flow's controls stick over the page, and the way back must not sit under them.
        const reachable = await tab.evaluate(() => {
          const back = document.querySelector("[data-node-diff-back]")!
          const box = back.getBoundingClientRect()
          return back.contains(document.elementFromPoint(box.left + box.width / 2, box.top + box.height / 2))
        })
        return reachable ? problems : [...problems, "flow-zoom: the breadcrumb's back button is covered"]
      }
      add("flow-zoom", "architecture", async (tab) => ({ problems: await open(tab) }))
      // Escape closes the node and leaves the flow where it was.
      add("flow-zoom-back", "architecture", async (tab) => {
        const problems = await open(tab)
        await tab.key("Escape", "Escape", 27)
        await waitFor(() => tab.evaluate(() => !document.querySelector("[data-node-diff]")), { what: "the map back" })
        return { problems: [...problems, ...(await atStep(tab, page, zoomed, zoomed.zoom!))] }
      })
    }
    const { explained, dataEdge } = map
    if (first && explained) {
      // A node opened during a flow: its inspector's title and close button clear the flow's controls, beside the map or under it.
      add("flow-inspector", "architecture", async (tab) => {
        await tab.click(pick(first.id))
        const problems = await goTo(tab, page, first, first.steps.length - 1)
        await tab.click(explained.mapped ? `[data-node-details="${explained.id}"]` : mapNode(explained.id))
        await atRest(tab, "[data-inspector]", "the inspector")
        const covered = await tab.evaluate(() =>
          [".lt-canvas-inspector-close", ".am-inspector-title"].filter((selector) => {
            const el = document.querySelector(`[data-inspector] ${selector}`)!
            const box = el.getBoundingClientRect()
            return !el.contains(document.elementFromPoint(box.left + Math.min(box.width / 2, 20), box.top + box.height / 2))
          }),
        )
        return { problems: [...problems, ...covered.map((selector) => `flow-inspector: ${selector} is covered or off screen`)] }
      })
    }
    if (explained) {
      add("node-explainer", "architecture", async (tab) => {
        await tab.click(explained.mapped ? `[data-node-details="${explained.id}"]` : mapNode(explained.id))
        await tab.evaluate(() => document.querySelector("[data-inspector] [data-node-facts]")?.scrollIntoView({ block: "center" }))
        await tab.settle()
        return flags({ facts: await tab.evaluate(() => Boolean(document.querySelector("[data-inspector] [data-node-facts]")?.checkVisibility())) })
      })
    }
    if (dataEdge) {
      add("edge-data", "architecture", async (tab) => {
        // A key first, so the browser takes the focus that follows as the keyboard's, which opens the tip on a phone too.
        await tab.key("Shift", "ShiftLeft", 16)
        await tab.evaluate((id: string) => {
          const edge = document.querySelector<HTMLElement>(`[data-edge-id=${JSON.stringify(id)}]`) ?? document.querySelector<HTMLElement>(`[data-edge-hit=${JSON.stringify(id)}]`)
          edge?.scrollIntoView({ block: "center" })
          edge?.focus({ preventScroll: true })
        }, dataEdge)
        const data = await waitFor(() => tab.evaluate(() => Boolean(document.querySelector("[data-edge-tip] .am-data"))), { what: "the edge's tip" }).catch(() => false)
        return flags({ data })
      })
    }
  }

  const note = review.linkedNote
  if (note) {
    // The note opens in the drawer's code, first by its dot; its link opens the agent session; Back comes back to the dot.
    const openCard = async (tab: Tab) => {
      await tab.click("[data-evidence-button]")
      await waitFor(() => tab.evaluate((id: string) => Boolean(document.querySelector(`[data-evidence-drawer] [data-evidence-item="${id}"]`)), note.hunkId), { what: "the hunk in the evidence index" })
      await atRest(tab, `[data-evidence-drawer] [data-evidence-item="${note.hunkId}"]`, "the evidence index")
      await tab.click(`[data-evidence-drawer] [data-evidence-item="${note.hunkId}"]`)
      const dot = `[data-evidence-drawer] [data-lt-anchor="${note.dot}"]`
      await waitFor(() => tab.evaluate((sel: string) => Boolean(document.querySelector(sel)), dot), { what: "the note's dot" })
      const before = await tab.evaluate(() => window.__ltqa.codeRows("[data-evidence-drawer]"))
      await tab.click(dot)
      await waitFor(() => tab.evaluate((name: string) => Boolean(document.querySelector(`[data-lt-anchor="${name}:card"]`)), note.dot), { what: "the note's card" })
      const after = await tab.evaluate(() => window.__ltqa.codeRows("[data-evidence-drawer]"))
      const shift = Math.max(0, ...before.map((row, i) => Math.abs((after[i]?.top ?? Infinity) - row.top)))
      return shift > SHIFT_TOLERANCE ? [`code-note-linked: opening the card moved a line ${shift}px`] : []
    }
    const openSession = async (tab: Tab) => {
      const problems = await openCard(tab)
      await tab.click("[data-note-trace]")
      await waitFor(() => tab.evaluate(() => Boolean(document.querySelector("[data-evidence-drawer] [data-trace-evidence] mark"))), { what: "the linked quote" })
      await atRest(tab, "[data-evidence-drawer] [data-trace-evidence] mark", "the linked quote")
      return problems
    }
    add("code-note-linked", "", async (tab) => ({ problems: await openCard(tab) }))
    add("note-session", "", async (tab) => {
      const problems = await openSession(tab)
      const placed = await tab.evaluate(() => window.__ltqa.markPlacement())
      return { problems: [...problems, ...(placed.shown ? [] : [`note-session: ${placed.why}`]), ...(await anchorProblems(tab, `trace:${note.traceId}:excerpt`))] }
    })
    add("note-return", "", async (tab) => {
      const problems = await openSession(tab)
      await tab.click("[data-evidence-drawer] [data-evidence-back]")
      const dot = `[data-evidence-drawer] [data-lt-anchor="${note.dot}"]`
      await waitFor(() => tab.evaluate((sel: string) => document.activeElement === document.querySelector(sel), dot), { what: "focus back on the note's dot" }).catch(() => problems.push("note-return: Back did not give focus back to the note's dot"))
      return { problems }
    })
  }

  const codepath = review.codepaths[0]
  if (codepath) {
    const { scope, steps } = codepath
    const state = (tab: Tab) => tab.evaluate((sel: string) => window.__ltqa.codepathState(sel), scope)
    const open = async (tab: Tab) => {
      await tab.evaluate((sel: string) => document.querySelector(sel)?.scrollIntoView({ block: "center" }), scope)
      await tab.evaluate(() => window.__ltqa.settleFrames())
    }
    /** Moves the slider as a drag would: its value, then the input event. */
    const slide = (tab: Tab, step: number) =>
      tab.evaluate(
        (sel: string, value: number) => {
          const input = document.querySelector<HTMLInputElement>(`${sel} [data-step-range]`)!
          Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, String(value))
          input.dispatchEvent(new Event("input", { bubbles: true }))
        },
        scope,
        step + 1,
      )
    const last = steps.length - 1
    add("codepath-first", "", async (tab) => {
      await open(tab)
      const shown = await state(tab)
      return { codepath: shown, problems: stepProblems(shown, steps[0]!, 0, steps.length, shown.windowY) }
    })
    if (steps.length > 1) {
      // A button, the keyboard and the slider each reach their step, and the page never moves.
      add("codepath-scrub", "", async (tab) => {
        await open(tab)
        await tab.click(`${scope} [data-step-next]`)
        const y = (await state(tab)).windowY
        const problems = stepProblems(await state(tab), steps[1]!, 1, steps.length, y)
        await tab.evaluate((sel: string) => document.querySelector<HTMLElement>(sel)!.focus({ preventScroll: true }), scope)
        await tab.key("j", "KeyJ", 74)
        const next = Math.min(2, last)
        problems.push(...stepProblems(await state(tab), steps[next]!, next, steps.length, y))
        await tab.key("k", "KeyK", 75)
        problems.push(...stepProblems(await state(tab), steps[next - 1]!, next - 1, steps.length, y))
        const middle = Math.floor(last / 2)
        await slide(tab, middle)
        await tab.evaluate(() => window.__ltqa.settleFrames())
        problems.push(...stepProblems(await state(tab), steps[middle]!, middle, steps.length, y))
        return { problems }
      })
      add("codepath-last", "", async (tab) => {
        await open(tab)
        await tab.click(`${scope} [data-step-next]`)
        const y = (await state(tab)).windowY
        await tab.evaluate((sel: string) => document.querySelector<HTMLElement>(sel)!.focus({ preventScroll: true }), scope)
        await tab.key("End", "End", 35)
        await tab.evaluate(() => window.__ltqa.settleFrames())
        return { problems: stepProblems(await state(tab), steps[last]!, last, steps.length, y) }
      })
      add("codepath-back", "", async (tab) => {
        await open(tab)
        await tab.click(`${scope} [data-step-next]`)
        const y = (await state(tab)).windowY
        await slide(tab, last)
        await tab.click(`${scope} [data-step-previous]`)
        const problems = stepProblems(await state(tab), steps[last - 1]!, last - 1, steps.length, y)
        await tab.click(`${scope} [data-step-reset]`)
        problems.push(...stepProblems(await state(tab), steps[0]!, 0, steps.length, y))
        return { problems }
      })
      // A code line in the player is its own anchor; a selection on it offers a note.
      add("line-feedback", "", async (tab) => {
        await open(tab)
        const row = await tab.evaluate((sel: string) => document.querySelector(`${sel} .cv-row[data-focus][data-lt-anchor], ${sel} .cv-row[data-lt-anchor]`)?.getAttribute("data-lt-anchor") ?? null, scope)
        if (!row) return { problems: ["line-feedback: no anchored code line in the player"] }
        const pill = await selectText(tab, `${scope} [data-lt-anchor="${row}"] .cv-code`)
        return { problems: [...(pill ? [] : ["line-feedback: no text to select"]), ...(await anchorProblems(tab, row))] }
      })
      add("step-feedback", "", async (tab) => {
        await open(tab)
        await tab.click(`${scope} [data-step-next]`)
        const pill = await selectText(tab, `${scope} .cdp-label`)
        return { problems: [...(pill ? [] : ["step-feedback: no label to select"]), ...(await anchorProblems(tab, `step:${steps[1]!.id}`))] }
      })
    }
  }
  const recorded = review.codepaths.flatMap(({ scope, steps }) => {
    const timed = steps.flatMap((step, index) => (step.atMs === null ? [] : [{ index, ms: step.atMs }]))
    return timed.length >= 2 ? [{ scope, steps, timed }] : []
  })[0]
  if (recorded) {
    // Stepping seeks the recording; seeking it natively selects the last marker it passed; it never plays by itself.
    add("codepath-video", "", async (tab) => {
      const { scope, steps, timed } = recorded
      const [first, second] = [timed[0]!, timed[1]!]
      const at = () => tab.evaluate((s: string) => window.__ltqa.codepathState(s), scope)
      const goTo = async (index: number) => {
        await tab.evaluate(
          (sel: string, value: number) => {
            const input = document.querySelector<HTMLInputElement>(`${sel} [data-step-range]`)!
            Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, String(value))
            input.dispatchEvent(new Event("input", { bubbles: true }))
          },
          scope,
          index + 1,
        )
      }
      await tab.evaluate((sel: string) => document.querySelector(sel)?.scrollIntoView({ block: "center" }), scope)
      const problems: string[] = []
      const stepLabel = (index: number) => index < 0 ? "unknown step" : `step ${index + 1} (marker ${steps[index]!.atMs} ms)`
      const checkSeek = async (index: number, ms: number) => {
        const expected = `${stepLabel(index)} at ${ms} ms`
        let actual = "no player state"
        await waitFor(async () => {
          const { step, video } = await at()
          actual = stepLabel(steps.findIndex((item) => item.id === step))
          if (!video) {
            actual += " without a recording"
            return false
          }
          actual += ` at ${video.ms} ms (paused=${video.paused}, seeking=${video.seeking}, readyState=${video.readyState}, duration=${video.duration} ms)`
          // currentTime reflects a requested seek before the browser finishes it.
          return step === steps[index]!.id && Number.isFinite(video.duration) && video.paused && !video.seeking && Math.abs(video.ms - ms) <= 1
        }, { what: expected }).catch(() => problems.push(`codepath-video: expected ${expected}, saw ${actual}`))
      }
      for (const mark of [first, second]) {
        await goTo(mark.index)
        await checkSeek(mark.index, mark.ms)
      }
      const duration = (await at()).video?.duration ?? 0
      if (duration <= second.ms) problems.push(`codepath-video: the recording lasts ${duration} ms, not past its marker at ${second.ms} ms`)
      // A native seek between the two markers selects the first.
      const between = Math.round((first.ms + second.ms) / 2)
      await tab.evaluate((sel: string, ms: number) => {
        document.querySelector<HTMLVideoElement>(`${sel} video`)!.currentTime = ms / 1000
      }, scope, between)
      await checkSeek(first.index, between)
      return { problems }
    })
  }
  const payload = review.codepaths.flatMap(({ scope, steps }) => {
    const index = steps.findIndex((step) => step.kind === "payload")
    return index === -1 ? [] : [{ scope, steps, index }]
  })[0]
  if (payload) {
    // A payload step shows its exact scenario and opens its run, with the excerpt marked.
    add("codepath-payload", "", async (tab) => {
      const { scope, steps, index } = payload
      const step = steps[index]!
      await tab.evaluate((sel: string) => document.querySelector(sel)?.scrollIntoView({ block: "center" }), scope)
      await tab.evaluate(
        (sel: string, value: number) => {
          const input = document.querySelector<HTMLInputElement>(`${sel} [data-step-range]`)
          if (!input) return
          Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, String(value))
          input.dispatchEvent(new Event("input", { bubbles: true }))
        },
        scope,
        index + 1,
      )
      await tab.evaluate(() => window.__ltqa.settleFrames())
      const shown = await tab.evaluate((sel: string) => window.__ltqa.codepathState(sel), scope)
      const problems = stepProblems(shown, step, index, steps.length, shown.windowY)
      await tab.click(`${scope} [data-step-receipt="${step.receiptId}"]`)
      await waitFor(() => tab.evaluate((id: string) => Boolean(document.querySelector(`[data-evidence-drawer] [data-receipt-log="${id}"] .ev-log mark`)), step.receiptId!), { what: "the step's run with its excerpt marked" }).catch(() =>
        problems.push(`codepath-payload: run ${step.receiptId} did not open with its excerpt marked`),
      )
      return { problems }
    })
  }
  add("command-palette", "", async (tab) => {
    // CDP modifier bits for the palette's mod+k shortcut are Meta on macOS and Control elsewhere.
    await tab.key("k", "KeyK", 75, process.platform === "darwin" ? 4 : 2)
    await tab.send("Input.insertText", { text: review.searchText })
    await sleep(250)
    return flags({ palette: await tab.evaluate(() => Boolean(document.querySelector("[data-command-palette][data-open]"))) })
  })
  for (const state of review.qaStates) {
    add(state.id, state.route, async (tab) => {
      for (const step of state.steps ?? []) {
        // A step's target can sit in a drawer or sheet still sliding in after the step before; it is pressed once it stops moving.
        if ("click" in step) {
          await atRest(tab, step.click, step.click)
          await tab.click(step.click)
        } else if ("fill" in step) {
          await atRest(tab, step.fill, step.fill)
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
      // A citation can leave the page scrolling after the last click.
      if (state.steps?.length) await atRest(tab, "html", "the page scroll")
      if (!state.expect) return { problems: [] }
      // The page can answer a frame or more after the last step, as a scrollend listener does.
      const expected = await waitFor(() => tab.evaluate((sel: string) => Boolean(document.querySelector(sel)), state.expect!), { what: state.expect }).catch(() => false)
      return flags({ expected })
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
  const start = await tab.evaluate(() => window.__ltqa.touchStart())
  if (!start?.onCanvas) return null
  // A third of the screen: a reading swipe, short enough to start on the canvas and end on the screen.
  const distance = Math.round(start.screen / 3)
  const up = start.below >= distance
  if (!up && start.above < distance) return null
  const view = () => tab.evaluate(() => window.__ltqa.touchView())
  const { x, y } = start.point
  const before = await view()
  await tab.touch([
    { from: { x: x - 20, y }, to: { x: x - 80, y } },
    { from: { x: x + 20, y }, to: { x: x + 80, y } },
  ])
  const pinched = await view()
  await tab.touch([{ from: { x, y }, to: { x, y: up ? y - distance : y + distance } }])
  const swiped = await view()
  return tab.evaluate((...args: Parameters<QaPage["touchResult"]>) => window.__ltqa.touchResult(...args), start.label, up ? -distance : distance, before, pinched, swiped)
}

interface Session {
  base: string
  cdp: Cdp
  chrome: string
  close: () => Promise<void>
}

/** Builds the reviews into a temp dir, serves it and launches Chrome, unless `signal` aborts first. close() undoes all three, even after a failure. */
async function openSession(dir: string, only: string | undefined, signal: AbortSignal): Promise<Session> {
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
    await stopProcess(browser)
    await server?.close()
    await rm(work, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 })
  }
  try {
    console.log(`Building ${only ? `${only} alone` : "the hub"} ...`)
    await build(appConfig({ dir, only, outDir }))
    signal.throwIfAborted()
    const handlers = process.listeners("SIGTERM")
    server = await preview({ ...appConfig({ dir, only, outDir }), preview: { host: "127.0.0.1", port: 0, open: false } })
    // On SIGTERM Vite ends the process once its server alone has closed. qa closes Chrome and removes the build too.
    for (const added of process.listeners("SIGTERM")) if (!handlers.includes(added)) process.off("SIGTERM", added)
    const base = `http://127.0.0.1:${(server.httpServer.address() as AddressInfo).port}/`
    await waitFor(async () => (await fetch(base)).ok, { what: `the preview server on ${base}`, signal })
    await mkdir(profile)
    signal.throwIfAborted()
    browser = startChrome(profile, chrome)
    // Chrome that ends before it writes its port never will.
    const gone = new AbortController()
    browser.once("error", (error) => gone.abort(error))
    browser.once("exit", (code, killed) => gone.abort(new Error(`Google Chrome ended with ${killed ?? `exit code ${code}`} before qa could connect to it.`)))
    cdp = await Cdp.connectToProfile(profile, AbortSignal.any([signal, gone.signal]))
    const version = (await cdp.send("Browser.getVersion")).product as string
    return { base, cdp, chrome: version, close }
  } catch (error) {
    await close()
    throw error
  }
}

const hashFor = (review: ManifestReview, route: string) => "#/" + [review.base, route].filter(Boolean).join("/")

interface Capture extends Partial<Omit<PageResult, "problems">> {
  config: string
  review: string | null
  route?: string
  id?: string
  screenshot: string
  truncated?: boolean
  error?: string
  result?: StateResult
  diagnostics: Problems
  problems: string[]
  overflow: ReturnType<QaPage["checkCommon"]>["overflow"]
  contrast: ContrastResult
  stripsCut: string[]
  pluralCounts: string[]
  touch?: Awaited<ReturnType<typeof checkTouch>>
  pass: boolean
}

async function withTab<T>(cdp: Cdp, context: string, viewport: Viewport, run: (tab: Tab) => Promise<T>): Promise<T> {
  const tab = await Tab.open(cdp, context)
  try {
    // A background target can remain hidden and stop receiving animation frames.
    await tab.send("Emulation.setFocusEmulationEnabled", { enabled: true })
    await tab.send("Page.addScriptToEvaluateOnNewDocument", { source: __QA_PAGE__, runImmediately: true })
    await tab.configure(viewport)
    return await run(tab)
  } finally {
    await tab.close()
  }
}

interface Visit {
  review: string | null
  hash: string
  name: string
  interaction?: Interaction
  /** The visit that also checks touch, which depends only on the URL. */
  firstOfUrl: boolean
}

/** Read the desktop rail once, before the phone layouts fold it into a drawer. */
async function plan(tab: Tab, base: string) {
  await tab.load(base)
  const manifest = await tab.evaluate(() => (window as unknown as { lighttable?: Manifest }).lighttable ?? null)
  if (!manifest) throw new Error("The app published no window.lighttable manifest.")
  const visits: Visit[] = []
  const add = (visit: Omit<Visit, "firstOfUrl">) => visits.push({ ...visit, firstOfUrl: !visits.some(({ hash }) => hash === visit.hash) })
  if (!manifest.standalone) add({ review: null, hash: "#/", name: "hub" })
  for (const review of manifest.reviews) {
    const brief = hashFor(review, "")
    await tab.load(base + brief)
    const links = await tab.evaluate(() => [...document.querySelectorAll("a.lt-nav-link")].map((link) => link.getAttribute("href") ?? ""))
    for (const hash of links.length ? links : [brief]) {
      const id = hash.replace(/^#\/?/, "").replace(/^r\/[^/]+\/?/, "").replace(/\//g, "-") || "brief"
      add({ review: review.id, hash, name: `${review.id}--${id}` })
    }
    for (const interaction of interactionsFor(review, manifest)) {
      add({ review: review.id, hash: hashFor(review, interaction.route), name: `${review.id}--state-${interaction.id}`, interaction })
    }
  }
  return { standalone: manifest.standalone, reviews: manifest.reviews.map((review) => review.id), visits }
}

async function capture(tab: Tab, base: string, out: string, viewport: Viewport, inTurn: InTurn, { review, hash, name, interaction, firstOfUrl }: Visit): Promise<Capture> {
  const url = base + hash
  await tab.load(url)
  let result: StateResult | undefined
  let error: string | undefined
  if (interaction) {
    try {
      result = await interaction.run(tab, viewport)
      await waitFor(() => tab.evaluate(() => window.__ltqa.dialogsAtRest()), { what: "the dialog to finish moving" })
    } catch (cause) {
      error = String((cause as Error).message ?? cause)
    }
  }
  const screenshot = path.join(out, `${viewport.id}--${name}.png`)
  const shot = !interaction || interaction.fullPage ? await inTurn(() => tab.screenshot(screenshot, { fullPage: true })) : await tab.screenshot(screenshot, { fullPage: false })
  const after = await tab.evaluate(() => window.__ltqa.checkContrast())
  const contrast = result?.contrast ? mergeContrast([after, result.contrast]) : after
  const page = interaction ? undefined : await tab.evaluate((v: Viewport) => window.__ltqa.checkPage(v), viewport)
  const { hasCanvas, problems: common, ...checks } = await tab.evaluate((v: Viewport) => window.__ltqa.checkCommon(v), viewport)
  // A draft or theme left here would reach whichever capture this tab takes next.
  await tab.evaluate(() => {
    sessionStorage.clear()
    localStorage.clear()
  })
  const diagnostics = tab.takeProblems()
  let touch: Capture["touch"]
  if (hasCanvas && firstOfUrl) {
    // Chrome 158 sometimes dropped touch input after a previous navigation.
    // Keep the lane's context, but give each gesture test a fresh target.
    touch = await withTab(tab.cdp, tab.browserContextId, viewport, async (fresh) => {
      await fresh.load(url)
      const measured = await checkTouch(fresh)
      const extra = fresh.takeProblems()
      diagnostics.consoleErrors.push(...extra.consoleErrors)
      diagnostics.exceptions.push(...extra.exceptions)
      diagnostics.failedRequests.push(...extra.failedRequests)
      return measured
    })
    // Closing the touch target can leave Chrome waiting to paint its sibling.
    await tab.send("Page.bringToFront")
  }
  const problems = [
    ...(error === undefined ? [] : [`error: ${error}`]),
    ...diagnostics.exceptions.map((text) => `exception: ${text}`),
    ...diagnostics.consoleErrors.map((text) => `console error: ${text}`),
    ...diagnostics.failedRequests.map((text) => `failed request: ${text}`),
    ...(page?.problems ?? result?.problems ?? []),
    ...contrast.problems,
    ...common,
    ...(touch?.problems ?? []),
  ]
  return {
    config: viewport.id, review, screenshot, contrast, diagnostics, ...checks, touch,
    ...(interaction ? { id: interaction.id, result, error } : { route: hash, truncated: shot.truncated, ...page }),
    problems, pass: problems.length === 0,
  }
}

type InTurn = <T>(run: () => Promise<T>) => Promise<T>

/** Runs one call at a time, in the order they come. */
function turns(): InTurn {
  let last: Promise<unknown> = Promise.resolve()
  return (run) => {
    const next = last.then(run)
    last = next.catch(() => {})
    return next
  }
}

/** Every visit in every viewport, in that order. Each viewport's lanes, a tab each, take its next visit until none is left. */
async function captureAll({ base, cdp }: Session, out: string, viewports: Viewport[], visits: Visit[]) {
  const captures: Capture[] = []
  let running = 0
  let peakCaptures = 0
  let failed = false
  // A full page is a 16384 px tall texture. Chrome leaves parts of it blank when several tabs rasterize one at once.
  const inTurn = turns()
  const lanes = viewports.flatMap((viewport, v) => {
    let next = 0
    return Array.from({ length: TABS_PER_VIEWPORT }, async () => {
      try {
        await cdp.withBrowserContext((context) => withTab(cdp, context, viewport, async (tab) => {
          while (!failed && next < visits.length) {
            const index = next++
            peakCaptures = Math.max(peakCaptures, ++running)
            captures[v * visits.length + index] = await capture(tab, base, out, viewport, inTurn, visits[index]!)
            running--
          }
        }))
      } catch (error) {
        failed = true
        throw error
      }
    })
  })
  // Let every context finish disposal before session teardown, even on failure.
  for (const lane of await Promise.allSettled(lanes)) if (lane.status === "rejected") throw lane.reason
  return { captures, peakCaptures }
}

function logCapture(capture: Capture) {
  const { config, review, id, result, route, contrast, overflow, fold, pass, problems } = capture
  const label = route !== undefined ? route.padEnd(44) : `${review} state:${id!.padEnd(28)}`
  let detail = ""
  if (!pass) detail = problems.join("; ")
  else if (route !== undefined) {
    detail = `contrast ${contrast.checked}/${contrast.checked}  overflow ${overflow.scrollWidth}/${overflow.viewportWidth}  problems 0`
    if (fold) {
      const judgment = fold.judgmentLimit === null ? "" : `, judgment ${fold.judgmentLine}/${fold.judgmentLimit}px`
      detail += `  brief ${fold.briefLine}/${fold.briefLimit}px${judgment}, example ${fold.exampleTop}/${fold.exampleLimit}px`
    }
  } else if (id === "code-note" && result) {
    detail = `rows ${result.rows} height ${result.rowHeights?.join("/")}px max shift ${result.maxShiftPx}px, ${countOf(Number(result.markers), "note marker")}`
  } else if (result?.fit) detail = `fill ${result.fit.canvases.map((canvas) => canvas.fill).join("/")}`
  else if (result?.visuals) detail = result.visuals.map((visual) => `${visual.slot} ${visual.width}x${visual.height}px`).join(", ")
  else if (result?.diagrams) detail = result.diagrams.map((diagram) => `${diagram.id} ${diagram.nodes} nodes ${diagram.width}x${diagram.height}px`).join(", ")
  console.log(`${pass ? "PASS" : "FAIL"}  ${config.padEnd(13)} ${label}  ${detail}`.trimEnd())
}

async function runLoop(session: Session, out: string, viewports: Viewport[]): Promise<boolean> {
  const startedAt = new Date().toISOString()
  const { base, cdp, chrome } = session
  const { standalone, reviews, visits } = await cdp.withBrowserContext((context) => withTab(cdp, context, VIEWPORTS[0]!, (tab) => plan(tab, base)))
  const { captures, peakCaptures } = await captureAll(session, out, viewports, visits)
  captures.forEach(logCapture)
  const pages = captures.filter((item) => item.id === undefined)
  const interactions = captures.filter((item) => item.id !== undefined)
  const all = [...pages, ...interactions]
  const codeNotes = interactions.filter((item) => item.id === "code-note")
  const canvasOf = (item: Capture) => item.canvas ?? item.result?.canvas
  const fitOf = (item: Capture) => item.fit ?? item.result?.fit
  const sum = (count: (item: Capture) => number) => all.reduce((total, item) => total + count(item), 0)
  const summary = {
    reviews,
    standalone,
    screenshots: all.length,
    passed: all.filter((item) => item.pass).length,
    failed: all.filter((item) => !item.pass).map((item) => `${item.config} ${item.route ?? `${item.review} state:${item.id}`}`),
    consoleErrors: sum((item) => item.diagnostics.consoleErrors.length),
    exceptions: sum((item) => item.diagnostics.exceptions.length),
    failedRequests: sum((item) => item.diagnostics.failedRequests.length),
    brokenImages: sum((item) => (item.brokenImages ?? item.result?.brokenImages ?? []).length),
    overflowFailures: all.filter((item) => !item.overflow.pass).length,
    stripsCut: sum((item) => item.stripsCut.length),
    pluralCounts: sum((item) => item.pluralCounts.length),
    contrastChecked: sum((item) => item.contrast.checked),
    contrastViolations: sum((item) => item.contrast.violationCount),
    contrastSkipped: sum((item) => item.contrast.skipped),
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
    briefsChecked: pages.filter((item) => item.fold).length,
    briefBelowFold: pages.filter((item) => item.fold && item.fold.briefLine > item.fold.briefLimit).length,
    judgmentBelowFold: pages.filter((item) => item.fold && item.fold.judgmentLimit !== null && item.fold.judgmentLine > item.fold.judgmentLimit).length,
    exampleBelowFold: pages.filter((item) => item.fold && item.fold.exampleTop !== null && item.fold.exampleTop > item.fold.exampleLimit).length,
    visualsChecked: sum((item) => item.result?.visuals?.length ?? 0),
    visualsBroken: sum((item) => item.result?.visuals?.filter((visual) => !visual.pass).length ?? 0),
    diagramsChecked: sum((item) => item.result?.diagrams?.length ?? 0),
    diagramsBroken: sum((item) => (item.result?.diagrams?.filter((diagram) => !diagram.pass).length ?? 0) + (item.result?.nodeLink?.opened === false ? 1 : 0)),
    modelCheckStates: all.filter((item) => item.id === "model-checks-revealed").length,
    traceStates: all.filter((item) => item.id === "trace-excerpt").length,
    inlineMapStates: all.filter((item) => item.id === "inline-maps").length,
    codepathStates: all.filter((item) => item.id?.startsWith("codepath-")).length,
    provenanceStates: all.filter((item) => item.id === "code-note-linked" || item.id === "note-session" || item.id === "note-return").length,
    zoomStates: all.filter((item) => item.id === "system-zoom" || item.id === "system-zoom-changed" || item.id === "diagram-zoom" || item.id === "zoom-back").length,
    flowStates: all.filter((item) => item.id?.startsWith("flow-")).length,
    feedbackStates: all.filter((item) => item.id === "step-feedback" || item.id === "line-feedback" || item.id === "node-feedback").length,
  }
  const report = { startedAt, base, out, chrome, peakCaptures, standalone, reviews, pages, interactions, summary, pass: summary.failed.length === 0 }
  await writeFile(path.join(out, "report.json"), JSON.stringify(report, null, 2))
  console.log(`\n${report.pass ? "QA PASS" : "QA FAIL"}: ${summary.passed}/${summary.screenshots} captures pass`)
  console.log(JSON.stringify({ ...summary, failed: summary.failed.slice(0, 20) }, null, 2))
  console.log(`Report: ${path.join(out, "report.json")}`)
  return report.pass
}

export async function qa(args: ParsedArgs): Promise<number> {
  if (args.has("all") && args.has("review")) throw new UsageError("Pass --review <slug> or --all, not both.")
  const screen = args.get("viewport")
  if (screen !== undefined && screen !== "desktop" && screen !== "mobile") throw new UsageError(`--viewport is desktop or mobile, not "${screen}".`)
  const viewports = VIEWPORTS.filter(({ mobile }) => screen === undefined || mobile === (screen === "mobile"))
  const dir = reviewsDir(args)
  const only = args.get("review")
  requirePackets(dir, only)
  const out = path.resolve(args.get("out") ?? DEFAULT_QA_OUT)
  await mkdir(out, { recursive: true })
  // Chrome outlives a killed parent, so an interrupted run closes it in whichever phase the signal lands. The first signal's
  // exit code is the abort reason.
  const cancel = new AbortController()
  const interrupted = new Promise<void>((resolve) => cancel.signal.addEventListener("abort", () => resolve()))
  const onSigint = () => cancel.abort(130)
  const onSigterm = () => cancel.abort(143)
  process.on("SIGINT", onSigint)
  process.on("SIGTERM", onSigterm)
  let pass: boolean | void = false
  try {
    const session = await openSession(dir, only, cancel.signal)
    try {
      pass = await Promise.race([runLoop(session, out, viewports), interrupted])
    } finally {
      await session.close()
    }
  } catch (error) {
    // Startup and captures fail in many ways once the signal has reached Chrome; the interrupt is the cause.
    if (!cancel.signal.aborted) throw error
  } finally {
    // A cut-off capture can still be waiting on a page. Exit with both handlers installed so a repeat
    // signal during Node's shutdown cannot replace the first signal's exit code.
    if (cancel.signal.aborted) process.exit(cancel.signal.reason)
    process.off("SIGINT", onSigint)
    process.off("SIGTERM", onSigterm)
  }
  return pass ? 0 : 1
}
