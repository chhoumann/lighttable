import { useSyncExternalStore } from "react"
import type { ArchitectureTab } from "../types/review"
import { ARCHITECTURE_TABS } from "../types/vocab"

/*
  Hash routes, so a built dist/ works from any static host or file server
  with no rewrite rules. In a hub build #/ lists every review, and a review's
  pages live under #/r/<review>/: the brief at its root, finding/<id> (the
  brief with that finding open), architecture[/<tab>][/<node>],
  journeys[/<journey>/<screen>], primer/<id> and <extra route id>. A
  standalone build drops the #/r/<review> prefix, so #/ is its brief.
*/
export type Route =
  | { page: "brief"; findingId?: string }
  | { page: "architecture"; tab?: ArchitectureTab; nodeId?: string }
  | { page: "journeys"; journeyId?: string; screenId?: string }
  | { page: "primer"; id: string }
  | { page: "extra"; id: string }

export type AppLocation = { view: "hub" } | { view: "review"; reviewId: string; route: Route }

const ARCH_TABS = new Set<string>(ARCHITECTURE_TABS)

export function parseRoute(segments: string[]): Route {
  const [head, a, b] = segments
  switch (head) {
    case undefined:
    case "brief":
      return { page: "brief" }
    case "finding":
      return { page: "brief", findingId: a || undefined }
    case "architecture":
      if (a && ARCH_TABS.has(a)) return { page: "architecture", tab: a as ArchitectureTab, nodeId: b || undefined }
      return { page: "architecture", tab: "system", nodeId: a || undefined }
    case "journeys":
      return { page: "journeys", journeyId: a || undefined, screenId: b || undefined }
    case "primer":
      return a ? { page: "primer", id: a } : { page: "brief" }
    default:
      return { page: "extra", id: head }
  }
}

function routeSegments(route: Route): (string | undefined)[] {
  switch (route.page) {
    case "brief":
      return route.findingId ? ["finding", route.findingId] : []
    case "architecture":
      if (route.tab && route.tab !== "system") return ["architecture", route.tab, route.nodeId]
      return ["architecture", route.nodeId]
    case "journeys":
      return ["journeys", route.journeyId, route.journeyId ? route.screenId : undefined]
    case "primer":
      return ["primer", route.id]
    case "extra":
      return [route.id]
  }
}

function segmentsOf(hash: string): string[] {
  return hash.replace(/^#\/?/, "").split("/").filter(Boolean).map(decodeURIComponent)
}

/** `standalone` is the one review a standalone build shows, or null in a hub build. */
export function parseLocation(hash: string, standalone: string | null): AppLocation {
  const segments = segmentsOf(hash)
  if (standalone) return { view: "review", reviewId: standalone, route: parseRoute(segments) }
  const [head, reviewId, ...rest] = segments
  return head === "r" && reviewId ? { view: "review", reviewId, route: parseRoute(rest) } : { view: "hub" }
}

/** The prefix a review's routes sit under: none in a standalone build, `r/<id>` in a hub build. */
export function reviewBase(reviewId: string, standalone: boolean): string {
  return standalone ? "" : `r/${encodeURIComponent(reviewId)}`
}

export function routeHref(base: string, route: Route): string {
  const path = routeSegments(route)
    .filter((part): part is string => Boolean(part))
    .map(encodeURIComponent)
    .join("/")
  return "#/" + [base, path].filter(Boolean).join("/")
}

export const HUB_HREF = "#/"

/** Whether two routes render the same page, ignoring in-page selection. */
export function samePage(a: Route, b: Route): boolean {
  if (a.page !== b.page) return false
  if ((a.page === "primer" || a.page === "extra") && (b.page === "primer" || b.page === "extra")) return a.id === b.id
  return true
}

export function goTo(href: string, options?: { replace?: boolean }) {
  if (href === window.location.hash || (href === HUB_HREF && window.location.hash === "")) return
  if (options?.replace) {
    history.replaceState(history.state, "", href)
    window.dispatchEvent(new HashChangeEvent("hashchange"))
  } else {
    window.location.hash = href
  }
}

function subscribe(onChange: () => void) {
  window.addEventListener("hashchange", onChange)
  return () => window.removeEventListener("hashchange", onChange)
}

export function useHash(): string {
  return useSyncExternalStore(subscribe, () => window.location.hash)
}
