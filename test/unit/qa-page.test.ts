import assert from "node:assert/strict"
import { test } from "node:test"
import { colorReader, layersFor, over, ratio, touchResult } from "../../src/cli/qa-page.ts"
import { qaFailure } from "../helpers.ts"

test("computed RGB and alpha parse without a canvas, including transparent", () => {
  const rgba = colorReader()
  assert.deepEqual(rgba("rgb(12, 0, 255)"), [12, 0, 255, 1])
  assert.deepEqual(rgba("rgba(10,20,30,0.25)"), [10, 20, 30, 0.25])
  assert.deepEqual(rgba("transparent"), [0, 0, 0, 0])
  assert.deepEqual(rgba("rgba(0, 0, 0, 0)"), [0, 0, 0, 0])
})

test("non-RGB colors use one pixel read per distinct string in each check", () => {
  let reads = 0
  const ctx = {
    fillStyle: "",
    clearRect() {},
    fillRect() {},
    getImageData() {
      reads++
      return { data: this.fillStyle.startsWith("lab") ? [119, 119, 119, 255] : [255, 0, 0, 128] }
    },
  }
  const createElement = () => ({ getContext: () => ctx })
  Object.defineProperty(globalThis, "document", { value: { createElement }, configurable: true })
  try {
    const rgba = colorReader()
    for (const color of ["lab(50% 0 0)", "color(srgb 1 0 0 / 0.5)"]) {
      const expected = color.startsWith("lab") ? [119, 119, 119, 1] : [255, 0, 0, 128 / 255]
      assert.deepEqual(rgba(color), expected)
      assert.deepEqual(rgba(color), expected)
    }
    assert.equal(reads, 2)
    colorReader()("lab(50% 0 0)")
    assert.equal(reads, 3)
  } finally {
    Reflect.deleteProperty(globalThis, "document")
  }
})

test("source-over preserves transparent layers and composites both alphas", () => {
  assert.deepEqual(over([0, 0, 0, 0], [255, 255, 255, 0]), [0, 0, 0, 0])
  assert.deepEqual(over([1, 2, 3, 0], [7, 8, 9, 1]), [7, 8, 9, 1])
  assert.deepEqual(over([255, 0, 0, 0.5], [0, 0, 255, 0.5]), [170, 0, 85, 0.75])
})

test("AA ratios stay on the correct side of the normal and large text thresholds", () => {
  const onWhite = (v: number) => ratio([v, v, v, 1], [255, 255, 255, 1])
  assert.equal(onWhite(0), 21)
  assert.equal(onWhite(255), 1)
  assert.ok(onWhite(118) > 4.5 && onWhite(119) < 4.5)
  assert.ok(onWhite(148) > 3 && onWhite(149) < 3)
  assert.equal(ratio([255, 255, 255, 1], [119, 119, 119, 1]), onWhite(119))
})

test("siblings share composited ancestors across an open shadow root, with nested opacity", () => {
  const element = (parentElement?: Element, host?: Element) => ({ parentElement, getRootNode: () => ({ host }), matches: () => false }) as unknown as Element
  const host = element()
  const wrapper = element(undefined, host)
  const first = element(wrapper)
  const second = element(wrapper)
  const reads: Element[] = []
  const styles = (el: Element) => {
    reads.push(el)
    return {
      backgroundColor: el === host ? "rgb(0, 0, 255)" : el === wrapper ? "rgba(255, 0, 0, 0.5)" : "transparent",
      backgroundImage: "none",
      opacity: el === host || el === wrapper ? "0.5" : "1",
    } as CSSStyleDeclaration
  }
  const layer = layersFor(colorReader(), [255, 255, 255, 1], styles)
  assert.deepEqual(layer(first), { background: [127.5, 0, 127.5, 1], opacity: 0.25 })
  assert.deepEqual(layer(second), layer(first))
  assert.deepEqual(reads, [host, wrapper, first, second])
})

test("an unreadable pinch zoom explains the failure even when a swipe scrolls correctly", () => {
  const identity = "matrix(1, 0, 0, 1, 0, 0)"
  for (const [before, after] of [["none", identity], [identity, "matrix(bad, 0, 0, 1, 0, 0)"]] as const) {
    const result = touchResult("Map", -100, { scrollY: 0, transform: before }, { scrollY: 0, transform: after }, { scrollY: 100, transform: after })
    assert.match(result.problems.join(" "), /touch: cannot read pinch zoom on Map/, "NaN zoom left a failed touch check without a reason")
  }
})

test("the first failing QA assertion survives later captures without printing the report path", () => {
  const first = "FAIL  desktop-light example state:codepath-video  expected step 2 at 500 ms, saw step 3"
  const last = "FAIL  mobile-dark   example state:codepath-video  expected 1000 ms, saw 0 ms"
  const stdout = [first, "PASS  desktop-dark  example state:codepath-back\n".repeat(100), last, "Report: /private/test/report.json"].join("\n")
  assert.equal(qaFailure({ code: 1, stdout, stderr: "", output: stdout }), [first, last].join("\n"), "the early desktop-light failure was lost")
})
