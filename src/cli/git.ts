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

/** The changed files of base..head as verify recounts them: renames at 50% similarity, the Myers diff, a binary file's lines as 0. */
export function numstat(repo: string, base: string, head: string): NumstatRow[] | null {
  const out = git(repo, ["diff", "--numstat", "-z", "--find-renames=50%", "--diff-algorithm=myers", base, head])
  if (out === null) return null
  // With -z a row is "<add>\t<del>\t<path>\0", or "<add>\t<del>\t\0<old>\0<new>\0" for a rename.
  const fields = out.split("\0")
  const rows: NumstatRow[] = []
  for (let i = 0; i < fields.length - 1; i++) {
    const [add = "-", del = "-", path = ""] = fields[i]!.split("\t")
    const renamed = path === ""
    rows.push({ path: renamed ? fields[i + 2]! : path, additions: add === "-" ? 0 : Number(add), deletions: del === "-" ? 0 : Number(del) })
    if (renamed) i += 2
  }
  return rows
}

export function diffCounts(rows: readonly NumstatRow[]): DiffCounts {
  return { fileCount: rows.length, additions: rows.reduce((sum, row) => sum + row.additions, 0), deletions: rows.reduce((sum, row) => sum + row.deletions, 0) }
}
