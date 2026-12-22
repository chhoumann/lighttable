import assert from "node:assert/strict"
import { writeFileSync } from "node:fs"
import { homedir } from "node:os"
import path from "node:path"
import { test } from "node:test"
import { waitFor, type Tab } from "../../src/cli/cdp.ts"
import { parseRepoMap } from "../../src/schema/map.ts"
import { lighttable, ROOT, tempDir, writeRepo } from "../helpers.ts"
import { freePort, inChrome, overflow, serve, stop, VIEWPORTS, withChrome } from "./map-browser.ts"

/*
  lighttable map --enrich as a user runs it: this repo's own enrichment
  file through --json, and a small app's map built with --out, served with
  lighttable preview and driven in Google Chrome on desktop and phone sizes
  in both themes. The app's folders hold a runtime cycle (app and store call
  each other through app/audit.ts) and a shared log module. Its concepts move
  audit.ts in with the store, which dissolves the cycle, and the log module
  folds into the Foundation Bar. Every count below is worked out by hand from
  the imports.
*/

const APP = {
  "package.json": JSON.stringify({ name: "acme-app", private: true, bin: { acme: "./src/cli/main.ts" } }),
  "src/cli/main.ts": 'import { run } from "../app/run"\nimport { log } from "../util/log"\nexport const main = () => log(run(1))\n',
  "src/app/run.ts": 'import { open } from "../store/db"\nimport type { Config } from "../types/config"\nimport { log } from "../util/log"\nexport const run = (n: number, config?: Config) => log(open(n + (config ? 1 : 0)))\n',
  "src/app/view.ts": 'import { open } from "../store/db"\nexport const view = () => open(0)\n',
  "src/app/audit.ts": 'import type { Db } from "../store/types"\nexport const audit = (n: number, _db?: Db) => n\n',
  "src/store/db.ts": 'import { audit } from "../app/audit"\nimport { log } from "../util/log"\nexport const open = (n: number) => log(audit(n))\n',
  "src/store/types.ts": 'import type { Config } from "../types/config"\nexport interface Db {\n  config?: Config\n}\n',
  "src/types/config.ts": 'import type { Db } from "../store/types"\nexport interface Config {\n  db?: Db\n}\n',
  "src/util/log.ts": "export const log = <T>(value: T) => value\n",
  "src/legacy/old.ts": "export const old = 1\n",
}

const CONCEPTS = [
  { id: "entry", label: "Entry", summary: "Where a run starts.", files: ["src/cli/**"] },
  { id: "flow", label: "Flow", group: "Core", summary: "What a run does.", files: ["src/app/run.ts", "src/app/view.ts"] },
  {
    id: "storage",
    label: "Storage",
    group: "Core",
    summary: "Where a run keeps its numbers.",
    owns: "Opening the store and auditing what goes in.",
    invariants: ["Every open is audited."],
    keyTypes: ["open", "audit"],
    files: ["src/store/db.ts", "src/app/audit.ts"],
  },
  { id: "model", label: "Model", summary: "The shapes the store and a run share.", files: ["src/store/types.ts"], modules: ["src/types"] },
  { id: "shared", label: "Shared", summary: "Logging.", files: ["src/util/**"] },
  { id: "legacy", label: "Legacy", summary: "Code nothing calls.", files: ["src/legacy/**"] },
]

const ENRICHMENT = {
  schemaVersion: 1,
  concepts: CONCEPTS,
  edges: [{ source: "flow", target: "storage", why: "A run opens the store.", dataFlow: "the run number" }],
  flows: [
    {
      id: "a-run",
      title: "A run, in order",
      steps: [
        { nodeId: "entry", label: "The CLI starts a run." },
        { nodeId: "flow", label: "run opens the store.", data: "the run number" },
        { nodeId: "storage", label: "open audits the number." },
        { nodeId: "shared", label: "The store logs what it opened.", data: "the audited number" },
      ],
    },
  ],
}

const id = (source: string, target: string) => JSON.stringify([source, target])

/** `enrichment` written to a file outside the repo, as an agent would leave it. */
function enrichmentFile(enrichment: unknown): string {
  const file = path.join(tempDir("enrich"), "acme-enrich.json")
  writeFileSync(file, JSON.stringify(enrichment, null, 2))
  return file
}

