import assert from "node:assert/strict"
import { cpSync, readFileSync, writeFileSync } from "node:fs"
import path from "node:path"
import { test } from "node:test"
import { stopProcess } from "../../src/cli/chrome.ts"
import { sleep, waitFor, type Tab } from "../../src/cli/cdp.ts"
import { freePort, lighttable, ROOT, tempDir } from "../helpers.ts"
import { DESKTOP, overflow, PHONE, serve, withChrome } from "./map-browser.ts"

/*
  A packet's trace flows in a real browser, on a page that holds two inline
  maps and a codepath: the PR #42 demo with two flows on its map, a second
  block that draws the same map, and explainers on one node. Every key, step
  and scroll belongs to the map the reader is on.
*/

const PACKET = "acme-ledger-pr42"
const PATH = ["n-client", "n-http", "n-tx", "n-post", "n-webhook"]

function reviewsWithFlows(): string {
  const reviews = tempDir("packet-flows")
  const packet = path.join(reviews, PACKET)
  cpSync(path.join(ROOT, "examples", "demo", PACKET), packet, { recursive: true })
  const edit = (name: string, change: (data: any) => void) => {
    const file = path.join(packet, "data", `${name}.json`)
    const data = JSON.parse(readFileSync(file, "utf8"))
    change(data)
    writeFileSync(file, JSON.stringify(data))
  }
  edit("architecture-diff", (map) => {
    Object.assign(map.nodes.find((node: { id: string }) => node.id === "n-tx"), { owns: "Every row a reversal writes.", invariants: ["All of them commit, or none."], keyTypes: ["reverseEntry"] })
    map.nodes.push({ id: "n-manual", label: "Manual entry", layer: "http", status: "removed", beforeSummary: "A clerk typed the opposite lines." })
    map.edges.push({ id: "e-client-manual", source: "n-client", target: "n-manual", label: "Opposite entry", status: "removed" })
    map.edges[0].dataFlow = "The entry id, a reason and a key"
    map.flows = [
      {
        id: "reverse",
        title: "One reversal",
        steps: [
          { nodeId: "n-client", label: "A clerk asks to undo an entry.", data: "The entry id and a key" },
          { nodeId: "n-http", fromNodeId: "n-client", label: "The handler reads the request." },
          { nodeId: "n-tx", fromNodeId: "n-http", label: "One transaction writes every row." },
          { nodeId: "n-post", fromNodeId: "n-tx", label: "The audit row follows the commit." },
          { nodeId: "n-webhook", fromNodeId: "n-post", label: "The notice goes out last." },
        ],
      },
      { id: "by-hand", title: "By hand, before", steps: [{ nodeId: "n-client", label: "A clerk opens a blank entry." }, { nodeId: "n-manual", fromNodeId: "n-client", label: "They type each line in reverse." }] },
    ]
  })
  // The two maps come before and after the section's codepaths.
  edit("walkthrough", ({ sections }) => {
    const { blocks } = sections.find((section: { id: string }) => section.id === "one-reversal")
    blocks.unshift({ kind: "system-map", title: "The reversal path", flow: "reverse" })
    blocks.push({ kind: "system-map", title: "The path again", flow: "reverse" })
  })
  return reviews
}

/** What the map in `scope` shows: its step, picture, numbered nodes and lit edges. */
const mapState = (page: Tab, scope: string) =>
  page.evaluate((sel: string) => {
    const root = document.querySelector(sel)!
    return {
      step: Number(root.querySelector<HTMLElement>("[data-trace-player] [aria-current]")?.dataset.flowStep ?? 0),
      mode: root.querySelector<HTMLElement>("[data-architecture-map]")!.dataset.mode,
      nodes: [...root.querySelectorAll<HTMLElement>("[data-trace-node]")].map((item) => item.dataset.traceNode),
      edges: [...root.querySelectorAll<SVGElement>("path[data-traced]")].map((item) => item.dataset.edgePath),
    }
  }, scope)
const stepOf = async (page: Tab, scope: string) => (await mapState(page, scope)).step
const right = (page: Tab) => page.key("ArrowRight", "ArrowRight", 39)
const left = (page: Tab) => page.key("ArrowLeft", "ArrowLeft", 37)
const escape = (page: Tab) => page.key("Escape", "Escape", 27)
/** Waits until the page has stopped scrolling, and says where. */
async function restingAt(page: Tab): Promise<number> {
  let last = NaN
  return waitFor(
    async () => {
      const now = await page.evaluate(() => window.scrollY)
      const still = now === last
      last = now
      return still ? { y: now } : undefined
    },
    { what: "the page at rest", interval: 120 },
  ).then((at) => at!.y)
}

