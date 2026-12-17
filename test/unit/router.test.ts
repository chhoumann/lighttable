import assert from "node:assert/strict"
import { test } from "node:test"
import { parseLocation, routeHref } from "../../src/kit/router.ts"

for (const nodeId of ["database", "file-tree", "system", "api"]) {
  test(`system node "${nodeId}" survives a route round trip`, () => {
    const route = { page: "architecture", tab: "system", nodeId } as const
    const href = routeHref("", route)
    assert.deepEqual(parseLocation(href, "demo"), { view: "review", reviewId: "demo", route })
  })
}

test("malformed escapes leave just that segment undecoded", () => {
  assert.deepEqual(parseLocation("#/journeys/j1/100%", "demo"), { view: "review", reviewId: "demo", route: { page: "journeys", journeyId: "j1", screenId: "100%" } })
  assert.deepEqual(parseLocation("#/r/bad%ZZ", null), { view: "review", reviewId: "bad%ZZ", route: { page: "brief" } })
})