const kpis = (page: Tab) => page.evaluate(() => [...document.querySelectorAll(".rm-kpis li")].map((item) => item.textContent))
const nodes = (page: Tab) => page.evaluate(() => [...document.querySelectorAll<HTMLElement>(".am-node")].map((node) => node.dataset.nodeId).sort())
const badges = (page: Tab) =>
  page.evaluate(() => [...document.querySelectorAll<HTMLElement>("[data-trace-node]")].map((item) => `${item.dataset.traceNode} ${[...item.querySelectorAll("[data-trace-step]")].map((badge) => badge.textContent).join(",")}`).sort())

/** Moves the pointer onto the middle of a drawn edge, where a reader would hover it. */
async function hoverEdge(page: Tab, edge: string) {
  const point = await page.evaluate((key: string) => {
    const hit = document.querySelector<SVGPathElement>(`[data-edge-hit='${key}']`)!
    hit.scrollIntoView({ block: "center" })
    const at = hit.getPointAtLength(hit.getTotalLength() / 2)
    const matrix = hit.getScreenCTM()!
    return { x: at.x * matrix.a + matrix.e, y: at.y * matrix.d + matrix.f }
  }, edge)
  await page.send("Input.dispatchMouseEvent", { type: "mouseMoved", x: point.x, y: point.y })
  await waitFor(() => page.evaluate(() => (document.querySelector("[data-edge-tip]") ? true : undefined)), { what: `the tip of ${edge}` })
}

test("lighttable map --enrich on this repo grounds every concept, note and flow, with no unmapped file and no local path", () => {
  const file = path.join(ROOT, "examples", "map", "lighttable-enrich.json")
  const result = lighttable(["map", ROOT, "--json", "--enrich", file])
  assert.equal(result.code, 0, result.stderr)
  const issues: string[] = []
  const map = parseRepoMap(JSON.parse(result.stdout), (issue) => issues.push(issue))
  assert.deepEqual(issues, [])
  const concepts = map!.conceptual!
  assert.equal(concepts.modules.length, 9)
  assert.deepEqual(concepts.unmappedFiles, [])
  assert.equal(concepts.files.length, map!.files.length, "every file the folders map, the concepts map")
  const edges = new Set(concepts.graph.edges.map((edge) => edge.id))
  for (const note of concepts.annotations!.edges) assert.ok(edges.has(note.edge), `${note.edge} is annotated but no import makes it`)
  for (const flow of concepts.annotations!.flows) for (const step of flow.steps) if (step.edge) assert.ok(edges.has(step.edge), `${flow.id} lights ${step.edge}, which no import makes`)
  assert.deepEqual(
    concepts.annotations!.flows.map((flow) => flow.title),
    ["Whole-Repo Map, In Order", "Packet Verify & QA, In Order"],
  )
  for (const local of [ROOT, homedir()]) assert.ok(!result.stdout.includes(local), `the JSON names ${local}`)
})

