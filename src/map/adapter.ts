import type { DynamicBoundary, ImportKind, ImportSite } from "../types/map.ts"

/*
  What a language adapter reads from source for `lighttable map`: each
  file's size, its exports, and the files it imports, resolved. An adapter
  never decides modules or structure; src/map/analyze.ts derives those from
  what every adapter returns.
*/

/** A workspace package: its name from its package.json, and its folder relative to the mapped root. */
export interface Workspace {
  name: string
  dir: string
}

export interface RepoContext {
  /** The mapped folder, absolute and with symlinks resolved. */
  root: string
  workspaces: readonly Workspace[]
  diff?: boolean
}

export interface ExtractedImport extends ImportSite {
  /** Imports used exclusively by a corresponding re-export site. */
  passThrough?: string[]
  /** The imported file, relative to the root: any file, which the caller keeps only when it is a mapped source file. */
  target: string
  kind: ImportKind
}

export interface ExtractedFile {
  path: string
  loc: number
  exports: string[]
  localExports: Set<string>
  imports: ExtractedImport[]
  dynamicBoundaries: DynamicBoundary[]
  /** Kept only for comparisons, never serialized into the map. */
  source?: string
  definitions?(): Map<string, string>
  /** Relative imports that named no file. */
  unresolved: number
}

export interface LanguageAdapter {
  id: string
  /** The file extensions it reads, with the dot. */
  extensions: readonly string[]
  /** Reads `files`, POSIX paths relative to the root. */
  extract(repo: RepoContext, files: readonly string[]): ExtractedFile[]
  /** The file `request` names from the file `from`, relative to the root, by the rules its imports resolve with. */
  resolve(repo: RepoContext, from: string, request: string): string | undefined
}

/** Physical lines: what an editor numbers, with no line after a final newline. */
export function physicalLines(text: string): number {
  if (!text) return 0
  return text.split("\n").length - (text.endsWith("\n") ? 1 : 0)
}
