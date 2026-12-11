import type { CodeAnchor, CodeHunk } from "../../types/review"

export interface ParsedAnchor {
  sha: string
  path: string
  start: number
  end: number
}

const ANCHOR = /^([0-9a-f]{6,40}):(.+):(\d+)(?:-(\d+))?$/

/** A commit SHA as the kit and the CLI print it: its first nine characters. */
export const shortSha = (sha: string) => sha.slice(0, 9)

export function parseAnchor(anchor: CodeAnchor): ParsedAnchor {
  const match = ANCHOR.exec(anchor)
  if (!match) throw new Error(`Malformed code anchor "${anchor}". Expected "<sha>:<path>:<start>-<end>".`)
  const [, sha = "", path = "", start = "0", end] = match
  return { sha, path, start: Number(start), end: Number(end ?? start) }
}

/**
 * The source lines a verbatim excerpt holds. Its code may or may not end in
 * a newline, so a final empty line counts only when the anchor's range has
 * room for it, as when the range ends on a blank line.
 */
export function excerptLines(code: string, { start, end }: Pick<ParsedAnchor, "start" | "end">): string[] {
  const lines = code.split("\n")
  return lines.length > end - start + 1 && lines.at(-1) === "" ? lines.slice(0, -1) : lines
}

export function anchorLabel({ path, start, end }: ParsedAnchor): string {
  return start === end ? `${path}:${start}` : `${path}:${start}-${end}`
}

export function githubBlobUrl(repository: string, { sha, path, start, end }: ParsedAnchor): string {
  return `https://github.com/${repository}/blob/${sha}/${path}#L${start}-L${end}`
}

/** The hunk whose file and line range cover the anchor, if this review ships one. */
export function hunkForAnchor(hunks: readonly CodeHunk[], anchor: CodeAnchor): CodeHunk | undefined {
  const wanted = parseAnchor(anchor)
  return hunks.find((hunk) => {
    const have = parseAnchor(hunk.anchor)
    return have.path === wanted.path && have.start <= wanted.end && wanted.start <= have.end
  })
}

const LANGUAGES: Record<string, string> = {
  ts: "typescript",
  tsx: "typescript",
  mts: "typescript",
  cts: "typescript",
  js: "javascript",
  jsx: "javascript",
  mjs: "javascript",
  cjs: "javascript",
  json: "json",
  sql: "sql",
  graphql: "graphql",
  graphqls: "graphql",
  gql: "graphql",
  py: "python",
  sh: "bash",
  css: "css",
  html: "xml",
  xml: "xml",
  yml: "yaml",
  yaml: "yaml",
  md: "markdown",
  diff: "diff",
}

export function languageForPath(path: string): string {
  const extension = path.slice(path.lastIndexOf(".") + 1).toLowerCase()
  return LANGUAGES[extension] ?? "plaintext"
}
