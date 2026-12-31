import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import path from "node:path"
import { describe, test } from "node:test"
import { document as page, ROOT } from "../fixture.ts"
import type { Tab } from "./chrome.ts"
import { browser, CASES, components, demo, opened, press, SHOTS, still, until } from "./session.ts"

/* The demo: the atlas of a real pull request, which uses every atlas component. */

const session = browser()

const view = (tab: Tab, name: string) => tab.evaluate((name) => [...document.querySelectorAll<HTMLElement>('[data-kind="map"] .lt-segments button')].find((item) => item.textContent === name)!.click(), name)
const shown = (tab: Tab) => tab.evaluate(() => Object.fromEntries([...document.querySelectorAll('[data-kind="map"] .lt-node, [data-kind="map"] .lt-card')].map((node) => [(node.closest("[data-node]") ?? node.querySelector("[data-node]"))!.getAttribute("data-node")!, `${node.getAttribute("data-change") ?? "same"}${node.hasAttribute("data-dim") ? ", dim" : ""}`])))
const drawer = (tab: Tab) => tab.evaluate(() => document.querySelector(".lt-drawer[data-open]")?.textContent ?? null)
const inspector = (tab: Tab, kind: string) => tab.evaluate((kind) => document.querySelector(`[data-kind="${kind}"] section.lt-inspector`)?.textContent ?? null, kind)

/** The boxes of the map that something else is drawn over, of those in the window. */
const covered = (tab: Tab) => tab.evaluate(() => [...document.querySelectorAll('[data-kind="map"] .lt-node')].filter((node) => {
  const { left, top, width, height } = node.getBoundingClientRect()
  return [0.1, 0.5, 0.9].some((part) => {
    const [x, y] = [left + width * part, top + height / 2]
    const drawer = document.querySelector<HTMLElement>(".lt-drawer[data-open]")
    // Along the foot of a medium window the drawer ends the page there, as the window's own edge does.
    const foot = drawer && drawer.offsetLeft === 0 ? drawer.offsetTop : innerHeight
    return y > 56 && y < foot && document.elementFromPoint(x, y)?.closest(".lt-node") !== node
  })
}).map((node) => node.getAttribute("data-node")))

