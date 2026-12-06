import type { FileTreeNode, StructuralBreakdown, StructuralTag, ToneName } from "../types/review"
import { STRUCTURAL_TAGS } from "../types/vocab"

export interface StructuralTagMeta {
  label: string
  short: string
  mechanical: boolean
  tone: ToneName
}

export const STRUCTURAL_TAG_META: Record<StructuralTag, StructuralTagMeta> = {
  moved: { label: "Moved", short: "MOVED", mechanical: true, tone: "info" },
  renamed: { label: "Renamed", short: "RENAMED", mechanical: true, tone: "info" },
  extracted: { label: "Extracted", short: "EXTRACTED", mechanical: true, tone: "good" },
  inlined: { label: "Inlined", short: "INLINED", mechanical: true, tone: "info" },
  reformatted: { label: "Reformatted", short: "REFORMATTED", mechanical: true, tone: "unchanged" },
  edited: { label: "Edited", short: "EDITED", mechanical: false, tone: "warn" },
}

/** Keeps structural tags unique and in canonical vocabulary order. */
export function normalizeStructuralTags(tags: Iterable<StructuralTag>): StructuralTag[] {
  const present = new Set(tags)
  return STRUCTURAL_TAGS.filter((tag) => present.has(tag))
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
