import assert from "node:assert/strict"
import { describe, test } from "node:test"
import type { Change } from "../src/ui/atlas.tsx"
import { cardOf, endsOf, labelOf, labelWidth, planErd, settle, spotOf, touchedBy, wayOf, type Relation, type View } from "../src/ui/erd.ts"

/* What a schema diagram lists in each view, and that nothing in it runs over anything else. */

const column = (name: string, rest: { type?: string; isKey?: boolean; change?: Change; before?: { type?: string } } = {}) => ({ type: "text", ...rest, name })
const relation = (from: string, to: string, rest: Partial<Relation> = {}): Relation => ({ cardinality: "N:1", ...rest, from: spotOf(from), to: spotOf(to) })

const shop = settle([
  { name: "orders", rules: [], columns: [column("id", { isKey: true }), column("total", { type: "bigint", before: { type: "integer" } }), column("coupon", { change: "removed" }), column("discount", { change: "added" })] },
  { name: "payments", rules: [], columns: [column("id", { isKey: true }), column("order_id")] },
  { name: "refunds", change: "added" as const, rules: [], columns: [column("id", { isKey: true }), column("payment_id")] },
  { name: "vouchers", change: "removed" as const, rules: [], columns: [column("id", { isKey: true }), column("order_id")] },
  { name: "audit", rules: [{ name: "audit_order", change: "added" as const }], columns: [column("id", { isKey: true })] },
], [
  relation("payments(order_id)", "orders(id)", { onDelete: "RESTRICT", before: { onDelete: "CASCADE" } }),
  relation("refunds(payment_id)", "payments(id)", { onDelete: "RESTRICT" }),
  relation("vouchers(order_id)", "orders(id)", { onDelete: "CASCADE" }),
])
const table = (name: string) => shop.tables.find((item) => item.name === name)!
const listed = (name: string, view: View) => cardOf(table(name), view, shop.relations, new Set()).rows.map((row) => `${row.change ?? "same"} ${row.name}: ${row.type!.value}${row.type!.from ? ` from ${row.type!.from}` : ""}`)
const says = (view: View, i: number) => labelOf(view, shop.relations[i]!)

