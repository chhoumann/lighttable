import { spawnSync } from "node:child_process"
import { tryParseAnchor } from "./kit/code/anchors.ts"
import { envelope, failed, readDiff, readLines, type Line } from "./kit/code/lines.ts"

/*
  The read-only git the CLI and `lighttable map` run against a target repo,
  and the one way the CLI counts a pinned diff, so init and verify cannot
  count it differently.
*/

/** git's stdout, or null when it exits non-zero. Never takes the repo's optional locks, so it cannot race the user's own git. */
export function git(repo: string, args: string[], env?: NodeJS.ProcessEnv): string | null {
  const result = spawnSync("git", ["-C", repo, "--no-optional-locks", ...args], { env, maxBuffer: 256 * 1024 * 1024, encoding: "utf8" })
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

/**
 * git's zero-context patch of one file, from its first @@ header ("" when only its mode changed), with the rename
 * detection and diff algorithm that count the pinned diff, and never an external diff or text conversion. A side the
 * file does not exist on is null.
 */
function zeroContextPatch(repo: string, base: string, head: string, oldPath: string | null, newPath: string | null): string | null {
  const paths = [...new Set([oldPath, newPath].filter((file): file is string => file !== null))]
  const out = git(repo, ["diff", "-U0", "--no-color", "--no-ext-diff", "--no-textconv", ...DIFF_OPTIONS.slice(1), base, head, "--", ...paths])
  if (out === null) return null
  const at = out.search(/^@@ /m)
  return at === -1 ? "" : out.slice(at)
}

export function diffCounts(rows: readonly NumstatRow[]): DiffCounts {
  return { fileCount: rows.length, additions: rows.reduce((sum, row) => sum + row.additions, 0), deletions: rows.reduce((sum, row) => sum + row.deletions, 0) }
}

const shown = (line: string | undefined) => (line === undefined ? "no line" : JSON.stringify(line))

/**
 * Where a diff hunk departs from git, or null: every row's text against its side's blob, every context row on a line
 * git keeps and lines up, and every edit run inside one of git's zero-context edits, with the same lines and the same
 * boundary. Only a run of pure additions may show part of git's, as a slice of a long new file does.
 */
export function diffAgainstGit(repo: string, meta: { base: string; head: string }, hunk: { anchor: string; diff: string }, files: readonly DiffFile[], blob: (sha: string, file: string) => string[] | null): string | null {
  const read = readLines(hunk)
  const anchor = tryParseAnchor(hunk.anchor)
  if (failed(read) || !anchor) return null
  const { side } = envelope(read)
  const file = files.find((item) => (side === "new" ? item.path === anchor.path : item.oldPath === anchor.path))
  if (!file) return `${anchor.path} does not change between meta.base and meta.head`
  if (side === "new" && file.status.startsWith("D")) return `${anchor.path} is deleted at meta.head, so its diff has no new lines`
  if (file.binary) return `${anchor.path} is a binary file in the pinned diff`
  const paths = { old: file.oldPath, new: file.status.startsWith("D") ? null : file.path }
  const blobs = { old: paths.old ? blob(meta.base, paths.old) : [], new: paths.new ? blob(meta.head, paths.new) : [] }
  for (const line of read.lines) {
    for (const at of ["old", "new"] as const) {
      const number = at === "old" ? line.oldLine : line.newLine
      if (number === undefined) continue
      const path = paths[at]
      if (path === null) return `${anchor.path} is ${at === "old" ? "new at meta.head" : "deleted at meta.head"}, so its diff has no ${at} lines`
      const expected = blobs[at]?.[number - 1]
      if (expected !== line.text) return `the diff's ${at} side differs from ${at === "old" ? meta.base : meta.head}:${path} at line ${number}: git has ${shown(expected)}, the hunk has ${shown(line.text)}`
    }
  }
  const patch = zeroContextPatch(repo, meta.base, meta.head, paths.old, paths.new)
  const git = patch === null ? { error: "git diff failed" } : patch === "" ? { sections: [] } : readDiff(patch)
  if (failed(git)) return `git's diff of ${anchor.path} does not read: ${git.error}`
  const removes = (n: number) => git.sections.find((item) => item.oldCount > 0 && n >= item.oldStart && n < item.oldStart + item.oldCount)
  const adds = (n: number) => git.sections.find((item) => item.newCount > 0 && n >= item.newStart && n < item.newStart + item.newCount)
  for (const line of read.lines) {
    if (line.kind !== "context") continue
    const [o, n] = [line.oldLine!, line.newLine!]
    if (removes(o)) return `old line ${o} is context in the hunk, but git's diff removes it`
    if (adds(n)) return `new line ${n} is context in the hunk, but git's diff adds it`
    const moved = git.sections.filter((item) => (item.oldCount > 0 ? item.oldStart + item.oldCount - 1 : item.oldStart) < o).reduce((sum, item) => sum + item.newCount - item.oldCount, 0)
    if (n !== o + moved) return `context old line ${o} is new line ${o + moved} in git's diff, not ${n}`
  }
  const runs: Line[][] = []
  let last: Line | undefined
  for (const line of read.lines) {
    const edit = line.kind === "add" || line.kind === "del"
    if (edit && last && (last.kind === "add" || last.kind === "del") && last.section === line.section) runs.at(-1)!.push(line)
    else if (edit) runs.push([line])
    last = line
  }
  for (const run of runs) {
    const dels = run.flatMap((line) => (line.kind === "del" ? [line.oldLine!] : []))
    const ins = run.flatMap((line) => (line.kind === "add" ? [line.newLine!] : []))
    for (const o of dels) if (!removes(o)) return `old line ${o} is not a line git's diff removes`
    for (const n of ins) if (!adds(n)) return `new line ${n} is not a line git's diff adds`
    const edit = dels.length ? removes(dels[0]!)! : adds(ins[0]!)!
    const where = dels.length ? `old line ${dels[0]}` : `new line ${ins[0]}`
    if (dels.some((o) => removes(o) !== edit) || ins.some((n) => adds(n) !== edit)) return `the edit at ${where} joins two of git's edits`
    if (edit.oldCount > 0 && dels.length !== edit.oldCount) return `the edit at ${where} shows ${dels.length} of the ${edit.oldCount} lines git's diff removes there`
    if (edit.oldCount > 0 && edit.newCount > 0 && ins.length !== edit.newCount) return `the edit at ${where} shows ${ins.length} of the ${edit.newCount} lines git's diff adds there`
    const oldAt = edit.oldCount > 0 ? edit.oldStart : edit.oldStart + 1
    if (run[0]!.at.old !== oldAt) return `the edit at ${where} follows old line ${run[0]!.at.old - 1}, but git's follows old line ${oldAt - 1}`
    const newAt = edit.newCount > 0 ? edit.newStart : edit.newStart + 1
    if (edit.oldCount > 0 && run[0]!.at.new !== newAt) return `the edit at ${where} comes before new line ${run[0]!.at.new}, but git's comes before new line ${newAt}`
  }
  return null
}
