/*
  Reads what an image is from its bytes: a name can say anything, and a page
  that knows the size of a picture beforehand never moves while it loads.
  Only headers are read, so nothing here decodes a pixel.
*/

export interface ImageInfo {
  /** The extension it is published under, which a static server turns into its MIME type. */
  type: "png" | "jpg" | "gif" | "webp" | "svg"
  /** The size a browser gives it, in CSS pixels. */
  width: number
  height: number
}

const SVG = "http://www.w3.org/2000/svg"
const PX: Record<string, number> = { "": 1, px: 1, pt: 4 / 3, pc: 16, in: 96, cm: 96 / 2.54, mm: 96 / 25.4 }

/** What the bytes show, or undefined when no browser would show them as one of the five types. */
export function readImage(bytes: Buffer): ImageInfo | undefined {
  const text = (start: number, end: number) => bytes.toString("latin1", start, end)
  let size: Omit<ImageInfo, "type"> | undefined
  let type: ImageInfo["type"]
  try {
    if (text(0, 8) === "\x89PNG\r\n\x1a\n") [type, size] = ["png", pngSize(bytes)]
    else if (/^GIF8[79]a/.test(text(0, 6))) [type, size] = ["gif", { width: bytes.readUInt16LE(6), height: bytes.readUInt16LE(8) }]
    else if (text(0, 4) === "RIFF" && text(8, 12) === "WEBP") [type, size] = ["webp", webpSize(bytes, text(12, 16))]
    else if (text(0, 3) === "\xff\xd8\xff") [type, size] = ["jpg", jpegSize(bytes)]
    else [type, size] = ["svg", svgSize(bytes.toString("utf8"))]
  } catch (error) {
    // The file ends inside its own header.
    if (error instanceof RangeError) return undefined
    throw error
  }
  if (!size || !isLength(size.width) || !isLength(size.height)) return undefined
  // A drawing can be 133.3 pixels wide, and the width of an <img> is a whole number.
  return { type, width: Math.max(1, Math.round(size.width)), height: Math.max(1, Math.round(size.height)) }
}

const isLength = (value: number | undefined): value is number => Number.isFinite(value) && value! > 0

const turnedIf = (turned: boolean, width: number, height: number) => (turned ? { width: height, height: width } : { width, height })

function pngSize(bytes: Buffer) {
  let turned = false
  // A browser has settled the size once the pixels begin.
  for (let at = 8; at + 8 <= bytes.length; at += 12 + bytes.readUInt32BE(at)) {
    const name = bytes.toString("latin1", at + 4, at + 8)
    if (name === "IDAT") break
    if (name === "eXIf") turned = isTurned(bytes.subarray(at + 8, at + 8 + bytes.readUInt32BE(at)))
  }
  return turnedIf(turned, bytes.readUInt32BE(16), bytes.readUInt32BE(20))
}

function webpSize(bytes: Buffer, chunk: string) {
  if (chunk === "VP8X") return { width: bytes.readUIntLE(24, 3) + 1, height: bytes.readUIntLE(27, 3) + 1 }
  if (chunk === "VP8 ") return { width: bytes.readUInt16LE(26) & 0x3fff, height: bytes.readUInt16LE(28) & 0x3fff }
  if (chunk !== "VP8L") return undefined
  const bits = bytes.readUInt32LE(21)
  return { width: (bits & 0x3fff) + 1, height: ((bits >>> 14) & 0x3fff) + 1 }
}

function jpegSize(bytes: Buffer) {
  let turned = false
  for (let at = 2; ; ) {
    // Decoders read on to the next marker past whatever strays between two segments, and past any 0xff that pads one.
    const marker = bytes.readUInt8(at + 1)
    if (bytes.readUInt8(at) !== 0xff || marker === 0xff || marker <= 0x01 || (marker >= 0xd0 && marker <= 0xd7)) {
      at++
      continue
    }
    // The pixels or the end before any frame.
    if (marker === 0xda || marker === 0xd9) return undefined
    const length = bytes.readUInt16BE(at + 2)
    if (marker === 0xe1 && bytes.toString("latin1", at + 4, at + 10) === "Exif\0\0") turned ||= isTurned(bytes.subarray(at + 10, at + 2 + length))
    // The start of a frame. 0xc4, 0xc8 and 0xcc sit among them and are tables.
    if (marker >= 0xc0 && marker <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(marker)) {
      return turnedIf(turned, bytes.readUInt16BE(at + 7), bytes.readUInt16BE(at + 5))
    }
    at += 2 + length
  }
}

/** Whether a camera held on its side wrote this, which a browser turns upright: EXIF orientations 5 to 8. */
function isTurned(tiff: Buffer): boolean {
  if (tiff.length < 8) return false
  const little = tiff.toString("latin1", 0, 2) === "II"
  const u16 = (at: number) => (little ? tiff.readUInt16LE(at) : tiff.readUInt16BE(at))
  const first = (little ? tiff.readUInt32LE(4) : tiff.readUInt32BE(4)) + 2
  for (let at = first; at + 12 <= tiff.length && at < first + 12 * u16(first - 2); at += 12) if (u16(at) === 0x0112) return u16(at + 8) >= 5 && u16(at + 8) <= 8
  return false
}

function svgSize(text: string) {
  // What may stand before the root: a byte order mark, the XML declaration, comments, and a doctype with entities of its own.
  let rest = text.replace(/^\uFEFF/, "").trimStart()
  for (let end: string | undefined; (end = rest.startsWith("<?") ? "?>" : rest.startsWith("<!--") ? "-->" : /^<!doctype[^>[]*\[/i.test(rest) ? "]" : /^<!doctype/i.test(rest) ? ">" : undefined); ) {
    const at = rest.indexOf(end)
    if (at === -1) return undefined
    rest = rest.slice(at + end.length).replace(/^\s*>/, "").trimStart()
  }
  const tag = /^<(?:[\w-]+:)?svg(?=[\s/>])(?:"[^"]*"|'[^']*'|[^>"'])*>/.exec(rest)?.[0]
  // Without its namespace, which an entity may spell out, a browser takes it for unknown XML and shows a broken image.
  if (!tag || !text.slice(0, text.indexOf(tag) + tag.length).includes(SVG)) return undefined
  const attribute = (name: string) => new RegExp(`\\s${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)')`).exec(tag)?.slice(1).find((value) => value !== undefined)?.trim()
  const length = (name: string) => {
    const [, number, unit] = /^\+?((?:\d+(?:\.\d+)?|\.\d+)(?:e[+-]?\d+)?)([a-z]*)$/i.exec(attribute(name) ?? "") ?? []
    const pixels = Number(number) * (PX[unit?.toLowerCase() ?? ""] ?? NaN)
    return isLength(pixels) ? pixels : undefined
  }
  const [, , boxWidth, boxHeight] = (attribute("viewBox") ?? "").split(/[\s,]+/).map(Number)
  const ratio = isLength(boxWidth) && isLength(boxHeight) ? boxWidth! / boxHeight! : undefined
  const [width, height] = [length("width"), length("height")]
  // CSS gives a drawing that says nothing of its size 300 by 150.
  return {
    width: width ?? (height && ratio ? height * ratio : ratio ? boxWidth! : 300),
    height: height ?? (width && ratio ? width / ratio : ratio ? boxHeight! : 150),
  }
}
