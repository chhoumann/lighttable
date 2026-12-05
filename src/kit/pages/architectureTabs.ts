import type { ArchitectureTab, ReviewDefinition } from "../../types/review"

/** The change maps this review has data for, in tab order. A map without data has no tab. */
export function architectureTabs(review: ReviewDefinition): { id: ArchitectureTab; label: string }[] {
  const tabs: { id: ArchitectureTab; label: string }[] = []
  if (review.architecture?.nodes.length) tabs.push({ id: "system", label: "Before / After system map" })
  if (review.databaseSchema?.tables.length) tabs.push({ id: "database", label: "Database & schema" })
  if (review.uiComponentFlows?.length) tabs.push({ id: "ui-flow", label: "UI state flow" })
  if (review.backendSideEffectPaths?.length) tabs.push({ id: "side-effects", label: "Backend side effects" })
  if (review.fileTree) tabs.push({ id: "file-tree", label: "File tree" })
  return tabs
}
