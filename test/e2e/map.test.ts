import assert from "node:assert/strict"
import { readdirSync, writeFileSync } from "node:fs"
import { homedir } from "node:os"
import { test } from "node:test"
import { waitFor, type Tab } from "../../src/cli/cdp.ts"
import { parseRepoMap } from "../../src/schema/map.ts"
import { lighttable, ROOT, run, writeRepo } from "../helpers.ts"
import { freePort, inChrome, overflow, serve, stop, VIEWPORTS } from "./map-browser.ts"

/*
  lighttable map as a user runs it: --json on this repo, --out built and
  served with lighttable preview, the live server, and the built map in
  Google Chrome on desktop and phone sizes in both themes. The fixture is a
  small CLI with every structure the checks report: a runtime cycle between
  app and store, a type-only cycle through types, a shared util module in the
  Foundation Bar, an implied reference, an orphan and a pass-through module.
*/

const FIXTURE = {
  "package.json": JSON.stringify({ name: "acme-tool", private: true, bin: { acme: "./src/cli/main.ts" } }),
  "src/cli/main.ts": 'import { run } from "../app/run"\nimport { open } from "../store/db"\nimport { load } from "../plugins/load"\nimport { fmt } from "../format/fmt"\nimport { report } from "../report/report"\nimport { log } from "../util/log"\nexport function main() {\n  log(fmt(run(open(), load())), report)\n}\n',
  "src/app/run.ts": 'import { open, type Db } from "../store/db"\nimport type { Config } from "../types/config"\nimport { log } from "../util/log"\nexport function run(db: Db, config?: Config) {\n  log("run")\n  return open() === db ? config : undefined\n}\n',
  "src/app/view.ts": 'import { open } from "../store/db"\nexport const view = () => open()\n',
  "src/app/notify.ts": "export const notify = (message: string) => message\n",
  "src/store/db.ts": 'import { notify } from "../app/notify"\nimport type { Config } from "../types/config"\nimport { log } from "../util/log"\nexport interface Db {\n  config?: Config\n}\nexport function open(): Db {\n  log(notify("open"))\n  return {}\n}\n',
  "src/types/config.ts": 'import type { Db } from "../store/db"\nexport interface Config {\n  db?: Db\n}\n',
  "src/util/log.ts": "export function log(...args: unknown[]) {\n  return args.length\n}\n",
  "src/plugins/load.ts": 'import { fmt } from "../format/fmt"\nexport function load() {\n  return fmt(undefined)\n}\n',
  "src/format/fmt.ts": 'import type { Report } from "../report/report"\nexport const fmt = (value: unknown): Report => String(value)\n',
  "src/report/report.ts": "export type Report = string\nexport const report: Report = \"done\"\n",
  "src/legacy/old.ts": "export const old = 1\n",
}

const state = (dir: string) => [run("git", ["-C", dir, "--no-optional-locks", "status", "--porcelain"]).stdout, run("git", ["-C", dir, "rev-parse", "HEAD"]).stdout]

test("lighttable map --json prints this repo's map with no local path in it", () => {
  const before = state(ROOT)
  const result = lighttable(["map", ROOT, "--json"])
  assert.equal(result.code, 0, result.stderr)
  assert.equal(result.stderr, "", "--json writes nothing but the JSON")
  const issues: string[] = []
  const map = parseRepoMap(JSON.parse(result.stdout), (issue) => issues.push(issue))
  assert.deepEqual(issues, [])
  assert.ok(map && map.files.some((file) => file.path === "src/map/analyze.ts"), "the map reads its own analyzer")
  assert.ok(map.files.every((file) => !file.path.includes("test/") && !file.path.endsWith(".d.ts")))
  for (const local of [ROOT, homedir()]) assert.ok(!result.stdout.includes(local), `the JSON names ${local}`)
  assert.deepEqual(state(ROOT), before, "mapping a repo leaves its status and HEAD as they were")
})

