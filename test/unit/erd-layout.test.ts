import assert from "node:assert/strict"
import { test } from "node:test"
import { layoutSchema } from "../../src/kit/erd/layout.ts"
import type { DatabaseSchemaDiff } from "../../src/types/review.ts"
import schema from "../fixtures/reviews/acme-shop-pr42/data/database-schema.json" with { type: "json" }

/*
  The ERD layout takes the widest drawing the frame can show whole. The
  acme/shop schema runs three foreign-key depths deep: customers, orders,
  then payments and refunds.
*/

const measure = (text: string) => text.length * 7
const shop = schema as unknown as DatabaseSchemaDiff
/** What a 390 px phone leaves the canvas: a 342 px frame, less 24 px padding a side, at the 0.45 minimum zoom. */
const PHONE = (342 - 2 * 24) / 0.45

const xOf = (layout: ReturnType<typeof layoutSchema>, id: string) => layout.boxes.get(id)!.x

test("with room, each foreign-key depth stands in its own column", () => {
  const layout = layoutSchema(shop, measure)
  assert.ok(xOf(layout, "customers") < xOf(layout, "orders"))
  assert.ok(xOf(layout, "orders") < xOf(layout, "payments"))
  assert.equal(xOf(layout, "payments"), xOf(layout, "refunds"))
})

test("a phone-width frame stacks every table in one column that fits it", () => {
  const layout = layoutSchema(shop, measure, PHONE)
  const xs = new Set(["customers", "orders", "payments", "refunds"].map((id) => xOf(layout, id)))
  assert.equal(xs.size, 1, "a phone-width frame should stack every table in one column")
  assert.ok(layout.channels.at(-1)!.right <= PHONE, `the stacked layout is ${layout.channels.at(-1)!.right} wide, over the ${PHONE} the frame shows`)
  const tops = ["customers", "orders", "payments", "refunds"].map((id) => layout.boxes.get(id)!)
  for (let i = 1; i < tops.length; i++) assert.ok(tops[i - 1]!.y + tops[i - 1]!.h < tops[i]!.y, "a parent stands above its children without overlapping them")
})

/** A SQLite schema whose tables share no foreign key, each card as tall as its column count makes it. */
function looseSchema(positions?: Record<string, { x: number; y: number }>): DatabaseSchemaDiff {
  const sizes: [string, number][] = [["triggers", 3], ["leases", 5], ["profiles", 4], ["cursors", 2], ["events", 6]]
  return {
    engine: "SQLite",
    summary: "Five tables that share no foreign key.",
    tables: sizes.map(([id, count]) => ({
      id,
      name: id,
      status: "unchanged",
      summary: "",
      touchedByMigrations: [],
      columns: Array.from({ length: count }, (_, i) => ({ name: `c${i}`, type: "text", status: "unchanged" })),
      ...(positions?.[id] && { position: positions[id] }),
    })),
    relations: [],
    migrations: [],
  }
}

/** Table ids per column, left to right, each column top to bottom. */
function columnsOf(layout: ReturnType<typeof layoutSchema>): string[][] {
  const xs = [...new Set([...layout.boxes.values()].map((box) => box.x))].sort((a, b) => a - b)
  return xs.map((x) => [...layout.boxes].filter(([, box]) => box.x === x).sort((a, b) => a[1].y - b[1].y).map(([id]) => id))
}

test("tables no foreign key joins stand in two columns, split in reading order where their heights come closest", () => {
  // Cards of 3, 5, 4, 2 and 6 columns stand 166, 214, 190, 142 and 238 units with their gaps. Two over three (380 and 570) is as even as a split in order gets.
  assert.deepEqual(columnsOf(layoutSchema(looseSchema(), measure)), [
    ["triggers", "leases"],
    ["profiles", "cursors", "events"],
  ])
  // A phone-width frame keeps one column, in the schema's own order.
  assert.deepEqual(columnsOf(layoutSchema(looseSchema(), measure, PHONE)), [["triggers", "leases", "profiles", "cursors", "events"]])
  // A position on every table still decides the columns.
  const stacked = Object.fromEntries(["triggers", "leases", "profiles", "cursors", "events"].map((id, i) => [id, { x: 0, y: i }]))
  assert.deepEqual(columnsOf(layoutSchema(looseSchema(stacked), measure)), [["triggers", "leases", "profiles", "cursors", "events"]])
})
