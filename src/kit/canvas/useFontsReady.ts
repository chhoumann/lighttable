import { useEffect, useState } from "react"

/** Becomes true once web fonts load, so text measured for layout uses the real font. */
export function useFontsReady(): boolean {
  const [ready, setReady] = useState(() => document.fonts.status === "loaded")
  useEffect(() => {
    if (ready) return
    let live = true
    document.fonts.ready.then(() => live && setReady(true))
    return () => {
      live = false
    }
  }, [ready])
  return ready
}
