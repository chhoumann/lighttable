import assert from "node:assert/strict"
import { writeFileSync } from "node:fs"
import path from "node:path"
import { describe, test } from "node:test"
import { components as newComponents, document as page } from "../fixture.ts"
import type { Tab } from "./chrome.ts"
import { browser, CASES, components, demo, opened, press, SHOTS, still } from "./session.ts"

/* The diagram of a schema: the tables of the demo, and a shop whose rules, types and tables moved. */

const session = browser()
const SCHEMA = '[data-kind="schema"]'

const view = (tab: Tab, name: string) => tab.evaluate((at, name) => [...document.querySelectorAll<HTMLElement>(`${at} .lt-segments button`)].find((item) => item.textContent === name)!.click(), SCHEMA, name)
const tables = (tab: Tab) => tab.evaluate(() => Object.fromEntries([...document.querySelectorAll<HTMLElement>("[data-table]")].map((table) => [table.dataset.table!, table.dataset.change ?? "same"])))
const rows = (tab: Tab, table: string) => tab.evaluate((table) => [...document.querySelectorAll<HTMLElement>(`[data-table="${table}"] .lt-erd-row`)].map((row) => `${row.dataset.change ? `${row.dataset.change} ` : ""}${row.querySelector(".lt-erd-column")!.textContent} ${row.querySelector(".lt-erd-type")!.textContent}`), table)
const labels = (tab: Tab) => tab.evaluate(() => [...document.querySelectorAll(".lt-erd-label")].map((label) => label.getAttribute("aria-label")!))
const detail = (tab: Tab) => tab.evaluate(() => document.querySelector<HTMLElement>("[data-detail]")!.dataset.detail)

/** Words that are cut, leave their box or meet other words, and labels that cover a box. Fonts are the real ones here. */
const problems = (tab: Tab) => tab.evaluate(() => {
  const found: string[] = []
  const box = (item: Element) => item.getBoundingClientRect()
  const words = (item: Element) => { const range = document.createRange(); range.selectNodeContents(item); return range.getBoundingClientRect() }
  const meet = (a: DOMRect, b: DOMRect) => a.left < b.right - 0.5 && b.left < a.right - 0.5 && a.top < b.bottom - 0.5 && b.top < a.bottom - 0.5
  const within = (a: DOMRect, b: DOMRect) => a.left >= b.left - 0.5 && a.right <= b.right + 0.5 && a.top >= b.top - 0.5 && a.bottom <= b.bottom + 0.5
  const [boxes, tags] = [[...document.querySelectorAll(".lt-erd-table")], [...document.querySelectorAll(".lt-erd-label")]]
  for (const table of boxes) {
    const parts = [...table.querySelectorAll(".lt-erd-name strong, .lt-erd-column, .lt-erd-type, .lt-erd-tie, .lt-erd-more, small")].filter((item) => item.textContent)
    for (const [i, part] of parts.entries()) {
      if (!within(words(part), box(table))) found.push(`"${part.textContent}" leaves its box`)
      for (const other of parts.slice(i + 1)) if (meet(words(part), words(other))) found.push(`"${part.textContent}" runs into "${other.textContent}"`)
    }
    for (const other of [...boxes, ...tags]) if (other !== table && meet(box(other), box(table))) found.push(`${other.textContent} covers ${table.getAttribute("data-table")}`)
  }
  for (const [i, tag] of tags.entries()) {
    if (words(tag).width > box(tag).width) found.push(`"${tag.textContent}" is wider than its place`)
    for (const other of tags.slice(i + 1)) if (meet(box(tag), box(other))) found.push(`"${tag.textContent}" runs into "${other.textContent}"`)
  }
  for (const item of [...boxes, ...tags]) if (!within(box(item), box(document.querySelector(".lt-erd")!))) found.push(`${item.textContent} leaves the drawing`)
  if (document.documentElement.scrollWidth > document.documentElement.clientWidth) found.push("the page scrolls sideways")
  return found
})

