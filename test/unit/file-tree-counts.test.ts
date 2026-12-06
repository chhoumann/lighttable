import assert from "node:assert/strict"
import { test } from "node:test"
import { fileTreeCounts } from "../../src/kit/fileTreeCounts.ts"
import type { FileTreeNode } from "../../src/types/review.ts"
import shop from "../fixtures/reviews/acme-shop-pr42/data/implications-risk.json" with { type: "json" }

/*
  FileTreeDiff's filter chips count what a reviewer checks against the PR:
  its files when the tree lists them, its directories when it lists none.
*/

const node = (path: string, kind: string, children: FileTreeNode[] = [], status?: string): FileTreeNode => ({
  path,
  kind,
  summary: "",
  fileCount: status ? 1 : children.length,
  additions: 1,
  deletions: 0,
  ...(status ? { status } : {}),
  children,
})

test("a tree that lists files counts its files, not its directories", () => {
  const tree = node(".", "modified-shared", [
    node("src", "new-feature", [node("src/refund.ts", "new-feature", [], "A"), node("src/order.ts", "modified-shared", [], "M")]),
    node("test", "tests", [node("test/refund.test.ts", "tests", [], "A")]),
  ])
  const counts = fileTreeCounts(tree)
  assert.equal(counts.unit, "file")
  assert.equal(counts.all, 3)
  assert.equal(counts.directories, 3)
  assert.deepEqual(Object.fromEntries(counts.byKind), { "new-feature": 1, "modified-shared": 1, tests: 1 })
})

test("a tree of directories alone counts its directories", () => {
  const tree = node(".", "modified-shared", [node("src", "new-feature"), node("test", "tests")])
  const counts = fileTreeCounts(tree)
  assert.equal(counts.unit, "directory")
  assert.equal(counts.all, 3)
  assert.equal(counts.directories, 3)
  assert.deepEqual(Object.fromEntries(counts.byKind), { "modified-shared": 1, "new-feature": 1, tests: 1 })
})

test("the shop fixture's All count is its PR's file count", () => {
  const tree = shop.refactorFileTree as FileTreeNode
  const counts = fileTreeCounts(tree)
  assert.equal(counts.all, tree.fileCount)
  assert.equal([...counts.byKind.values()].reduce((sum, count) => sum + count, 0), tree.fileCount)
})