test("lighttable map serves live with Agentation and writes nothing into the repo", async () => {
  const repo = writeRepo(FIXTURE)
  const before = state(repo)
  const port = await freePort()
  const server = await serve(["map", repo], port)
  try {
    const html = await (await fetch(`http://localhost:${port}/`)).text()
    assert.match(html, /<title>lighttable map<\/title>/)
    assert.match(html, /<script type="module" src="\.\/dev-annotations\.js"><\/script>/, "the live map mounts Agentation")
    assert.match(server.log(), /Mapped [^:]+: 11 files, \d+ lines, 9 modules, 1 runtime cycle in \d+ ms\./)
  } finally {
    await stop(server.child)
  }
  assert.deepEqual(state(repo), before)
  assert.deepEqual(readdirSync(repo).sort(), [".git", "package.json", "src"])
})

const PHONE = VIEWPORTS[2]!

/** A matrix cell by the module edge it shows: its id is the JSON pair of its ends. */
const cell = (source: string, target: string) => `[data-matrix-edge='${JSON.stringify([source, target])}']`

const dimmed = (page: Tab) => page.evaluate(() => [...document.querySelectorAll<HTMLElement>(".am-node[data-dimmed]")].map((node) => node.dataset.nodeId).sort())

/** The muted names of a filtered matrix: each sticky header's opacity and background alpha, and every muted text's contrast against what is under it. */
const mutedMatrix = (page: Tab) =>
  page.evaluate(() => {
    // The palette is OKLCH, which computed styles keep; a canvas pixel gives any color its sRGB bytes.
    const canvas = document.createElement("canvas").getContext("2d", { willReadFrequently: true })!
    const rgba = (color: string) => {
      canvas.clearRect(0, 0, 1, 1)
      canvas.fillStyle = color
      canvas.fillRect(0, 0, 1, 1)
      const [r, g, b, a] = canvas.getImageData(0, 0, 1, 1).data
      return [r!, g!, b!, a! / 255]
    }
    const luminance = ([r, g, b]: number[]) => {
      const channel = (value: number) => ((value /= 255) <= 0.03928 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4)
      return 0.2126 * channel(r!) + 0.7152 * channel(g!) + 0.0722 * channel(b!)
    }
    const ratio = (fg: string, bg: string) => {
      const [a, b] = [luminance(rgba(fg)), luminance(rgba(bg))].sort((x, y) => y - x) as [number, number]
      return (a + 0.05) / (b + 0.05)
    }
    const headers = [...document.querySelectorAll<HTMLElement>(".dsm-table th[data-dimmed]")]
    const frame = getComputedStyle(document.querySelector(".dsm-scroll")!).backgroundColor
    const refs = [...document.querySelectorAll<HTMLElement>(".dsm-cell[data-dimmed] .dsm-ref")]
    return {
      headers: headers.length,
      opaque: headers.every((th) => getComputedStyle(th).opacity === "1" && (rgba(getComputedStyle(th).backgroundColor)[3] ?? 1) === 1),
      cells: refs.length,
      opaqueCells: refs.every((ref) => getComputedStyle(ref.parentElement!).opacity === "1"),
      worst: Math.min(
        ...headers.map((th) => ratio(getComputedStyle(th.querySelector(".dsm-name") ?? th).color, getComputedStyle(th).backgroundColor)),
        ...refs.map((ref) => ratio(getComputedStyle(ref).color, frame)),
      ),
    }
  })

