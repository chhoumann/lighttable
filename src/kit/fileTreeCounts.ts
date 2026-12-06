import type { FileTreeNode } from "../types/review"

export const isLeafFile = (node: FileTreeNode) => typeof node.status === "string" && node.children.length === 0

function* walk(node: FileTreeNode): Generator<FileTreeNode> {
  yield node
  for (const child of node.children) yield* walk(child)
}

export interface FileTreeCounts {
  /** What the filter counts: the files a tree lists, or its directories when it lists no file and sums each one's files in directCounts. */
  unit: "file" | "directory"
  /** Whether the filter counts this node. */
  counts: (node: FileTreeNode) => boolean
  all: number
  byKind: Map<string, number>
  directories: number
}

/** The counts a file tree's filter shows, so a tree of 646 files in 66 directories reads All (646). */
export function fileTreeCounts(root: FileTreeNode): FileTreeCounts {
  const nodes = [...walk(root)]
  const files = nodes.filter(isLeafFile)
  const unit = files.length ? "file" : "directory"
  const counted = unit === "file" ? files : nodes
  const byKind = new Map<string, number>()
  for (const node of counted) byKind.set(node.kind, (byKind.get(node.kind) ?? 0) + 1)
  return { unit, counts: unit === "file" ? isLeafFile : () => true, all: counted.length, byKind, directories: nodes.length - files.length }
}