describe("a schema", { concurrency: 4 }, () => {
  for (const viewport of CASES) {
    test(`every view is whole, and none moves a table: ${viewport.id}`, async () => {
      for (const [name, doc] of [["demo", demo()], ["shop", components()]] as const) await opened(session, doc, async (tab) => {
        const places = () => tab.evaluate(() => Object.fromEntries([...document.querySelectorAll<HTMLElement>("[data-table]")].map((table) => [table.dataset.table!, `${table.style.left} ${table.style.top}`])))
        const all = await places()
        for (const item of ["Before", "After", "Combined"]) {
          await view(tab, item)
          await still(tab)
          assert.deepEqual(await problems(tab), [], `${name}, ${item}`)
          for (const [table, place] of Object.entries(await places())) assert.equal(place, all[table], `${name}: ${table} stays in place in ${item}`)
          await tab.evaluate((at) => document.querySelector(at)!.scrollIntoView(), SCHEMA)
          if (SHOTS) await tab.screenshot(path.join(SHOTS, `${viewport.id}-schema-${name}-${item.toLowerCase()}.png`))
        }
        // A label in a row has as many lines as were kept for it.
        assert.deepEqual(await tab.evaluate(() => [...document.querySelectorAll(".lt-erd-tie")].filter((item) => { const range = document.createRange(); range.selectNodeContents(item); return item.clientHeight - range.getBoundingClientRect().height > 9 }).map((item) => item.textContent)), [], name)
        for (const width of [1100, 760, 520]) {
          await tab.configure({ ...viewport, width })
          await still(tab)
          assert.deepEqual(await problems(tab), [], `${name} at ${width} pixels`)
        }
      }, viewport)
    })
  }

  test("before, after and combined show the tables, columns and rules of their time", async () => {
    await opened(session, components(), async (tab) => {
      assert.deepEqual(await tables(tab), { customers: "same", orders: "modified", products: "same", order_lines: "modified", payments: "modified", refunds: "added", manual_refunds: "removed" })
      assert.deepEqual(await rows(tab, "orders"), ["id uuid", "customer_id uuid", "modified total_cents bigint (from integer)", "added discount_cents bigint", "placed_at timestamptz"])
      assert.ok((await labels(tab)).includes("payments to orders, N:1, CASCADE to RESTRICT, changed"))
      await view(tab, "Before")
      assert.deepEqual(await tables(tab), { customers: "same", orders: "same", products: "same", order_lines: "same", payments: "same", manual_refunds: "same" })
      assert.deepEqual(await rows(tab, "orders"), ["id uuid", "customer_id uuid", "total_cents integer", "placed_at timestamptz"])
      assert.deepEqual((await labels(tab)).filter((label) => /payments/.test(label)).sort(), ["manual_refunds to payments, N:1, CASCADE", "payments to orders, N:1, CASCADE"])
      await view(tab, "After")
      assert.deepEqual(Object.keys(await tables(tab)), ["customers", "orders", "products", "order_lines", "payments", "refunds"])
      assert.deepEqual(await rows(tab, "order_lines"), ["order_id uuid", "product_id uuid", "quantity integer"])
      assert.deepEqual((await labels(tab)).filter((label) => /payments/.test(label)).sort(), ["payments to orders, N:1, RESTRICT", "refunds to payments, N:1, RESTRICT"])
    })
  })

  for (const viewport of [CASES[0], CASES[2]]) {
    test(`a migration lights up what it touches, and a second click lets go: ${viewport.id}`, async () => {
      await opened(session, demo(), async (tab) => {
        const step = (n: number) => `${SCHEMA} .lt-migrations > div:nth-child(${n + 1}) > button`
        const lit = () => tab.evaluate(() => [...document.querySelectorAll<HTMLElement>("[data-table]:not([data-dim])")].map((table) => table.dataset.table))
        const every = await lit()
        assert.equal(every.length, 6)
        for (const [n, touched] of [[1, ["workstreams", "workstream_checklist_items", "workstream_cards"]], [2, ["workstreams"]], [3, ["workstreams", "feed_cards"]], [4, ["workstream_verdicts", "workstream_messages", "workstreams", "workstream_checklist_items", "feed_cards"]]] as const) {
          await tab.click(step(n))
          assert.deepEqual(await lit(), touched, `migration ${n}`)
        }
        // A migration lights the columns of its own SQL, and none that another one added.
        const columns = (table: string) => tab.evaluate((table) => [...document.querySelectorAll(`[data-table="${table}"] :is(.lt-erd-row, .lt-erd-more):not([data-dim])`)].map((row) => (row.querySelector(".lt-erd-column") ?? row).textContent), table)
        assert.deepEqual(await columns("workstreams"), ["ledger_revision", "orca_item_uid", "judging_json", "completion_json", "deleted_at"])
        await tab.click(step(1))
        assert.deepEqual([await columns("workstreams"), await columns("workstream_checklist_items"), await columns("workstream_cards")], [["id", "8 more columns"], ["id", "workstream_id", "card_id", "5 more columns"], ["workstream_id", "card_id"]])
        const inks = () => tab.evaluate(() => [".lt-erd-column", ".lt-erd-more"].map((part) => getComputedStyle(document.querySelector(`[data-table="workstreams"] ${part}`)!).color))
        await still(tab)
        assert.equal(new Set(await inks()).size, 1, "columns it made read as lit where they are only counted")
        await tab.click(step(3))
        assert.deepEqual([await columns("workstreams"), await columns("feed_cards")], [["lease_until", "lease_gen", "lapses", "progress_at"], ["lease_until", "lease_gen", "lapses", "progress_at", "lease_run_json"]])
        await tab.click(step(4))
        await tab.click(step(4))
        assert.deepEqual(await lit(), every)
        await tab.click(step(2))
        await tab.click(step(0))
        assert.deepEqual(await lit(), every, "All migrations lets go too")
      }, viewport)
    })
  }

  for (const viewport of [CASES[0], CASES[2]]) {
    test(`the columns below are of a table the migration touches, and one it leaves alone stays quiet: ${viewport.id}`, async () => {
      await opened(session, demo(), async (tab) => {
        const step = (n: number) => `${SCHEMA} .lt-migrations > div:nth-child(${n + 1}) > button`
        assert.equal(await detail(tab), "workstream_verdicts")
        await tab.click(step(3))
        assert.equal(await detail(tab), "workstreams")
        await tab.click('[data-table="feed_cards"]')
        await tab.click(step(3))
        await tab.click(step(3))
        assert.equal(await detail(tab), "feed_cards", "a table it touches stays picked")
        await tab.click('[data-table="workstream_verdicts"]')
        assert.equal(await detail(tab), "workstream_verdicts")
        await still(tab)
        const looks = (table: string) => tab.evaluate((table) => { const item = document.querySelector(`[data-table="${table}"]`)!; const { backgroundColor, color, boxShadow } = getComputedStyle(item); return { backgroundColor, color, boxShadow } }, table)
        const [picked, other, lit] = [await looks("workstream_verdicts"), await looks("workstream_messages"), await looks("workstreams")]
        assert.deepEqual([picked.backgroundColor, picked.color], [other.backgroundColor, other.color])
        assert.notEqual(picked.backgroundColor, lit.backgroundColor)
        assert.notEqual(picked.boxShadow, other.boxShadow, "it can still be told that it is picked")
        // What the view leaves out is not picked.
        await view(tab, "Before")
        await tab.click(step(4))
        assert.equal(await detail(tab), "workstreams")
      }, viewport)
    })
  }

  test("evidence beside the page moves no table, and leaves the label it backs in view", async () => {
    await opened(session, demo(), async (tab) => {
      const places = () => tab.evaluate(() => [...document.querySelectorAll<HTMLElement>("[data-table]")].map(({ dataset, style }) => [dataset.table, style.left, style.top]))
      const all = await places()
      for (const relation of ["workstream_messages workstreams", "workstream_cards feed_cards"]) {
        await tab.click(`[data-relation="${relation}"]`)
        await still(tab)
        assert.equal(await tab.evaluate(() => document.querySelector(".lt-drawer[data-open]") !== null), true)
        assert.deepEqual(await places(), all)
        assert.deepEqual(await tab.evaluate((relation) => {
          const [label, frame, drawer] = [document.querySelector(`[data-relation="${relation}"]`)!, document.querySelector(".lt-erd")!, document.querySelector(".lt-drawer")!].map((item) => item.getBoundingClientRect()) as [DOMRect, DOMRect, DOMRect]
          return [label.left >= frame.left, label.right <= frame.right, frame.right <= drawer.left, document.documentElement.scrollWidth - document.documentElement.clientWidth]
        }, relation), [true, true, true, 0])
        await press(tab, "Escape")
        await still(tab)
        assert.deepEqual(await places(), all)
        assert.equal(await tab.evaluate(() => { const frame = document.querySelector(".lt-erd")!; return frame.scrollWidth - frame.clientWidth }), 0)
      }
    })
  })

  test("evidence opens beside a schema that did not exist before", async () => {
    const doc = newComponents()
    const table = (name: string, columns: string[]) => `{ name: "${name}", change: "added", columns: [${["id", ...columns].map((column) => `{ name: "${column}", type: "timestamp with time zone" }`).join()}] }`
    writeFileSync(path.join(doc, "index.mdx"), `# New\n\n[The budget check](lt:budget) holds.\n\n<SchemaView tables={[${table("accounts", [])}, ${table("memberships", ["account_id", "person_id"])}, ${table("people", ["team_id"])}, ${table("teams", [])}]} relations={[{ from: "memberships(account_id)", to: "accounts(id)" }, { from: "memberships(person_id)", to: "people(id)" }, { from: "people(team_id)", to: "teams(id)" }]} migrations={[{ name: "1", touches: ["accounts"], refs: "lt:refunds" }]} />\n\nAfter it.\n`)
    await opened(session, doc, async (tab) => {
      await view(tab, "Before")
      for (const link of [".lt-article p .lt-cite", ".lt-migrations .lt-ref"]) {
        await tab.click(link)
        await still(tab)
        assert.deepEqual(tab.problems.exceptions, [], link)
        assert.match(await tab.evaluate(() => document.querySelector(".lt-article")?.textContent ?? "a blank page"), /^New.*After it\./s)
        assert.deepEqual(await tab.evaluate(() => { const frame = document.querySelector(".lt-erd")!; return [document.querySelector(".lt-drawer[data-open]") !== null, frame.scrollWidth > frame.clientWidth] }), [true, true], "the drawer leaves the drawing less room than it takes")
        await press(tab, "Escape")
      }
    })
  })

  test("on paper the drawing is as wide as the page at most, and on one page", async () => {
    await opened(session, demo(), async (tab) => {
      const drawn = () => tab.evaluate(() => {
        const box = (item: Element) => item.getBoundingClientRect()
        const [frame, parts] = [box(document.querySelector(".lt-erd")!), [...document.querySelectorAll(".lt-erd-table, .lt-erd-label")].map(box)]
        return { room: frame.right - Math.max(...parts.map(({ right }) => right)), below: frame.bottom - Math.max(...parts.map(({ bottom }) => bottom)), left: Math.min(...parts.map(({ left }) => left)) - frame.left, wide: frame.width, splits: getComputedStyle(document.querySelector(".lt-erd")!).breakInside }
      })
      // What an A4 and a Letter page leave between their margins, upright and on their side.
      await tab.send("Emulation.setEmulatedMedia", { media: "print" })
      for (const width of [718, 740, 1047, 1440]) {
        await tab.send("Emulation.setDeviceMetricsOverride", { width, height: 1000, deviceScaleFactor: 0, mobile: false })
        const { room, below, left, wide, splits } = await drawn()
        assert.ok(room >= 0 && left >= 0 && below >= 0 && below < 60, `at ${width}: ${JSON.stringify({ room, below, left, wide })}`)
        assert.equal(splits, "avoid")
      }
    })
  })

  test("a schema with many foreign keys, or long rules, is whole on any screen", async () => {
    const names = Array.from({ length: 26 }, (_, i) => `target_table_${i}`)
    const doc = page(`<SchemaView tables={[{ name: "events", columns: [{ name: "id", type: "uuid", constraints: "primary key" }, ${names.map((name) => `{ name: "${name}_id", type: "uuid" }`).join()}] }, ${names.map((name) => `{ name: "${name}", columns: [{ name: "id", type: "uuid", constraints: "primary key" }] }`).join()}]} relations={[${names.map((name) => `{ from: "events(${name}_id)", to: "${name}(id)", onDelete: "SET DEFAULT", before: { onDelete: "NO ACTION" } }`).join()}]} />`)
    await opened(session, doc, async (tab) => {
      // 196 leaves a figure 160, the least one is drawn for.
      for (const width of [390, 196, 700, 1440]) {
        await tab.configure({ ...CASES[2], mobile: width < 700, width })
        await still(tab)
        // On the narrowest, the page's own bar does not fit either.
        assert.deepEqual((await problems(tab)).filter((problem) => width > 196 || problem !== "the page scrolls sideways"), [], `at ${width} pixels`)
        assert.equal(await tab.evaluate(() => document.querySelectorAll("[data-table]").length), 27)
      }
      await tab.configure(CASES[2])
      await still(tab)
      assert.equal(await tab.evaluate(() => document.querySelector(".lt-erd-tie")!.textContent), "~ target_table_0, N:1, NO ACTION  SET DEFAULT", "with no line to follow, a label says where it leads")
    }, CASES[2])
  })

  for (const viewport of [CASES[0], CASES[2]]) {
    test(`a picked table lists its columns, by pointer and by key: ${viewport.id}`, async () => {
      await opened(session, components(), async (tab) => {
        const listed = () => tab.evaluate(() => [...document.querySelectorAll(".lt-table-detail tbody tr")].map((row) => [...row.children].slice(0, 3).map((cell) => cell.textContent!.trim()).join(" | ")))
        assert.equal(await detail(tab), "orders", "it opens on the first table that changed")
        await tab.click('[data-table="payments"]')
        assert.deepEqual(await tab.evaluate(() => [...document.querySelectorAll('[data-table][aria-pressed="true"]')].map((table) => table.getAttribute("data-table"))), ["payments"])
        await still(tab)
        assert.ok(await tab.evaluate(() => innerHeight - document.querySelector(".lt-table-detail")!.getBoundingClientRect().top >= 230), "and its columns come into view")
        assert.deepEqual(await listed(), [
          "id | uuid | primary key",
          "order_id Changed | uuid | not null, references orders(id), on delete restrict (from cascade)Migration 0007",
          "amount_cents Changed | bigint (from integer) | not null",
          "provider_ref | text | unique, not null",
        ])
        await tab.evaluate(() => document.querySelector<HTMLElement>('[data-table="refunds"]')!.focus())
        await press(tab, "Enter")
        assert.equal(await detail(tab), "refunds")
        // A table the view leaves out gives way to one that is there, and comes back with it.
        await view(tab, "Before")
        assert.notEqual(await detail(tab), "refunds")
        await view(tab, "Combined")
        assert.equal(await detail(tab), "refunds")
      }, viewport)
    })
  }

  test("without relations, migrations or changes there is nothing empty", async () => {
    const parts = (tab: Tab) => tab.evaluate(() => ["[data-table]", ".lt-erd-label", ".lt-erd .lt-line", ".lt-segments", ".lt-migrations", ".lt-legend", ".lt-table-detail"].map((item) => document.querySelectorAll(`[data-kind="schema"] ${item}`).length))
    const table = (name: string) => `{ name: "${name}", columns: [{ name: "id", type: "uuid" }] }`
    await opened(session, page(`<SchemaView tables={[${["a", "b", "c"].map(table)}]} />`), async (tab) => {
      assert.deepEqual(await parts(tab), [3, 0, 0, 0, 0, 0, 1])
      assert.deepEqual(await problems(tab), [])
      assert.equal(await tab.evaluate(() => new Set([...document.querySelectorAll<HTMLElement>("[data-table]")].map((item) => item.style.top)).size), 1, "three small tables stand in one row")
    })
    await opened(session, page(`<SchemaView tables={[${table("a")}]} />`), async (tab) => assert.deepEqual(await parts(tab), [0, 0, 0, 0, 0, 0, 1]))
    // One table is drawn where there is something to see: a line to itself, or what a migration touched.
    const node = '{ name: "nodes", columns: [{ name: "id", type: "uuid" }, { name: "parent_id", type: "uuid" }] }'
    await opened(session, page(`<SchemaView tables={[${node}]} relations={[{ from: "nodes(parent_id)", to: "nodes(id)", onDelete: "SET NULL" }]} />`), async (tab) => {
      assert.deepEqual(await parts(tab), [1, 1, 2, 0, 0, 0, 1])
      assert.deepEqual(await problems(tab), [])
    })
    await opened(session, page(`<SchemaView tables={[${node}]} migrations={[{ name: "1", touches: ["nodes"] }, { name: "2", touches: ["nodes(parent_id)"] }]} />`), async (tab) => {
      await tab.click(".lt-migrations > div:nth-child(2) > button")
      assert.deepEqual(await tab.evaluate(() => [...document.querySelectorAll(".lt-erd-row:not([data-dim]) .lt-erd-column")].map((item) => item.textContent)), ["id"])
    })
  })
})
