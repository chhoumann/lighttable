import { FileStack, LayoutDashboard, Network, Route as RouteIcon, type LucideIcon } from "lucide-react"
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
  /** A core page shows only when the review has its data. */
  available: (review: ReviewDefinition) => boolean
}

export const CORE_PAGES: CorePage[] = [
  { id: "overview", label: "Overview", icon: LayoutDashboard, route: { page: "overview" }, keywords: ["summary", "verdict"], available: () => true },
  {
    id: "architecture",
    label: "Architecture",
    icon: Network,
    route: { page: "architecture" },
    keywords: ["system", "map", "before", "after", "ui state flow", "backend side effects", "file tree", "refactor", "database", "schema", "tables", "migrations"],
    available: (review) => architectureTabs(review).length > 0,
  },
  { id: "journeys", label: "User journeys", icon: RouteIcon, route: { page: "journeys" }, keywords: ["screens", "screenshots", "flows"], available: (review) => Boolean(review.journeys?.screens.length) },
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