test("browser e2e: a map built with --enrich opens on its concepts, explains them beside their real files, and walks a flow in place", async () => {
  const repo = writeRepo(APP)
  const file = enrichmentFile(ENRICHMENT)
  await inChrome(
    repo,
    async (page, base) => {
      // Every view of both projections, in every size and theme: no error and nothing wider than the screen.
      for (const viewport of VIEWPORTS) {
        await page.configure(viewport)
        for (const view of ["map", "matrix", "checks"]) {
          await page.load(`${base}#/${view}`)
          for (const projection of ["conceptual", "folders"]) {
            await page.click(`[data-map-view="${projection}"]`)
            assert.equal(await overflow(page), 0, `${viewport.id} ${projection} ${view} scrolls sideways`)
          }
        }
        const problems = page.takeProblems()
        assert.deepEqual([...problems.consoleErrors, ...problems.exceptions, ...problems.failedRequests], [], viewport.id)
      }

      await page.configure(VIEWPORTS[0]!)
      await page.load(`${base}#/map`)
      // Concepts are the first view, with their own counts; the header says the words come from an enrichment file.
      assert.equal(await page.evaluate(() => document.querySelector("[data-repo-map]")?.getAttribute("data-view")), "conceptual")
      assert.equal(await page.evaluate(() => document.querySelector('[data-map-view="conceptual"]')?.hasAttribute("data-checked")), true)
      assert.equal(await page.evaluate(() => document.querySelector("[data-annotated-badge]")?.textContent), "Annotated")
      assert.deepEqual(await kpis(page), ["9 files", "24 lines", "5 concepts + 1 shared", "0 runtime cycles", "depth 4"])
      assert.deepEqual(await nodes(page), ["entry", "flow", "legacy", "model", "storage"])
      assert.deepEqual(await page.evaluate(() => [...document.querySelectorAll<HTMLElement>("[data-foundation-hub]")].map((hub) => hub.dataset.foundationHub)), ["shared"])

      // A concept's inspector holds what the file says about it, then the real files behind it, largest first.
      await page.click('.am-node[data-node-id="storage"]')
      assert.deepEqual(
        await page.evaluate(() => {
          const inspector = document.querySelector("[data-architecture-map] [data-inspector]")!
          return {
            annotated: inspector.querySelector<HTMLElement>("[data-annotated=node]")?.innerText.replace(/\s+/g, " ").trim(),
            files: [...inspector.querySelectorAll<HTMLElement>("[data-node-files] [data-file]")].map((row) => row.innerText.replace(/\s+/g, " ")),
            meta: inspector.querySelector(".lt-meta")?.textContent,
          }
        }),
        {
          annotated: "Annotated Where a run keeps its numbers. Owns Opening the store and auditing what goes in. Invariants Every open is audited. Key types open audit",
          files: ["src/store/db.ts 3", "src/app/audit.ts 2"],
          meta: "2 files5 lines",
        },
      )
      await page.click(".lt-canvas-inspector-close")

      // An annotated edge's tip says why it exists and what crosses it, above the symbols and files the imports prove.
      await hoverEdge(page, id("flow", "storage"))
      assert.deepEqual(
        await page.evaluate(() => {
          const tip = document.querySelector("[data-edge-tip]")!
          return [tip.querySelector("[data-annotated=edge] .rm-edge-why")?.textContent, tip.querySelector(".rm-edge-flow")?.textContent, [...tip.querySelectorAll(".am-tip-symbols li")].map((item) => item.textContent), tip.querySelector(".am-tip-counts")?.textContent]
        }),
        ["A run opens the store.", "Data the run number", ["open"], "1 symbol2 files"],
      )
      await page.send("Input.dispatchMouseEvent", { type: "mouseMoved", x: 4, y: 880 })

      // A flow numbers each step on the node it reaches, lights only the edges it took, and leaves every node where it was.
      const before = await page.evaluate(() => [...document.querySelectorAll<HTMLElement>(".am-node")].map((node) => `${node.dataset.nodeId} ${node.style.left} ${node.style.top}`))
      await page.click('[data-flow="a-run"]')
      assert.deepEqual(await badges(page), ["entry 1"])
      await page.key("ArrowRight", "ArrowRight", 39)
      await page.key("ArrowRight", "ArrowRight", 39)
      assert.deepEqual(await badges(page), ["entry 1", "flow 2", "storage 3"])
      assert.deepEqual(await page.evaluate(() => [...document.querySelectorAll<SVGElement>("path.am-edge[data-traced]")].map((edge) => edge.dataset.edgePath).sort()), [id("entry", "flow"), id("flow", "storage")])
      assert.deepEqual(await page.evaluate(() => [...document.querySelectorAll<HTMLElement>(".am-node[data-faded]")].map((node) => node.dataset.nodeId).sort()), ["legacy", "model"])
      // Beside the map, inside the window: the step's words, and the controls that move it.
      assert.deepEqual(
        await page.evaluate(() => {
          const panel = document.querySelector("[data-trace-player]")!.getBoundingClientRect()
          const canvas = document.querySelector("[data-architecture-map] .lt-canvas")!.getBoundingClientRect()
          const controls = ["[data-step-previous]", "[data-step-next]", "[data-flow-exit]"].map((sel) => document.querySelector(sel)!.getBoundingClientRect())
          return [canvas.right <= panel.left + 1, controls.every((box) => box.top >= 0 && box.bottom <= innerHeight)]
        }),
        [true, true],
      )
      assert.equal(await page.evaluate(() => document.querySelector("[data-flow-caption]")?.textContent), "open audits the number.")
      assert.deepEqual(await page.evaluate(() => [...document.querySelectorAll<HTMLElement>(".am-node")].map((node) => `${node.dataset.nodeId} ${node.style.left} ${node.style.top}`)), before)
      // The last step reaches a hub in the Foundation Bar, which carries its number there.
      await page.click('[data-flow-step="4"]')
      assert.deepEqual(await badges(page), ["entry 1", "flow 2", "shared 4", "storage 3"])
      assert.equal(await page.evaluate(() => document.querySelector('[data-foundation-hub="shared"]')?.hasAttribute("data-trace-active")), true)
      assert.equal(await page.evaluate(() => document.querySelector('[data-trace-exit="shared"]')?.textContent), "4Shared", "the card the walk leaves from says where it went")
      assert.equal(await page.evaluate(() => document.querySelector("[data-flow-caption] .tf-data")?.textContent), "Data the audited number")
      await page.key("Escape", "Escape", 27)
      assert.equal(await page.evaluate(() => Boolean(document.querySelector("[data-trace-player], [data-trace-node]"))), false, "Escape puts the flow away")

      // The matrix shows the same note on the same edge.
      await page.click('[data-map-tab="matrix"]')
      await page.click(`[data-matrix-edge='${id("flow", "storage")}']`)
      assert.equal(await page.evaluate(() => document.querySelector("[data-matrix] [data-inspector] [data-annotated=edge] .rm-edge-why")?.textContent), "A run opens the store.")

      // Folders is one click away and switches every view and count to the folder modules, cycle and all.
      await page.click('[data-map-view="folders"]')
      assert.deepEqual(await kpis(page), ["9 files", "24 lines", "5 modules + 1 shared", "1 runtime cycle + 1 type-only", "depth 3"])
      assert.equal(await page.evaluate(() => document.querySelector("[data-matrix] [data-inspector]")), null, "the switch lets go of the open edge")
      assert.deepEqual(await page.evaluate(() => [...document.querySelectorAll(".dsm-table tbody .dsm-name")].map((name) => name.textContent).sort()), ["src/app", "src/cli", "src/legacy", "src/store", "src/types", "src/util"])
      await page.click('[data-map-tab="map"]')
      assert.deepEqual(await nodes(page), ["src/app", "src/cli", "src/legacy", "src/store", "src/types"])
      assert.equal(await page.evaluate(() => document.querySelector("[data-trace-flows]")), null, "the folders have no flows")
      await page.click('[data-map-tab="checks"]')
      assert.equal(await page.evaluate(() => document.querySelector('[data-check-section="unmapped"]')), null, "the folders map every file")
      await page.click('[data-map-view="conceptual"]')
      assert.equal(await page.evaluate(() => document.querySelector('[data-check-section="unmapped"] .ck-count')?.textContent), "All 9 files mapped")

      // On a phone a running flow sticks under the top bar, and each step's node scrolls into view under it.
      for (const scheme of ["light", "dark"] as const) {
        await page.configure({ ...VIEWPORTS[2]!, scheme })
        await page.load(`${base}#/map`)
        await page.click("[data-map-menu]")
        await page.click('[data-flow="a-run"]')
        assert.equal(await page.evaluate(() => document.querySelector("[data-flow-caption]")?.textContent), "Step 1 of 4EntryThe CLI starts a run.")
        await page.click("[data-step-next]")
        await page.click("[data-step-next]")
        await waitFor(
          () =>
            page.evaluate(() => {
              const player = document.querySelector("[data-trace-player]")!.getBoundingClientRect()
              const node = document.querySelector('.am-node[data-node-id="storage"]')!.getBoundingClientRect()
              return node.top >= player.bottom && node.bottom <= innerHeight ? true : undefined
            }),
          { what: `${scheme}: step 3's node in view under the flow's controls` },
        )
        assert.equal(await overflow(page), 0, `${scheme}: a running flow scrolls sideways`)
        assert.equal(await page.evaluate(() => [...document.querySelectorAll("[data-trace-player] button")].every((button) => button.getBoundingClientRect().right <= innerWidth)), true, `${scheme}: a flow control sits off screen`)
      }
    },
    {
      flags: ["--enrich", file],
      local: [file, path.dirname(file)],
      check: (stdout) => {
        assert.match(stdout, /^Grounded 6 concepts in the imports: all 9 files mapped, 7 edges, 0 runtime cycles\.$/m)
        assert.match(stdout, /^Annotated 1 edge and 1 flow\.$/m)
      },
    },
  )
})