describe("a schema diagram", () => {
  test("a name is a table, and its columns stand in parentheses as in SQL", () => {
    assert.deepEqual(["orders", "orders(id)", " app.lines (tenant_id, order_id) "].map(spotOf), [{ table: "orders", columns: [] }, { table: "orders", columns: ["id"] }, { table: "app.lines", columns: ["tenant_id", "order_id"] }])
  })

  test("each view lists what was there, and the combined one marks what moved", () => {
    assert.deepEqual(listed("orders", "before"), ["same id: text", "same total: integer", "same coupon: text"])
    assert.deepEqual(listed("orders", "after"), ["same id: text", "same total: bigint", "same discount: text"])
    assert.deepEqual(listed("orders", "combined"), ["same id: text", "modified total: bigint from integer", "removed coupon: text", "added discount: text"])
    assert.deepEqual(listed("refunds", "combined"), ["same id: text", "same payment_id: text"], "a new table is marked once, not in every line")
    assert.deepEqual([listed("audit", "combined"), listed("audit", "after")], [["same id: text", "added audit_order: rule"], ["same id: text"]])
  })

  test("a foreign key says its rule in each view, and comes and goes with its ends", () => {
    assert.deepEqual([says("before", 0), says("after", 0), says("combined", 0)], [
      [{ value: "N:1" }, { value: "CASCADE" }], [{ value: "N:1" }, { value: "RESTRICT" }], [{ value: "N:1" }, { value: "RESTRICT", from: "CASCADE" }],
    ])
    assert.deepEqual(shop.relations.map(({ change }) => change), ["modified", "added", "removed"])
    assert.deepEqual(labelOf("after", relation("a(b)", "c(d)", { enforced: false })), [{ value: "N:1" }, { value: "not enforced" }])
    // A rule that is gone is what changed, and one that is new came from none.
    const dropped = relation("a(b)", "c(d)", { before: { onDelete: "CASCADE" } })
    assert.deepEqual((["before", "after", "combined"] as const).map((view) => labelOf(view, dropped)[1]), [{ value: "CASCADE" }, undefined, { value: "none", from: "CASCADE" }])
    assert.deepEqual(labelOf("combined", relation("a(b)", "c(d)", { onDelete: "RESTRICT", before: { onDelete: "" } }))[1], { value: "RESTRICT", from: "none" })
    // The rule of a payment's key moved, so that column did, and its table is an altered one.
    assert.deepEqual([table("payments").change, listed("payments", "combined")], ["modified", ["same id: text", "modified order_id: text"]])
    assert.equal(table("refunds").columns.some((item) => item.change), false)
  })

  test("a long table counts what did not change, and never what joins, changed or is in a migration", () => {
    const { tables: [long] } = settle([{ name: "long", rules: [], columns: [column("id", { isKey: true }), column("a_id"), column("new", { change: "added" }), column("moved"), ...Array.from({ length: 6 }, (_, i) => column(`c${i}`))] }], [])
    const card = (view: View) => cardOf(long!, view, [relation("long(a_id)", "a(id)")], new Set(["moved"]))
    assert.deepEqual([card("combined").rows.map(({ name }) => name), card("combined").more.length], [["id", "a_id", "new", "moved"], 6])
    assert.equal(card("before").more.length, 6)
    assert.ok(card("before").height < card("combined").height, "no view needs more room than the combined one")
  })

  test("nothing runs over a box, over the words of another line, or along another line", () => {
    let seed = 7
    const random = (below: number) => (seed = (seed * 48271) % 2147483647) % below
    let drawn = 0
    for (let round = 0; round < 400; round++) {
      const names = Array.from({ length: 2 + random(8) }, (_, i) => `t${i}`)
      const columns = new Map(names.map((name) => [name, 0]))
      const relations = Array.from({ length: random(names.length * 2) }, () => {
        const from = names[random(names.length)]!
        columns.set(from, columns.get(from)! + 1)
        return relation(`${from}(c${columns.get(from)})`, `${names[random(names.length)]}(id)`, { onDelete: ["CASCADE", "SET NULL", undefined][random(3)] })
      })
      const tables = names.map((name) => ({ name, rules: [], columns: [column("id", { isKey: true }), ...Array.from({ length: columns.get(name)! + random(5) }, (_, i) => column(`c${i + 1}`))] }))
      const width = round % 4 === 0 ? 354 : 1240
      const { plan, stack } = planErd(tables, relations, [], width)
      const cards = new Map(tables.map((item) => [item.name, cardOf(item, "combined", relations, new Set(), stack)]))
      if (stack?.isLined !== false) drawn++
      const ties = stack?.isLined === false ? [] : relations.map((item) => ({ ...endsOf(item, cards), label: stack ? 0 : labelWidth(labelOf("combined", item)) }))
      const at = `round ${round}`
      assert.ok(plan.width <= width, `${at} is ${plan.width} wide`)
      const boxes = [...plan.boxes]
      for (const [a, one] of boxes) for (const [b, two] of boxes) if (a < b) assert.ok(one.x + one.w <= two.x || two.x + two.w <= one.x || one.y + one.h <= two.y || two.y + two.h <= one.y, `${at}: ${a} and ${b} overlap`)
      const lines = ties.map((tie, i) => {
        const way = wayOf(plan, i, tie)
        return way.slice(1).map((to, k) => ({ left: Math.min(way[k]![0], to[0]), right: Math.max(way[k]![0], to[0]), top: Math.min(way[k]![1], to[1]), foot: Math.max(way[k]![1], to[1]) }))
      })
      lines.forEach((line, i) => line.forEach((part) => {
        assert.ok(part.left >= 0 && part.right <= plan.width && part.top >= 0 && part.foot <= plan.height, `${at}: line ${i} leaves the drawing`)
        for (const [id, box] of boxes) assert.ok(part.right <= box.x || part.left >= box.x + box.w || part.foot < box.y || part.top > box.y + box.h, `${at}: line ${i} runs over ${id}`)
        ties.forEach((other, k) => {
          if (k === i) return
          const [middle, y] = [plan.routes[k]!.label, plan.boxes.get(other.from)!.y + other.start]
          if (other.label) assert.ok(part.right <= middle - other.label / 2 || part.left >= middle + other.label / 2 || part.foot <= y - 10 || part.top >= y + 10, `${at}: line ${i} runs under the words of ${k}`)
          // Two that go to one place may become one.
          if (other.to === ties[i]!.to) return
          for (const near of lines[k]!) {
            const [across, along] = [Math.min(part.right, near.right) - Math.max(part.left, near.left), Math.min(part.foot, near.foot) - Math.max(part.top, near.top)]
            assert.ok(!(part.top === part.foot && near.top === near.foot && across > 1 && part.top === near.top) && !(part.left === part.right && near.left === near.right && along > 1 && part.left === near.left), `${at}: lines ${i} and ${k} run as one`)
          }
        })
      }))
    }
    assert.ok(drawn > 300, `${drawn} were drawn`)
  })
  test("a schema with any number of foreign keys has a drawing at any width, with boxes to read", () => {
    const parents = Array.from({ length: 30 }, (_, i) => `target_table_${i}`)
    const { tables, relations } = settle([
      { name: "events", rules: [], columns: [column("id", { isKey: true }), ...parents.map((name) => column(`${name}_id`))] },
      ...parents.map((name) => ({ name, rules: [], columns: [column("id", { isKey: true })] })),
    ], parents.map((name) => relation(`events(${name}_id)`, `${name}(id)`, { onDelete: "NO ACTION", before: { onDelete: "SET DEFAULT" } })))
    for (const count of [1, 5, 6, 16, 25, 30]) for (const width of [160, 354, 700, 1240]) {
      const part = [tables.slice(0, count + 1), relations.slice(0, count)] as const
      const { plan, stack } = planErd(...part, [], width)
      const at = `${count} foreign keys at ${width}`
      assert.equal(plan.boxes.size, count + 1, at)
      assert.ok(plan.width <= width, `${at}: the drawing is ${plan.width} wide`)
      if (stack) for (const { w } of plan.boxes.values()) assert.ok(w >= Math.min(220, width - 24), `${at}: a box is ${w} wide`)
      assert.equal(plan.routes.length, stack?.isLined === false ? 0 : count, `${at}: either every line is drawn, or none`)
    }
  })

  test("a box in a stack has a line for every line of a label", () => {
    const { tables, relations } = settle([{ name: "a", rules: [], columns: [column("b_id")] }, { name: "b", rules: [], columns: [column("id")] }], [relation("a(b_id)", "b(id)", { onDelete: "SET DEFAULT", before: { onDelete: "NO ACTION" } })])
    const lines = (width: number, isLined = true) => cardOf(tables[0]!, "combined", relations, new Set(), { width, isLined }).rows[0]!.ties[0]!.lines
    assert.deepEqual([lines(300), lines(220), lines(220, false)], [1, 2, 2])
    assert.ok(lines(136) > 2)
  })

  test("a migration that names a table touches only what no other one names", () => {
    const { tables } = settle([{ name: "work", rules: [{ name: "crossed" }], columns: ["id", "title", "lease", "revision"].map((name) => column(name)) }, { name: "cards", rules: [], columns: [column("id")] }], [])
    const steps = [["work", "cards"], ["work(lease)"], ["work(revision, crossed)"], ["work", "work(lease)"]].map((step) => step.map(spotOf))
    const touched = (at: number, given = steps) => Object.fromEntries([...touchedBy(given, at, tables)].map(([name, parts]) => [name, [...parts]]))
    assert.deepEqual(touched(0, steps.slice(0, 3)), { work: ["id", "title"], cards: ["id"] })
    assert.deepEqual(touched(1), { work: ["lease"] })
    assert.deepEqual(touched(2), { work: ["revision", "crossed"] })
    assert.deepEqual(touched(3), { work: ["id", "title", "lease"] }, "one that also names the column has touched it")
    assert.deepEqual(touchedBy([[spotOf("work")]], 0, tables).get("work")!.size, 5)
  })
})
