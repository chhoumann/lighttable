/*
  Fails when a term that must never appear in this repo does: in any tracked
  or untracked-not-ignored file, in a file's path, in any commit message or
  author line in `git log --all`, or in any line or path that one of those
  commits added, even when a later commit removed it. It also fails on the
  em dash character.

    node scripts/check-clean.ts            the repo this script lives in
    node scripts/check-clean.ts --dir <d>  every file under <d>, no git

  The terms are stored base64-encoded and decoded at run time, because this
  file is scanned too. A finding names a term by its position in the decoded
  list, counting from 0, so the check never prints one.
*/
import { spawnSync } from "node:child_process"
import { readdirSync, readFileSync, realpathSync, statSync } from "node:fs"
import path from "node:path"
import { fileURLToPath } from "node:url"

const ENCODED =
  "aGVub3NpYQpoZW5vc2lhLWNsaWVudApoZW5vc2lhLWRldgpoZW5uaW5nCk0zNjUKTWljcm9zb2Z0IDM2NQpTaGFyZVBvaW50CkVudHJhClBSICM2NjYKUFIgIzY2MQpQUiAjNTk4ClBpIG1pZ3JhdGlvbgpDbGluZQpBZ2VudCBMb29rcwpDb25uZWN0IEhvb2s="
/** The terms that ordinary words contain (as in "central" and "decline"), so they match only as whole words. */
const WHOLE_WORDS = "RW50cmEKQ2xpbmU="
const EM_DASH = String.fromCharCode(0x2014)

const decode = (encoded: string) => Buffer.from(encoded, "base64").toString("utf8").split("\n")

export function forbiddenTerms(): string[] {
  return decode(ENCODED)
}

const escape = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")
const wholeWords = new Set(decode(WHOLE_WORDS))

const PATTERNS = forbiddenTerms().map((term) =>
  new RegExp(wholeWords.has(term) ? `(?<![\\p{L}\\p{N}])${escape(term)}(?![\\p{L}\\p{N}])` : escape(term), "iu"),
)

export interface Finding {
  where: string
  line: number
  /** The term's position in `forbiddenTerms()`. */
  term: number | "em dash"
}

function scanLine(text: string, where: string, line: number): Finding[] {
  const findings: Finding[] = []
  PATTERNS.forEach((pattern, term) => {
    if (pattern.test(text)) findings.push({ where, line, term })
  })
  if (text.includes(EM_DASH)) findings.push({ where, line, term: "em dash" })
  return findings
}

/** Every forbidden term and em dash in `text`, one finding per line and term. */
export function scanText(text: string, where: string): Finding[] {
  return text.split("\n").flatMap((line, index) => scanLine(line, where, index + 1))
}

/** A file whose first 8 KB hold a NUL byte is binary, e.g. a PNG; only its path is scanned. */
function scanFile(file: string, shown: string): Finding[] {
  const bytes = readFileSync(file)
  const pathFindings = scanLine(shown, `${shown} (path)`, 0)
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
  const result = spawnSync("git", ["-C", repo, "-c", "core.quotePath=false", ...args], { encoding: "utf8", maxBuffer: 256 * 1024 * 1024 })
  if (result.status !== 0) throw new Error(`git ${args.join(" ")} failed: ${result.stderr}`)
  return result.stdout
}

/** The lines and paths every commit in `git log --all` added, so a term that a later commit removed still fails. */
function scanHistory(repo: string): Finding[] {
  const findings: Finding[] = []
  let commit = ""
  // Without rename detection a renamed or copied file counts as added, so its new path is scanned.
  for (const line of git(repo, ["log", "--all", "--no-renames", "--diff-filter=A", "--name-only", "--format=%x1e%H"]).split("\n")) {
    if (line.startsWith("\x1e")) commit = line.slice(1, 13)
    else if (line) findings.push(...scanLine(line, `commit ${commit} ${line} (path)`, 0))
  }
  // With rename detection a renamed file adds only the lines it changed.
  let file = ""
  let at = 0
  let inHunk = false
  for (const line of git(repo, ["log", "--all", "-p", "-U0", "--no-color", "--find-renames", "--format=%x1e%H"]).split("\n")) {
    if (line.startsWith("\x1e")) {
      commit = line.slice(1, 13)
      inHunk = false
    } else if (line.startsWith("diff --git ")) {
      inHunk = false
    } else if (!inHunk && line.startsWith("+++ ")) {
      file = line.slice(4).replace(/^b\//, "")
    } else if (line.startsWith("@@ ")) {
      inHunk = true
      at = Number(/\+(\d+)/.exec(line)?.[1])
    } else if (inHunk && line.startsWith("+")) {
      findings.push(...scanLine(line.slice(1), `commit ${commit} ${file}`, at))
      at += 1
    }
  }
  return findings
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
  return [...findings, ...scanHistory(repo)]
}

function main(argv: string[]): number {
  const at = argv.indexOf("--dir")
  if (argv.length > 0 && (at !== 0 || argv.length !== 2)) {
    console.error("Usage: node scripts/check-clean.ts [--dir <path>]")
    return 2
  }
  const target = at === 0 ? path.resolve(argv[1]!) : path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..")
  const findings = at === 0 ? scanDir(target) : scanRepo(target)
  for (const finding of findings) console.log(`${finding.where}:${finding.line}: ${typeof finding.term === "number" ? `forbidden term ${finding.term}` : "em dash"}`)
  console.log(findings.length ? `check:clean FAIL: ${findings.length} finding${findings.length === 1 ? "" : "s"} in ${target}` : `check:clean PASS: ${target}`)
  return findings.length ? 1 : 0
}

// Node runs a script from its real path, so a symlinked argv[1] still names this file.
if (realpathSync(process.argv[1]!) === fileURLToPath(import.meta.url)) process.exitCode = main(process.argv.slice(2))
