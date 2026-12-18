import type { CodeAnchor, CodeRange, LineSide } from "../../types/review"
import { excerptLines, tryParseAnchor } from "./anchors.ts"

/*
  The one reading of a hunk's lines. verify, the code viewer, codepath
  steps, citations, line notes and a node's totals all resolve coordinates
  here, so they cannot disagree about which row a line is. Coordinates are
  1-based inclusive file lines. A diff numbers each row on the side or sides
  it shows; an excerpt numbers its rows from its anchor's start. Pure row
  math: no HTML, git or React.
*/

export type LineKind = "context" | "add" | "del" | "header"

export interface Line {
  kind: LineKind
  text: string
  oldLine?: number
  newLine?: number
  /** The `@@` section the row sits in; 0 for an excerpt. */
  section: number
  /** Where each side's cursor stands at this row: the next old and new line, so an added row knows the old line it follows. */
  at: { old: number; new: number }
  /** git's "\ No newline at end of file" follows this row. */
  noNewline?: true
}

export interface Section {
  oldStart: number
  oldCount: number
  newStart: number
  newCount: number
}

export interface Lines {
  lines: Line[]
  sections: Section[]
  diff: boolean
}

export type Read<T> = T | { error: string }

export const failed = <T extends object>(read: Read<T>): read is { error: string } => "error" in read

const HEADER = /^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@(.*)$/

/** The lines a side's section covers, as numbers a later section must start after. A side with no lines sits between two lines. */
function extent(start: number, count: number): [number, number] {
  return count > 0 ? [start, start + count - 1] : [start + 0.5, start + 0.5]
}

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`

/**
 * The rows of a unified diff, from its first `@@` header. Omitted counts are one, a zero count consumes no lines,
 * sections run in order without overlapping, each consumes exactly its counts and changes something, and git's
 * no-final-newline marker follows a row.
 */
export function readDiff(text: string): Read<Omit<Lines, "diff">> {
  const lines: Line[] = []
  const sections: Section[] = []
  let old = 0
  let next = 0
  let oldLeft = 0
  let newLeft = 0
  let edits = 0
  let headerAt = 0
  const close = (where: string): string | null => {
    if (!sections.length) return null
    if (oldLeft || newLeft) return `${where} ends ${oldLeft} old and ${plural(newLeft, "new line")} short of its @@ counts`
    if (!edits) return `the section at line ${headerAt} changes nothing; a diff shows an edit`
    return null
  }
  const source = text.replace(/\n$/, "").split("\n")
  for (const [i, raw] of source.entries()) {
    const at = `line ${i + 1}`
    const header = HEADER.exec(raw)
    if (header) {
      const ended = close(`the section above ${at}`)
      if (ended) return { error: ended }
      const [oldStart, oldCount, newStart, newCount] = [header[1], header[2] ?? "1", header[3], header[4] ?? "1"].map(Number) as [number, number, number, number]
      if (![oldStart, oldCount, newStart, newCount].every(Number.isSafeInteger)) return { error: `${at}: an @@ count is too large` }
      if ((oldCount > 0 && oldStart < 1) || (newCount > 0 && newStart < 1)) return { error: `${at}: a side that shows lines starts at line 1 or later` }
      const prev = sections.at(-1)
      if (prev && !(extent(oldStart, oldCount)[0] > extent(prev.oldStart, prev.oldCount)[1] && extent(newStart, newCount)[0] > extent(prev.newStart, prev.newCount)[1])) {
        return { error: `${at}: @@ sections must run in order without overlapping` }
      }
      sections.push({ oldStart, oldCount, newStart, newCount })
      old = oldCount > 0 ? oldStart : oldStart + 1
      next = newCount > 0 ? newStart : newStart + 1
      oldLeft = oldCount
      newLeft = newCount
      edits = 0
      headerAt = i + 1
      lines.push({ kind: "header", text: raw, section: sections.length - 1, at: { old, new: next } })
      continue
    }
    const section = sections.length - 1
    if (raw.startsWith("\\")) {
      const last = lines.at(-1)
      if (!last || last.kind === "header" || last.noNewline) return { error: `${at}: a "\\" marker follows a diff row` }
      last.noNewline = true
      continue
    }
    if (!sections.length) return { error: `${at}: a diff starts at an @@ header` }
    if (!oldLeft && !newLeft) return { error: `${at} is outside any @@ section; its header's counts end the line before` }
    const prefix = raw[0]
    const body = raw.slice(1)
    if (prefix === " ") {
      if (!oldLeft || !newLeft) return { error: `${at}: a context line past the section's ${oldLeft ? "new" : "old"} count` }
      lines.push({ kind: "context", text: body, oldLine: old, newLine: next, section, at: { old, new: next } })
      old++
      next++
      oldLeft--
      newLeft--
    } else if (prefix === "+") {
      if (!newLeft) return { error: `${at}: an added line past the section's new count` }
      lines.push({ kind: "add", text: body, newLine: next, section, at: { old, new: next } })
      next++
      newLeft--
      edits++
    } else if (prefix === "-") {
      if (!oldLeft) return { error: `${at}: a removed line past the section's old count` }
      lines.push({ kind: "del", text: body, oldLine: old, section, at: { old, new: next } })
      old++
      oldLeft--
      edits++
    } else return { error: `${at} needs a " ", "+" or "-" prefix` }
  }
  if (!sections.length) return { error: "a diff starts at an @@ header" }
  const ended = close("the diff's last section")
  return ended ? { error: ended } : { lines, sections }
}

