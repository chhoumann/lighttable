import { FileStack, LayoutDashboard, Network, Route as RouteIcon, Scale, ShieldAlert, ShieldCheck, type LucideIcon } from "lucide-react"
import type { ComponentType } from "react"
import type { CorePageId, ReviewDefinition } from "../../types/review"
import { useReview } from "../ReviewContext"
import { architectureTabs } from "./architectureTabs"
import type { Route } from "../router"

export interface PageEntry {
  key: string
  label: string
  icon: ComponentType<{ size?: number }>
  route: Route
  keywords?: string[]
}

interface CorePage {
  id: CorePageId
  label: string
  icon: LucideIcon
  route: Route
  keywords: string[]
  /** A core page shows only when the review has its data or replaces it. */
  available: (review: ReviewDefinition) => boolean
}

export const CORE_PAGES: CorePage[] = [
  { id: "overview", label: "Overview", icon: LayoutDashboard, route: { page: "overview" }, keywords: ["summary", "verdict"], available: () => true },
  {
    id: "implications",
    label: "Implications",
    icon: ShieldAlert,
    route: { page: "implications" },
    keywords: ["merge risk", "alignment", "impact", "verification", "rollback", "2am", "playbook", "blind spots", "detection"],
    available: (review) => Boolean(review.implications || review.pages?.implications),
  },
  {
    id: "architecture",
    label: "Architecture",
    icon: Network,
    route: { page: "architecture" },
    keywords: ["system", "map", "before", "after", "ui state flow", "backend side effects", "file tree", "refactor", "database", "schema", "tables", "migrations"],
    available: (review) => architectureTabs(review).length > 0 || Boolean(review.pages?.architecture),
  },
  { id: "journeys", label: "User journeys", icon: RouteIcon, route: { page: "journeys" }, keywords: ["screens", "screenshots", "flows"], available: (review) => Boolean(review.journeys?.screens.length || review.pages?.journeys) },
  { id: "decisions", label: "Decisions", icon: Scale, route: { page: "decisions" }, keywords: ["rationale", "audit"], available: (review) => Boolean(review.decisions?.length || review.pages?.decisions) },
  { id: "proof", label: "Proof & rollout", icon: ShieldCheck, route: { page: "proof" }, keywords: ["tests", "evidence", "deploy"], available: (review) => Boolean(review.proof || review.pages?.proof) },
]

export const SUBSYSTEM_ICON = FileStack

/** Core pages the review has, then the review's own extra pages. */
export function usePages(): PageEntry[] {
  const { review } = useReview()
  return [
    ...CORE_PAGES.filter((page) => page.available(review)).map((page) => ({
      key: page.id,
      label: page.label,
      icon: page.icon,
      route: page.route,
      keywords: page.keywords,
    })),
    ...(review.extraRoutes ?? []).map((extra) => ({
      key: `x-${extra.id}`,
      label: extra.label,
      icon: extra.icon ?? FileStack,
      route: { page: "extra", id: extra.id } as Route,
      keywords: extra.keywords,
    })),
  ]
}
