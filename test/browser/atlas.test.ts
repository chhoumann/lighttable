import assert from "node:assert/strict"
import { copyFileSync } from "node:fs"
import path from "node:path"
import { describe, test } from "node:test"
import { demo, ROOT } from "../fixture.ts"
import { waitFor, type Tab } from "./chrome.ts"
import { browser, CASES, opened, press, SHOTS, still } from "./session.ts"

/* A document that uses every atlas component, over the demo's captures. */

const session = browser()
function atlas(): string {
  const doc = demo()
  copyFileSync(path.join(ROOT, "test/atlas.mdx"), path.join(doc, "index.mdx"))
  return doc
}

const view = (tab: Tab, name: string) => tab.evaluate((name) => [...document.querySelectorAll<HTMLElement>('[data-kind="map"] .lt-segments button')].find((item) => item.textContent === name)!.click(), name)
const shown = (tab: Tab) => tab.evaluate(() => Object.fromEntries([...document.querySelectorAll('[data-kind="map"] .lt-node')].map((node) => [node.getAttribute("data-node")!, `${node.getAttribute("data-change") ?? "same"}${node.hasAttribute("data-dim") ? ", dim" : ""}`])))
const drawer = (tab: Tab) => tab.evaluate(() => document.querySelector(".lt-drawer[data-open]")?.textContent ?? null)
const inspector = (tab: Tab, kind: string) => tab.evaluate((kind) => document.querySelector(`[data-kind="${kind}"] section.lt-inspector`)?.textContent ?? null, kind)
const until = (what: string, check: () => Promise<unknown>) => waitFor(async () => Boolean(await check()), { what, timeout: 5000 })