/** A hunk's rows: its diff's, or its excerpt's numbered from the anchor, which must name exactly the lines it holds. */
export function readLines(hunk: { anchor: CodeAnchor; code?: string; diff?: string }): Read<Lines> {
  if (typeof hunk.diff === "string") {
    const read = readDiff(hunk.diff)
    return failed(read) ? read : { ...read, diff: true }
  }
  const anchor = tryParseAnchor(hunk.anchor)
  if (!anchor) return { error: "its anchor must be <sha>:<path>:<start>-<end>" }
  const texts = excerptLines(hunk.code ?? "", anchor)
  const named = anchor.end - anchor.start + 1
  if (texts.length !== named) return { error: `the excerpt holds ${plural(texts.length, "line")}, but its anchor names ${named} (${anchor.start}-${anchor.end})` }
  return { lines: texts.map((text, i) => ({ kind: "context", text, newLine: anchor.start + i, section: 0, at: { old: 0, new: anchor.start + i } })), sections: [], diff: false }
}

/** The side and lines a diff's anchor must name: its new lines, or its old lines when it shows none. */
export function envelope({ lines }: Lines): CodeRange & { side: LineSide } {
  const side: LineSide = lines.some((line) => line.newLine !== undefined) ? "new" : "old"
  const numbers = lines.flatMap((line) => (side === "new" ? (line.newLine ?? []) : (line.oldLine ?? [])))
  return { side, start: Math.min(...numbers), end: Math.max(...numbers) }
}

export interface Located {
  /** The side the range resolved on; none for an excerpt or a whole hunk. */
  side?: LineSide
  /** The rows the range selects, in order. A whole diff selects its edits; a whole excerpt nothing. */
  rows: number[]
}

/**
 * The rows a range selects. A diff resolves on the new side unless the range names one, falling back to a removed
 * line only when the start has no new row. Each line resolves to one row: a context row answers either side. A
 * reversed range, a line the hunk does not show, or a range across an @@ header is an error, and an excerpt's range
 * names no side and stays inside it.
 */
export function locate({ lines, diff }: Lines, range?: CodeRange): Read<Located> {
  if (!range) return { rows: diff ? lines.flatMap((line, i) => (line.kind === "add" || line.kind === "del" ? [i] : [])) : [] }
  const { start, end } = range
  const span = start === end ? `line ${start}` : `lines ${start}-${end}`
  if (end < start) return { error: `${span} run backwards` }
  if (!diff) {
    if (range.side) return { error: "an excerpt shows one revision, so its lines name no side" }
    const first = lines[0]?.newLine ?? 0
    const last = lines.at(-1)?.newLine ?? 0
    if (start < first || end > last) return { error: `${span} ${start === end ? "is" : "are"} outside the excerpt's ${first}-${last}` }
    return { rows: lines.flatMap((line, i) => (line.newLine! >= start && line.newLine! <= end ? [i] : [])) }
  }
  const index = (side: LineSide) => new Map(lines.flatMap((line, i) => ((side === "new" ? line.newLine : line.oldLine) === undefined ? [] : [[side === "new" ? line.newLine! : line.oldLine!, i] as const])))
  const onNew = index("new")
  const side = range.side ?? (onNew.has(start) ? "new" : lines.some((line) => line.kind === "del" && line.oldLine === start) ? "old" : undefined)
  if (!side) return { error: `line ${start} is not in the diff` }
  const rows = side === "new" ? onNew : index("old")
  const found: number[] = []
  for (let line = start; line <= end; line++) {
    const row = rows.get(line)
    if (row === undefined) return { error: `${range.side || line !== start ? `${side} ` : ""}line ${line} is not in the diff` }
    found.push(row)
  }
  if (new Set(found.map((row) => lines[row]!.section)).size > 1) return { error: `${span} cross an @@ header` }
  return { side, rows: found }
}

export interface Scope {
  /** Files in the order the scope first names them, each with its hunks in source order. */
  files: { path: string; hunks: string[] }[]
  /** Changed rows shown, each file line counted once: a replacement is one deletion and one addition. */
  additions: number
  deletions: number
  /** Edits two hunks both show, as `<path> <side> line <n>`, with the two hunk ids. */
  overlaps: { at: string; hunks: [string, string] }[]
}

/**
 * The changes a node opens: its hunks grouped by file, and totals counted from unique changed rows by file, side and
 * line, never from headers, context or newline markers. Hunks whose lines do not read count nothing.
 */
export function scopeOf(hunks: readonly { id: string; anchor: CodeAnchor; code?: string; diff?: string }[]): Scope {
  const files = new Map<string, { id: string; first: number }[]>()
  const seen = new Map<string, string>()
  const overlaps: Scope["overlaps"] = []
  let additions = 0
  let deletions = 0
  for (const hunk of hunks) {
    const anchor = tryParseAnchor(hunk.anchor)
    const read = readLines(hunk)
    if (!anchor || failed(read)) continue
    const file = files.get(anchor.path) ?? files.set(anchor.path, []).get(anchor.path)!
    file.push({ id: hunk.id, first: anchor.start })
    for (const line of read.lines) {
      if (line.kind !== "add" && line.kind !== "del") continue
      const key = `${anchor.path} ${line.kind === "add" ? `new line ${line.newLine}` : `old line ${line.oldLine}`}`
      const other = seen.get(key)
      if (other !== undefined) {
        if (other !== hunk.id && !overlaps.some((item) => item.hunks[0] === other && item.hunks[1] === hunk.id)) overlaps.push({ at: key, hunks: [other, hunk.id] })
        continue
      }
      seen.set(key, hunk.id)
      if (line.kind === "add") additions++
      else deletions++
    }
  }
  return { files: [...files].map(([path, items]) => ({ path, hunks: items.sort((a, b) => a.first - b.first).map((item) => item.id) })), additions, deletions, overlaps }
}
