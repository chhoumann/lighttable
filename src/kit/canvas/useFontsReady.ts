import { useSyncExternalStore } from "react"

const listeners = new Set<() => void>()
const ready = () => document.fonts.status === "loaded"

function subscribe(onChange: () => void) {
  listeners.add(onChange)
  if (listeners.size === 1 && !ready()) {
    document.fonts.ready.then(() => listeners.forEach((notify) => notify()))
  }
  return () => listeners.delete(onChange)
}

/** Once fonts load, all canvases can measure text with the real font. */
export function useFontsReady(): boolean {
  return useSyncExternalStore(subscribe, ready)
}
