import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import path from "node:path"
import { describe, test } from "node:test"
import { ROOT } from "./fixture.ts"

/* The colors of a change, a status and a line of text, as an eye that lacks a cone sees them. */

type Rgb = [number, number, number]
const css = readFileSync(path.join(ROOT, "src/ui/tokens.css"), "utf8")
const [light, dark] = css.split(':root[data-theme="dark"]').map((part) => Object.fromEntries([...part.matchAll(/--([\w-]+):\s*([^;]+);/g)].map(([, name, value]) => [name!, value!])))
const THEMES: Record<string, Record<string, string>> = { light: light!, dark: { ...light!, ...dark! } }

const bounded = (value: number) => Math.min(1, Math.max(0, value))
/** An oklch() color as linear sRGB. */
function linear(value: string): Rgb {
  const [, l, c, h] = /^oklch\(([\d.]+) ([\d.]+) ([\d.]+)\)$/.exec(value) ?? assert.fail(`${value} is not a plain oklch() color`)
  const [a, b] = [Number(c) * Math.cos((Number(h) * Math.PI) / 180), Number(c) * Math.sin((Number(h) * Math.PI) / 180)]
  const [long, medium, short] = [[0.3963377774, 0.2158037573], [-0.1055613458, -0.0638541728], [-0.0894841775, -1.291485548]].map(([x, y]) => (Number(l) + x! * a + y! * b) ** 3) as Rgb
  return [4.0767416621 * long - 3.3077115913 * medium + 0.2309699292 * short, -1.2684380046 * long + 2.6097574011 * medium - 0.3413193965 * short, -0.0041960863 * long - 0.7034186147 * medium + 1.707614701 * short].map(bounded) as Rgb
}

/** Machado, Oliveira and Fernandes (2009) at full severity, for linear sRGB. */
const EYES: Record<string, Rgb[]> = {
  typical: [[1, 0, 0], [0, 1, 0], [0, 0, 1]],
  protanopia: [[0.152286, 1.052583, -0.204868], [0.114503, 0.786281, 0.099216], [-0.003882, -0.048116, 1.051998]],
  deuteranopia: [[0.367322, 0.860646, -0.227968], [0.280085, 0.672501, 0.047413], [-0.01182, 0.04294, 0.968881]],
  tritanopia: [[1.255528, -0.076749, -0.178779], [-0.078411, 0.930809, 0.147602], [0.004733, 0.691367, 0.3039]],
}
const luminance = ([r, g, b]: Rgb) => 0.2126 * r + 0.7152 * g + 0.0722 * b
function contrast(eye: string, one: string, other: string): number {
  const [low, high] = [one, other].map((value) => luminance(EYES[eye]!.map((row) => bounded(linear(value).reduce((sum, part, i) => sum + part * row[i]!, 0))) as Rgb)).sort((a, b) => a - b)
  return (high! + 0.05) / (low! + 0.05)
}

// WCAG 2.2: 4.5:1 for text (1.4.3), and 3:1 for a shape that says something (1.4.11).
const HELD: [least: number, inks: string[], surfaces: string[]][] = [
  [4.5, ["success", "lt-changed", "destructive", "muted-foreground", "lt-ink-2"], ["background", "card", "muted"]],
  [4.5, ["success"], ["lt-add-gutter"]],
  [4.5, ["lt-changed"], ["lt-changed-soft"]],
  [4.5, ["destructive"], ["lt-stale-soft", "lt-del-gutter"]],
  [3, ["lt-fresh", "lt-changed-mark", "lt-stale-mark", "lt-faint", "primary"], ["background", "card", "muted"]],
]

describe("color", () => {
  for (const [theme, tokens] of Object.entries(THEMES)) for (const eye of Object.keys(EYES)) test(`text and marks stand out: ${theme}, ${eye}`, () => {
    const weak = HELD.flatMap(([least, inks, surfaces]) => inks.flatMap((ink) => surfaces.flatMap((surface) => {
      const ratio = contrast(eye, tokens[ink]!, tokens[surface]!)
      return ratio < least ? [`${ink} on ${surface} ${ratio.toFixed(2)}`] : []
    })))
    assert.deepEqual(weak, [])
  })
})