test("browser e2e: files no concept claims show in the header and in Checks, with their paths and lines", async () => {
  const file = enrichmentFile({ ...ENRICHMENT, concepts: CONCEPTS.filter((concept) => concept.id !== "legacy") })
  await inChrome(
    writeRepo(APP),
    async (page, base) => {
      await page.configure(VIEWPORTS[0]!)
      await page.load(`${base}#/map`)
      assert.equal(await page.evaluate(() => document.querySelector('[data-kpi="files"]')?.textContent), "8 files + 1 unmapped")
      await page.click("[data-unmapped-link]")
      assert.equal(await page.evaluate(() => location.hash), "#/checks")
      assert.deepEqual(
        await page.evaluate(() => {
          const section = document.querySelector('[data-check-section="unmapped"]')!
          return [section.getAttribute("data-state"), section.querySelector(".ck-count")?.textContent, [...section.querySelectorAll<HTMLElement>("[data-unmapped-file]")].map((row) => row.innerText.replace(/\s+/g, " "))]
        }),
        ["finding", "1 found", ["src/legacy/old.ts 1 line src/legacy"]],
      )
      await page.configure(VIEWPORTS[2]!)
      await page.load(`${base}#/checks`)
      assert.equal(await overflow(page), 0, "the unmapped list scrolls sideways on a phone")
    },
    { flags: ["--enrich", file], local: [file], check: (stdout) => assert.match(stdout, /^Grounded 5 concepts in the imports: 1 file unmapped, /m) },
  )
})

