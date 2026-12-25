import type { DiffFile } from "./model.ts"

/*
  Reads git's diff output once, front to back. One git call prints three
  parts: `:mode mode sha sha status` records, `added deleted path` records,
  and the patch. The first two end each field with NUL, so no path is ever
  quoted or guessed at.
*/

export const DIFF_ARGS = ["diff", "-z", "--raw", "--numstat", "-p", "--no-color", "--no-ext-diff", "--no-textconv", "--submodule=short", "--find-renames=50%", "--diff-algorithm=myers"]

export function parseDiff(output: string): DiffFile[] {
  let at = 0
  const field = () => {
    const end = output.indexOf("\0", at)
    if (end === -1) throw new Error("git's diff output ended inside a file record")
    const text = output.slice(at, end)
    at = end + 1
    return text
  }
  const files: DiffFile[] = []
  while (output[at] === ":") {
    const status = field().split(" ").at(-1)![0]!
    const first = field()
    const moved = status === "R" || status === "C"
    files.push({ path: moved ? field() : first, ...(moved && { oldPath: first }), status, additions: 0, deletions: 0, hunks: [] })
  }
  for (const file of files) {
    const [added, deleted, path] = field().split("\t")
    // A rename leaves the path empty here and names both sides in the next two fields.
    if (!path) at = output.indexOf("\0", output.indexOf("\0", at) + 1) + 1
    if (added === "-") file.binary = true
    else [file.additions, file.deletions] = [Number(added), Number(deleted)]
  }
  if (output[at] === "\0") at++

  // Every content line of a patch has a prefix, so only a header can start with "diff --git" or "@@".
  let index = -1
  let start = -1
  // A file that became a symlink, or the reverse, is one record with two sections: the old file removed, the new one added.
  let sections = 0
  const close = (end: number) => {
    if (start !== -1) files[index]!.hunks.push(output.slice(start, end))
    start = -1
  }
  while (at < output.length) {
    const next = output.indexOf("\n", at)
    const end = next === -1 ? output.length : next + 1
    if (output.startsWith("diff --git ", at)) {
      close(at)
      if (files[index]?.status === "T" && sections === 1) sections = 2
      else [index, sections] = [index + 1, 1]
    } else if (output.startsWith("@@ ", at)) {
      close(at)
      start = at
    }
    at = end
  }
  close(output.length)
  if (index !== files.length - 1) throw new Error(`git listed ${files.length} changed files and showed ${index + 1}`)
  return files
}

export interface DiffLine {
  kind: "context" | "add" | "del"
  text: string
  /** The line's number before and after the change, on the sides that have it. */
  old?: number
  new?: number
  /** The parts of an edited line that differ from its counterpart, as [start, end) in order. */
  changed?: Range[]
  noNewline?: true
}

type Range = [start: number, end: number]
/** Words past this many a side are not aligned one by one: the whole stretch between the common ends counts as changed. */
const WORDS = 80

/** What differs between two versions of one line, word by word. None when too little is shared for marks to help. */
function edit(before: string, after: string): [Range[], Range[]] | undefined {
  const words = (text: string) => text.match(/\w+|\s+|[^\w\s]/g) ?? []
  const [a, b] = [words(before), words(after)]
  let head = 0
  while (head < a.length && head < b.length && a[head] === b[head]) head++
  let tail = 0
  while (tail < a.length - head && tail < b.length - head && a[a.length - 1 - tail] === b[b.length - 1 - tail]) tail++
  const [left, right] = [a.slice(head, a.length - tail), b.slice(head, b.length - tail)]
  const kept = left.length <= WORDS && right.length <= WORDS ? align(left, right) : []
  const shared = [...a.slice(0, head), ...a.slice(a.length - tail), ...kept.map(([i]) => left[i]!)].reduce((sum, word) => sum + word.trim().length, 0)
  if (shared === 0 || shared * 5 < Math.min(before.trim().length, after.trim().length) * 2) return undefined
  const ranges = (all: string[], count: number, same: Set<number>): Range[] => {
    const out: Range[] = []
    let at = all.slice(0, head).join("").length
    for (let i = 0; i < count; i++) {
      const end = at + all[head + i]!.length
      if (!same.has(i)) {
        if (out.at(-1)?.[1] === at) out.at(-1)![1] = end
        else out.push([at, end])
      }
      at = end
    }
    return out
  }
  return [ranges(a, left.length, new Set(kept.map(([i]) => i))), ranges(b, right.length, new Set(kept.map(([, k]) => k)))]
}

