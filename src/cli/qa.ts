import type { ChildProcess } from "node:child_process"
import { existsSync } from "node:fs"
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises"
import { createServer } from "node:net"
import { availableParallelism, tmpdir } from "node:os"
import path from "node:path"
import { build, preview, type PreviewServer } from "vite"
import type { QaPage } from "./qa-page"
import type { QaManifest } from "../app/qa"
import { chromePath, startChrome } from "./chrome"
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
  holds, which findings, change maps and journeys each has, and each
  packet's own qaStates.
*/

const VIEWPORTS: Viewport[] = [
  { id: "desktop-light", width: 1440, height: 900, mobile: false, scheme: "light" },
  { id: "desktop-dark", width: 1440, height: 900, mobile: false, scheme: "dark" },
  { id: "mobile-light", width: 390, height: 844, mobile: true, scheme: "light" },
  { id: "mobile-dark", width: 390, height: 844, mobile: true, scheme: "dark" },
]

/** Row tops are fractional CSS pixels; half a pixel is below what a 2x capture can show moving. */
const SHIFT_TOLERANCE = 0.5

/** scripts/build.ts embeds the browser bundle in the CLI. */
declare const __QA_PAGE__: string

export const DEFAULT_QA_OUT = path.join(tmpdir(), "lighttable-qa")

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
      await tab.click('.am-node:is([data-status="modified"], [data-status="added"])')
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
      return state.expect ? flags({ expected: await tab.evaluate((sel: string) => Boolean(document.querySelector(sel)), state.expect) }) : { problems: [] }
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
    browser = startChrome(profile, chrome)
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
}

/** Read the desktop rail once, before the phone layouts fold it into a drawer. */
async function plan(tab: Tab, base: string) {
  await tab.load(base)
  const manifest = await tab.evaluate(() => (window as unknown as { lighttable?: Manifest }).lighttable ?? null)
  if (!manifest) throw new Error("The app published no window.lighttable manifest.")
  const visits: Visit[] = []
  if (!manifest.standalone) visits.push({ review: null, hash: "#/", name: "hub" })
  for (const review of manifest.reviews) {
    const brief = hashFor(review, "")
    await tab.load(base + brief)
    const links = await tab.evaluate(() => [...document.querySelectorAll("a.lt-nav-link")].map((link) => link.getAttribute("href") ?? ""))
    for (const hash of links.length ? links : [brief]) {
      const id = hash.replace(/^#\/?/, "").replace(/^r\/[^/]+\/?/, "").replace(/\//g, "-") || "brief"
      visits.push({ review: review.id, hash, name: `${review.id}--${id}` })
    }
    for (const interaction of interactionsFor(review, manifest)) {
      visits.push({ review: review.id, hash: hashFor(review, interaction.route), name: `${review.id}--state-${interaction.id}`, interaction })
    }
  }
  return { standalone: manifest.standalone, reviews: manifest.reviews.map((review) => review.id), visits }
}

async function runViewport(session: Session, out: string, visits: Visit[], viewport: Viewport) {
  const { cdp, base } = session
  return cdp.withBrowserContext((context) => withTab(cdp, context, viewport, async (tab) => {
    const touched = new Set<string>()
    const captures: Capture[] = []
    for (const { review, hash, name, interaction } of visits) {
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
      const shot = await tab.screenshot(screenshot, { fullPage: !interaction || Boolean(interaction.fullPage) })
      const after = await tab.evaluate(() => window.__ltqa.checkContrast())
      const contrast = result?.contrast ? mergeContrast([after, result.contrast]) : after
      const page = interaction ? undefined : await tab.evaluate((v: Viewport) => window.__ltqa.checkPage(v), viewport)
      const { hasCanvas, problems: common, ...checks } = await tab.evaluate((v: Viewport) => window.__ltqa.checkCommon(v), viewport)
      const diagnostics = tab.takeProblems()
      let touch: Capture["touch"]
      if (hasCanvas && !touched.has(url)) {
        touched.add(url)
        // Chrome 158 sometimes dropped touch input after a previous navigation.
        // Keep the viewport's storage, but give each gesture test a fresh target.
        touch = await withTab(cdp, context, viewport, async (fresh) => {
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
      captures.push({
        config: viewport.id, review, screenshot, contrast, diagnostics, ...checks, touch,
        ...(interaction ? { id: interaction.id, result, error } : { route: hash, truncated: shot.truncated, ...page }),
        problems, pass: problems.length === 0,
      })
    }
    return captures
  }))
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

async function runLoop(session: Session, out: string): Promise<boolean> {
  const startedAt = new Date().toISOString()
  const { base, cdp, chrome } = session
  const { standalone, reviews, visits } = await cdp.withBrowserContext((context) => withTab(cdp, context, VIEWPORTS[0]!, (tab) => plan(tab, base)))
  const pages: Capture[] = []
  const interactions: Capture[] = []
  // Each viewport needs a renderer plus compositor/PNG work. On two-vCPU CI
  // and hosts with at most two such pairs, overlap two while Chrome waits for
  // input and paint. Larger hosts can run the entire viewport matrix at once.
  const concurrency = process.env.CI || availableParallelism() <= 4 ? 2 : VIEWPORTS.length
  for (let i = 0; i < VIEWPORTS.length; i += concurrency) {
    const batch = VIEWPORTS.slice(i, i + concurrency)
    // Let every context finish disposal before session teardown, even on failure.
    const results = await Promise.allSettled(batch.map((viewport) => runViewport(session, out, visits, viewport)))
    for (const result of results) {
      if (result.status === "rejected") throw result.reason
      for (const capture of result.value) {
        if (capture.id === undefined) pages.push(capture)
        else interactions.push(capture)
        logCapture(capture)
      }
    }
  }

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
  }
  const report = { startedAt, base, out, chrome, standalone, reviews, pages, interactions, summary, pass: summary.failed.length === 0 }
  await writeFile(path.join(out, "report.json"), JSON.stringify(report, null, 2))
  console.log(`\n${report.pass ? "QA PASS" : "QA FAIL"}: ${summary.passed}/${summary.screenshots} captures pass`)
  console.log(JSON.stringify({ ...summary, failed: summary.failed.slice(0, 20) }, null, 2))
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
