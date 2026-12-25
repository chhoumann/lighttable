import { spawnSync } from "node:child_process"

/** git's stdout, or null when it exits non-zero. Never takes the repo's optional locks, so it cannot race the user's own git. */
export function git(repo: string, args: string[]): string | null {
  const result = spawnSync("git", ["-C", repo, "--no-optional-locks", ...args], { maxBuffer: 512 * 1024 * 1024, encoding: "utf8" })
  return result.status === 0 ? result.stdout : null
}

/** The full SHA of the commit `ref` names in `repo`, or null when it names none. */
export function resolveCommit(repo: string, ref: string): string | null {
  return git(repo, ["rev-parse", "--verify", "--end-of-options", `${ref}^{commit}`])?.trim() ?? null
}