describe("the atlas", { concurrency: 4 }, () => {
  for (const viewport of CASES) {
    test(`${viewport.id}: every component draws, and no words are cut, covered or run together`, async () => {
      await opened(session, demo(), async (tab) => {
        assert.equal(await tab.evaluate(() => document.documentElement.dataset.theme), viewport.scheme)
        assert.deepEqual(await tab.evaluate(() => [...document.querySelectorAll(".lt-article > figure")].map((item) => item.getAttribute("data-kind"))), ["map", "model", "trust", "sequence", "sequence", "sequence", "states", "states", "states", "states", "schema"])
        assert.equal(await tab.evaluate(() => document.querySelectorAll(".lt-article > .lt-concept").length), 6)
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
              // An arrow that runs under another one's words, or a band's name, looks cut in two.
              const lines = [...svg.querySelectorAll<SVGPathElement>(".lt-edge > .lt-hit")].map((path) => {
                const [matrix, long] = [path.getScreenCTM()!, path.getTotalLength()]
                return { edge: path.parentElement!, points: Array.from({ length: Math.ceil(long / 4) + 1 }, (_, i) => path.getPointAtLength(Math.min(long, i * 4)).matrixTransform(matrix)) }
              })
              for (const words of svg.querySelectorAll(".lt-edge-label, .lt-band-name")) {
                const at = box(words)
                for (const { edge, points } of lines) if (edge !== words.parentElement && points.some(({ x, y }) => x > at.left && x < at.right && y > at.top && y < at.bottom)) problems.push(`"${at.name}" cuts ${edge.getAttribute("aria-label")}`)
              }
              // An arrow that goes in behind its label at one place and comes out at another looks broken.
              for (const label of svg.querySelectorAll(".lt-edge-label")) {
                const [at, own] = [box(label.querySelector("rect")!), lines.find(({ edge }) => edge === label.parentElement)!.points]
                const met = own.filter(({ x, y }) => x > at.left && x < at.right && y > at.top && y < at.bottom)
                if (met.length && Math.min(Math.max(...met.map(({ x }) => x)) - Math.min(...met.map(({ x }) => x)), Math.max(...met.map(({ y }) => y)) - Math.min(...met.map(({ y }) => y))) > 2) problems.push(`"${at.name}" hides a bend of its arrow`)
              }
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
          assert.deepEqual(await tab.evaluate(() => {
            const map = document.querySelector('[data-kind="map"]')!
            const said = Object.fromEntries([...map.querySelectorAll(".lt-legend li")].flatMap((item) => { const [, count] = /\((\d+)\)$/.exec(item.textContent!) ?? []; return count ? [[item.querySelector("u") ? "verified" : "author-drawn", Number(count)]] : [] }))
            const drawn = [...map.querySelectorAll(".lt-edge, .lt-card-link")].filter((item) => item.getBoundingClientRect().width > 0).map((item) => item.getAttribute("data-edge")!)
            const counted = Object.fromEntries(["verified", "author-drawn"].map((kind) => [kind, drawn.filter((item) => item === kind).length]))
            return JSON.stringify(said) === JSON.stringify(counted) ? [] : [said, counted]
          }), [], `${name}: the legend counts the arrows on the page`)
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
        await tab.configure({ ...viewport, width: 700 })
        await check("at 700 pixels")
      }, viewport)
    })
  }

  test("the map shows before, after, what changed, and what moved since the last update", async () => {
    await opened(session, demo(), async (tab) => {
      const places = () => tab.evaluate(() => Object.fromEntries([...document.querySelectorAll('[data-kind="map"] .lt-node')].map((node) => [node.getAttribute("data-node")!, node.getAttribute("transform")])))
      const same = Object.fromEntries(["web", "ios", "api", "standing", "artifacts", "d1", "hub", "outbox", "orca", "ingress", "rouse", "relay", "lead", "exec"].map((id) => [id, "same"]))
      const changed = { ...Object.fromEntries(["web", "ios", "api", "standing", "d1", "hub", "outbox", "ingress", "rouse"].map((id) => [id, "modified"])), artifacts: "added" }
      const arrows = () => tab.evaluate(() => document.querySelectorAll('[data-kind="map"] .lt-edge').length)
      assert.deepEqual(await shown(tab), { ...Object.fromEntries(Object.keys(same).map((id) => [id, "same, dim"])), ...changed }, "it opens on what the change did")
      await view(tab, "After")
      assert.deepEqual(await shown(tab), same, "after is the system as it is now, with nothing marked")
      assert.equal(await tab.evaluate(() => document.querySelectorAll('[data-kind="map"] :is(.lt-edge, .lt-line)[data-change], [data-kind="map"] .lt-legend [data-change]').length), 0)
      assert.equal(await arrows(), 17)
      const after = await places()
      await view(tab, "Before")
      const { artifacts: _, ...older } = same
      assert.deepEqual(await shown(tab), older)
      const before = await places()
      for (const id of Object.keys(older)) assert.equal(before[id], after[id], `${id} stays where it was`)
      assert.equal(await arrows(), 14, "an arrow goes with its ends")
      // The change taught old parts new things. None of them stood alone before it.
      const arrow = await tab.evaluate(() => [...document.querySelectorAll('[data-kind="map"] .lt-edge')].map((edge) => edge.getAttribute("aria-label")!))
      for (const id of Object.keys(older)) assert.ok(arrow.some((label) => label.split(",")[0]!.split(" to ").includes(id)), `${id} is joined to something`)
      for (const label of ["api to standing, all done?, verified", "api to outbox, status wakes, verified", "api to orca, steer a card, verified"]) assert.ok(arrow.includes(label), label)
      const dim = Object.fromEntries(Object.keys(same).map((id) => [id, "same, dim"]))
      await view(tab, "Changed")
      assert.deepEqual(await shown(tab), { ...dim, ...changed })
      await view(tab, "Since last update")
      assert.deepEqual(await shown(tab), { ...dim, web: "modified", ios: "modified", api: "modified" })
    })
  })

  for (const viewport of [CASES[0], CASES[2]]) {
    test(`a box opens its panel by pointer and by key, and evidence from there: ${viewport.id}`, async () => {
      await opened(session, demo(), async (tab) => {
        const place = () => tab.evaluate(() => document.querySelector('[data-node="api"]')!.getBoundingClientRect().top)
        await tab.evaluate(() => document.querySelector('[data-node="api"]')!.scrollIntoView({ block: "center" }))
        const before = await place()
        await tab.click('[data-node="api"]')
        await still(tab)
        const text = (await inspector(tab, "map"))!
        for (const part of ["Workstreams API", "Changed", "The one place that writes a Workstream", "BeforeCreate, edit, delete", "AfterAlso takes verdicts", "The id of a deleted Workstream stays taken", "From Web app owner session", "src/workstreams.ts", "Recording a verdict"]) assert.ok(text.includes(part), `the panel says "${part}"`)
        // The picked box, its arrows and their far ends stand out.
        if (!viewport.mobile) assert.deepEqual(await tab.evaluate(() => [...document.querySelectorAll('[data-kind="map"] .lt-node:not([data-dim])')].map((node) => node.getAttribute("data-node"))), ["web", "ios", "api", "standing", "artifacts", "d1", "hub", "outbox", "orca"])
        if (viewport.mobile) assert.ok(await tab.evaluate(() => document.querySelector('[data-node="api"]')!.getBoundingClientRect().bottom <= document.querySelector("section.lt-inspector")!.getBoundingClientRect().top), "the panel leaves its box in view")
        else assert.equal(await place(), before, "opening a part leaves it where it was")
        if (SHOTS) await tab.screenshot(path.join(SHOTS, `${viewport.id}-atlas-inspector.png`))

        // What does not fit scrolls, says so, and ends on its last line.
        const panel = () => tab.evaluate(() => { const [box, body] = [document.querySelector("section.lt-inspector")!, document.querySelector(".lt-inspector-body")!]; return { more: box.hasAttribute("data-more"), arrow: box.querySelector(".lt-more-below")?.checkVisibility() ?? false, hidden: body.scrollHeight - body.clientHeight - body.scrollTop } })
        assert.deepEqual(await panel(), viewport.mobile ? { more: true, arrow: true, hidden: (await panel()).hidden } : { more: false, arrow: false, hidden: 0 })
        if (viewport.mobile) {
          assert.ok((await panel()).hidden > 100, "a phone holds the panel to part of the screen")
          await tab.evaluate(() => document.querySelector(".lt-inspector-body")!.scrollTo(0, 1e5))
          await until("the end of the panel", async () => !(await panel()).more)
        }

        await tab.click('section.lt-inspector [data-ref="lt:verdict-write"]')
        await until("the drawer", () => drawer(tab))
        assert.match((await drawer(tab))!, /src\/workstreams\.ts#L760-L786.*INSERT OR IGNORE INTO workstream_verdicts/s)
        await press(tab, "Escape")
        await until("the drawer to close", async () => (await drawer(tab)) === null)
        assert.ok((await inspector(tab, "map"))!.includes("Workstreams API"), "the first Escape closes only the drawer")
        assert.equal(await tab.evaluate(() => document.activeElement?.getAttribute("data-ref")), "lt:verdict-write")
        await press(tab, "Escape")
        assert.equal(await inspector(tab, "map"), null)
        assert.equal(await tab.evaluate(() => document.activeElement?.getAttribute("data-node")), "api")

        for (const key of ["Enter", " "] as const) {
          await tab.evaluate(() => document.querySelector<SVGElement>('[data-node="d1"]')!.focus())
          await press(tab, key)
          await until("the panel", () => inspector(tab, "map"))
          assert.match((await inspector(tab, "map"))!, /^D1/)
          await press(tab, "Escape")
        }
        // A part the next view leaves out takes its panel with it.
        await tab.click('[data-node="artifacts"]')
        await view(tab, "Before")
        assert.equal(await inspector(tab, "map"), null)
      }, viewport)
    })
  }

  test("evidence opens from every component, and Escape gives focus back", async () => {
    await opened(session, demo(), async (tab) => {
      const opens = async (selector: string, expected: RegExp) => {
        await tab.click(selector)
        await until(`the drawer for ${selector}`, () => drawer(tab))
        assert.match((await drawer(tab))!, expected, selector)
        await press(tab, "Escape")
        await until("the drawer to close", async () => (await drawer(tab)) === null)
        assert.ok(await tab.evaluate((sel) => document.activeElement === document.querySelector(sel), selector), `focus returns to ${selector}`)
        await still(tab)
      }
      await opens('.lt-article p .lt-cite[data-ref="lt:dash-facts#/workstreamTables"]', /\/workstreamTables5\(from 3\).*Replayed at 998aeb6a4/s)
      await opens('[data-kind="model"] .lt-ideas [data-ref="lt:plan-change"]', /workstreams\.ts#L72-L109/)
      await opens('[data-kind="map"] .lt-edge[aria-label^="outbox to ingress"]', /X-Dash-Feed-Signature/)
      await opens('.lt-concept [data-ref="lt:standing-fixture"]', /a pass from before the last change is stale/)
      await opens('[data-kind="trust"] [data-ref="lt:ingress-auth"]', /hmac\.Equal/)
      await opens('[data-kind="states"] .lt-standing [data-ref="lt:standing-gates"]', /No Definition of Done/)
      await opens('[data-kind="schema"] .lt-migrations [data-ref="lt:migration-leases"]', /ALTER TABLE feed_cards ADD COLUMN lease_until/)
      await opens('[data-kind="schema"] .lt-erd-label[data-relation="workstream_cards feed_cards"]', /card_id. has no foreign key/)
      await tab.click('[data-kind="schema"] [data-table="feed_cards"]')
      await opens('[data-kind="schema"] .lt-rules [data-ref="lt:migration-tables#L53-L60"]', /CREATE TRIGGER workstream_card_crossed/)
      // A step and a transition say more first, and cite from their panel.
      await tab.click('.lt-message[data-step="4"]')
      assert.match((await inspector(tab, "sequence"))!, /^4\. Queue workstream\.steer.*Worker to FeedHub.*The id of the message is the id of the delivery/)
      await opens('[data-kind="sequence"] section .lt-ref', /event: 'workstream\.steer'/)
      await press(tab, "Escape")
      await tab.click('[data-kind="states"] .lt-edge[aria-label^="active to completed"]')
      assert.match((await inspector(tab, "states"))!, /^complete.*Active to Completed.*Only whenready, or override/)
      await opens('[data-kind="states"] section.lt-inspector .lt-ref', /function completing/)
      await press(tab, "Escape")
      // Only what opens evidence is underlined.
      assert.deepEqual(await tab.evaluate(() => [...document.querySelectorAll(".lt-message")].filter((step) => (getComputedStyle(step.querySelector("text")!).textDecorationLine === "underline") !== step.hasAttribute("data-cited")).length), 0)
      assert.equal(await tab.evaluate(() => document.querySelector('.lt-message[data-step="8"]')!.hasAttribute("data-cited")), false)
      // What must hold and what follows are two things.
      await tab.click('[data-kind="states"] .lt-edge[aria-label^="open to done"]')
      assert.match((await inspector(tab, "states"))!, /^finish.*Open to Done.*Effectrevision \+ 1/)
      assert.doesNotMatch((await inspector(tab, "states"))!, /Only when/)
      await press(tab, "Escape")
      await tab.click('[data-kind="states"] [data-node="active"]')
      assert.match((await inspector(tab, "states"))!, /^Active.*Leaves onpause to Paused/)
    })
  })

  for (const viewport of [CASES[0], CASES[2]]) {
    test(`a step opens in its place, and covers no other: ${viewport.id}`, async () => {
      await opened(session, demo(), async (tab) => {
        const step = viewport.mobile ? ".lt-step" : ".lt-message"
        for (const number of [1, 6, 12, 13]) {
          await tab.click(`${step}[data-step="${number}"]`)
          await still(tab)
          const seen = await tab.evaluate((step, number) => {
            const figure = document.querySelector('[data-kind="sequence"]')!
            const box = (item: Element) => item.getBoundingClientRect()
            const panel = box(figure.querySelector("section.lt-inspector")!)
            const covered = [...figure.querySelectorAll(step)].filter((item) => [...item.querySelectorAll("text, .lt-step-label")].some((words) => box(words).bottom > panel.top + 1 && box(words).top < panel.bottom - 1 && box(words).right > panel.left && box(words).left < panel.right)).map((item) => item.getAttribute("data-step"))
            const picked = box(figure.querySelector(`${step}[data-step="${number}"]`)!)
            return { covered, gap: panel.top - picked.bottom, inView: panel.bottom <= innerHeight && picked.top >= 52, inside: panel.left >= box(figure).left - 1 && panel.right <= box(figure).right + 1 }
          }, step, number)
          assert.deepEqual({ ...seen, gap: seen.gap > -1 && seen.gap < 40 }, { covered: [], gap: true, inView: true, inside: true }, `step ${number}`)
        }
      }, viewport)
    })
  }

  for (const width of [1440, 1920]) {
    test(`the page is one column with one edge, in the middle of the window: ${width}`, async () => {
      for (const doc of [demo(), components()]) await opened(session, doc, async (tab) => {
        const page = await tab.evaluate(() => {
          const box = (item: Element) => item.getBoundingClientRect()
          const wide = (selector: string) => Math.max(0, ...[...document.querySelectorAll(selector)].map((item) => Math.round(box(item).width)))
          const [brand, last] = [box(document.querySelector(".lt-brand")!), box(document.querySelector("[data-theme-toggle] svg")!)]
          return {
            edges: [...new Set([...document.querySelectorAll(".lt-article > *, .lt-segments, .lt-figure-title")].map((item) => Math.round(box(item).left)))],
            text: wide(".lt-article > :is(p, ul)"), box: wide(".lt-article > .lt-concept, .lt-updates"), table: wide(".lt-article table, .lt-table, [data-kind='model']"), drawing: wide(".lt-figure"),
            columns: getComputedStyle(document.querySelector(".lt-ideas") ?? document.body).gridTemplateColumns.split(" ").length,
            margins: Math.abs(brand.left - (document.documentElement.clientWidth - last.right)),
          }
        })
        assert.equal(page.edges.length, 1, `everything starts at ${page.edges}`)
        assert.ok(page.text <= 660 && page.box <= 704 && page.table <= 960 && page.drawing <= 1160, JSON.stringify(page))
        assert.ok(page.columns <= 2, "ideas are read, not squeezed")
        assert.ok(page.margins <= 20, `the two sides differ by ${page.margins}`)
      }, { ...CASES[0], width } as unknown as (typeof CASES)[number])
    })
  }

  // Where a hand would cover the figure they stand below it: see hands.test.ts.
  for (const width of [1100, 1440, 1920]) {
    test(`the controls of a figure stand above all of it, and fit: ${width}`, async () => {
      for (const doc of [demo(), components()]) await opened(session, doc, async (tab) => {
        await still(tab)
        assert.deepEqual(await tab.evaluate(() => [...document.querySelectorAll(".lt-segments")].flatMap((controls) => {
          const [at, figure, buttons] = [controls.getBoundingClientRect(), controls.closest("figure")!, [...controls.children]]
          const drawn = [...figure.children].filter((item) => !item.matches("figcaption, .lt-toolbar") && item.getBoundingClientRect().height)
          const kind = figure.dataset.kind
          return [
            ...(drawn.some((item) => item.getBoundingClientRect().top < at.bottom + 8) ? [`${kind}: something stands beside its controls`] : []),
            ...(Math.abs(at.left - figure.getBoundingClientRect().left) > 0.5 || at.right > figure.getBoundingClientRect().right + 0.5 ? [`${kind}: its controls leave its edges`] : []),
            ...buttons.filter((item) => item.scrollWidth > item.clientWidth || item.getBoundingClientRect().right > at.right).map((item) => `${kind}: "${item.textContent}" is cut`),
          ]
        })), [])
        assert.equal(await tab.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth), 0)
      }, { ...CASES[0], width } as unknown as (typeof CASES)[number])
    })
  }

  test("the 30 cases unfold", async () => {
    await opened(session, demo(), async (tab) => {
      const cases = () => tab.evaluate(() => { const table = document.querySelector<HTMLDetailsElement>("details.lt-standing")!; return [table.open, [...table.querySelectorAll("tbody tr:not(.lt-group)")].filter((row) => row.checkVisibility()).length] })
      assert.deepEqual(await cases(), [false, 0])
      await tab.click("details.lt-standing > summary")
      assert.deepEqual(await cases(), [true, 30])
    })
  })

  test("on a phone a sequence is a list, and says who speaks to whom", async () => {
    await opened(session, demo(), async (tab) => {
      assert.equal(await tab.evaluate(() => document.querySelector(".lt-sequence")), null)
      const steps = await tab.evaluate(() => [...document.querySelector('[data-kind="sequence"]')!.querySelectorAll(".lt-step")].map((step) => step.textContent))
      assert.equal(steps.length, 14)
      assert.deepEqual([steps[0], steps[1], steps[11]], ["1Owner's app to WorkerPOST the message, with an idempotency key", "2Worker Store it in D1 as sending", "12fleet-ingress answers FeedHub400"])
      await tab.click('.lt-step[data-step="13"]')
      assert.match((await inspector(tab, "sequence"))!, /A 400 is final after one attempt/)
    }, CASES[2])
  })

  for (const viewport of [{ ...CASES[0], id: "a narrow window", width: 1200 }, CASES[2]]) {
    test(`every reference of the page opens something to read, whole: ${viewport.id}`, { timeout: 110_000 }, async () => {
      await opened(session, demo(), async (tab) => {
        // The walk takes up to 40 s in CI. Of the test's 110 s, 30 go to closing the tab of a silent Chrome and 20 to the build and the load.
        const { seen, problems } = await tab.evaluateWithin(60_000, async () => {
          const [seen, problems] = [new Set<string>(), [] as string[]]
          const frame = () => new Promise((resolve) => requestAnimationFrame(resolve))
          const read = async (link: Element) => {
            link.dispatchEvent(new MouseEvent("click", { bubbles: true }))
            for (let i = 0; i < 20 && !document.querySelector(".lt-drawer[data-open] .lt-evidence"); i++) await frame()
            const drawer = document.querySelector(".lt-drawer[data-open]")
            if (!drawer) return void problems.push(`${link.textContent} opens nothing`)
            const ref = drawer.querySelector("header small code")!.textContent!
            if (!seen.has(ref)) {
              seen.add(ref)
              const rows = [...drawer.querySelectorAll<HTMLElement>(".lt-evidence .lt-row")]
              if (!rows.some((row) => row.checkVisibility() && row.querySelector(".lt-code")?.textContent!.trim())) problems.push(`${ref} shows no lines`)
              for (const part of drawer.querySelectorAll<HTMLElement>(".lt-drawer-body, .lt-lines-scroll, .lt-code, pre:not([data-folded])")) if (part.scrollWidth > part.clientWidth + 1) problems.push(`${ref} hides ${part.scrollWidth - part.clientWidth}px of ${part.className || part.tagName}`)
            }
            drawer.querySelector<HTMLElement>('[aria-label="Close"]')!.click()
            await frame()
          }
          for (const fold of document.querySelectorAll<HTMLDetailsElement>("details")) fold.open = true
          await frame()
          for (const link of document.querySelectorAll('.lt-article [data-ref], [data-kind="map"] .lt-edge[role="button"], [data-kind="map"] button.lt-card-link')) await read(link)
          // Some are cited only in the panel of a part.
          for (const part of document.querySelectorAll('[data-node], [role="button"][data-step], [data-kind="states"] .lt-edge, [data-kind="states"] button.lt-card-link')) {
            part.dispatchEvent(new MouseEvent("click", { bubbles: true }))
            await frame()
            for (const link of part.closest("figure")!.querySelectorAll("section.lt-inspector [data-ref]")) await read(link)
          }
          // A schema shows the columns of one table at a time.
          for (const table of document.querySelectorAll("[data-table]")) {
            table.dispatchEvent(new MouseEvent("click", { bubbles: true }))
            await frame()
            for (const link of document.querySelectorAll(".lt-table-detail [data-ref]")) await read(link)
          }
          return { seen: [...seen].sort(), problems }
        })
        assert.deepEqual(problems, [])
        const written = new Set(readFileSync(path.join(ROOT, "examples/demo/index.mdx"), "utf8").match(/(?<=["'(])lt:[\w-]+(?:#[^\s"')]+)?/g))
        assert.deepEqual([...written].filter((ref) => !seen.includes(ref)), [], "every reference in the source was opened")
        assert.ok(seen.length >= 40, `${seen.length} references`)
      }, viewport as (typeof CASES)[number])
    })
  }

  for (const viewport of CASES) {
    test(`the map comes early, and what steps back can still be read: ${viewport.id}`, async () => {
      await opened(session, demo(), async (tab) => {
        assert.ok(await tab.evaluate(() => document.querySelector('[data-kind="map"]')!.getBoundingClientRect().top <= innerHeight), "it starts on the first screen")
        for (const name of ["Before", "Changed", "Since last update"]) {
          await view(tab, name)
          await still(tab)
          const faint = await tab.evaluate(() => {
            const paint = document.createElement("canvas").getContext("2d", { willReadFrequently: true })!
            const light = (color: string, under: string) => {
              for (const fill of [under, color]) { paint.fillStyle = fill; paint.fillRect(0, 0, 1, 1) }
              const [r, g, b] = [...paint.getImageData(0, 0, 1, 1).data].slice(0, 3).map((value) => (value / 255 <= 0.04045 ? value / 255 / 12.92 : ((value / 255 + 0.055) / 1.055) ** 2.4)) as [number, number, number]
              return 0.2126 * r + 0.7152 * g + 0.0722 * b
            }
            const page = getComputedStyle(document.body).backgroundColor
            const root = getComputedStyle(document.documentElement)
            const under = [page, root.getPropertyValue("--muted")]
            const opacity = (item: Element | null): number => (item ? Number(getComputedStyle(item).opacity) * opacity(item.parentElement) : 1)
            const worst = (item: Element, color: string) => Math.min(...under.map((surface) => { const [a, b] = [light(color, page), light(surface, page)].sort((x, y) => y - x) as [number, number]; return (a + 0.05) / (b + 0.05) })) * (opacity(item) < 1 ? 0 : 1)
            const map = document.querySelector('[data-kind="map"]')!
            return [
              ...[...map.querySelectorAll(".lt-node text, .lt-edge text")].map((item) => [item.textContent, worst(item, getComputedStyle(item).fill), 4.5] as const),
              ...[...map.querySelectorAll(".lt-card strong, .lt-card small, .lt-card-link span")].map((item) => [item.textContent, worst(item, getComputedStyle(item).color), 4.5] as const),
              ...[...map.querySelectorAll(".lt-line[data-dim]")].map((item) => ["a line", worst(item, getComputedStyle(item).stroke), 4.5] as const),
              ...[...map.querySelectorAll(".lt-node[data-dim] > rect")].map((item) => ["a box", worst(item, getComputedStyle(item).stroke), 3] as const),
            ].filter(([, ratio, least]) => ratio < least)
          })
          assert.deepEqual(faint, [], name)
        }
        // A finger needs more than a pointer does.
        const small = await tab.evaluate((least) => [...document.querySelectorAll(".lt-segments button, .lt-card button")].map((item) => [item.textContent, item.getBoundingClientRect().height] as const).filter(([, height]) => height < least), viewport.mobile ? 36 : 32)
        assert.deepEqual(small, [])
      }, viewport)
    })
  }

  test("on a phone the map is a list, its views stay at hand, and a sentence stays in one piece", async () => {
    await opened(session, demo(), async (tab) => {
      assert.equal(await tab.evaluate(() => document.querySelector(".lt-map")), null)
      assert.deepEqual(await tab.evaluate(() => [...document.querySelectorAll('[data-kind="map"] section h5')].map((item) => item.textContent)), ["Apps", "Worker", "State", "Fleet", "Lead's Mac"])
      assert.ok(await tab.evaluate(() => document.querySelector('[data-kind="map"]')!.getBoundingClientRect().height < innerHeight * 2.4), "it is a scroll or two long")
      await tab.evaluate(() => document.querySelector('[data-node="standing"]')!.scrollIntoView({ block: "center" }))
      assert.ok(await tab.evaluate(() => { const { top, bottom } = document.querySelector('[data-kind="map"] .lt-segments')!.getBoundingClientRect(); return top > innerHeight - 80 && bottom <= innerHeight }), "the views stay at the foot of the window")
      // The label and what it names are two columns. Code inside a sentence is not a third.
      await tab.click('[data-table="workstream_messages"]')
      const cell = await tab.evaluate(() => {
        const row = [...document.querySelectorAll('[data-detail="workstream_messages"] tbody tr')].find((item) => item.querySelector("th")!.textContent!.trim() === "delivery")!
        const cell = row.querySelector('[data-label="Meaning"]')!
        const words = document.createRange()
        words.selectNodeContents(cell)
        return { text: cell.textContent, label: cell.getBoundingClientRect().left, lefts: [...words.getClientRects()].map((box) => box.left) }
      })
      assert.equal(cell.text, "Populated only for owner messages (sending, delivered, or failed).")
      assert.ok(cell.lefts.every((left) => left >= cell.label + 90), `the sentence stays right of its label: ${cell.lefts}`)
    }, CASES[2])
  })

  for (const [name, width, evidence] of [["beside the drawer", 1440, true], ["beside the drawer in a smaller window", 1280, true], ["over the drawer in a medium window", 1100, true], ["in a narrow window", 1024, false]] as const) {
    test(`a picked part's panel covers nothing of the map: ${name}`, async () => {
      await opened(session, demo(), async (tab) => {
        for (const id of ["d1", "web", "rouse"]) {
          await tab.click(`[data-node="${id}"]`)
          await still(tab)
          if (evidence) {
            // Clicked where it is: scrolling to it first would move the map.
            await tab.evaluate(() => document.querySelector<HTMLElement>("section.lt-inspector [data-part='Evidence'] .lt-ref")!.click())
            await until("the drawer", () => drawer(tab))
            await still(tab)
          }
          assert.deepEqual(await covered(tab), [], `${id} picked`)
          assert.ok(await tab.evaluate((id) => { const { top, bottom } = document.querySelector(`[data-node="${id}"]`)!.getBoundingClientRect(); return top >= 52 && bottom <= innerHeight }, id), `${id} is in view`)
          if (evidence) {
            assert.equal(await tab.evaluate(() => document.querySelector(".lt-map-body .lt-map") !== null), true, "it is still a map")
            assert.equal(await tab.evaluate(() => [...document.querySelectorAll(".lt-scrim")].some((item) => getComputedStyle(item).opacity !== "0")), false, "and the page is not dimmed")
          }
          // As much of the panel as there is room for, once the map itself has its place.
          if (width === 1440) assert.ok(await tab.evaluate(() => innerHeight - document.querySelector("section.lt-inspector")!.getBoundingClientRect().top >= 80), "the panel's name is in view")
          if (evidence) {
            // Another part, picked while the drawer is open, brings its panel into view.
            await tab.click('[data-node="ingress"]')
            await still(tab)
            assert.deepEqual(await covered(tab), [], "ingress picked beside the drawer")
            await press(tab, "Escape")
            await still(tab)
            if (await drawer(tab)) await press(tab, "Escape")
          }
          for (let i = 0; i < 2 && await inspector(tab, "map"); i++) await press(tab, "Escape")
          await until("the panel to close", async () => (await drawer(tab)) === null && (await inspector(tab, "map")) === null)
          await still(tab)
        }
      }, { ...CASES[0], width } as unknown as (typeof CASES)[number])
    })
  }

  test("the count of changed claims is the number of places it leads to", async () => {
    await opened(session, demo(), async (tab) => {
      const button = () => tab.evaluate(() => { const { textContent, ariaLabel } = document.querySelector<HTMLElement>(".lt-jump")!; return [textContent, ariaLabel] })
      assert.deepEqual(await button(), ["4 changed", "Next changed claim, 4 changed"])
      const lit = new Set<string>()
      for (let turn = 1; turn <= 5; turn++) {
        await tab.evaluate(() => document.querySelector<HTMLElement>(".lt-jump")!.click())
        assert.equal((await button())[0], `${turn > 4 ? turn - 4 : turn} of 4 changed`)
        lit.add(await tab.evaluate(() => [...document.querySelectorAll<HTMLElement>('.lt-article [data-claim="changed"]')].filter((item) => item.getAnimations().some((animation) => animation.playState === "running")).map((item) => item.getAttribute("data-ref")!).join()))
      }
      assert.deepEqual([...lit], ["lt:fleet-facts#/events", "lt:fleet-facts#/storedFields", "lt:dash-facts#/standingCases", "lt:dash-facts#/workstreamTables"], "one at a time, down the page")
      // The index says what was replayed and where, a commit at a time.
      await tab.click('.lt-top [aria-label^="Evidence"]')
      assert.equal(await tab.evaluate(() => document.querySelector(".lt-replayed > span")!.textContent), "Replayed 2 of 35 captures at dash@998aeb6a4, fleet@fb5636456")
    })
  })

  test("on a wide window the page makes room beside the drawer, and the reader keeps their place", async () => {
    await opened(session, demo(), async (tab) => {
      const at = (selector: string) => tab.evaluate((sel) => document.querySelector(sel)!.getBoundingClientRect().top, selector)
      for (const link of ['[data-kind="trust"] [data-ref="lt:rouse-route"]', '[data-kind="map"] .lt-edge[aria-label^="outbox to ingress"]']) {
        await tab.evaluate((sel) => document.querySelector(sel)!.scrollIntoView({ block: "center" }), link)
        await still(tab)
        const before = await at(link)
        await tab.click(link)
        await until("the drawer", () => drawer(tab))
        await still(tab)
        assert.ok(Math.abs(await at(link) - before) < 2, `${link} moved from ${before} to ${await at(link)}`)
        const { left, right } = await tab.evaluate(() => ({ left: document.querySelector(".lt-drawer")!.getBoundingClientRect().left, right: Math.max(...[...document.querySelectorAll(".lt-article > *")].map((item) => item.getBoundingClientRect().right)) }))
        assert.ok(right <= left, `the page ends at ${right}, and the drawer starts at ${left}`)
        assert.ok(await tab.evaluate(() => document.querySelector(".lt-map[data-zoned]") !== null), "the map is still a map")
        assert.deepEqual(await covered(tab), [])
        await press(tab, "Escape")
        await until("the drawer to close", async () => (await drawer(tab)) === null)
        await still(tab)
        assert.ok(Math.abs(await at(link) - before) < 2, `${link} went from ${before} to ${await at(link)} as the drawer closed`)
      }
    })
  })

  test("a concept can fold", async () => {
    await opened(session, page('<ConceptCallout title="What is a fence?" collapsible>\n  A number that only goes up.\n</ConceptCallout>'), async (tab) => {
      const open = () => tab.evaluate(() => document.querySelector<HTMLDetailsElement>("details#conceptcallout-what-is-a-fence")!.open)
      assert.equal(await open(), false)
      await tab.click("details.lt-concept summary")
      assert.equal(await open(), true)
    })
  })
})
