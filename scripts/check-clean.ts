/*
  Fails when a term that must never appear in this repo does: in any tracked
  or untracked-not-ignored file, in a file's path, in any message or author
  line of the commits below, or in any line or path that one of those commits
  added, even when a later commit removed it. It also fails on the em dash
  character.

  The terms are stored as hashes, because this file is public and scanned too.
  hashTerm in terms.ts makes an entry for a new one. A finding names a term by
  its position in the list, counting from 0, so the check never prints one.
*/
import { spawnSync } from "node:child_process"
import { readFileSync } from "node:fs"
import path from "node:path"
import { fileURLToPath } from "node:url"
import { findTerms, maskTerms, type Term } from "./terms.ts"

const TERMS: readonly Term[] = [
  { wholeWord: false, length: 7, sum: 231, sha256: "1a10a17a89120eacd66ed38583469791e29a303b9980c205a79f76c4e79f9b3f" },
  { wholeWord: false, length: 14, sum: 147, sha256: "8b28d1b1886afe7edd2adf794818837563fc661674cd7b8530d008754573110b" },
  { wholeWord: false, length: 11, sum: 83, sha256: "5d89dd6a76fb84c881599466ec77ab7181c9e41f344aed9cd003442d536a3825" },
  { wholeWord: false, length: 7, sum: 231, sha256: "eb20087333d70566b5a7697a1c2dfd63caf27b97a9ffba630be074cf73d6c2fc" },
  { wholeWord: false, length: 4, sum: 11, sha256: "98affe52e6994e08807ec26af56a3324947505d6cc6b3f305933afc450782225" },
  { wholeWord: false, length: 13, sum: 148, sha256: "ddf6562a53224d592c29945ee00f7f85009ea305b73afad646481b2f99a08216" },
  { wholeWord: false, length: 10, sum: 61, sha256: "719ae9944e22caf3de1868b3b0df198b5c665e68260052dc405608848c551c3d" },
  { wholeWord: true, length: 5, sum: 26, sha256: "83d78480af8f97acb18cea552d2ea5ba53b5459f10bc116cae1257511b08bbdf" },
  { wholeWord: false, length: 7, sum: 199, sha256: "6cf7d3676193c2a915cd5676c00fb63d4a885e82f2ae3e617113ca28316f342e" },
  { wholeWord: false, length: 7, sum: 194, sha256: "af047124a56c52f8c166fe7bb7421c0702879f67860f66007e45090e52f8fe4d" },
  { wholeWord: false, length: 7, sum: 203, sha256: "6c57bf5e33b78471acd263e5dde36db2347385340d74811325df90e0bd6f30e4" },
  { wholeWord: false, length: 12, sum: 195, sha256: "5395f7739145ebe78ea6c0a74aa5745196eb2d9ef39aeb3ea69a820f3a217eb2" },
  { wholeWord: true, length: 5, sum: 11, sha256: "5557621222fd52968caf9c2a61a5465ef9172eea915346934ccb58a3d69bcbf9" },
  { wholeWord: false, length: 11, sum: 87, sha256: "e26bf49221e28355ca22e77bb4f37bdcc0a83a80851fb70007ce81cb8b89436a" },
  { wholeWord: false, length: 12, sum: 187, sha256: "fb5c30ee1aaa0b09fc3a3cc528f7f0bead610d5d1fc8a18acef1d2e039a1588e" },
]
const EM_DASH = String.fromCharCode(0x2014)

/** What is published or about to be. `--all` would add refs that never leave this machine, such as an editor's checkpoints. */
const COMMITS = ["HEAD", "--remotes", "--tags"]

interface Finding {
  where: string
  line: number
  /** The term's position in the list. */
  term: number | "em dash"
}

function scanLine(text: string, where: string, line: number): Finding[] {
  const findings: Finding[] = findTerms(TERMS, text).map(({ term }) => ({ where, line, term }))
  if (text.includes(EM_DASH)) findings.push({ where, line, term: "em dash" })
  return findings
}

/** Every forbidden term and em dash in `text`, one finding per line and term. */
function scanText(text: string, where: string): Finding[] {
  return text.split("\n").flatMap((line, index) => scanLine(line, where, index + 1))
}

/** A file whose first 8 KB hold a NUL byte is binary, e.g. a PNG; only its path is scanned. */
function scanFile(file: string, shown: string): Finding[] {
  const bytes = readFileSync(file)
  const pathFindings = scanLine(shown, `${shown} (path)`, 0)
  if (bytes.subarray(0, 8192).includes(0)) return pathFindings
  return [...pathFindings, ...scanText(bytes.toString("utf8"), shown)]
}

function git(repo: string, args: string[]): string {
  const result = spawnSync("git", ["-C", repo, "-c", "core.quotePath=false", ...args], { encoding: "utf8", maxBuffer: 256 * 1024 * 1024 })
  if (result.status !== 0) throw new Error(`git ${args.join(" ")} failed: ${result.stderr}`)
  return result.stdout
}

/** The lines and paths every commit added, so a term that a later commit removed still fails. */
function scanHistory(repo: string): Finding[] {
  const findings: Finding[] = []
  let commit = ""
  // Without rename detection a renamed or copied file counts as added, so its new path is scanned.
  for (const line of git(repo, ["log", ...COMMITS, "--no-renames", "--diff-filter=A", "--name-only", "--format=%x1e%H"]).split("\n")) {
    if (line.startsWith("\x1e")) commit = line.slice(1, 13)
    else if (line) findings.push(...scanLine(line, `commit ${commit} ${line} (path)`, 0))
  }
  // With rename detection a renamed file adds only the lines it changed.
  let file = ""
  let at = 0
  let inHunk = false
  for (const line of git(repo, ["log", ...COMMITS, "-p", "-U0", "--no-color", "--find-renames", "--format=%x1e%H"]).split("\n")) {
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

function scanRepo(repo: string): Finding[] {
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
  const log = git(repo, ["log", ...COMMITS, "--format=%H%x1f%an <%ae>%x1f%cn <%ce>%x1f%B%x1e"])
  for (const entry of log.split("\x1e").map((item) => item.trim()).filter(Boolean)) {
    const [sha = "", author = "", committer = "", message = ""] = entry.split("\x1f")
    const commit = sha.slice(0, 12)
    findings.push(...scanText(author, `commit ${commit} author`), ...scanText(committer, `commit ${commit} committer`), ...scanText(message, `commit ${commit} message`))
  }
  return [...findings, ...scanHistory(repo)]
}

const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..")
const findings = scanRepo(repo)
for (const finding of findings) console.log(`${maskTerms(TERMS, finding.where)}:${finding.line}: ${typeof finding.term === "number" ? `forbidden term ${finding.term}` : "em dash"}`)
console.log(findings.length ? `check:clean FAIL: ${findings.length} finding${findings.length === 1 ? "" : "s"} in ${repo}` : `check:clean PASS: ${repo}`)
process.exitCode = findings.length ? 1 : 0
