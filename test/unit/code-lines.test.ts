import assert from "node:assert/strict"
import { readdirSync, readFileSync } from "node:fs"
import path from "node:path"
import { test } from "node:test"
import { CodeViewer } from "@chhoumann/lighttable"
import { createElement } from "react"
import { renderToStaticMarkup } from "react-dom/server"
import { envelope, failed, locate, readDiff, readLines, scopeOf, type Lines } from "../../src/kit/code/lines.ts"
import type { CodeRange } from "../../src/types/review.ts"
import { FIXTURES, ROOT } from "../helpers.ts"

/*
  The shared line contract, row by row. Every expected row below is written
  out by hand from the diff text, not computed by the code under test.
*/

const SHA = "a".repeat(40)
const diffOf = (diff: string, anchor = `${SHA}:src/a.ts:1-1`): Lines => {
  const read = readLines({ anchor, diff })
  if (failed(read)) throw new Error(read.error)
  return read
}
const rows = (read: Lines) => read.lines.map(({ kind, oldLine, newLine, text }) => [kind, oldLine ?? null, newLine ?? null, text])
const errorOf = (diff: string) => {
  const read = readDiff(diff)
  return failed(read) ? read.error : null
}
const at = (read: Lines, range?: CodeRange) => {
  const found = locate(read, range)
  return failed(found) ? found.error : found
}

test("a header's omitted counts are one, and each row carries the old and new numbers it shows", () => {
  assert.deepEqual(rows(diffOf("@@ -3 +3 @@\n-a\n+b")), [
    ["header", null, null, "@@ -3 +3 @@"],
    ["del", 3, null, "a"],
    ["add", null, 3, "b"],
  ])
  assert.deepEqual(rows(diffOf("@@ -2,3 +2,4 @@ fn\n x\n-y\n+Y\n+Z\n w")), [
    ["header", null, null, "@@ -2,3 +2,4 @@ fn"],
    ["context", 2, 2, "x"],
    ["del", 3, null, "y"],
    ["add", null, 3, "Y"],
    ["add", null, 4, "Z"],
    ["context", 4, 5, "w"],
  ])
})

test("a zero count consumes no lines and the side sits after its start", () => {
  const added = diffOf("@@ -0,0 +1,2 @@\n+a\n+b")
  assert.deepEqual(rows(added).slice(1), [["add", null, 1, "a"], ["add", null, 2, "b"]])
  assert.deepEqual(added.lines[1]!.at, { old: 1, new: 1 })
  const slice = diffOf("@@ -9,0 +11,3 @@\n+a\n+b\n+c")
  assert.equal(slice.lines[1]!.at.old, 10, "an insertion after old line 9 sits before old line 10")
  const deletion = diffOf("@@ -5,2 +4,0 @@\n-a\n-b")
  assert.deepEqual(rows(deletion).slice(1), [["del", 5, null, "a"], ["del", 6, null, "b"]])
  assert.deepEqual(deletion.lines[1]!.at, { old: 5, new: 5 })
})

test("CodeViewer keeps an empty diff line distinct from one and two spaces", () => {
  const hunk = { id: "gap", title: "Two paragraphs", anchor: `${SHA}:notes.txt:1-5`, diff: "@@ -0,0 +1,5 @@\n+one\n+\n+ \n+  \n+two" }
  const html = renderToStaticMarkup(createElement(CodeViewer, { hunk, focusRange: { start: 1, end: 5 } }))
  const code = [...html.matchAll(/<span class="cv-code">(.*?)<\/span>/g)].map((match) => match[1])
  assert.deepEqual(code, ["@@ -0,0 +1,5 @@", "one", "", " ", "  ", "two"])
})

