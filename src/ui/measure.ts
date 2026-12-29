/*
  Sizes text for an SVG, which does not wrap it. The build renders in Node,
  where nothing can be measured, so widths are estimated from Inter's own
  proportions, a little on the wide side.
*/

const EM: [RegExp, number][] = [[/[ijl|'!.,:;I]/, 0.29], [/[ftr()[\]{}\s\-/\\"`*]/, 0.4], [/[mwMW@%]/, 0.92], [/[A-Z_~+=<>&#$?]/, 0.7], [/\d/, 0.64], [/[^\u0020-\u024f]/, 1]]

export function textWidth(text: string, size: number): number {
  let em = 0
  for (const char of text) em += EM.find(([kind]) => kind.test(char))?.[1] ?? 0.6
  return em * size
}

/** Where a word too long for a line may break: before a capital, or after what joins its parts. */
const SEAM = /(?<=[a-z\d])(?=[A-Z])|(?<=[-_/.:,])(?=\w)/

/** Text as lines no wider than `most`. Nothing is ever cut off. */
export function wrapText(text: string, most: number, size: number): string[] {
  const fits = (line: string) => textWidth(line, size) <= most
  const lines: string[] = []
  let line = ""
  const add = (part: string, space: string) => {
    if (line && fits(line + space + part)) return void (line += space + part)
    if (line) lines.push(line)
    line = part
  }
  for (const word of text.trim().split(/\s+/)) {
    if (fits(word)) add(word, " ")
    else word.split(SEAM).flatMap((part) => (fits(part) ? [part] : [...part])).forEach((part, i) => add(part, i ? "" : " "))
  }
  return line ? [...lines, line] : lines
}
