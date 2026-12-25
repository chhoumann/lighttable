import { useEffect, useRef, useState } from "react"

export function useCopy() {
  const [copied, setCopied] = useState(false)
  const timer = useRef<number | undefined>(undefined)
  useEffect(() => () => window.clearTimeout(timer.current), [])
  async function copy(text: string) {
    try {
      await navigator.clipboard.writeText(text)
    } catch {
      // Off a secure origin, such as a page opened from disk, only the old way may write.
      const field = document.body.appendChild(Object.assign(document.createElement("textarea"), { value: text }))
      field.select()
      const done = document.execCommand("copy")
      field.remove()
      if (!done) return
    }
    setCopied(true)
    window.clearTimeout(timer.current)
    // Long enough to see the check before the copy icon returns.
    timer.current = window.setTimeout(() => setCopied(false), 1600)
  }
  return { copied, copy }
}
