import { spawnSync } from "node:child_process"

/*
  The read-only git the CLI runs against a target repo, and the one way it
  counts a pinned diff, so init and verify cannot count it differently.
*/

/** git's stdout, or null when it exits non-zero. Never takes the repo's optional locks, so it cannot race the user's own git. */
export function git(repo: string, args: string[]): string | null {
  const result = spawnSync("git", ["-C", repo, "--no-optional-locks", ...args], { maxBuffer: 256 * 1024 * 1024, encoding: "utf8" })
  return result.status === 0 ? result.stdout : null
}

/** The full SHA of the commit `ref` names in `repo`, or null when it names none. */
export function resolveCommit(repo: string, ref: string): string | null {
  return git(repo, ["rev-parse", "--verify", "--end-of-options", `${ref}^{commit}`])?.trim() ?? null
}

interface RepoState {
  head: string | undefined
  status: string | null
}

export function snapshotRepoState(repo: string): RepoState {
  return { head: git(repo, ["rev-parse", "HEAD"])?.trim(), status: git(repo, ["status", "--short"]) }
}

export function sameRepoState(a: RepoState, b: RepoState): boolean {
  return a.head === b.head && a.status === b.status
}

export interface NumstatRow {
  path: string
  additions: number
  deletions: number
}

export interface DiffCounts {
  fileCount: number
  additions: number
  deletions: number
}

export interface DiffFile extends NumstatRow {
  status: string
  oldPath: string | null
  binary: boolean
}

const DIFF_OPTIONS = ["-z", "--find-renames=50%", "--diff-algorithm=myers"]

function readNumstat(repo: string, base: string, head: string) {
  const out = git(repo, ["diff", "--numstat", ...DIFF_OPTIONS, base, head])
  if (out === null) return null
  // With -z a row is "<add>\t<del>\t<path>\0", or "<add>\t<del>\t\0<old>\0<new>\0" for a rename.
  const fields = out.split("\0")
  const rows: (NumstatRow & { binary: boolean })[] = []
  for (let i = 0; i < fields.length - 1; i++) {
    const [add, del, ...rest] = fields[i]!.split("\t")
    let path = rest.join("\t") // A path may itself contain tabs.
    if (!path) {
      i += 2
      path = fields[i]!
    }
    const binary = add === "-" || del === "-"
    rows.push({ path, binary, additions: binary ? 0 : Number(add), deletions: binary ? 0 : Number(del) })
  }
  return rows
}

/** The changed files of base..head, counting a binary file's lines as zero. */
export function numstat(repo: string, base: string, head: string): NumstatRow[] | null {
  return readNumstat(repo, base, head)
}

export function diffFiles(repo: string, base: string, head: string): DiffFile[] | null {
  const out = git(repo, ["diff", "--name-status", ...DIFF_OPTIONS, base, head])
  const rows = readNumstat(repo, base, head)
  if (out === null || rows === null) return null
  const fields = out.split("\0")
  const files: DiffFile[] = []
  let i = 0
  for (const row of rows) {
    const status = fields[i++]!
    const first = fields[i++]!
    const path = /^[RC]/.test(status) ? fields[i++] : first
    if (path !== row.path) return null
    files.push({ ...row, status, oldPath: status === "A" ? null : first })
  }
  return files
}

export function diffCounts(rows: readonly NumstatRow[]): DiffCounts {
  return { fileCount: rows.length, additions: rows.reduce((sum, row) => sum + row.additions, 0), deletions: rows.reduce((sum, row) => sum + row.deletions, 0) }
}