describe("the atlas", { concurrency: 4 }, () => {
  for (const viewport of CASES) {
    test(`${viewport.id}: every component draws, and no words are cut, covered or run together`, async () => {
      await opened(session, atlas(), async (tab) => {
        assert.equal(await tab.evaluate(() => document.documentElement.dataset.theme), viewport.scheme)
        assert.deepEqual(await tab.evaluate(() => [...document.querySelectorAll(".lt-article > figure")].map((item) => item.getAttribute("data-kind"))), ["model", "map", "trust", "sequence", "states", "schema", "diff", "waterfall"])
        assert.equal(await tab.evaluate(() => document.querySelectorAll(".lt-article > .lt-concept").length), 2)
        const check = async (when: string) => {
          await still(tab)
          const seen = await tab.evaluate(() => {
            type Box = { name: string; left: number; right: number; top: number; bottom: number }
            const box = (item: Element, name = item.textContent!): Box => { const { left, right, top, bottom } = item.getBoundingClientRect(); return { name, left, right, top, bottom } }
            const apart = (a: Box, b: Box, by = 1) => a.right <= b.left + by || b.right <= a.left + by || a.bottom <= b.top + by || b.bottom <= a.top + by
            const within = (a: Box, b: Box) => a.left >= b.left - 0.5 && a.right <= b.right + 0.5 && a.top >= b.top - 0.5 && a.bottom <= b.bottom + 0.5
            const problems: string[] = []
            for (const svg of document.querySelectorAll('[data-kind="map"] .lt-map > svg, [data-kind="states"] .lt-map > svg, .lt-sequence')) {
              const texts = [...svg.querySelectorAll("text")].map((text) => box(text))
              for (const text of texts) if (!within(text, box(svg))) problems.push(`"${text.name}" leaves its drawing`)
              for (const [i, a] of texts.entries()) for (const b of texts.slice(i + 1)) if (!apart(a, b, 3)) problems.push(`"${a.name}" runs into "${b.name}"`)
              const nodes = [...svg.querySelectorAll(".lt-node")].map((node) => box(node.querySelector("rect")!, node.getAttribute("data-node")!))
              for (const node of svg.querySelectorAll(".lt-node, .lt-actor, .lt-edge-label, .lt-aside")) for (const text of node.querySelectorAll("text")) if (!within(box(text), box(node.querySelector("rect")!))) problems.push(`"${text.textContent}" leaves its box`)
              for (const label of svg.querySelectorAll(".lt-edge-label")) for (const node of nodes) if (!apart(box(label), node)) problems.push(`"${label.textContent}" covers ${node.name}`)
            }
            const small = [...document.querySelectorAll<SVGTextElement>(".lt-map text")].map((text) => parseFloat(getComputedStyle(text).fontSize) * text.getScreenCTM()!.a).filter((size) => size < 10)
            // Words in a column too narrow for them pile up letter by letter.
            const piled = [...document.querySelectorAll(".lt-grid-table :is(td, th), .lt-ref span")].filter((item) => item.textContent!.trim().length > 3 && item.getBoundingClientRect().width > 1 && item.getBoundingClientRect().width < 24).map((item) => item.textContent)
            return { problems, small, piled, overflow: document.documentElement.scrollWidth - document.documentElement.clientWidth }
          })
          assert.deepEqual(seen, { problems: [], small: [], piled: [], overflow: 0 }, when)
        }
        for (const name of ["Before", "After", "Changed", "Since last update"]) {
          await view(tab, name)
          await check(`the map's ${name} view`)
          await tab.evaluate(() => document.querySelector('[data-kind="map"]')!.scrollIntoView())
          if (SHOTS) await tab.screenshot(path.join(SHOTS, `${viewport.id}-atlas-${name.split(" ")[0]!.toLowerCase()}.png`))
        }
        for (const kind of ["model", "trust", "sequence", "states", "schema"]) {
          await tab.evaluate((kind) => document.querySelector(`[data-kind="${kind}"]`)!.scrollIntoView(), kind)
          if (SHOTS) await tab.screenshot(path.join(SHOTS, `${viewport.id}-atlas-${kind}.png`))
        }
        // A window that changes size draws again at the new one.
        await tab.configure({ ...viewport, width: 1024 })
        await check("at 1024 pixels")
      }, viewport)
    })
  }

  test("the map shows before, after, what changed, and what moved since the last update", async () => {
    await opened(session, atlas(), async (tab) => {
      const places = () => tab.evaluate(() => Object.fromEntries([...document.querySelectorAll('[data-kind="map"] .lt-node')].map((node) => [node.getAttribute("data-node")!, node.getAttribute("transform")])))
      assert.deepEqual(await shown(tab), { browser: "modified", admin: "same", api: "modified", stream: "added", orders: "modified", jobs: "added", worker: "added", provider: "same" })
      const after = await places()
      await view(tab, "Before")
      assert.deepEqual(await shown(tab), { browser: "same", admin: "same", api: "same", inline: "same", orders: "same", provider: "same" })
      const before = await places()
      for (const id of ["browser", "admin", "api", "orders", "provider"]) assert.equal(before[id], after[id], `${id} stays where it was`)
      assert.equal(await tab.evaluate(() => document.querySelectorAll('[data-kind="map"] .lt-edge').length), 5, "an arrow goes with its ends")
      await view(tab, "Changed")
      assert.deepEqual(await shown(tab), { browser: "modified", admin: "same, dim", api: "modified", stream: "added", inline: "removed", orders: "modified", jobs: "added", worker: "added", provider: "same, dim" })
      await view(tab, "Since last update")
      assert.deepEqual(await shown(tab), { browser: "same, dim", admin: "same, dim", api: "modified", stream: "added", orders: "same, dim", jobs: "modified", worker: "same, dim", provider: "same, dim" })
    })
  })

  for (const viewport of [CASES[0], CASES[2]]) {
    test(`a box opens its panel by pointer and by key, and evidence from there: ${viewport.id}`, async () => {
      await opened(session, atlas(), async (tab) => {
        const height = () => tab.evaluate(() => document.querySelector('[data-kind="map"] .lt-map-body')!.getBoundingClientRect().height)
        const before = await height()
        await tab.click('[data-node="api"]')
        await still(tab)
        const text = (await inspector(tab, "map"))!
        for (const part of ["Checkout API", "Changed", "Validates the cart", "BeforeCalled the provider inside the request", "AfterNever talks to the provider", "Rejects a second submit", "From Storefront POST /checkout", "src/cart/checkout.ts", "What changed in checkout"]) assert.ok(text.includes(part), `the panel says "${part}"`)
        // The picked box, its arrows and their far ends stand out.
        assert.deepEqual(await tab.evaluate(() => [...document.querySelectorAll('[data-kind="map"] .lt-node:not([data-dim])')].map((node) => node.getAttribute("data-node"))), ["browser", "admin", "api", "orders", "jobs"])
        if (viewport.mobile) assert.ok(await tab.evaluate(() => document.querySelector('[data-node="api"]')!.getBoundingClientRect().bottom <= document.querySelector("section.lt-inspector")!.getBoundingClientRect().top), "the panel leaves its box in view")
        else assert.equal(await height(), before, "opening a part moves nothing on the page")
        if (SHOTS) await tab.screenshot(path.join(SHOTS, `${viewport.id}-atlas-inspector.png`))

        await tab.click('section.lt-inspector [data-ref="lt:change#/files/3"]')
        await until("the drawer", () => drawer(tab))
        assert.match((await drawer(tab))!, /src\/cart\/checkout\.ts/)
        await press(tab, "Escape")
        await until("the drawer to close", async () => (await drawer(tab)) === null)
        assert.ok((await inspector(tab, "map"))!.includes("Checkout API"), "the first Escape closes only the drawer")
        assert.equal(await tab.evaluate(() => document.activeElement?.getAttribute("data-ref")), "lt:change#/files/3")
        await press(tab, "Escape")
        assert.equal(await inspector(tab, "map"), null)
        assert.equal(await tab.evaluate(() => document.activeElement?.getAttribute("data-node")), "api")

        for (const key of ["Enter", " "] as const) {
          await tab.evaluate(() => document.querySelector<SVGElement>('[data-node="orders"]')!.focus())
          await press(tab, key)
          await until("the panel", () => inspector(tab, "map"))
          assert.match((await inspector(tab, "map"))!, /^Orders/)
          await press(tab, "Escape")
        }
        // A part the next view leaves out takes its panel with it.
        await tab.click('[data-node="worker"]')
        await view(tab, "Before")
        assert.equal(await inspector(tab, "map"), null)
      }, viewport)
    })
  }

  test("evidence opens from every component, and Escape gives focus back", async () => {
    await opened(session, atlas(), async (tab) => {
      const opens = async (selector: string, expected: RegExp) => {
        await tab.click(selector)
        await until(`the drawer for ${selector}`, () => drawer(tab))
        assert.match((await drawer(tab))!, expected, selector)
        await press(tab, "Escape")
        await until("the drawer to close", async () => (await drawer(tab)) === null)
        assert.ok(await tab.evaluate((sel) => document.activeElement === document.querySelector(sel), selector), `focus returns to ${selector}`)
        await still(tab)
      }
      await opens('.lt-article p .lt-cite[data-ref="lt:policy#/retries"]', /\/retries5\(from 3\)/)
      await opens('[data-kind="model"] .lt-ideas [data-ref="lt:backoff"]', /policy\.ts#L1-L18/)
      await opens('[data-kind="map"] .lt-edge[aria-label^="browser to api"]', /checkout\.ts/)
      await opens('.lt-concept [data-ref="lt:backoff#L8-L11"]', /policy\.ts/)
      await opens('[data-kind="trust"] [data-ref="lt:tests"]', /ran no tests/)
      await opens('[data-kind="states"] .lt-standing [data-ref="lt:tests"]', /ran no tests/)
      await opens('[data-kind="schema"] .lt-rules [data-ref="lt:change"]', /Git diff/)
      // A step and a transition say more first, and cite from their panel.
      await tab.click('.lt-message[data-step="3"]')
      assert.match((await inspector(tab, "sequence"))!, /^3\. Insert the order and its job.*Checkout API to Postgres.*One transaction/)
      await opens('[data-kind="sequence"] section .lt-ref', /policy\.mjs/)
      await press(tab, "Escape")
      await tab.click('[data-kind="states"] .lt-edge[aria-label^="accepted to settling"]')
      assert.match((await inspector(tab, "states"))!, /^claim.*Accepted to Settling.*Only iflease is free.*Raises the fence/)
      await opens('[data-kind="states"] section.lt-inspector .lt-ref', /policy\.ts/)
      await press(tab, "Escape")
      await tab.click('[data-kind="states"] [data-node="settling"]')
      assert.match((await inspector(tab, "states"))!, /^Settling.*Leaves onretry to Settling, if attempts left/)
    })
  })

  test("a schema can show only what changed, and a concept can fold", async () => {
    await opened(session, atlas(), async (tab) => {
      const tables = () => tab.evaluate(() => Object.fromEntries([...document.querySelectorAll<HTMLDetailsElement>("[data-table]")].map((table) => [table.dataset.table!, [...table.querySelectorAll(".lt-columns tbody th code")].map((name) => name.textContent)])))
      const all = await tables()
      assert.deepEqual(Object.keys(all), ["settlement_jobs", "orders", "carts", "sessions"])
      assert.deepEqual(await tab.evaluate(() => [...document.querySelectorAll<HTMLDetailsElement>("[data-table]")].map((table) => [table.open, table.querySelector("summary .lt-tag")!.textContent])), [[true, "New table"], [true, "Altered"], [false, "Unchanged"], [false, "Unchanged"]])
      await tab.click('[data-kind="schema"] .lt-segments button:nth-child(2)')
      assert.deepEqual(await tables(), { settlement_jobs: all.settlement_jobs, orders: ["status", "revision"] }, "a new table stays whole, and an altered one shows its changed columns")
      const open = () => tab.evaluate(() => document.querySelector<HTMLDetailsElement>("details.lt-concept")!.open)
      assert.equal(await open(), false)
      await tab.click("details.lt-concept summary")
      assert.equal(await open(), true)
    })
  })

  test("on a phone a sequence is a list, and says who speaks to whom", async () => {
    await opened(session, atlas(), async (tab) => {
      assert.equal(await tab.evaluate(() => document.querySelector(".lt-sequence")), null)
      const steps = await tab.evaluate(() => [...document.querySelectorAll(".lt-step")].map((step) => step.textContent))
      assert.equal(steps.length, 13)
      assert.deepEqual([steps[0], steps[1], steps[10]], ["1Storefront to Checkout APIPOST /checkout with the cart", "2Checkout API Check the cart and the stock", "11Postgres answers Settlement worker409, revision is 2"])
      await tab.click('.lt-step[data-step="11"]')
      assert.match((await inspector(tab, "sequence"))!, /Support cancelled the order/)
    }, CASES[2])
  })
})