test("browser e2e: the built map has no Agentation or local path, and its three views work together", async () => {
  await inChrome(
    writeRepo(FIXTURE),
    async (page, base) => {
      const text = (selector: string) => page.evaluate((sel: string) => document.querySelector(sel)?.textContent?.replace(/\s+/g, " ").trim() ?? null, selector)

      // Every view, in every size and theme: no error and nothing wider than the screen.
      for (const viewport of VIEWPORTS) {
        await page.configure(viewport)
        for (const view of ["map", "matrix", "checks"]) {
          await page.load(`${base}#/${view}`)
          assert.equal(await overflow(page), 0, `${viewport.id} ${view} scrolls sideways`)
          const problems = page.takeProblems()
          assert.deepEqual([...problems.consoleErrors, ...problems.exceptions, ...problems.failedRequests], [], `${viewport.id} ${view}`)
        }
      }

      await page.configure(VIEWPORTS[0]!)
      await page.load(`${base}#/map`)
      // The header counts what the checks prove.
      assert.deepEqual(await page.evaluate(() => [...document.querySelectorAll(".rm-kpis li")].map((item) => item.textContent)), ["11 files", "45 lines", "8 modules + 1 shared", "1 runtime cycle + 1 type-only", "depth 3"])
      assert.deepEqual(await page.evaluate(() => [...document.querySelectorAll<HTMLElement>("[data-foundation-hub]")].map((hub) => hub.dataset.foundationHub)), ["src/util"])
      assert.equal(await page.evaluate(() => document.querySelector("[data-mode-option]")), null, "a snapshot has no Before and After switch")
      // cli's only runtime route to report is its own import: format reaches report through types alone, so the import stays drawn.
      assert.deepEqual(
        await page.evaluate(() => [...document.querySelectorAll<SVGElement>('path.am-edge[data-route-ends="src/cli src/report"], path.am-edge[data-route-ends="src/format src/report"]')].map((edge) => `${edge.dataset.routeEnds} ${edge.hasAttribute("data-implied") ? "implied" : "drawn"} ${edge.hasAttribute("data-type-only") ? "type" : "runtime"}`).sort()),
        ["src/cli src/report drawn runtime", "src/format src/report drawn type"],
      )
      assert.equal(await text("[data-implied-toggle]"), "Implied refs1")
      // The implied reference has a place kept for it: showing it moves nothing already drawn.
      const drawn = () => page.evaluate(() => [...document.querySelectorAll("path.am-edge:not([data-implied])")].map((path) => path.getAttribute("d")))
      const before = await drawn()
      await page.click("[data-implied-toggle]")
      assert.deepEqual([await drawn(), await page.evaluate(() => document.querySelectorAll("path.am-edge[data-implied]").length)], [before, 1])
      await page.click("[data-implied-toggle]")
      assert.equal(await page.evaluate(() => document.querySelectorAll("path.am-edge[data-type-only]").length > 0), true, "type-only references draw in their own dash")
      assert.deepEqual(await page.evaluate(() => [...document.querySelectorAll("[data-check-strip] [data-check]")].map((item) => item.textContent)), ["11 of 15 refs drawn"])

      // A group in the rail lights its modules; a click keeps them lit and Escape lets go.
      await page.hover('[data-group="src/app"]')
      const rest = ["src/cli", "src/format", "src/legacy", "src/plugins", "src/report", "src/store", "src/types"]
      assert.deepEqual(await dimmed(page), rest)
      assert.deepEqual(await page.evaluate(() => { const group = document.querySelector('[data-group="src/app"]')!; return [group.textContent, group.getAttribute("aria-label")] }), ["src/app22%", "src/app, 10 lines, 22%"])
      await page.click('[data-group="src/app"]')
      await page.send("Input.dispatchMouseEvent", { type: "mouseMoved", x: 4, y: 880 })
      assert.equal(await page.evaluate(() => document.querySelector('[data-group="src/app"]')?.getAttribute("aria-pressed")), "true")
      assert.deepEqual(await dimmed(page), rest, "the click keeps the group lit after the pointer leaves")
      await page.key("Escape", "Escape", 27)
      assert.deepEqual(await dimmed(page), [])
      // A selection outranks a filter on the map, so locking a filter lets go of the selection and the map lights the group, as the matrix does.
      await page.click('.am-node[data-node-id="src/store"]')
      // The inspector opens beside the map, which gives up the width: every module still shows whole.
      assert.deepEqual(
        await page.evaluate(() => {
          const canvas = document.querySelector("[data-architecture-map] .lt-canvas")!.getBoundingClientRect()
          const inspector = document.querySelector("[data-architecture-map] [data-inspector]")!.getBoundingClientRect()
          const hidden = [...document.querySelectorAll<HTMLElement>(".am-node")].filter((node) => {
            const box = node.getBoundingClientRect()
            return box.left < canvas.left || box.right > canvas.right || box.right > inspector.left
          })
          return [canvas.right <= inspector.left, hidden.map((node) => node.dataset.nodeId)]
        }),
        [true, []],
      )
      // In a window shorter than the map, the inspector stays in it as the page scrolls, title first and down to its edge.
      await page.send("Emulation.setDeviceMetricsOverride", { width: 1440, height: 420, deviceScaleFactor: 1, mobile: false })
      const inspector = () =>
        page.evaluate(() => {
          window.scrollTo({ top: 120, behavior: "instant" })
          const box = document.querySelector("[data-inspector] .lt-canvas-inspector-scroll")!.getBoundingClientRect()
          const bar = document.querySelector(".rm-top")!.getBoundingClientRect().bottom
          return scrollY > 0 && Math.abs(box.top - bar) <= 1 && Math.abs(box.bottom - innerHeight) <= 1
        })
      await waitFor(async () => (await inspector()) || undefined, { what: "the inspector filling the window under the top bar" })
      await page.configure(VIEWPORTS[0]!)
      // Each group's bar is its share of the repo's lines, the number beside it.
      for (const [share, width] of await page.evaluate(() =>
        [...document.querySelectorAll("[data-group]")].map((group) => {
          const bar = group.querySelector(".rm-group-bar")!
          return [parseFloat(group.querySelector(".rm-group-share")!.textContent!), (100 * bar.firstElementChild!.getBoundingClientRect().width) / bar.getBoundingClientRect().width]
        }),
      ))
        assert.ok(Math.abs(share! - width!) <= 1, `a ${share}% group fills ${width}% of its bar`)
      await page.click('[data-group="src/app"]')
      await page.send("Input.dispatchMouseEvent", { type: "mouseMoved", x: 4, y: 880 })
      assert.equal(await page.evaluate(() => Boolean(document.querySelector("[data-architecture-map] [data-inspector]"))), false, "the selection outlives the filter")
      assert.deepEqual(await dimmed(page), rest)

      // Matrix, filtered to the group: muted headers stay opaque over what scrolls under them, and every muted name and count keeps 4.5:1, in both themes.
      await page.click('[data-map-tab="matrix"]')
      assert.equal(await page.evaluate(() => location.hash), "#/matrix")
      for (const scheme of ["light", "dark"] as const) {
        await page.configure({ ...VIEWPORTS[0]!, scheme })
        const muted = await mutedMatrix(page)
        assert.ok(muted.headers > 0 && muted.cells > 0, JSON.stringify(muted))
        assert.equal(muted.opaque, true, `${scheme}: a muted sticky header lets the cells under it show through`)
        assert.equal(muted.opaqueCells, true, `${scheme}: a muted cell is translucent`)
        assert.ok(muted.worst >= 4.5, `${scheme}: muted matrix text is ${muted.worst.toFixed(2)}:1`)
      }
      await page.configure(VIEWPORTS[0]!)
      await page.key("Escape", "Escape", 27)

      // The cycle's break edge sits below the diagonal; a hover shows its facts, Escape puts them away, and a click opens them with a way back to the map.
      assert.equal(await page.evaluate((sel: string) => document.querySelector<HTMLElement>(sel)?.dataset.tone, cell("src/store", "src/app")), "cycle")
      assert.equal(await page.evaluate((sel: string) => document.querySelector<HTMLElement>(sel)?.dataset.tone, cell("src/types", "src/store")), "type-back")
      await page.hover(cell("src/cli", "src/app"))
      assert.equal(await page.evaluate(() => document.querySelector("[data-edge-tip]")?.querySelector(".am-tip-route")?.textContent), "src/clisrc/app")
      assert.equal(await page.evaluate(() => document.querySelectorAll(".dsm-cell[data-cross], .dsm-table th[data-cross]").length > 2), true, "the hover crosses its row and column")
      await page.key("Escape", "Escape", 27)
      assert.equal(await page.evaluate(() => Boolean(document.querySelector("[data-edge-tip]"))), false, "Escape leaves the matrix's tip up")
      await page.click(cell("src/cli", "src/app"))
      assert.deepEqual(
        await page.evaluate(() => {
          const inspector = document.querySelector("[data-matrix] [data-inspector]")!
          return [inspector.querySelector(".am-tip-label")?.textContent, inspector.querySelector(".am-tip-route")?.textContent, [...inspector.querySelectorAll(".am-tip-symbols li")].map((item) => item.textContent), inspector.querySelector(".am-tip-counts")?.textContent]
        }),
        ["imports", "src/clisrc/app", ["run"], "1 symbol1 file"],
      )
      await page.click("[data-show-on-map]")
      assert.equal(await page.evaluate(() => location.hash), "#/map")
      assert.equal(await page.evaluate(() => document.querySelector('[data-architecture-map] [data-inspector] [data-inspector-kind="edge"] .am-inspector-route')?.textContent), "src/cli  src/app")

      // Checks: each finding jumps to the map or matrix with exactly its modules lit.
      await page.click('[data-map-tab="checks"]')
      assert.deepEqual(
        await page.evaluate(() => [...document.querySelectorAll<HTMLElement>("[data-check-section]")].map((section) => `${section.dataset.checkSection} ${section.dataset.state} ${section.querySelector(".ck-count")?.textContent}`)),
        ["runtime-cycles finding 1 found", "type-cycles finding 1 found", "chain info depth 3, 2 hops", "hotspots finding 1 found", "orphans finding 1 found", "redundant finding 1 found", "indirections finding 1 found"],
      )
      assert.deepEqual(await page.evaluate(() => [...document.querySelectorAll("[data-finding=type-cycle] [data-break-edge]")].map((row) => row.getAttribute("data-break-edge"))), [JSON.stringify(["src/types", "src/store"])])
      await page.click('[data-check-section="runtime-cycles"] [data-jump="map"]')
      assert.equal(await page.evaluate(() => location.hash), "#/map")
      assert.deepEqual(await dimmed(page), ["src/cli", "src/format", "src/legacy", "src/plugins", "src/report", "src/types"])
      await page.click('[data-map-tab="checks"]')
      await page.click('[data-check-section="orphans"] [data-jump="matrix"]')
      assert.equal(await page.evaluate(() => location.hash), "#/matrix")
      assert.deepEqual(await page.evaluate(() => [...document.querySelectorAll<HTMLElement>(".dsm-table tbody th:not([data-dimmed]) .dsm-name")].map((name) => name.textContent)), ["src/legacy"])
      await page.click('[data-map-tab="checks"]')
      await page.click('[data-check-section="redundant"] [data-jump="map"]')
      assert.equal(await page.evaluate(() => document.querySelector("[data-implied-toggle]")?.getAttribute("aria-pressed")), "true", "an implied reference's jump draws implied references")
      assert.equal(await page.evaluate(() => document.querySelector("[data-architecture-map] [data-inspector] .am-inspector-route")?.textContent), "src/cli  src/format")
      // The header's cycle count opens its check.
      await page.click('[data-kpi="cycles"] button')
      assert.equal(await page.evaluate(() => location.hash), "#/checks")
    },
    { check: (stdout) => assert.match(stdout, /^Mapped .+: 11 files, \d+ lines, 9 modules, 1 runtime cycle in \d+ ms\.$/m) },
  )
})

