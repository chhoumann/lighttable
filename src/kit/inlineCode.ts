import { createElement, type ReactNode } from "react"

/*
  Finding claims, asks and reasons may name code, and authors write it the
  way they would in Markdown: `listDeferredReversals()`. This renders each
  backtick span as <code> and leaves the rest as text. An unpaired backtick
  stays as written.
*/

const SPAN = /`([^`\n]+)`/g

export function inlineCode(text: string): ReactNode[] {
  const parts: ReactNode[] = []
  let last = 0
  for (const match of text.matchAll(SPAN)) {
    if (match.index > last) parts.push(text.slice(last, match.index))
    parts.push(createElement("code", { key: match.index, className: "lt-inline-code" }, match[1]))
    last = match.index + match[0].length
  }
  if (last < text.length) parts.push(text.slice(last))
  return parts
}
