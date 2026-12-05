import { useCallback, useEffect, useState, useSyncExternalStore } from "react"

export type Theme = "light" | "dark"

const STORAGE_KEY = "lighttable:theme"
const DARK = "(prefers-color-scheme: dark)"

function subscribeMedia(query: string) {
  return (onChange: () => void) => {
    const media = window.matchMedia(query)
    media.addEventListener("change", onChange)
    return () => media.removeEventListener("change", onChange)
  }
}

export function useMediaQuery(query: string): boolean {
  return useSyncExternalStore(subscribeMedia(query), () => window.matchMedia(query).matches)
}

/** The page follows the system until someone picks a theme; the pick is remembered on this device. */
export function useTheme(): [Theme, (theme: Theme) => void] {
  const systemDark = useMediaQuery(DARK)
  const [chosen, setChosen] = useState<Theme | undefined>(() => {
    const value = document.documentElement.dataset.theme
    return value === "light" || value === "dark" ? value : undefined
  })

  useEffect(() => {
    if (chosen) document.documentElement.dataset.theme = chosen
  }, [chosen])

  const choose = useCallback((theme: Theme) => {
    setChosen(theme)
    try {
      localStorage.setItem(STORAGE_KEY, theme)
    } catch {
      // Private windows can refuse storage; the choice still holds for this visit.
    }
  }, [])

  return [chosen ?? (systemDark ? "dark" : "light"), choose]
}