/** A walk that comes back to the Foundation Bar's log hub five times, longer than a phone's strip of steps. */
const LONG_FLOW = {
  id: "a-long-run",
  title: "A long run",
  steps: ["entry", "shared", "flow", "shared", "storage", "shared", "entry", "flow", "storage", "shared", "entry", "shared", "flow", "storage"].map((nodeId, i) => ({ nodeId, label: `Step ${i + 1}.` })),
}

test("browser e2e: a jump to the map ends a running flow, the keyboard's node is never faded or hidden, and a long walk keeps its steps in sight", async () => {
  const file = enrichmentFile({ ...ENRICHMENT, flows: [...ENRICHMENT.flows, LONG_FLOW] })
  await inChrome(
    writeRepo(APP),
    async (page, base) => {
      const running = () => page.evaluate(() => Boolean(document.querySelector("[data-trace-player], [data-trace-node]")))
      await page.configure(VIEWPORTS[0]!)
      await page.load(`${base}#/map`)
      // Highlight on Map from Checks shows the chain it asked for, not the flow left running.
      await page.click('[data-flow="a-run"]')
      assert.deepEqual(await badges(page), ["entry 1"])
      await page.click('[data-map-tab="checks"]')
      await page.click('[data-check-section="chain"] [data-jump="map"]')
      assert.equal(await page.evaluate(() => location.hash), "#/map")
      assert.equal(await running(), false, "the flow outlived the jump")
      assert.deepEqual(await page.evaluate(() => [...document.querySelectorAll<HTMLElement>(".am-node[data-faded]")].map((node) => node.dataset.nodeId)), [])
      assert.deepEqual(await page.evaluate(() => [...document.querySelectorAll<HTMLElement>(".am-node[data-dimmed]")].map((node) => node.dataset.nodeId).sort()), ["legacy", "model"])
      // Show on Map from the matrix too.
      await page.click('[data-flow="a-run"]')
      await page.click('[data-map-tab="matrix"]')
      await page.click(`[data-matrix-edge='${id("flow", "storage")}']`)
      await page.click("[data-show-on-map]")
      assert.equal(await running(), false, "the flow outlived Show on Map")
      assert.equal(await page.evaluate(() => Boolean(document.querySelector('[data-architecture-map] [data-inspector] [data-inspector-kind="edge"]'))), true)

      // Short enough that the page can scroll the second node under the controls.
      await page.configure({ ...VIEWPORTS[2]!, height: 600 })
      await page.load(`${base}#/map`)
      await page.click("[data-map-menu]")
      await page.click('[data-flow="a-run"]')
      // flow sits faded under the flow's stuck controls; the keyboard reaching it brings it out whole.
      const behind = await page.evaluate(async () => {
        // The flow's first step scrolls smoothly into view; wait for the page to stop before placing it.
        for (let last = -1; last !== scrollY; ) {
          last = scrollY
          await new Promise((resolve) => setTimeout(resolve, 120))
        }
        const node = () => document.querySelector('.am-node[data-node-id="flow"]')!.getBoundingClientRect()
        window.scrollTo({ top: scrollY + node().top - 160, behavior: "instant" })
        return { node: node().top, player: document.querySelector("[data-trace-player]")!.getBoundingClientRect().bottom }
      })
      assert.ok(behind.node < behind.player, `flow is not under the flow's controls: ${JSON.stringify(behind)}`)
      await page.key("Shift", "ShiftLeft", 16)
      await page.evaluate(() => document.querySelector<HTMLElement>('.am-node[data-node-id="flow"]')!.focus())
      await waitFor(
        () =>
          page.evaluate(() => {
            const node = document.querySelector<HTMLElement>('.am-node[data-node-id="flow"]')!
            const box = node.getBoundingClientRect()
            const player = document.querySelector("[data-trace-player]")!.getBoundingClientRect()
            return node.matches(":focus-visible") && getComputedStyle(node).opacity === "1" && box.top >= player.bottom && box.bottom <= innerHeight ? true : undefined
          }),
        { what: "the focused node whole and clear of the flow's controls" },
      )

      // A walk longer than the strip starts at its first step and keeps the active one in sight.
      await page.click("[data-map-menu]")
      await page.click('[data-flow="a-long-run"]')
      const inStrip = (step: number) =>
        page.evaluate((n: number) => {
          const strip = document.querySelector("[data-trace-player] .tf-steps")!.getBoundingClientRect()
          const button = document.querySelector(`[data-flow-step="${n}"]`)!.getBoundingClientRect()
          return button.left >= strip.left - 0.5 && button.right <= strip.right + 0.5
        }, step)
      assert.equal(await inStrip(1), true, "the first step is cut off at the strip's start")
      for (let i = 1; i < LONG_FLOW.steps.length; i++) await page.key("ArrowRight", "ArrowRight", 39)
      assert.equal(await page.evaluate(() => document.querySelector("[data-trace-player] [aria-current]")?.getAttribute("data-flow-step")), "14")
      assert.equal(await inStrip(14), true, "the active step is off the strip")
      // The log hub's five visits fold to the latest two and a count, and its name keeps its room.
      assert.deepEqual(await page.evaluate(() => [...document.querySelectorAll('[data-trace-node="shared"] .am-trace-badge')].map((badge) => badge.textContent)), ["+3", "10", "12"])
      assert.ok((await page.evaluate(() => document.querySelector('[data-foundation-hub="shared"] .am-hub-label')!.getBoundingClientRect().width)) > 40, "the hub's name is crushed")
      assert.equal(await overflow(page), 0)

      // Where the strip sits between the buttons, a walk that outgrows it starts at its first step rather than centring past both ends.
      await page.configure({ id: "narrow-desktop", width: 720, height: 900, mobile: false, scheme: "light" })
      await page.load(`${base}#/map`)
      await page.click("[data-map-menu]")
      await page.click('[data-flow="a-long-run"]')
      assert.equal(await page.evaluate(() => { const strip = document.querySelector("[data-trace-player] .tf-steps")!; return strip.scrollWidth > strip.clientWidth }), true, "the long walk fits its strip at 720px")
      assert.equal(await inStrip(1), true, "the first step is cut off where the strip centres")
    },
    { flags: ["--enrich", file], local: [file] },
  )
})

