import { useSyncExternalStore } from "react"

type Theme = "light" | "dark"

/** index.html sets <html data-theme> before paint; everything that depends on the theme watches it there. */
export function onTheme(changed: () => void): () => void {
  const observer = new MutationObserver(changed)
  observer.observe(document.documentElement, { attributes: true, attributeFilter: ["data-theme"] })
  return () => observer.disconnect()
}

export function useTheme(): [Theme, (theme: Theme) => void] {
  const theme = useSyncExternalStore(onTheme, () => document.documentElement.dataset.theme as Theme, () => "light" as const)
  return [theme, (next) => {
    try {
      localStorage.setItem("lighttable:theme", next)
    } catch {
      // Private windows can refuse storage; the pick still holds for this visit.
    }
    document.documentElement.dataset.theme = next
  }]
}

const TOKENS = ["background", "foreground", "card", "card-foreground", "popover", "popover-foreground", "primary", "primary-foreground", "secondary", "secondary-foreground", "muted", "muted-foreground", "accent", "accent-foreground", "destructive", "destructive-foreground", "success", "success-foreground", "border", "input", "ring", "radius", "font-sans", "font-mono", "chart-1", "chart-2", "chart-3", "chart-4", "chart-5"]

/** The live theme as CSS declarations, for a frame that cannot read this page. */
export function themeTokens(): Record<string, string> {
  const style = getComputedStyle(document.documentElement)
  return { ...Object.fromEntries(TOKENS.map((name) => [`--${name}`, style.getPropertyValue(`--${name}`).trim()])), "color-scheme": document.documentElement.dataset.theme ?? "light" }
}
