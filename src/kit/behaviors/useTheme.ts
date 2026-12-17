import { useSyncExternalStore } from "react"

export type Theme = "light" | "dark"

const STORAGE_KEY = "lighttable:theme"
const DARK = "(prefers-color-scheme: dark)"

type Subscribe = (onChange: () => void) => () => void
const subscriptions = new Map<string, Subscribe>()

function subscribeMedia(query: string): Subscribe {
  let subscribe = subscriptions.get(query)
  if (!subscribe) {
    const media = window.matchMedia(query)
    subscribe = (onChange) => {
      media.addEventListener("change", onChange)
      return () => media.removeEventListener("change", onChange)
    }
    subscriptions.set(query, subscribe)
  }
  return subscribe
}

export function useMediaQuery(query: string): boolean {
  return useSyncExternalStore(subscribeMedia(query), () => window.matchMedia(query).matches)
}

/** The theme lives on <html data-theme>, set by index.html's script from storage or by the toggle; without one the system decides. */
function subscribeTheme(onChange: () => void) {
  const unsubscribeMedia = subscribeMedia(DARK)(onChange)
  const observer = new MutationObserver(onChange)
  observer.observe(document.documentElement, { attributes: true, attributeFilter: ["data-theme"] })
  return () => {
    unsubscribeMedia()
    observer.disconnect()
  }
}

function currentTheme(): Theme {
  const chosen = document.documentElement.dataset.theme
  if (chosen === "light" || chosen === "dark") return chosen
  return window.matchMedia(DARK).matches ? "dark" : "light"
}

function chooseTheme(theme: Theme) {
  document.documentElement.dataset.theme = theme
  try {
    localStorage.setItem(STORAGE_KEY, theme)
  } catch {
    // Private windows can refuse storage; the choice still holds for this visit.
  }
}

/** The page follows the system until someone picks a theme; the pick is remembered on this device. Every caller sees the same theme. */
export function useTheme(): [Theme, (theme: Theme) => void] {
  return [useSyncExternalStore(subscribeTheme, currentTheme), chooseTheme]
}
