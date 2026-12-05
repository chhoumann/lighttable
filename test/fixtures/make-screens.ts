/*
  Draws the full fixture packet's journey screens: flat mockups of a
  fictional shop's refund flow, made of rectangles, written as PNGs with
  Node's zlib. Rerun it after changing a drawing, then update the screens'
  sha256 digests in data/journey-graph.json from its output.

    node test/fixtures/make-screens.ts
*/
import { createHash } from "node:crypto"
import { writeFileSync } from "node:fs"
import path from "node:path"
import { fileURLToPath } from "node:url"
import { crc32, deflateSync } from "node:zlib"

type Rgb = [number, number, number]
type Draw = (canvas: Canvas) => void

const OUT = path.join(path.dirname(fileURLToPath(import.meta.url)), "reviews", "acme-shop-pr42", "screens")

const INK: Rgb = [22, 23, 29]
const MUTED: Rgb = [196, 199, 207]
const LINE: Rgb = [230, 231, 235]
const PAGE: Rgb = [247, 247, 248]
const WHITE: Rgb = [255, 255, 255]
const ACCENT: Rgb = [52, 81, 209]
const GOOD: Rgb = [13, 122, 76]
const GOOD_SOFT: Rgb = [232, 246, 238]
const BAD: Rgb = [180, 35, 24]
const BAD_SOFT: Rgb = [253, 236, 234]
const SHADE: Rgb = [120, 122, 130]

/** Drawing happens in 1x units; `scale` multiplies them into device pixels. */
class Canvas {
  readonly width = 800
  readonly height = 500
  readonly scale: number
  readonly pixels: Buffer

  constructor(scale: number) {
    this.scale = scale
    this.pixels = Buffer.alloc(this.width * scale * this.height * scale * 3)
  }

  rect(x: number, y: number, w: number, h: number, [r, g, b]: Rgb, alpha = 1) {
    const s = this.scale
    const width = this.width * s
    for (let row = Math.max(0, y * s); row < Math.min(this.height * s, (y + h) * s); row++) {
      for (let col = Math.max(0, x * s); col < Math.min(width, (x + w) * s); col++) {
        const at = (row * width + col) * 3
        this.pixels[at] = Math.round(r * alpha + this.pixels[at]! * (1 - alpha))
        this.pixels[at + 1] = Math.round(g * alpha + this.pixels[at + 1]! * (1 - alpha))
        this.pixels[at + 2] = Math.round(b * alpha + this.pixels[at + 2]! * (1 - alpha))
      }
    }
  }

  /** A filled box with a one-pixel border. */
  box(x: number, y: number, w: number, h: number, fill: Rgb, border: Rgb = LINE) {
    this.rect(x, y, w, h, border)
    this.rect(x + 1, y + 1, w - 2, h - 2, fill)
  }

  /** A grey bar standing in for a line of text. */
  text(x: number, y: number, w: number, color: Rgb = MUTED, h = 8) {
    this.rect(x, y, w, h, color)
  }

  png(): Buffer {
    const width = this.width * this.scale
    const height = this.height * this.scale
    const stride = width * 3
    const raw = Buffer.alloc((stride + 1) * height)
    for (let row = 0; row < height; row++) this.pixels.copy(raw, row * (stride + 1) + 1, row * stride, (row + 1) * stride)
    const chunk = (type: string, data: Buffer) => {
      const body = Buffer.concat([Buffer.from(type, "ascii"), data])
      const length = Buffer.alloc(4)
      length.writeUInt32BE(data.length)
      const crc = Buffer.alloc(4)
      crc.writeUInt32BE(crc32(body))
      return Buffer.concat([length, body, crc])
    }
    const header = Buffer.alloc(13)
    header.writeUInt32BE(width, 0)
    header.writeUInt32BE(height, 4)
    header.set([8, 2, 0, 0, 0], 8)
    return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk("IHDR", header), chunk("IDAT", deflateSync(raw, { level: 9 })), chunk("IEND", Buffer.alloc(0))])
  }
}

/** The order page every screen starts from: a top bar, the order's lines, its total and a Refund button. */
const orderPage: Draw = (c) => {
  c.rect(0, 0, c.width, c.height, PAGE)
  c.rect(0, 0, c.width, 48, WHITE)
  c.rect(0, 48, c.width, 1, LINE)
  c.rect(24, 16, 16, 16, INK)
  c.text(52, 20, 72, INK)
  c.box(24, 72, 512, 368, WHITE)
  c.text(48, 96, 180, INK, 12)
  c.text(48, 120, 120)
  for (let i = 0; i < 3; i++) {
    c.rect(48, 156 + i * 56, 464, 1, LINE)
    c.box(48, 168 + i * 56, 32, 32, PAGE)
    c.text(96, 176 + i * 56, 160 - i * 24, INK)
    c.text(96, 192 + i * 56, 96)
    c.text(452, 180 + i * 56, 60, INK)
  }
  c.rect(48, 336, 464, 1, LINE)
  c.text(48, 356, 60, INK)
  c.text(436, 356, 76, INK, 10)
  c.box(560, 72, 216, 160, WHITE)
  c.text(584, 96, 100, INK)
  c.text(584, 120, 140)
  c.text(584, 136, 120)
  c.box(584, 172, 168, 36, ACCENT, ACCENT)
  c.text(632, 186, 72, WHITE)
}

const refundDialog: Draw = (c) => {
  orderPage(c)
  c.rect(0, 0, c.width, c.height, SHADE, 0.45)
  c.box(220, 90, 360, 320, WHITE)
  c.text(244, 114, 140, INK, 12)
  c.text(244, 146, 80)
  c.box(244, 162, 312, 40, WHITE, MUTED)
  c.text(256, 178, 64, INK)
  c.text(244, 222, 64)
  c.box(244, 238, 312, 72, WHITE, MUTED)
  c.text(256, 254, 180)
  c.box(392, 350, 76, 36, WHITE, MUTED)
  c.text(408, 364, 44, INK)
  c.box(480, 350, 76, 36, ACCENT, ACCENT)
  c.text(494, 364, 48, WHITE)
}

const refundSent: Draw = (c) => {
  orderPage(c)
  c.box(560, 248, 216, 64, GOOD_SOFT, GOOD)
  c.rect(576, 266, 12, 12, GOOD)
  c.text(600, 266, 120, GOOD)
  c.text(600, 284, 96)
  c.box(452, 420, 324, 52, INK, INK)
  c.rect(468, 440, 12, 12, GOOD)
  c.text(492, 442, 180, WHITE)
}

const refundDeclined: Draw = (c) => {
  refundDialog(c)
  c.box(244, 316, 312, 26, BAD_SOFT, BAD)
  c.rect(254, 323, 12, 12, BAD)
  c.text(274, 325, 200, BAD)
}

const SCREENS: Record<string, Draw> = {
  "j1-01-order-page": orderPage,
  "j1-02-refund-dialog": refundDialog,
  "j1-03-refund-sent": refundSent,
  "j1-04-refund-declined": refundDeclined,
}

for (const [name, draw] of Object.entries(SCREENS)) {
  for (const scale of [1, 2]) {
    const canvas = new Canvas(scale)
    draw(canvas)
    const file = `${name}${scale === 2 ? "@2x" : ""}.png`
    const png = canvas.png()
    writeFileSync(path.join(OUT, file), png)
    console.log(`${file} ${png.length} bytes sha256 ${createHash("sha256").update(png).digest("hex")}`)
  }
}
