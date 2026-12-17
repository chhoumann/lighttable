import hljs from "highlight.js/lib/core"
import bash from "highlight.js/lib/languages/bash"
import css from "highlight.js/lib/languages/css"
import diff from "highlight.js/lib/languages/diff"
import graphql from "highlight.js/lib/languages/graphql"
import javascript from "highlight.js/lib/languages/javascript"
import json from "highlight.js/lib/languages/json"
import markdown from "highlight.js/lib/languages/markdown"
import plaintext from "highlight.js/lib/languages/plaintext"
import python from "highlight.js/lib/languages/python"
import sql from "highlight.js/lib/languages/sql"
import typescript from "highlight.js/lib/languages/typescript"
import xml from "highlight.js/lib/languages/xml"
import yaml from "highlight.js/lib/languages/yaml"
import type { CodeHunk } from "../../types/review"
import { excerptLines, languageForPath, parseAnchor, type ParsedAnchor } from "./anchors"

let highlighter: typeof hljs | undefined
function languages() {
  if (highlighter) return highlighter
  highlighter = hljs.newInstance()
  const grammars = { bash, css, diff, graphql, javascript, json, markdown, plaintext, python, sql, typescript, xml, yaml }
  for (const [name, language] of Object.entries(grammars)) highlighter.registerLanguage(name, language)
  return highlighter
}

export type RowKind = "context" | "add" | "del" | "header"

export interface CodeRow {
  kind: RowKind
  oldLine?: number
  newLine?: number
  text: string
  /** Highlighted HTML for the text. highlight.js escapes the source. */
  html: string
}

const HEADER = /^@@ -(\d+)(?:,\d+)? \+(\d+)(?:,\d+)? @@(.*)$/

function excerptRows(code: string, anchor: ParsedAnchor): CodeRow[] {
  return excerptLines(code, anchor).map((text, index) => ({ kind: "context", newLine: anchor.start + index, text, html: "" }))
}

function diffRows(diffText: string): CodeRow[] {
  const rows: CodeRow[] = []
  let oldLine = 0
  let newLine = 0
  for (const line of diffText.replace(/\n$/, "").split("\n")) {
    const header = HEADER.exec(line)
    if (header) {
      oldLine = Number(header[1])
      newLine = Number(header[2])
      rows.push({ kind: "header", text: line, html: "" })
    } else if (line.startsWith("+")) {
      rows.push({ kind: "add", newLine: newLine++, text: line.slice(1), html: "" })
    } else if (line.startsWith("-")) {
      rows.push({ kind: "del", oldLine: oldLine++, text: line.slice(1), html: "" })
    } else if (!line.startsWith("\\")) {
      rows.push({ kind: "context", oldLine: oldLine++, newLine: newLine++, text: line.slice(1), html: "" })
    }
  }
  return rows
}

/*
  Highlighting line by line breaks multi-line comments and strings, so each
  side of the hunk is highlighted whole, then cut into lines. A span still
  open at a line break is closed there and reopened on the next line.
*/
function splitHighlighted(html: string): string[] {
  const open: string[] = []
  return html.split("\n").map((line) => {
    const prefix = open.join("")
    for (const match of line.matchAll(/<(\/?)span([^>]*)>/g)) {
      if (match[1]) open.pop()
      else open.push(`<span${match[2]}>`)
    }
    return prefix + line + "</span>".repeat(open.length)
  })
}

function highlightSide(rows: CodeRow[], language: string) {
  if (rows.length === 0) return
  const { value } = languages().highlight(rows.map((row) => row.text).join("\n"), { language, ignoreIllegals: true })
  splitHighlighted(value).forEach((html, index) => {
    const row = rows[index]
    if (row) row.html = html
  })
}

function escapeHtml(text: string): string {
  return text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;")
}

export function hunkLanguage(hunk: CodeHunk): string {
  const language = hunk.language ?? languageForPath(parseAnchor(hunk.anchor).path)
  return languages().getLanguage(language) ? language : "plaintext"
}

export function buildRows(hunk: CodeHunk): CodeRow[] {
  const rows = hunk.diff !== undefined ? diffRows(hunk.diff) : excerptRows(hunk.code, parseAnchor(hunk.anchor))
  const language = hunkLanguage(hunk)
  highlightSide(rows.filter((row) => row.kind === "context" || row.kind === "add"), language)
  highlightSide(rows.filter((row) => row.kind === "del"), language)
  for (const row of rows) if (row.kind === "header") row.html = escapeHtml(row.text)
  return rows
}

/** The row a file line number points at: the new side first, then a removed line. */
export function rowIndexForLine(rows: readonly CodeRow[], line: number): number {
  const onNew = rows.findIndex((row) => row.newLine === line)
  return onNew !== -1 ? onNew : rows.findIndex((row) => row.kind === "del" && row.oldLine === line)
}