test("browser e2e: on a phone a small matrix shows every column and name whole", async () => {
  await inChrome(writeRepo(FIXTURE), async (page, base) => {
    await page.configure(PHONE)
    await page.load(`${base}#/matrix`)
    const seen = await page.evaluate(() => {
      const frame = document.querySelector(".dsm-scroll")!.getBoundingClientRect()
      const whole = (el: Element) => {
        const box = el.getBoundingClientRect()
        return box.width > 0 && box.left >= frame.left - 1 && box.right <= Math.min(frame.right, innerWidth) + 1
      }
      const cells = [...document.querySelectorAll("tbody tr")].map((row) => [...row.querySelectorAll(".dsm-cell")])
      return { modules: cells.length, columns: cells.map((row) => row.filter(whole).length), names: [...document.querySelectorAll(".dsm-name")].filter(whole).length }
    })
    assert.equal(seen.modules, 9)
    assert.deepEqual(new Set(seen.columns), new Set([9]))
    assert.equal(seen.names, 9)
  })
})

/** 64 characters with nothing a line may break at. */
const LONG = "averylongfoldernamewithnowhereforalinetobreakatallsothatitmustgo".padEnd(64, "x")

test("browser e2e: on a phone, 24 groups and a 64-character folder stay inside the screen, and every jump lands on its target", async () => {
  // A chain from the long folder down 20 folders, a runtime cycle at its foot, and two folders off to the side: 24 groups.
  const folders = [LONG, ...Array.from({ length: 23 }, (_, i) => `g${String(i + 1).padStart(2, "0")}`)]
  const files: Record<string, string> = {}
  folders.forEach((folder, i) => {
    const next = i < 21 ? folders[i + 1] : undefined
    const back = folder === "g21" ? 'import { g20 } from "../g20/index"\n' : ""
    files[`src/${folder}/index.ts`] = `${next ? `import { ${next === LONG ? "long" : next} } from "../${next}/index"\n` : ""}${back}export const ${i === 0 ? "long" : folder} = 1\n`
  })
  assert.equal(new Set(folders).size, 24)
  await inChrome(writeRepo(files), async (page, base) => {
    for (const scheme of ["light", "dark"] as const) {
      await page.configure({ ...PHONE, scheme })
      for (const view of ["map", "matrix", "checks"]) {
        await page.load(`${base}#/${view}`)
        assert.equal(await overflow(page), 0, `${scheme} ${view} with 24 groups scrolls sideways`)
      }
    }
    await page.configure(PHONE)
    await page.load(`${base}#/map`)
    // The groups wait in the menu, as a review's contents do, and picking one closes it.
    await page.click("[data-map-menu]")
    assert.equal(await page.evaluate(() => document.querySelectorAll("[data-group]").length), 24)
    await page.key("Escape", "Escape", 27)
    // The long folder selected on the map, and locked as the group filter, still fits.
    await page.click(`.am-node[data-node-id="src/${LONG}"]`)
    assert.equal(await page.evaluate(() => Boolean(document.querySelector("[data-architecture-map] [data-inspector]"))), true)
    assert.equal(await overflow(page), 0, "the selected long folder's inspector scrolls sideways")
    await page.click("[data-map-menu]")
    await page.click(`[data-group="src/${LONG}"]`)
    assert.equal(await page.evaluate(() => document.querySelector(".rm-filter")?.textContent), `src/${LONG}`, "the filter names itself once the menu closes")
    assert.equal(await overflow(page), 0, "the long folder's filter scrolls sideways")
    await page.load(`${base}#/checks`)
    assert.equal(await overflow(page), 0, "Checks with the long folder scrolls sideways")
    assert.equal(await page.evaluate(() => [...document.querySelectorAll<HTMLElement>("[data-jump]")].every((button) => button.getBoundingClientRect().right <= innerWidth)), true, "a jump button sits off screen")

    // Highlight on Map scrolls to the cycle's first lit module, far down the phone's map, and puts the keyboard in the map.
    await page.click('[data-check-section="runtime-cycles"] [data-jump="map"]')
    // A phone has no pointer left hovering whatever module lands under the button.
    await page.send("Input.dispatchMouseEvent", { type: "mouseMoved", x: 4, y: 4 })
    const landed = () =>
      page.evaluate(() => {
        const bar = document.querySelector(".rm-top")!.getBoundingClientRect().bottom
        const lit = [...document.querySelectorAll<HTMLElement>(".am-node:not([data-dimmed])")].map((node) => node.getBoundingClientRect()).sort((a, b) => a.top - b.top)[0]
        return Boolean(lit && lit.top >= bar - 1 && lit.bottom <= innerHeight + 1 && scrollY > 0 && document.activeElement?.classList.contains("lt-canvas"))
      })
    await waitFor(async () => (await landed()) || undefined, { what: "the cycle's first module in view with focus in the map" }).catch(async (error: Error) => {
      throw new Error(`${error.message}: ${JSON.stringify(await page.evaluate(() => ({ scrollY, active: document.activeElement?.className, lit: [...document.querySelectorAll<HTMLElement>(".am-node:not([data-dimmed])")].map((node) => Math.round(node.getBoundingClientRect().top)) })))}`)
    })

    // A tapped matrix cell opens its facts under the matrix, scrolled into view with the keyboard on them.
    await page.load(`${base}#/matrix`)
    await page.click(cell("src/g20", "src/g21"))
    await waitFor(
      () =>
        page.evaluate(() => {
          const inspector = document.querySelector<HTMLElement>("[data-matrix] [data-inspector]")
          const box = inspector?.getBoundingClientRect()
          const bar = document.querySelector(".rm-top")!.getBoundingClientRect().bottom
          return box && box.top >= bar - 1 && box.top < innerHeight && document.activeElement === inspector ? true : undefined
        }),
      { what: "the matrix inspector in view with focus on it" },
    )
  })
})