test("each malformed diff fails with where and why", () => {
  const cases: [string, string][] = [
    ["@@ -18,9 +18,13 @@\n x\n-a\n+b", "the diff's last section ends 7 old and 11 new lines short of its @@ counts"],
    ["@@ -1,2 +1,2 @@\n-a\n+b\n@@ -5 +5 @@\n-c\n+d", "the section above line 4 ends 1 old and 1 new line short of its @@ counts"],
    ["@@ -1 +1 @@\n-a\n+b\n c", "line 4 is outside any @@ section; its header's counts end the line before"],
    ["--- a/src/a.ts\n+++ b/src/a.ts\n@@ -1 +1 @@\n-a\n+b", "line 1: a diff starts at an @@ header"],
    ["@@ -1,2 +1,2 @@\n-a\n+b\nc", "line 4 needs a \" \", \"+\" or \"-\" prefix"],
    ["@@ -1,2 +1,2 @@\n a\n b", "the section at line 1 changes nothing; a diff shows an edit"],
    ["@@ -1,2 +1,2 @@\n-a\n+b\n c\n@@ -2 +2 @@\n-x\n+y", "line 5: @@ sections must run in order without overlapping"],
    ["@@ -5 +5 @@\n-a\n+b\n@@ -2 +2 @@\n-x\n+y", "line 4: @@ sections must run in order without overlapping"],
    ["@@ -0,1 +1 @@\n-a\n+b", "line 1: a side that shows lines starts at line 1 or later"],
    ["@@ -99999999999999999999 +1 @@\n-a\n+b", "line 1: an @@ count is too large"],
    ["@@ -1 +1 @@\n\\ No newline at end of file\n-a\n+b", "line 2: a \"\\\" marker follows a diff row"],
    ["@@ -1 +1,2 @@\n+a\n+b\n+c", "line 4: an added line past the section's new count"],
    ["", "line 1: a diff starts at an @@ header"],
  ]
  for (const [diff, error] of cases) assert.equal(errorOf(diff), error, JSON.stringify(diff))
})

test("git's no-final-newline marker belongs to the row before it", () => {
  const read = diffOf("@@ -1 +1 @@\n-a\n\\ No newline at end of file\n+a\n\\ No newline at end of file\n")
  assert.deepEqual(rows(read).slice(1), [["del", 1, null, "a"], ["add", null, 1, "a"]])
  assert.deepEqual(read.lines.map((line) => line.noNewline ?? false), [false, true, true])
})

test("a range resolves on the new side, falls back to a removed line, and an explicit old side picks the deletion", () => {
  const replace = diffOf("@@ -3 +3 @@\n-a\n+b", `${SHA}:src/a.ts:3-3`)
  assert.deepEqual(at(replace, { start: 3, end: 3 }), { side: "new", rows: [2] })
  assert.deepEqual(at(replace, { start: 3, end: 3, side: "old" }), { side: "old", rows: [1] })
  const removal = diffOf("@@ -2,3 +2,2 @@\n x\n-y\n z")
  assert.deepEqual(at(removal, { start: 3, end: 3 }), { side: "new", rows: [3] }, "new line 3 is the context row z")
  const pureDeletion = diffOf("@@ -7,2 +6,0 @@\n-a\n-b")
  assert.deepEqual(at(pureDeletion, { start: 7, end: 8 }), { side: "old", rows: [1, 2] })
  // A context row answers either side and maps to one row.
  assert.deepEqual(at(removal, { start: 2, end: 2, side: "old" }), { side: "old", rows: [1] })
  assert.deepEqual(at(removal, { start: 2, end: 2, side: "new" }), { side: "new", rows: [1] })
  // A multiline range skips rows of the other side.
  const mixed = diffOf("@@ -2,3 +2,4 @@\n x\n-y\n+Y\n+Z\n w")
  assert.deepEqual(at(mixed, { start: 2, end: 4 }), { side: "new", rows: [1, 3, 4] })
})

test("a reversed, absent, discontiguous or cross-header range is an error", () => {
  const two = diffOf("@@ -1 +1 @@\n-a\n+b\n@@ -5 +5 @@\n-c\n+d")
  assert.equal(at(two, { start: 5, end: 1 }), "lines 5-1 run backwards")
  assert.equal(at(two, { start: 999, end: 999 }), "line 999 is not in the diff")
  assert.equal(at(two, { start: 1, end: 5 }), "new line 2 is not in the diff")
  assert.equal(at(two, { start: 3, end: 3, side: "old" }), "old line 3 is not in the diff")
  const adjacent = diffOf("@@ -1 +1 @@\n-a\n+b\n@@ -3 +2 @@\n-c\n+d")
  assert.equal(at(adjacent, { start: 1, end: 2 }), "lines 1-2 cross an @@ header")
})

