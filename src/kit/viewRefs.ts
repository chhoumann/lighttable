import type { ArchitectureTab, Finding, ReviewDefinition, ViewRef } from "../types/review"
import type { ReviewIndex, EvidenceTarget } from "./ReviewContext"
import type { Route } from "./router"
import { narrativeRefs } from "./narrative/inline.ts"

/*
  Where a finding's `see` reference or a walkthrough citation leads: a page
  (a map, a screen, a primer, a lab) or the evidence drawer (code, data, a
  run's log). The brief's "Go deeper" links and the rail list only the
  pages the brief, the walkthrough or a finding cites, so nothing shows
  that nothing points at.
*/

export const VIEW_LABEL: Record<ArchitectureTab, string> = {
  system: "Architecture map",
  "ui-flow": "UI state flow",
  "side-effects": "Request side effects",
  "file-tree": "File tree",
  database: "Database schema",
}

export type RefTarget = { label: string; route: Route } | { label: string; evidence: EvidenceTarget }

/** How many things the evidence drawer lists: code, runs and data examples. */
export function evidenceCount(review: Pick<ReviewDefinition, "hunks" | "receipts" | "specimens">): number {
  return (review.hunks?.length ?? 0) + (review.receipts?.length ?? 0) + (review.specimens?.length ?? 0)
}

/** The label and destination of one reference from `finding`, or null when it points at nothing this review has. */
export function refTarget(ref: ViewRef, review: ReviewDefinition, index: ReviewIndex, finding?: Finding): RefTarget | null {
  const target = derivedTarget(ref, review, index, finding)
  return target && ref.label ? { ...target, label: ref.label } : target
}

function derivedTarget(ref: ViewRef, review: ReviewDefinition, index: ReviewIndex, finding?: Finding): RefTarget | null {
  switch (ref.kind) {
    case "hunk": {
      const hunk = index.hunks.get(ref.id)
      return hunk ? { label: `Code: ${hunk.title}`, evidence: { kind: "hunk", id: ref.id, line: ref.line } } : null
    }
    case "specimen": {
      const specimen = index.specimens.get(ref.id)
      return specimen ? { label: `Data: ${specimen.title}`, evidence: { kind: "specimen", id: ref.id } } : null
    }
    case "receipt": {
      const receipt = index.receipts.get(ref.id)
      if (!receipt) return null
      const atBase = receipt.sha.startsWith(review.meta.base)
      // "The same run" only when it is: the finding's own proof ran this command at the head.
      const proof = finding?.proof.kind === "executed" ? index.receipts.get(finding.proof.receiptId) : undefined
      const same = atBase && proof !== undefined && proof.id !== receipt.id && proof.command === receipt.command && proof.setup === receipt.setup
      const label = same ? "The same run at the base" : (receipt.label ?? `${atBase ? "Base" : "Head"} run: ${receipt.id}`)
      return { label, evidence: { kind: "receipt", id: ref.id } }
    }
    case "screen": {
      const screen = index.screens.get(ref.id)
      return screen ? { label: `Screen: ${screen.title}`, route: { page: "journeys", journeyId: screen.journeyId, screenId: screen.id } } : null
    }
    case "view":
      return { label: VIEW_LABEL[ref.view], route: { page: "architecture", tab: ref.view, nodeId: ref.id } }
    case "primer": {
      const primer = index.primers.get(ref.id)
      return primer ? { label: `Primer: ${primer.title}`, route: { page: "primer", id: ref.id } } : null
    }
    case "route": {
      const extra = review.extraRoutes?.find((item) => item.id === ref.id)
      return extra ? { label: extra.label, route: { page: "extra", id: ref.id } } : null
    }
    case "projection": {
      const proof = index.projections.get(ref.id)
      return proof || review.projectionFiles?.[ref.id] ? { label: `Extraction: ${proof?.projectionId ?? ref.id}`, evidence: { kind: "projection", id: ref.id } } : null
    }
  }
}

export interface DeeperPage {
  key: string
  label: string
  route: Route
  kind: "architecture" | "journeys" | "primer" | "extra"
}

/** The pages the brief's example, the walkthrough or a finding cites, once each, in the order they are first cited. */
export function citedPages(review: ReviewDefinition, index: ReviewIndex): DeeperPage[] {
  const pages = new Map<string, DeeperPage>()
  const add = (page: DeeperPage) => pages.has(page.key) || pages.set(page.key, page)
  const screens = new Set<string>()
  const example = review.brief.example
  if (example.kind === "screens") [example.beforeScreenId, example.afterScreenId].forEach((id) => screens.add(id))
  const walkthroughRefs = narrativeRefs(review.walkthrough, review.conceptMap).map((item) => item.ref as ViewRef)
  for (const refs of [walkthroughRefs, ...review.findings.map((finding) => finding.see ?? [])]) {
    for (const ref of refs) {
      if (ref.kind === "view") add({ key: `view:${ref.view}`, label: VIEW_LABEL[ref.view], route: { page: "architecture", tab: ref.view }, kind: "architecture" })
      else if (ref.kind === "screen") screens.add(ref.id)
      else if (ref.kind === "primer" && index.primers.has(ref.id)) add({ key: `primer:${ref.id}`, label: index.primers.get(ref.id)!.title, route: { page: "primer", id: ref.id }, kind: "primer" })
      else if (ref.kind === "route") {
        const extra = review.extraRoutes?.find((item) => item.id === ref.id)
        if (extra) add({ key: `route:${ref.id}`, label: extra.label, route: { page: "extra", id: ref.id }, kind: "extra" })
      }
    }
  }
  const shown = [...screens].filter((id) => index.screens.has(id))
  if (shown.length) add({ key: "journeys", label: shown.length === 1 ? "1 screen" : `${shown.length} screens`, route: { page: "journeys" }, kind: "journeys" })
  return [...pages.values()]
}