test("the built diff marks changed modules and shows dynamic boundaries in Checks", async () => {
  const repo = writeRepo(FIXTURE)
  writeFileSync(`${repo}/src/plugins/load.ts`, 'export const load = (key: string) => import(key)\n')
  await inChrome(repo, async (page, base) => {
    for (const viewport of VIEWPORTS) {
      await page.configure(viewport)
      await page.load(`${base}#/map`)
      const changed = '.am-node[data-node-id="src/plugins"]'
      assert.equal(await page.evaluate((selector: string) => document.querySelector(selector)?.getAttribute("data-status"), changed), "modified")
      assert.equal(await page.evaluate((selector: string) => document.querySelector(selector + " .am-node-stats")?.textContent, changed), "1 file", "a map has no line churn counts to show")
      assert.equal(await page.evaluate(() => document.querySelector('[data-mode-option="before"]')?.textContent), "Base")
      assert.equal(await page.evaluate(() => document.querySelector('[data-mode-option="after"]')?.textContent), "Head")
      assert.equal(await overflow(page), 0)
      // The inspector takes its width from the canvas, which leaves the least room beside the zoom controls.
      await page.click(changed)
      await page.settle()
      assert.deepEqual(
        await page.evaluate(() => {
          const tools = document.querySelector(".lt-canvas-tools")?.getBoundingClientRect()
          return [...document.querySelectorAll(".am-controls > *, .am-key > *")].filter((item) => {
            const box = item.getBoundingClientRect()
            return tools && box.left < tools.right && tools.left < box.right && box.top < tools.bottom && tools.top < box.bottom
          }).map((item) => item.textContent)
        }),
        [],
        `${viewport.id}: the switches and legend stay clear of the zoom controls`,
      )
      await page.load(`${base}#/checks`)
      const row = await page.evaluate(() => document.querySelector('[data-check-section="dynamic"] li')?.textContent)
      assert.match(row ?? "", /src\/plugins\/load.ts:1.*import\(key\)/)
      assert.equal(await overflow(page), 0)
    }
  }, { flags: ["--base", "HEAD"], check: (output) => assert.match(output, /1 dynamic boundary/) })
})