test("browser e2e: a map whose only concept folds into the Foundation Bar draws no canvas, and an empty concepts list draws no switch", async () => {
  const repo = writeRepo(APP)
  const folded = enrichmentFile({ schemaVersion: 1, concepts: [{ id: "all", label: "All", summary: "Everything in one hub.", files: ["src/**"], foundation: true }] })
  await inChrome(
    repo,
    async (page, base) => {
      for (const viewport of [VIEWPORTS[0]!, VIEWPORTS[2]!]) {
        await page.configure(viewport)
        for (const view of ["map", "matrix", "checks"]) {
          await page.load(`${base}#/${view}`)
          assert.equal(await overflow(page), 0, `${viewport.id} ${view} scrolls sideways`)
        }
      }
      await page.configure(VIEWPORTS[0]!)
      await page.load(`${base}#/map`)
      assert.deepEqual(await kpis(page), ["9 files", "24 lines", "0 concepts + 1 shared", "0 runtime cycles", "depth 1"])
      assert.equal(await page.evaluate(() => Boolean(document.querySelector("[data-architecture-map] .am-canvas"))), false, "an empty canvas draws")
      assert.equal(await page.evaluate(() => document.body.innerHTML.includes("Infinity")), false, "something measured Infinity")
      await page.click('[data-foundation-hub="all"]')
      assert.deepEqual(
        await page.evaluate(() => {
          const inspector = document.querySelector("[data-architecture-map] [data-inspector]")!
          return [inspector.querySelectorAll("[data-node-files] [data-file]").length, inspector.getBoundingClientRect().right <= innerWidth]
        }),
        [8, true],
      )
    },
    { flags: ["--enrich", folded], local: [folded] },
  )
  const empty = enrichmentFile({ schemaVersion: 1, concepts: [], edges: [{ source: "src/cli", target: "src/app", why: "The CLI starts a run." }] })
  await inChrome(
    repo,
    async (page, base) => {
      await page.configure(VIEWPORTS[0]!)
      await page.load(`${base}#/map`)
      assert.equal(await page.evaluate(() => document.querySelector("[data-repo-map]")?.getAttribute("data-view")), "folders")
      assert.equal(await page.evaluate(() => Boolean(document.querySelector("[data-map-view]"))), false, "an empty concepts list draws a switch")
      assert.equal(await page.evaluate(() => document.querySelector("[data-annotated-badge]")?.textContent), "Annotated")
    },
    { flags: ["--enrich", empty], local: [empty] },
  )
})