test("browser e2e: two inline maps and a codepath on one page keep their own flows, keys and scrolling", async () => {
  const reviews = reviewsWithFlows()
  const verified = lighttable(["verify", "--dir", reviews])
  assert.equal(verified.code, 0, verified.output)
  const out = path.join(tempDir("packet-flows-site"), "site")
  const built = lighttable(["build", "--dir", reviews, "--review", PACKET, "--out", out])
  assert.equal(built.code, 0, built.output)
  const port = await freePort()
  const server = await serve(["preview", "--out", out], port)
  try {
    await withChrome(async (page) => {
      const base = `http://localhost:${port}/`
      await page.configure(DESKTOP)
      await page.load(base)
      const keys = await page.evaluate(() => [...document.querySelectorAll<HTMLElement>('[data-inline-map="system"]')].map((map) => map.dataset.inlineMapKey!))
      assert.equal(keys.length, 2)
      const [first, second] = keys.map((key) => `[data-inline-map-key="${key}"] [data-flow-scope]`) as [string, string]
      const codepath = "[data-codepath]"
      const codepathStep = () => page.evaluate((sel: string) => document.querySelector<HTMLElement>(sel)!.dataset.stepIndex, codepath)
      const steps = async () => [await stepOf(page, first), await stepOf(page, second), await codepathStep()]

      /** A step scrolls the page smoothly, and a click aimed while it moves lands elsewhere. */
      const click = async (selector: string) => {
        await restingAt(page)
        await page.click(selector)
      }

      // 1. Both maps open on the flow's first step, and the page stays at its top. No key belongs to either until the reader is on one.
      assert.equal(await page.evaluate(() => window.scrollY), 0, "a flow open from the start scrolled the page")
      assert.deepEqual(await mapState(page, first), { step: 1, mode: "after", nodes: ["n-client"], edges: [] })
      await right(page)
      assert.deepEqual(await steps(), [1, 1, "0"])

      // 2. Next on the first map: its keys then step it alone, and the page never leaves for the other map.
      await click(`${first} [data-step-next]`)
      await right(page)
      assert.deepEqual(await steps(), [3, 1, "0"])
      assert.deepEqual(await mapState(page, first), { step: 3, mode: "after", nodes: PATH.slice(0, 3), edges: ["e-client-http", "e-http-tx"] })
      await restingAt(page)
      assert.equal(await page.evaluate((sel: string) => { const box = document.querySelector(`${sel} [data-trace-active]`)!.getBoundingClientRect(); return box.top >= 0 && box.bottom <= innerHeight }, first), true, "the first map's step is off screen")

      // 3. The codepath's keys step the codepath alone, the second map's the second map.
      await page.evaluate((sel: string) => document.querySelector<HTMLElement>(sel)!.focus(), codepath)
      await right(page)
      assert.deepEqual(await steps(), [3, 1, "1"])
      await click(`${second} [data-flow-step="4"]`)
      await left(page)
      assert.deepEqual(await steps(), [3, 3, "1"])

      // 4. With nothing focused, the keys go to the map the reader last used; after a press on the prose, to none.
      const blank = (sel: string) => page.evaluate((target: string) => {
        ;(document.activeElement as HTMLElement | null)?.blur()
        document.querySelector(target)!.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true }))
      }, sel)
      await blank(`${first} .pm-picks`)
      await right(page)
      assert.deepEqual(await steps(), [4, 3, "1"])
      await blank("[data-walkthrough] .wt-p")
      await right(page)
      await escape(page)
      assert.deepEqual(await steps(), [4, 3, "1"], "a key pressed on the prose stepped a map")

      // 5. The last step stops the walk, and Escape puts away the second map's flow alone, back to Compare.
      await click(`${second} [data-flow-step="5"]`)
      assert.equal(await page.evaluate((sel: string) => document.querySelector<HTMLButtonElement>(`${sel} [data-step-next]`)!.disabled, second), true)
      await page.evaluate((sel: string) => document.querySelector<HTMLElement>(`${sel} [data-flow-step="5"]`)!.focus(), second)
      await right(page)
      assert.equal(await stepOf(page, second), 5)
      await escape(page)
      assert.deepEqual(await mapState(page, second), { step: 0, mode: "diff", nodes: [], edges: [] })
      assert.equal(await stepOf(page, first), 4)

      // 6. A path the change removed opens on Before, which After cannot hold, and Exit gives back the reader's view.
      await click(`${second} [data-flow="by-hand"]`)
      await click(`${second} [data-step-next]`)
      assert.deepEqual(await mapState(page, second), { step: 2, mode: "before", nodes: ["n-client", "n-manual"], edges: ["e-client-manual"] })
      assert.deepEqual(await page.evaluate((sel: string) => [...document.querySelectorAll<HTMLButtonElement>(`${sel} [data-mode-option]`)].map((item) => `${item.dataset.modeOption} ${item.matches(":disabled, [data-disabled]")}`), second), ["before false", "after true", "diff false"])
      await click(`${second} [data-mode-option="diff"]`)
      assert.equal((await mapState(page, second)).mode, "diff", "Compare holds every flow")
      await click(`${second} [data-flow-exit]`)
      assert.deepEqual(await mapState(page, second), { step: 0, mode: "diff", nodes: [], edges: [] })
      assert.deepEqual(Object.values(page.takeProblems()).flat(), [])

      // 7. A step's node opens its changes over the running flow: the arrows leave the flow alone, and Escape closes the changes, not the flow.
      for (const viewport of [DESKTOP, PHONE]) {
        await page.configure(viewport)
        await page.load(base)
        await click(`${first} [data-flow-step="3"]`)
        await click(`${first} .am-node[data-node-id="n-tx"]`)
        await waitFor(() => page.evaluate((sel: string) => Boolean(document.querySelector(`${sel} [data-node-diff-counts]`)), first), { what: "the step's changes" })
        await sleep(260)
        assert.equal(
          await page.evaluate((sel: string) => {
            const back = document.querySelector(`${sel} [data-node-diff-back]`)!
            const box = back.getBoundingClientRect()
            return back.contains(document.elementFromPoint(box.left + box.width / 2, box.top + box.height / 2))
          }, first),
          true,
          `${viewport.id}: the flow's controls cover the way back`,
        )
        await right(page)
        assert.equal(await stepOf(page, first), 3, "an arrow stepped the flow behind the open changes")
        await escape(page)
        await waitFor(() => page.evaluate(() => !document.querySelector("[data-node-diff]")), { what: "the map back" })
        assert.deepEqual(await mapState(page, first), { step: 3, mode: "after", nodes: PATH.slice(0, 3), edges: ["e-client-http", "e-http-tx"] }, viewport.id)
        assert.equal(await page.evaluate(() => document.activeElement?.getAttribute("data-node-id")), "n-tx")
        // The flow goes on from there. Its own controls also leave an open node for the step they reach.
        await right(page)
        assert.equal(await stepOf(page, first), 4)
        assert.equal(await overflow(page), 0, `${viewport.id} scrolls sideways`)
      }
      await click(`${first} [data-flow-step="3"]`)
      await click(`${first} .am-node[data-node-id="n-tx"]`)
      await waitFor(() => page.evaluate(() => Boolean(document.querySelector("[data-node-diff]"))), { what: "the step's changes" })
      await click(`${first} [data-step-next]`)
      await waitFor(() => page.evaluate(() => !document.querySelector("[data-node-diff]")), { what: "the changes closed by the next step" })
      assert.equal(await stepOf(page, first), 4)

      // 8. The Architecture page docks the same flow beside the map. A node's explainer takes the steps' place and gives it back.
      await page.configure(DESKTOP)
      await page.load(`${base}#/architecture`)
      const scope = ".lt-page [data-flow-scope]"
      await click(`${scope} [data-flow="reverse"]`)
      await right(page)
      assert.equal(await stepOf(page, scope), 2)
      assert.equal(await page.evaluate(() => Boolean(document.querySelector(".lt-canvas-stage [data-trace-player]"))), true, "the steps are not beside the map")
      await click('[data-node-details="n-tx"]')
      assert.equal(await page.evaluate(() => document.querySelector<HTMLElement>("[data-inspector] [data-node-facts]")?.innerText.replace(/\s+/g, " ").trim()), "Owns Every row a reversal writes. Invariants All of them commit, or none. Key types reverseEntry")
      await click(".lt-canvas-inspector-close")
      assert.equal(await stepOf(page, scope), 2, "closing the explainer lost the flow")
      await click(`${scope} [data-flow-exit]`)
      assert.deepEqual(await mapState(page, scope), { step: 0, mode: "diff", nodes: [], edges: [] })

      // 9. An edge's tip and its inspector say what crosses it, beside why.
      await page.hover('[data-edge-id="e-client-http"]')
      assert.equal(await page.evaluate(() => document.querySelector("[data-edge-tip] .am-data")?.textContent), "Data The entry id, a reason and a key")
      await click('[data-edge-id="e-client-http"]')
      assert.equal(await page.evaluate(() => document.querySelector("[data-inspector] [data-edge-data] p")?.textContent), "The entry id, a reason and a key")
      assert.deepEqual(Object.values(page.takeProblems()).flat(), [])
    })
  } finally {
    await stopProcess(server.child)
  }
})