test("an excerpt numbers rows from its anchor, holds exactly the lines it names, and its ranges name no side", () => {
  const read = readLines({ anchor: `${SHA}:src/a.ts:10-12`, code: "a\nb\nc\n" })
  assert.ok(!failed(read))
  assert.deepEqual(rows(read), [["context", null, 10, "a"], ["context", null, 11, "b"], ["context", null, 12, "c"]])
  assert.deepEqual(at(read, { start: 11, end: 12 }), { rows: [1, 2] })
  assert.equal(at(read, { start: 9, end: 9 }), "line 9 is outside the excerpt's 10-12")
  assert.equal(at(read, { start: 11, end: 11, side: "new" }), "an excerpt shows one revision, so its lines name no side")
  assert.deepEqual(at(read), { rows: [] })
  const short = readLines({ anchor: `${SHA}:src/a.ts:10-14`, code: "a\nb\nc" })
  assert.deepEqual(short, { error: "the excerpt holds 3 lines, but its anchor names 5 (10-14)" })
})

test("a whole diff selects its edits, and its anchor names its new lines, or its old lines when it shows none", () => {
  const read = diffOf("@@ -2,3 +2,4 @@\n x\n-y\n+Y\n+Z\n w")
  assert.deepEqual(at(read), { rows: [2, 3, 4] })
  assert.deepEqual(envelope(read), { side: "new", start: 2, end: 5 })
  assert.deepEqual(envelope(diffOf("@@ -7,2 +6,0 @@\n-a\n-b")), { side: "old", start: 7, end: 8 })
  assert.deepEqual(envelope(diffOf("@@ -1 +1 @@\n-a\n+b\n@@ -9,0 +10,2 @@\n+c\n+d")), { side: "new", start: 1, end: 11 })
})

test("every hunk the fixtures and demos ship reads, and every note on one resolves", () => {
  const packets = [
    ...readdirSync(FIXTURES).map((name) => path.join(FIXTURES, name)),
    ...readdirSync(path.join(ROOT, "examples", "demo"), { withFileTypes: true }).filter((entry) => entry.isDirectory()).map((entry) => path.join(ROOT, "examples", "demo", entry.name)),
  ]
  const problems: string[] = []
  let hunks = 0
  for (const dir of packets) {
    const core = JSON.parse(readFileSync(path.join(dir, "data", "review-core.json"), "utf8"))
    for (const hunk of core.hunks ?? []) {
      hunks++
      const read = readLines(hunk)
      if (failed(read)) {
        problems.push(`${path.basename(dir)} ${hunk.id}: ${read.error}`)
        continue
      }
      for (const note of hunk.annotations ?? []) {
        const found = locate(read, { start: note.line, end: note.line })
        if (failed(found)) problems.push(`${path.basename(dir)} ${hunk.id} note ${note.line}: ${found.error}`)
      }
    }
  }
  assert.ok(hunks >= 20, `${hunks} hunks`)
  assert.deepEqual(problems, [])
})

test("a node's scope lists files as it first names them, hunks in source order, and counts each changed line once", () => {
  const hunk = (id: string, anchor: string, diff: string) => ({ id, anchor: `${SHA}:${anchor}`, diff })
  const scope = scopeOf([
    hunk("b-late", "src/b.ts:20-21", "@@ -20 +20,2 @@\n-old\n+new\n+more"),
    hunk("a", "src/a.ts:3-3", "@@ -3 +3 @@\n-x\n+y"),
    hunk("b-early", "src/b.ts:2-3", "@@ -1,2 +2,2 @@\n ctx\n-gone\n+here"),
    // The same added line twice: counted once, and reported as an overlap.
    hunk("a-again", "src/a.ts:3-3", "@@ -3 +3 @@\n-x\n+y"),
  ])
  assert.deepEqual(scope.files, [
    { path: "src/b.ts", hunks: ["b-early", "b-late"] },
    { path: "src/a.ts", hunks: ["a", "a-again"] },
  ])
  // b-late: one removal, two additions; b-early: one and one; a: one and one. The context line counts nothing.
  assert.deepEqual([scope.additions, scope.deletions], [4, 3])
  assert.deepEqual(scope.overlaps, [{ at: "src/a.ts old line 3", hunks: ["a", "a-again"] }])
})