test("lighttable map --enrich serves live and reloads when the file changes, and shows a file that stops holding up without stopping", async () => {
  const repo = writeRepo(APP)
  const file = enrichmentFile(ENRICHMENT)
  const port = await freePort()
  const server = await serve(["map", repo, "--enrich", file], port)
  try {
    await withChrome(async (page) => {
      await page.configure(VIEWPORTS[0]!)
      await page.load(`http://localhost:${port}/`)
      const label = () => page.evaluate(() => document.querySelector('.am-node[data-node-id="storage"] .am-node-label')?.textContent ?? null)
      assert.equal(await label(), "Storage")
      writeFileSync(file, JSON.stringify({ ...ENRICHMENT, concepts: CONCEPTS.map((concept) => (concept.id === "storage" ? { ...concept, label: "Store" } : concept)) }))
      await waitFor(async () => ((await label()) === "Store" ? true : undefined), { what: "the page to reload with the new label", timeout: 20000 })
      writeFileSync(file, JSON.stringify({ ...ENRICHMENT, edges: [{ source: "storage", target: "flow", why: "A phantom arrow." }] }))
      const overlay = () => page.evaluate(() => document.querySelector("vite-error-overlay")?.shadowRoot?.querySelector(".message")?.textContent ?? undefined)
      const message = await waitFor(overlay, { what: "the error overlay", timeout: 20000 })
      assert.match(message!, /does not hold up against the code:\n {2}- edges\[0\]: nothing in "storage" imports "flow" in the conceptual view, so there is no edge to annotate; "flow" imports "storage", the other way/)
      assert.equal(server.child.exitCode, null, "the server stays up")
      writeFileSync(file, JSON.stringify(ENRICHMENT))
      await waitFor(async () => ((await label()) === "Storage" ? true : undefined), { what: "the page to come back once the file holds up", timeout: 20000 })
    })
  } finally {
    await stop(server.child)
  }
  assert.match(server.log(), /^Grounded 6 concepts in the imports: all 9 files mapped, /m)
})
