import type { CodeHunk, FileTreeNode, StructuralBreakdown, StructuralFile, StructuralTag, ToneName } from "../types/review"
import { STRUCTURAL_TAGS } from "../types/vocab.ts"
import { tryParseAnchor } from "./code/anchors.ts"

export interface StructuralTagMeta {
  label: string
  short: string
  mechanical: boolean
  tone: ToneName
}

export const STRUCTURAL_TAG_META: Record<StructuralTag, StructuralTagMeta> = {
  moved: { label: "Moved", short: "Moved", mechanical: true, tone: "info" },
  renamed: { label: "Renamed", short: "Renamed", mechanical: true, tone: "info" },
  extracted: { label: "Extracted", short: "Extracted", mechanical: true, tone: "good" },
  inlined: { label: "Inlined", short: "Inlined", mechanical: true, tone: "info" },
  reformatted: { label: "Reformatted", short: "Reformatted", mechanical: true, tone: "unchanged" },
  edited: { label: "Edited", short: "Edited", mechanical: false, tone: "warn" },
}

/** True when a node carries structural tags and all of them are purely mechanical (no behavioral edit). */
export function isPurelyMechanical(tags: readonly StructuralTag[] | undefined): boolean {
  return Boolean(tags && tags.length > 0 && tags.every((tag) => STRUCTURAL_TAG_META[tag].mechanical))
}

/** Whether any node in a file tree carries structural tags or a breakdown. */
export function hasTreeStructuralData(root: FileTreeNode): boolean {
  if (root.structuralBreakdown || (root.structuralTags && root.structuralTags.length > 0)) return true
  return root.children.some(hasTreeStructuralData)
}

export function formatMechanicalPercent(breakdown: StructuralBreakdown): number {
  if (breakdown.mechanicalRatio !== undefined) return Math.round(breakdown.mechanicalRatio * 100)
  const total = breakdown.mechanicalLines + breakdown.behavioralLines
  return total > 0 ? Math.round((breakdown.mechanicalLines / total) * 100) : 0
}

/*
  data/structural.json holds what classify saw per file. The loader derives
  everything the kit draws from it: a hunk's tags and spans, clamped to the
  hunk's lines, and each file tree node's tags and breakdown, by path. Since
  nothing derived is stored per hunk or node, editing an anchor or the tree
  never leaves stale structure behind.
*/

/** Tags unique and in vocabulary order. */
export function normalizeTags(tags: Iterable<StructuralTag>): StructuralTag[] {
  const present = new Set(tags)
  return STRUCTURAL_TAGS.filter((tag) => present.has(tag))
}

/** Mechanical and behavioral lines summed over files, with how many had a grammar and how many carry each tag. */
export function summarizeFiles(files: readonly Pick<StructuralFile, "mechanicalLines" | "behavioralLines" | "supported" | "tags">[]): StructuralBreakdown {
  let mechanicalLines = 0
  let behavioralLines = 0
  let supportedFiles = 0
  const tagCounts: Partial<Record<StructuralTag, number>> = {}
  for (const file of files) {
    mechanicalLines += file.mechanicalLines
    behavioralLines += file.behavioralLines
    if (file.supported) supportedFiles++
    for (const tag of file.tags) tagCounts[tag] = (tagCounts[tag] ?? 0) + 1
  }
  const total = mechanicalLines + behavioralLines
  return {
    mechanicalLines,
    behavioralLines,
    mechanicalRatio: total > 0 ? Math.round((mechanicalLines / total) * 1000) / 1000 : 0,
    supportedFiles,
    unsupportedFiles: files.length - supportedFiles,
    tagCounts,
  }
}

/** A hunk's structure: its file's spans clamped to the hunk's lines, tagged by those spans, or by the file when none overlaps. */
export function hunkStructure(anchor: string, files: ReadonlyMap<string, StructuralFile>): Pick<CodeHunk, "structuralTags" | "structuralSpans"> {
  const parsed = tryParseAnchor(anchor)
  if (!parsed) return {}
  const { path, start, end } = parsed
  const file = files.get(path)
  if (!file) return {}
  const spans = file.spans
    .filter((span) => span.startLine <= end && (span.endLine ?? span.startLine) >= start)
    .map((span) => {
      const startLine = Math.max(start, span.startLine)
      const endLine = Math.min(end, span.endLine ?? span.startLine)
      return { startLine, ...(endLine > startLine && { endLine }), tag: span.tag, ...(span.detail && { detail: span.detail }) }
    })
  const tags = normalizeTags(spans.length > 0 ? spans.map((span) => span.tag) : file.tags)
  return { ...(tags.length > 0 && { structuralTags: tags }), ...(spans.length > 0 && { structuralSpans: spans }) }
}

/**
 * The tree with each node's structure from the files under it: a file node by its path (or old path), a directory
 * by its children's files, or by every classified file under its path when it lists no files.
 */
export function annotateFileTree(node: FileTreeNode, files: ReadonlyMap<string, StructuralFile>): FileTreeNode {
  return annotate(node, files).node
}

function annotate(node: FileTreeNode, files: ReadonlyMap<string, StructuralFile>): { node: FileTreeNode; files: StructuralFile[] } {
  if (typeof node.status === "string" && node.children.length === 0) {
    const file = files.get(node.path) ?? (node.oldPath ? files.get(node.oldPath) : undefined)
    if (!file) return { node, files: [] }
    return { node: { ...node, structuralTags: file.tags, structuralBreakdown: summarizeFiles([file]), ...(!file.supported && { semJiffSupported: false }) }, files: [file] }
  }
  const children = node.children.map((child) => annotate(child, files))
  const below = children.flatMap((child) => child.files)
  const scoped = below.length > 0 ? below : [...files.values()].filter((file) => node.path === "." || file.path === node.path || file.path.startsWith(`${node.path}/`))
  const structure = scoped.length > 0 ? { structuralTags: normalizeTags(scoped.flatMap((file) => file.tags)), structuralBreakdown: summarizeFiles(scoped) } : {}
  return { node: { ...node, ...structure, children: children.map((child) => child.node) }, files: scoped }
}
