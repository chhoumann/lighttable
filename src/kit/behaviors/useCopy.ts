import { useEffect, useRef, useState } from "react"

export function useCopy() {
  const [copied, setCopied] = useState(false)
  const timer = useRef<number | undefined>(undefined)
  useEffect(() => () => window.clearTimeout(timer.current), [])

  async function copy(text: string) {
    try {
      if (!navigator.clipboard?.writeText) return
      await navigator.clipboard.writeText(text)
    } catch {
      // Clipboard access can be denied even on a secure origin.
      return
    }
    setCopied(true)
    window.clearTimeout(timer.current)
    // Give the reader a beat to see the checkmark before restoring the copy action.
    timer.current = window.setTimeout(() => setCopied(false), 1600)
  }

  return { copied, copy }
}
