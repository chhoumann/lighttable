import assert from "node:assert/strict"
import { describe, test } from "node:test"
import { readImage } from "../src/image.ts"
import { IMAGES, svg } from "./images.ts"

/* Whether a browser agrees with these sizes is a browser test: test/browser/image.test.ts. */

const sizeOf = (source: string) => {
  const image = readImage(Buffer.from(source))
  return image && [image.type, image.width, image.height]
}

describe("what an image is, read from its bytes", () => {
  test("a PNG, a GIF, and every kind of JPEG and WebP", () => {
    for (const [name, bytes] of Object.entries(IMAGES)) {
      const type = name.split(".")[1]!.replace("jpeg", "jpg")
      assert.deepEqual(readImage(bytes), name === "turned.jpg" ? { type, width: 20, height: 30 } : { type, width: 30, height: 20 }, name)
    }
  })

  test("an SVG by its size, in any unit, or by its viewBox", () => {
    const box = 'viewBox="0 0 400 100"'
    for (const [attributes, width, height] of [
      ['width="640" height="480"', 640, 480],
      ["width='640px' height = '480px'", 640, 480],
      ['width="72pt" height="1in"', 96, 96],
      [box, 400, 100],
      [`width="100%" height="100%" ${box}`, 400, 100],
      [`width="200" ${box}`, 200, 50],
      [`height="50" ${box}`, 200, 50],
      ['viewBox="-10,-10,133.4,99.6"', 133, 100],
      ['data-width="9" stroke-width="2"', 300, 150],
      ['aria-label="a > b" width="8" height="6"', 8, 6],
    ] as const) assert.deepEqual(sizeOf(svg(attributes)), ["svg", width, height], attributes)
  })

  test("an SVG after all that may stand before its root", () => {
    const root = 'width="8" height="6"'
    assert.deepEqual(sizeOf(`\uFEFF<?xml version="1.0"?>\n<!-- <svg width="1"> -->\n<!DOCTYPE svg PUBLIC "-//W3C//DTD SVG 1.1//EN" "svg11.dtd">\n${svg(root)}`), ["svg", 8, 6])
    assert.deepEqual(sizeOf(`<!DOCTYPE svg [ <!ENTITY ns "http://www.w3.org/2000/svg"> ]>\n<svg xmlns="&ns;" ${root}/>`), ["svg", 8, 6])
    assert.deepEqual(sizeOf(`<svg:svg xmlns:svg="http://www.w3.org/2000/svg" ${root}/>`), ["svg", 8, 6])
  })

  test("nothing in what a browser would show as broken", () => {
    for (const [name, bytes] of Object.entries(IMAGES)) assert.equal(readImage(bytes.subarray(0, 9)), undefined, `the first bytes of ${name}`)
    const empty = Buffer.from(IMAGES["png.png"])
    empty.writeUInt32BE(0, 16)
    assert.equal(readImage(empty), undefined, "no width")
    for (const text of ["", "just text", "version https://git-lfs.github.com/spec/v1\noid sha256:0\n", "<!doctype html><svg></svg>", '<svg viewBox="0 0 1 1"></svg>', "<svgx/>", "<!-- never closed", "<!-- a -->".repeat(5000)]) assert.equal(sizeOf(text), undefined, text.slice(0, 40))
  })
})
