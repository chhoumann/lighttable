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