/** The longest common subsequence, as index pairs. Costs the product of the lengths, so callers bound them. */
function align(a: string[], b: string[]): [number, number][] {
  const width = b.length + 1
  const common = new Uint16Array((a.length + 1) * width)
  for (let i = a.length - 1; i >= 0; i--) for (let k = b.length - 1; k >= 0; k--) common[i * width + k] = a[i] === b[k] ? common[(i + 1) * width + k + 1]! + 1 : Math.max(common[(i + 1) * width + k]!, common[i * width + k + 1]!)
  const pairs: [number, number][] = []
  for (let i = 0, k = 0; i < a.length && k < b.length;) {
    if (a[i] === b[k]) pairs.push([i++, k++])
    else if (common[(i + 1) * width + k]! >= common[i * width + k + 1]!) i++
    else k++
  }
  return pairs
}

/** A hunk's lines with their numbers, and in each run of removals followed by as many additions, what each pair changed. */
export function hunkLines(hunk: string): { header: string; lines: DiffLine[] } {
  const rows = hunk.endsWith("\n") ? hunk.slice(0, -1).split("\n") : hunk.split("\n")
  const header = rows[0]!
  const starts = /^@@ -(\d+)(?:,\d+)? \+(\d+)/.exec(header)
  let [before, after] = [Number(starts?.[1] ?? 1), Number(starts?.[2] ?? 1)]
  const lines: DiffLine[] = []
  let dels: DiffLine[] = []
  let adds: DiffLine[] = []
  const pair = () => {
    if (dels.length === adds.length) dels.forEach((line, i) => {
      const both = edit(line.text, adds[i]!.text)
      if (both) [line.changed, adds[i]!.changed] = both
    })
    dels = []
    adds = []
  }
  for (let i = 1; i < rows.length; i++) {
    const text = rows[i]!.slice(1)
    const sign = rows[i]![0]
    if (sign === "\\") {
      if (lines.length) lines.at(-1)!.noNewline = true
    } else if (sign === "+") {
      adds.push({ kind: "add", text, new: after++ })
      lines.push(adds.at(-1)!)
    } else if (sign === "-") {
      if (adds.length) pair()
      dels.push({ kind: "del", text, old: before++ })
      lines.push(dels.at(-1)!)
    } else {
      pair()
      lines.push({ kind: "context", text, old: before++, new: after++ })
    }
  }
  pair()
  return { header, lines }
}

/** Unified lines as the two columns of a split view. Removals sit beside the additions that replaced them. */
export function splitRows(lines: DiffLine[]): [DiffLine | undefined, DiffLine | undefined][] {
  const rows: [DiffLine | undefined, DiffLine | undefined][] = []
  for (let i = 0; i < lines.length;) {
    if (lines[i]!.kind === "context") {
      rows.push([lines[i], lines[i]])
      i++
      continue
    }
    const dels: DiffLine[] = []
    const adds: DiffLine[] = []
    while (lines[i]?.kind === "del") dels.push(lines[i++]!)
    while (lines[i]?.kind === "add") adds.push(lines[i++]!)
    for (let k = 0; k < Math.max(dels.length, adds.length); k++) rows.push([dels[k], adds[k]])
  }
  return rows
}

/** Past this many differing lines on a side, the middle is shown as replaced whole: aligning it would cost the square of its length. */
const ALIGN = 600

/** Two outputs as the lines of one diff, for showing them side by side. */
export function compareLines(before: string[], after: string[]): DiffLine[] {
  let head = 0
  while (head < before.length && head < after.length && before[head] === after[head]) head++
  let tail = 0
  while (tail < before.length - head && tail < after.length - head && before[before.length - 1 - tail] === after[after.length - 1 - tail]) tail++
  const [a, b] = [before.slice(head, before.length - tail), after.slice(head, after.length - tail)]
  const same = (i: number, k: number): DiffLine => ({ kind: "context", text: before[i]!, old: i + 1, new: k + 1 })
  const middle: DiffLine[] = []
  const del = (i: number) => middle.push({ kind: "del", text: a[i]!, old: head + i + 1 })
  const add = (k: number) => middle.push({ kind: "add", text: b[k]!, new: head + k + 1 })
  let [i, k] = [0, 0]
  for (const [x, y] of [...(a.length <= ALIGN && b.length <= ALIGN ? align(a, b) : []), [a.length, b.length] as const]) {
    while (i < x) del(i++)
    while (k < y) add(k++)
    if (x < a.length) middle.push(same(head + i++, head + k++))
  }
  const lines = [...before.slice(0, head).map((_, i) => same(i, i)), ...middle, ...before.slice(before.length - tail).map((_, i) => same(before.length - tail + i, after.length - tail + i))]
  for (const [left, right] of splitRows(lines)) {
    const both = left?.kind === "del" && right?.kind === "add" ? edit(left.text, right.text) : undefined
    if (both) [left!.changed, right!.changed] = both
  }
  return lines
}
