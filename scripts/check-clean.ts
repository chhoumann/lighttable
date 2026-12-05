/*
  Fails when a term that must never appear in this repo does: in any tracked
  or untracked-not-ignored file, in a file's path, or in any commit message
  or author line in `git log --all`. It also fails on the em dash character.

    node scripts/check-clean.ts            the repo this script lives in
    node scripts/check-clean.ts --dir <d>  every file under <d>, no git

  The terms are stored base64-encoded and decoded at run time, because this
  file is scanned too.
*/
import { spawnSync } from "node:child_process"
import { readdirSync, readFileSync, statSync } from "node:fs"
import path from "node:path"
import { fileURLToPath } from "node:url"

const ENCODED =
  "aGVub3NpYQpoZW5vc2lhLWNsaWVudApoZW5vc2lhLWRldgpoZW5uaW5nCk0zNjUKTWljcm9zb2Z0IDM2NQpTaGFyZVBvaW50CkVudHJhClBSICM2NjYKUFIgIzY2MQpQUiAjNTk4ClBpIG1pZ3JhdGlvbgpDbGluZQpBZ2VudCBMb29rcwpDb25uZWN0IEhvb2s="
/** Terms this short also occur inside ordinary words, so they match only as whole words. */
const WHOLE_WORD_BELOW = 6
const EM_DASH = String.fromCharCode(0x2014)

export function forbiddenTerms(): string[] {
  return Buffer.from(ENCODED, "base64").toString("utf8").split("\n")
}

const escape = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")

const PATTERNS = forbiddenTerms().map((term) => ({
  term,
  pattern: new RegExp(term.length < WHOLE_WORD_BELOW ? `(?<![\\p{L}\\p{N}])${escape(term)}(?![\\p{L}\\p{N}])` : escape(term), "iu"),
}))

export interface Finding {
  where: string
  line: number
  term: string
}

/** Every forbidden term and em dash in `text`, one finding per line and term. */
export function scanText(text: string, where: string): Finding[] {
  const findings: Finding[] = []
  text.split("\n").forEach((line, index) => {
    for (const { term, pattern } of PATTERNS) if (pattern.test(line)) findings.push({ where, line: index + 1, term })
    if (line.includes(EM_DASH)) findings.push({ where, line: index + 1, term: "em dash" })
  })
  return findings
}

/** A file whose first 8 KB hold a NUL byte is binary, e.g. a PNG; only its path is scanned. */
function scanFile(file: string, shown: string): Finding[] {
  const bytes = readFileSync(file)
  const pathFindings = scanText(shown, `${shown} (path)`).map((finding) => ({ ...finding, line: 0 }))
  if (bytes.subarray(0, 8192).includes(0)) return pathFindings
  return [...pathFindings, ...scanText(bytes.toString("utf8"), shown)]
}

function walk(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const file = path.join(dir, name)
    return statSync(file).isDirectory() ? walk(file) : [file]
  })
}

export function scanDir(dir: string): Finding[] {
  return walk(dir).flatMap((file) => scanFile(file, path.relative(dir, file)))
}

function git(repo: string, args: string[]): string {
  const result = spawnSync("git", ["-C", repo, ...args], { encoding: "utf8", maxBuffer: 256 * 1024 * 1024 })
  if (result.status !== 0) throw new Error(`git ${args.join(" ")} failed: ${result.stderr}`)
  return result.stdout
}

export function scanRepo(repo: string): Finding[] {
  const files = git(repo, ["ls-files", "-z", "--cached", "--others", "--exclude-standard"]).split("\0").filter(Boolean)
  const findings = files.flatMap((file) => {
    try {
      return scanFile(path.join(repo, file), file)
    } catch (error) {
      // A tracked file deleted in the working tree has nothing left to scan.
      if ((error as NodeJS.ErrnoException).code === "ENOENT") return []
      throw error
    }
  })
  const log = git(repo, ["log", "--all", "--format=%H%x1f%an <%ae>%x1f%cn <%ce>%x1f%B%x1e"])
  for (const entry of log.split("\x1e").map((item) => item.trim()).filter(Boolean)) {
    const [sha = "", author = "", committer = "", message = ""] = entry.split("\x1f")
    const commit = sha.slice(0, 12)
    findings.push(...scanText(author, `commit ${commit} author`), ...scanText(committer, `commit ${commit} committer`), ...scanText(message, `commit ${commit} message`))
  }
  return findings
}

function main(argv: string[]): number {
  const at = argv.indexOf("--dir")
  if (argv.length > 0 && (at !== 0 || argv.length !== 2)) {
    console.error("Usage: node scripts/check-clean.ts [--dir <path>]")
    return 2
  }
  const target = at === 0 ? path.resolve(argv[1]!) : path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..")
  const findings = at === 0 ? scanDir(target) : scanRepo(target)
  for (const finding of findings) console.log(`${finding.where}:${finding.line}: forbidden term "${finding.term}"`)
  console.log(findings.length ? `check:clean FAIL: ${findings.length} finding${findings.length === 1 ? "" : "s"} in ${target}` : `check:clean PASS: ${target}`)
  return findings.length ? 1 : 0
}

if (process.argv[1] === fileURLToPath(import.meta.url)) process.exitCode = main(process.argv.slice(2))
